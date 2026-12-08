import mongoose from 'mongoose';
import { Spot, ACTIVE } from '../models/Spot.js';
import { Review } from '../models/Activity.js';
import { openStatus } from './hours.js';
import { decorateSpots } from './spotSaves.js';
import { metersBetween } from './spotForm.js';
import { matchesSearch } from '../recommend/filters.js';
import { matchesFilters, CATEGORY_KEYS, FEATURE_KEYS } from '../../../shared/taxonomy.js';
import { isOfficialSource, parseSourceFilter } from '../../../shared/spotSource.js';

/*
 * Map spots (docs/map-plan.md 2.2): the spot list for the visible area, shared by GET /api/spots and the place routes.
 * A SpotMapItem is the old spot shape (Spot#toPublic) plus photo, avgRating, ratingCount, distanceMi, walkMin, open and
 * the saves fields, so older callers keep working.
 */
export const WALK_M_PER_MIN = 80;
export const MAP_LIMIT = { default: 300, max: 500 };
export const SORTS = ['closest', 'rating', 'reviews', 'newest', 'name'];
const MILES_PER_M = 1 / 1609.344;

const list = (v) => String(v ?? '').split(',').map((x) => x.trim()).filter(Boolean);
const num = (v) => (v === undefined || v === null || v === '' ? null : Number(v));

/** "west,south,east,north" -> { west, south, east, north }, or null when missing / not four numbers in range. */
export function parseBbox(raw) {
  if (!raw) return null;
  const p = String(raw).split(',').map(Number);
  if (p.length !== 4 || p.some((x) => !Number.isFinite(x))) return null;
  const [west, south, east, north] = p;
  if (south < -90 || north > 90 || west < -180 || east > 180 || south > north || west > east) return null;
  return { west, south, east, north };
}

/** Ratings (average to 1 decimal, count) per spot id from the reviews: Spot.avgRating is not kept up to date. */
export async function ratingsFor(ids) {
  if (!ids.length) return new Map();
  const rows = await Review.aggregate([{ $match: { spot: { $in: ids.map((i) => new mongoose.Types.ObjectId(String(i))) } } }, { $group: { _id: '$spot', n: { $sum: 1 }, sum: { $sum: '$rating' } } }]);
  return new Map(rows.map((r) => [String(r._id), { avg: Math.round((r.sum / r.n) * 10) / 10, n: r.n }]));
}

const openView = (o) => ({ status: o.status, label: o.label, closesSoon: !!o.closesSoon, openLate: !!o.openLate, open24h: !!o.open24h, closesAt: o.closesAt ?? null, labels: o.labels || [] });

/** One spot document -> SpotMapItem (without the saves fields; see decorateSpots). */
export function mapItem(spot, { origin = null, rating = null, open = null, now = new Date() } = {}) {
  const p = spot.toPublic();
  const state = open || openStatus(spot, now);
  const meters = origin ? metersBetween(origin, { lat: p.lat, lng: p.lng }) : null;
  return {
    ...p,
    photo: p.photos[0] || null,
    avgRating: rating ? rating.avg : null,
    ratingCount: rating ? rating.n : 0,
    distanceMi: meters == null ? null : Math.max(0.1, Math.round(meters * MILES_PER_M * 10) / 10),
    distanceM: meters == null ? null : Math.round(meters),
    walkMin: meters == null ? null : Math.max(1, Math.ceil(meters / WALK_M_PER_MIN)),
    open: openView(state),
  };
}

const byName = (a, b) => a.name.localeCompare(b.name);
const SORTERS = {
  closest: (a, b) => (a.distanceM ?? Infinity) - (b.distanceM ?? Infinity) || byName(a, b),
  rating: (a, b) => (b.avgRating ?? -1) - (a.avgRating ?? -1) || b.ratingCount - a.ratingCount || byName(a, b),
  reviews: (a, b) => b.ratingCount - a.ratingCount || (b.avgRating ?? -1) - (a.avgRating ?? -1) || byName(a, b),
  newest: (a, b) => new Date(b.createdAt) - new Date(a.createdAt) || byName(a, b),
  name: byName,
};
/** Sorts items in place. 'closest' without an origin falls back to newest. */
export function sortItems(items, sort, hasOrigin) {
  const key = SORTS.includes(sort) ? sort : hasOrigin ? 'closest' : 'newest';
  return items.sort(SORTERS[key === 'closest' && !hasOrigin ? 'newest' : key]);
}

