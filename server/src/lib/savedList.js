import mongoose from 'mongoose';
import { isOfficialSource, parseSourceFilter } from '../../../shared/spotSource.js';
import { Save } from '../models/Save.js';
import { Spot } from '../models/Spot.js';
import { Thread, Comment } from '../models/Post.js';
import { Review } from '../models/Activity.js';
import { Table } from '../models/Table.js';
import { HttpError } from './groups.js';
import { openStatus } from './hours.js';
import { accessContext, canSeePost, visibleTablesOf, postCards, commentItems } from './discussPosts.js';
import { friendsSavedMap, savedIdSet, ownCollection, idStr, isId } from './saves.js';
import { CATEGORY_KEYS, FEATURE_KEYS, isNewSpot, matchesFilters } from '../../../shared/taxonomy.js';
import { matchesSearch, searchTokens } from '../recommend/filters.js';
import { coverFirst, publicPhoto, milesBetween, spotPoint, norm } from '../recommend/util.js';

/*
 * Reading saved things (docs/saved-plan.md 2): GET /api/saves (SavedItem pages with filters, search, sorts and a
 * cursor) and the spots of a collection page. Writes live in lib/saves.js.
 *
 * SavedItem = { kind: 'spot'|'post'|'comment', id, savedAt, note, collectionIds, available, placeholder,
 *               spot?: SpotCard, post?: PostCard, comment?: CommentItem }
 * placeholder: null | 'spot_unavailable' (spot deleted, hidden or removed) | 'deleted' (post or comment deleted,
 * or a comment's post deleted) | 'removed' (removed or hidden by moderators) | 'no_access' (a private-Table post
 * the user can't open now, or content by someone blocked). Unavailable items carry no content of the target:
 * only kind, id, savedAt, placeholder (plus the user's own note and collectionIds).
 *
 * Every list is computed over all of the user's saves of that kind (capped at MAX_SAVES, newest first), so every
 * sort and filter is exact; the cursor is an offset into that ordering.
 */

const { ObjectId } = mongoose.Types;
const oid = (v) => (v instanceof ObjectId ? v : new ObjectId(idStr(v)));
const bad = (message, extra = {}) => new HttpError(400, message, extra);

export const MAX_SAVES = 2000;
export const PAGE_SIZE = 30;
export const MAX_PAGE_SIZE = 60;
export const LIST_TYPES = ['spot', 'post', 'comment', 'posts_all'];
export const SPOT_SORTS = ['recent', 'closest', 'rating', 'name', 'open_first'];
export const COLLECTION_SORTS = ['custom', ...SPOT_SORTS];
export const POST_SORTS = ['recent', 'newest', 'top'];
export const OPEN_FILTERS = ['now', 'late'];

const listOf = (v) => (Array.isArray(v) ? v : typeof v === 'string' && v ? v.split(',') : []).map((s) => String(s).trim()).filter(Boolean);
const num = (v) => (v === undefined || v === null || v === '' ? null : Number(v));

function pageArgs(query) {
  let offset = 0;
  if (query.cursor) {
    try {
      const p = JSON.parse(Buffer.from(String(query.cursor), 'base64url').toString('utf8'));
      if (!Number.isInteger(p?.o) || p.o < 0 || p.o > MAX_SAVES) throw new Error('bad');
      offset = p.o;
    } catch {
      throw bad('That page link is out of date. Reload the list.', { code: 'bad_cursor' });
    }
  }
  const limit = Math.min(MAX_PAGE_SIZE, Math.max(1, Number.parseInt(query.limit, 10) || PAGE_SIZE));
  return { offset, limit };
}
const cursorAt = (o) => Buffer.from(JSON.stringify({ o })).toString('base64url');

function paginate(items, query) {
  const { offset, limit } = pageArgs(query);
  const page = items.slice(offset, offset + limit);
  return { page, nextCursor: offset + limit < items.length ? cursorAt(offset + limit) : null };
}

// ------------------------------------------------------------------ spots

