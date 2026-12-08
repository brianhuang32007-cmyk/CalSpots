import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { requireAuth } from '../middleware/requireAuth.js';
import { isTest } from '../config.js';
import { Spot, ACTIVE } from '../models/Spot.js';
import { reversePlace, searchPlaces } from '../lib/geocode.js';
import { AREA, inArea, metersBetween } from '../lib/spotForm.js';
import { canonicalBuilding } from '../lib/buildingAliases.js';
import { queryMapSpots, mapItem, ratingsFor, sortItems } from '../lib/mapSpots.js';
import { decorateSpots } from '../lib/spotSaves.js';
import { isOfficialSource } from '../../../shared/spotSource.js';

/*
 * Places on the map (docs/map-plan.md 2.3). Mounted at /api/places.
 *   GET /reverse?lat=&lng=            → { place: { name, kind, address, osmType, osmId, lat, lng, inArea } }
 *   GET /spots?lat=&lng=&radius=&building=&osmId=&limit=   → { inside, near, place: { name } }
 *   GET /search?q=                    → { results: [{ kind: 'spot'|'place', name, address, lat, lng, id?, isOfficial? }] }
 * Nominatim is only ever called from here (server side), through lib/geocode.js: one request a second, cached, with
 * the app's generic User-Agent. Only coordinates and typed search text are sent.
 */
export const placesRouter = Router();

const limiter = (limit, message) => rateLimit({ windowMs: 60 * 1000, limit, standardHeaders: 'draft-8', legacyHeaders: false, skip: () => isTest, message: { error: message } });
const reverseLimit = limiter(30, 'Too many lookups. Wait a minute.');
const searchLimit = limiter(60, 'Too many searches. Wait a minute.');
const spotsLimit = limiter(120, 'Too many requests. Wait a minute.');

const coords = (q) => {
  const lat = Number(q.lat);
  const lng = Number(q.lng);
  return q.lat !== undefined && q.lng !== undefined && q.lat !== '' && q.lng !== '' && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
};

placesRouter.get('/reverse', requireAuth, reverseLimit, async (req, res) => {
  const at = coords(req.query);
  if (!at) return res.status(400).json({ error: 'Send lat and lng.' });
  const place = await reversePlace(at.lat, at.lng);
  const base = place || { name: '', kind: 'none', address: '', osmType: null, osmId: null, lat: at.lat, lng: at.lng };
  res.json({ place: { ...base, lat: at.lat, lng: at.lng, inArea: inArea(at.lat, at.lng) } });
});

const INSIDE_MAX_M = 250;
const NEAR = { default: 400, max: 2000 };

placesRouter.get('/spots', spotsLimit, async (req, res) => {
  const at = coords(req.query);
  if (!at) return res.status(400).json({ error: 'Send lat and lng.' });
  const building = String(req.query.building || '').trim().slice(0, 80);
  const r = Number(req.query.radius);
  const radius = Number.isFinite(r) && r > 0 ? Math.min(r, NEAR.max) : NEAR.default;
  const limit = Math.min(100, Math.max(1, Math.floor(Number(req.query.limit)) || 50));
  const now = new Date();

  let inside = [];
  if (building) {
    const key = canonicalBuilding(building);
    const docs = (await Spot.find({ ...ACTIVE, building: { $nin: ['', null] } })).filter((d) => canonicalBuilding(d.building) === key
      && metersBetween(at, { lat: d.location.coordinates[1], lng: d.location.coordinates[0] }) <= INSIDE_MAX_M);
    const ratings = await ratingsFor(docs.map((d) => d._id));
    inside = docs.map((d) => mapItem(d, { origin: at, rating: ratings.get(String(d._id)) || null, now }));
    // By floor / room, then name ("1st floor" before "4th floor": natural order).
    inside.sort((a, b) => a.floorOrRoom.localeCompare(b.floorOrRoom, 'en', { numeric: true }) || a.name.localeCompare(b.name));
    inside = inside.slice(0, limit);
    await decorateSpots(req.user, inside);
  }
  const insideIds = new Set(inside.map((s) => s.id));
  const nearAll = await queryMapSpots({ origin: at, radius, sort: 'closest', limit: 500, viewer: req.user, now });
  const near = nearAll.spots.filter((s) => !insideIds.has(s.id)).slice(0, limit);
  res.json({ inside, near, place: { name: building } });
});

placesRouter.get('/search', requireAuth, searchLimit, async (req, res) => {
  const q = String(req.query.q || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (q.length < 2) return res.json({ results: [] });
  const origin = coords(req.query);
  const spots = (await queryMapSpots({ q, origin, sort: origin ? 'closest' : 'name', limit: 5, viewer: null })).spots;
  const results = spots.map((s) => ({ kind: 'spot', id: s.id, name: s.name, address: s.address || s.building || '', lat: s.lat, lng: s.lng, isOfficial: s.isOfficial }));
  if (q.length >= 3) {
    const found = await searchPlaces(q, AREA);
    for (const p of found) {
      if (!inArea(p.lat, p.lng)) continue;
      // A place that is the same spot (same name, or within 30 m of one already listed) is left out.
      const dup = results.some((x) => x.name.toLowerCase() === p.name.toLowerCase() || (x.kind === 'spot' && metersBetween(x, p) < 30));
      if (!dup) results.push({ kind: 'place', name: p.name, address: p.address, lat: p.lat, lng: p.lng });
    }
  }
  res.json({ results: results.slice(0, 8) });
});