/**
 * Runs a map query. Options (all optional): bbox, source, category[], features[], open ('now'|'late'), q, origin {lat,lng},
 * radius (meters, around the origin), sort, limit, viewer, ids (restrict to these spot ids), now.
 * Returns { spots, counts: { all, official, community }, truncated, origin }. Counts ignore `source` but respect
 * everything else, so the source control can show "All 64 · Official 38 · Community 26".
 */
export async function queryMapSpots(opts = {}) {
  const { bbox = null, source = 'all', categories = [], features = [], open = null, q = '', origin = null, radius = null, sort, limit = MAP_LIMIT.default, viewer = null, ids = null, now = new Date() } = opts;
  const filter = { ...ACTIVE };
  if (ids) filter._id = { $in: ids };
  if (bbox) filter.location = { $geoWithin: { $box: [[bbox.west, bbox.south], [bbox.east, bbox.north]] } };
  const docs = await Spot.find(filter).limit(2000);
  const ratings = await ratingsFor(docs.map((d) => d._id));
  const chips = [...categories, ...features, ...(open === 'now' ? ['open_now'] : open === 'late' ? ['open_late'] : [])];
  const kept = [];
  for (const d of docs) {
    const state = openStatus(d, now);
    const pub = { category: d.category, features: d.features, name: d.name, building: d.building, floorOrRoom: d.floorOrRoom, address: d.address, description: d.description };
    if (chips.length && !matchesFilters(pub, chips, { state })) continue;
    if (q && !matchesSearch(pub, q, state)) continue;
    const item = mapItem(d, { origin, rating: ratings.get(String(d._id)) || null, open: state, now });
    if (origin && radius && item.distanceM > radius) continue;
    kept.push(item);
  }
  const counts = { all: kept.length, official: kept.filter((s) => s.isOfficial).length, community: 0 };
  counts.community = counts.all - counts.official;
  const wanted = parseSourceFilter(source);
  const shown = wanted === 'all' ? kept : kept.filter((s) => s.isOfficial === (wanted === 'official'));
  sortItems(shown, sort, !!origin);
  const lim = Math.min(MAP_LIMIT.max, Math.max(1, Math.floor(Number(limit)) || MAP_LIMIT.default));
  const spots = shown.slice(0, lim);
  await decorateSpots(viewer, spots);
  return { spots, counts, truncated: shown.length > lim, origin: origin || null };
}

/** Validates the filter part of a query string; throws { status: 400, message } style errors via the returned `error`. */
export function parseMapQuery(query = {}) {
  const categories = list(query.category);
  const features = list(query.features);
  const badCat = categories.find((c) => !CATEGORY_KEYS.includes(c));
  if (badCat) return { error: `Unknown category: ${badCat}.` };
  const badFeature = features.find((f) => !FEATURE_KEYS.includes(f));
  if (badFeature) return { error: `Unknown feature: ${badFeature}.` };
  const open = query.open ? String(query.open) : null;
  if (open && !['now', 'late'].includes(open)) return { error: 'open must be now or late.' };
  let bbox = null;
  if (query.bbox !== undefined && query.bbox !== '') {
    bbox = parseBbox(query.bbox);
    if (!bbox) return { error: 'bbox must be west,south,east,north.' };
  }
  const lat = num(query.lat);
  const lng = num(query.lng);
  const origin = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
  const r = num(query.radius);
  const radius = origin && Number.isFinite(r) && r > 0 ? Math.min(r, 50000) : null;
  const sort = query.sort ? String(query.sort) : undefined;
  if (sort && !SORTS.includes(sort)) return { error: `sort must be one of: ${SORTS.join(', ')}.` };
  return { value: { bbox, categories, features, open, origin, radius, sort, q: typeof query.q === 'string' ? query.q.trim().slice(0, 80) : '', source: parseSourceFilter(query.source), limit: query.limit } };
}

export { isOfficialSource };