/** Spot filters from the query: { q, categories, features, open, maxMi, loc, source }. Unknown keys → 400. */
export function spotFilters(query = {}) {
  const categories = listOf(query.category);
  const features = listOf(query.features);
  const badCat = categories.find((c) => !CATEGORY_KEYS.includes(c));
  if (badCat) throw bad(`Unknown category: ${badCat}.`, { fields: { category: 'Pick categories from the list' } });
  const badFeature = features.find((f) => !FEATURE_KEYS.includes(f));
  if (badFeature) throw bad(`Unknown feature: ${badFeature}.`, { fields: { features: 'Pick features from the list' } });
  const open = query.open ? String(query.open) : null;
  if (open && !OPEN_FILTERS.includes(open)) throw bad('open must be now or late.', { fields: { open: 'Pick Open now or Open late' } });
  const lat = num(query.lat);
  const lng = num(query.lng);
  const loc = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
  const maxMi = num(query.maxMi);
  if (maxMi !== null && !(maxMi > 0 && maxMi <= 100)) throw bad('maxMi must be a distance in miles.', { fields: { maxMi: 'Pick a distance' } });
  const q = typeof query.q === 'string' ? query.q.trim().slice(0, 80) : '';
  return { q, categories, features, open, maxMi: loc ? maxMi : null, loc, source: parseSourceFilter(query.source) };
}

const filtering = (f) => !!(searchTokens(f.q).length || f.categories.length || f.features.length || f.open || f.maxMi || f.source !== 'all');

export const spotAvailable = (s) => !!s && !s.hiddenAt && !s.inactive && (!s.status || s.status === 'active');

const SPOT_FIELDS = { source: 1, name: 1, category: 1, categoryOther: 1, features: 1, building: 1, floorOrRoom: 1, address: 1, description: 1, location: 1, hours: 1, hoursText: 1, photos: 1, status: 1, hiddenAt: 1, createdAt: 1, saveCount: 1, inactive: 1 };

/** avg rating (1 decimal) and count per spot id, one aggregate. */
async function ratingsFor(spotIds) {
  if (!spotIds.length) return new Map();
  const rows = await Review.aggregate([{ $match: { spot: { $in: spotIds.map(oid) } } }, { $group: { _id: '$spot', n: { $sum: 1 }, sum: { $sum: '$rating' } } }]);
  return new Map(rows.map((r) => [idStr(r._id), { avg: Math.round((r.sum / r.n) * 10) / 10, n: r.n }]));
}

/**
 * SpotCard: the Discover spot card's fields (recommend/selector.js toSpotCard().spot) plus lat, lng, isSaved,
 * saveCount and friendsSaved ({ names, count } or null).
 */
function spotCard(s, x) {
  const photos = coverFirst(s.photos || []).map(publicPhoto);
  const [lng, lat] = s.location?.coordinates || [null, null];
  return {
    id: idStr(s),
    name: s.name,
    category: s.category,
    categoryOther: s.categoryOther || '',
    features: s.features || [],
    building: s.building || '',
    isOfficial: isOfficialSource(s.source),
    photo: photos[0] || null,
    photos,
    avgRating: x.rating ? x.rating.avg : null,
    ratingCount: x.rating ? x.rating.n : 0,
    distanceMi: x.miles == null ? null : Math.max(0.1, Math.round(x.miles * 10) / 10),
    open: { status: x.open.status, label: x.open.label, closesSoon: !!x.open.closesSoon, openLate: !!x.open.openLate, open24h: !!x.open.open24h, labels: x.open.labels || [] },
    address: s.address || '',
    lat,
    lng,
    isNew: isNewSpot(s.createdAt),
    isSaved: !!x.isSaved,
    saved: !!x.isSaved,
    saveCount: s.saveCount || 0,
    friendsSaved: x.friends || null,
  };
}

const byRecent = (a, b) => (b.savedAt?.getTime?.() ?? 0) - (a.savedAt?.getTime?.() ?? 0) || (a.order ?? 0) - (b.order ?? 0);
const SPOT_SORTERS = {
  custom: (a, b) => a.order - b.order,
  recent: byRecent,
  closest: (a, b) => (a.miles ?? Infinity) - (b.miles ?? Infinity) || byRecent(a, b),
  rating: (a, b) => (b.rating?.avg ?? -1) - (a.rating?.avg ?? -1) || (b.rating?.n ?? 0) - (a.rating?.n ?? 0) || byRecent(a, b),
  name: (a, b) => a.spot.name.localeCompare(b.spot.name, 'en', { sensitivity: 'base' }) || byRecent(a, b),
  open_first: (a, b) => (b.open.openNow ? 1 : 0) - (a.open.openNow ? 1 : 0) || byRecent(a, b),
};

/**
 * Builds SavedItems for spot entries [{ spotId, savedAt, note, collectionIds, order }].
 * opts: { viewer, query, sorts (allowed), defaultSort, owner (true: the entries are the viewer's own saves),
 * includeUnavailable (default: when not filtering) }. Returns { items, nextCursor, total }.
 */
export async function spotItems(entries, { viewer, query = {}, sorts = SPOT_SORTS, defaultSort = 'recent', owner = true, now = new Date() } = {}) {
  const sort = query.sort ? String(query.sort) : defaultSort;
  if (!sorts.includes(sort)) throw bad(`sort must be one of: ${sorts.join(', ')}.`, { fields: { sort: 'Pick a sort' } });
  const f = spotFilters(query);
  const ids = [...new Set(entries.map((e) => idStr(e.spotId)))];
  const spots = ids.length ? await Spot.find({ _id: { $in: ids.map(oid) } }, SPOT_FIELDS).lean() : [];
  const byId = new Map(spots.map((s) => [idStr(s), s]));
  const live = spots.filter(spotAvailable);
  const ratings = await ratingsFor(live.map((s) => s._id));

  const rows = entries.map((e) => {
    const spot = byId.get(idStr(e.spotId));
    if (!spotAvailable(spot)) return { ...e, spot: null };
    const open = openStatus(spot, now);
    const miles = f.loc && spot.location?.coordinates ? milesBetween(f.loc, spotPoint(spot)) : null;
    return { ...e, spot, open, miles, rating: ratings.get(idStr(spot)) || null };
  });
  const filtered = filtering(f);
  const kept = rows.filter((r) => {
    if (!r.spot) return !filtered && owner; // placeholders only in unfiltered lists of the owner's own saves
    if (f.categories.length && !matchesFilters(r.spot, f.categories)) return false;
    if (f.features.length && !matchesFilters(r.spot, f.features)) return false;
    if (f.source === 'official' && !isOfficialSource(r.spot.source)) return false;
    if (f.source === 'community' && isOfficialSource(r.spot.source)) return false;
    if (f.open === 'now' && !r.open.openNow) return false;
    if (f.open === 'late' && !r.open.openLate) return false;
    if (f.maxMi && !(r.miles != null && r.miles <= f.maxMi)) return false;
    if (f.q && !matchesSearch(r.spot, f.q, r.open)) return false;
    return true;
  });
  // Placeholders keep their place for recent / custom; for the other sorts they go last, newest saved first.
  const ordered = sort === 'recent' || sort === 'custom'
    ? kept.sort(SPOT_SORTERS[sort])
    : [...kept.filter((r) => r.spot).sort(SPOT_SORTERS[sort]), ...kept.filter((r) => !r.spot).sort(byRecent)];
  const { page, nextCursor } = paginate(ordered, query);

  const pageSpotIds = page.filter((r) => r.spot).map((r) => idStr(r.spot));
  const [friends, mine] = await Promise.all([
    viewer?._id ? friendsSavedMap(viewer, pageSpotIds) : new Map(),
    owner || !viewer?._id ? null : savedIdSet(viewer._id, 'spot', pageSpotIds),
  ]);
  const items = page.map((r) => {
    const base = { kind: 'spot', id: idStr(r.spotId), savedAt: r.savedAt ?? null, note: owner ? r.note || '' : '', collectionIds: owner ? r.collectionIds || [] : [] };
    if (!r.spot) return { ...base, available: false, placeholder: 'spot_unavailable' };
    const isSaved = owner ? true : mine.has(idStr(r.spot));
    return { ...base, available: true, placeholder: null, spot: spotCard(r.spot, { ...r, isSaved, friends: friends.get(idStr(r.spot)) || null }) };
  });
  return { items, nextCursor, total: ordered.length };
}

// ------------------------------------------------------------------ posts and comments

/** The placeholder for a post the viewer saved, or null when they can open it. */
function postPlaceholder(post, ctx) {
  if (!post || post.status === 'deleted') return 'deleted';
  if (post.status === 'removed' || post.status === 'hidden') return canSeePost(post, ctx) && post.status === 'hidden' ? null : 'removed';
  return canSeePost(post, ctx) ? null : 'no_access';
}

function commentPlaceholder(comment, post, ctx) {
  if (!comment || comment.status === 'deleted') return 'deleted';
  if (comment.status === 'removed' || comment.status === 'hidden') return 'removed';
  const p = postPlaceholder(post, ctx);
  if (p) return p === 'removed' ? 'removed' : p; // the conversation is gone or closed
  return null;
}

const textOf = (...parts) => norm(parts.filter(Boolean).join(' | '));

const POST_SORTERS = {
  recent: byRecent,
  newest: (a, b) => (b.createdAt?.getTime?.() ?? 0) - (a.createdAt?.getTime?.() ?? 0) || byRecent(a, b),
  top: (a, b) => (b.score ?? 0) - (a.score ?? 0) || byRecent(a, b),
};

/**
 * Saved posts and/or comments of the viewer as SavedItems. type: 'post' | 'comment' | 'posts_all'.
 * Filters: q (post title and body, comment text and its post's title), table (handle or id). Placeholders show
 * only in unfiltered lists. Content comes from lib/discussPosts.js postCards / commentItems, so access rules and
 * anonymity are the same as everywhere else in Discussion.
 */
async function postItems(viewer, type, query) {
  const sort = query.sort ? String(query.sort) : 'recent';
  if (!POST_SORTS.includes(sort)) throw bad(`sort must be one of: ${POST_SORTS.join(', ')}.`, { fields: { sort: 'Pick a sort' } });
  const kinds = type === 'posts_all' ? ['post', 'comment'] : [type];
  const saves = await Save.find({ user: viewer._id, targetType: { $in: kinds } }, { targetType: 1, target: 1, createdAt: 1 }).sort({ createdAt: -1, _id: -1 }).limit(MAX_SAVES).lean();
  const commentIds = saves.filter((s) => s.targetType === 'comment').map((s) => s.target);
  const comments = commentIds.length ? await Comment.find({ _id: { $in: commentIds } }, { editHistory: 0 }).lean() : [];
  const commentById = new Map(comments.map((c) => [idStr(c), c]));
  const postIds = [...new Set([
    ...saves.filter((s) => s.targetType === 'post').map((s) => idStr(s.target)),
    ...comments.map((c) => idStr(c.post || c.parentId)),
  ])];
  const posts = postIds.length ? await Thread.find({ _id: { $in: postIds.map(oid) } }, { editHistory: 0, __v: 0 }).lean() : [];
  const postById = new Map(posts.map((p) => [idStr(p), p]));
  const ctx = await accessContext(viewer, posts);

  let tableId = null;
  if (query.table) {
    const t = String(query.table).trim().replace(/^t\//i, '');
    const table = isId(t) ? await Table.findById(t, { _id: 1 }).lean() : await Table.findOne({ handleLower: t.toLowerCase() }, { _id: 1 }).lean();
    tableId = table ? idStr(table) : 'none';
  }
  const q = typeof query.q === 'string' ? query.q.trim().slice(0, 80) : '';
  const tokens = searchTokens(q);
  const filtered = !!(tableId || tokens.length);

  const rows = saves.map((s, order) => {
    const id = idStr(s.target);
    if (s.targetType === 'post') {
      const post = postById.get(id);
      const placeholder = postPlaceholder(post, ctx);
      return { kind: 'post', id, savedAt: s.createdAt, order, placeholder, post, createdAt: post?.createdAt, score: post?.score };
    }
    const comment = commentById.get(id);
    const post = comment ? postById.get(idStr(comment.post || comment.parentId)) : null;
    const placeholder = commentPlaceholder(comment, post, ctx);
    return { kind: 'comment', id, savedAt: s.createdAt, order, placeholder, comment, post, createdAt: comment?.createdAt, score: comment?.score };
  });
  const kept = rows.filter((r) => {
    if (r.placeholder) return !filtered;
    if (tableId && !visibleTablesOf(r.post, ctx).some((t) => idStr(t) === tableId)) return false;
    if (tokens.length) {
      const text = r.kind === 'post' ? textOf(r.post.title, r.post.body, r.post.classTag) : textOf(r.comment.text, r.post.title);
      if (!tokens.every((t) => text.includes(t))) return false;
    }
    return true;
  });
  const ordered = sort === 'recent' ? kept.sort(byRecent) : [...kept.filter((r) => !r.placeholder).sort(POST_SORTERS[sort]), ...kept.filter((r) => r.placeholder).sort(byRecent)];
  const { page, nextCursor } = paginate(ordered, query);

  const livePosts = page.filter((r) => !r.placeholder && r.kind === 'post').map((r) => r.post);
  const liveComments = page.filter((r) => !r.placeholder && r.kind === 'comment');
  const [cards, citems] = await Promise.all([
    livePosts.length ? postCards(livePosts, viewer, { ctx }) : [],
    liveComments.length ? commentItems(liveComments.map((r) => r.comment), viewer, { includeAnonymous: true, posts: liveComments.map((r) => r.post), ctx }) : [],
  ]);
  const cardById = new Map(cards.map((c) => [c.id, c]));
  const commentItemById = new Map(citems.map((c) => [c.id, c]));
  const items = page.map((r) => {
    const base = { kind: r.kind, id: r.id, savedAt: r.savedAt, note: '', collectionIds: [] };
    const content = r.placeholder ? null : r.kind === 'post' ? cardById.get(r.id) : commentItemById.get(r.id);
    if (!content) return { ...base, available: false, placeholder: r.placeholder || 'no_access' };
    return { ...base, available: true, placeholder: null, [r.kind]: { ...content, isSaved: true, saved: true } };
  });
  return { items, nextCursor, total: ordered.length };
}

// ------------------------------------------------------------------ entry points

/** GET /api/saves → { items: SavedItem[], nextCursor }. */
export async function listSaves(viewer, query = {}) {
  const type = query.type ? String(query.type) : 'spot';
  if (!LIST_TYPES.includes(type)) throw bad(`type must be one of: ${LIST_TYPES.join(', ')}.`, { fields: { type: 'Pick spot, post, comment or posts_all' } });
  if (type !== 'spot') return postItems(viewer, type, query);
  const filter = { user: viewer._id, targetType: 'spot' };
  if (query.collection) {
    const col = await ownCollection(viewer, String(query.collection));
    filter.collections = col._id;
  }
  const saves = await Save.find(filter, { target: 1, note: 1, collections: 1, createdAt: 1 }).sort({ createdAt: -1, _id: -1 }).limit(MAX_SAVES).lean();
  const entries = saves.map((s, order) => ({ spotId: s.target, savedAt: s.createdAt, note: s.note, collectionIds: (s.collections || []).map(idStr), order }));
  return spotItems(entries, { viewer, query });
}

/**
 * The spots of a collection the viewer may open (lib/saves.js loadCollection), as SavedItems in the collection's
 * order (sort=custom, default) or any spot sort, with the same filters. The owner sees their notes and
 * placeholders; anyone else sees available spots only, with isSaved for their own saves and no notes.
 */
export async function collectionItems(viewer, col, query = {}) {
  const owner = !!viewer?._id && idStr(col.user) === idStr(viewer._id);
  const order = (col.spots || []).map(idStr);
  const saves = owner && order.length
    ? await Save.find({ user: viewer._id, targetType: 'spot', target: { $in: order.map(oid) } }, { target: 1, note: 1, collections: 1, createdAt: 1 }).lean()
    : [];
  const saveBy = new Map(saves.map((s) => [idStr(s.target), s]));
  const entries = order.map((id, i) => {
    const s = saveBy.get(id);
    return { spotId: id, savedAt: s?.createdAt ?? null, note: s?.note || '', collectionIds: (s?.collections || []).map(idStr), order: i };
  });
  return spotItems(entries, { viewer, query, sorts: COLLECTION_SORTS, defaultSort: 'custom', owner });
}
