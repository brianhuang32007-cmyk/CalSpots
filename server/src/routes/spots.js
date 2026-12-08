import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { Spot, ACTIVE } from '../models/Spot.js';
import { User } from '../models/User.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { isTest } from '../config.js';
import { reverseGeocode, searchPlaces } from '../lib/geocode.js';
import mongoose from 'mongoose';
import { Review } from '../models/Activity.js';
import { isSavedMap, friendsSavedMap } from '../lib/saves.js';
import { decorateSpots, savedTargetIds } from '../lib/spotSaves.js';
import { HiddenSpot } from '../models/Discover.js';
import { openStatus } from '../lib/hours.js';
import { logEvent } from '../lib/events.js';
import { AREA, inArea } from '../lib/spotForm.js';
import { spotWriteRoutes, lastUpdate } from './spotWrites.js';
import { queryMapSpots, parseMapQuery } from '../lib/mapSpots.js';
// Discussion (Agent 3): spot comments live on the spot's new_spot post; see the routes at the end of this file.
import { loadVisiblePost, commentNodes, commentQuery, linkedDiscussions, visibleTablesOf } from '../lib/discussPosts.js';
import { ensureSpotPost } from '../lib/discussSpots.js';
import { postUrl } from '../discuss/contract.js';

export const spotsRouter = Router();
export { AREA };

const lookupLimit = rateLimit({ windowMs: 60 * 1000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false, skip: () => isTest, message: { error: 'Too many lookups. Wait a minute.' } });

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Spots on the map (docs/map-plan.md 2.2). With no query it is every active spot (hidden and removed ones are left
 * out), as before, plus `counts`. Every spot carries isOfficial, isSaved, saveCount and friendsSaved.
 *   ?bbox=west,south,east,north  only spots inside the box (the visible map area)
 *   ?source=all|official|community   (counts ignore it)
 *   ?category=a,b  ?features=a,b  ?open=now|late  ?q=text (name, building, address, labels)
 *   ?lat=&lng=     origin: adds distanceMi, distanceM, walkMin and makes "closest" the default sort
 *   ?radius=       meters around lat/lng (the walk-time circle)
 *   ?sort=closest|rating|reviews|newest|name   ?limit= (default 300, max 500)
 *   ?saved=1       only spots the signed-in viewer saved ("Saved by me"; empty when signed out)
 * → { spots: SpotMapItem[], counts: { all, official, community }, truncated, origin }
 */
spotsRouter.get('/', async (req, res) => {
  const parsed = parseMapQuery(req.query);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  const ids = req.query.saved === '1' || req.query.saved === 'true' ? (req.user ? await savedTargetIds(req.user, 'spot') : []) : null;
  res.json(await queryMapSpots({ ...parsed.value, viewer: req.user, ids }));
});

/** Street address for a pin, so students don't have to type one. Empty when none is found. */
spotsRouter.get('/address', requireAuth, lookupLimit, async (req, res) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return res.status(400).json({ error: 'Send lat and lng.' });
  if (!inArea(lat, lng)) return res.json({ address: '', inArea: false });
  res.json({ address: await reverseGeocode(lat, lng), inArea: true });
});

// Spot form (P-Spot UI): address search with autocomplete. The client waits ~400 ms after the last keystroke; the
// lookup itself follows Nominatim's rules in lib/geocode.js (our User-Agent, 1 request a second, cached). Only
// places inside the Berkeley box come back. → { results: [{ name, address, lat, lng }] }
const searchLimit = rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false, skip: () => isTest, message: { error: 'Too many searches. Wait a minute.' } });
spotsRouter.get('/geocode', requireAuth, searchLimit, async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 120);
  if (q.length < 3) return res.json({ results: [] });
  const results = await searchPlaces(q, AREA);
  res.json({ results: results.filter((r) => inArea(r.lat, r.lng)) });
});

// Posting, editing, deleting and suggesting fixes (Posting Phase B): GET /nearby, POST /, PATCH /:id, DELETE /:id,
// POST /:id/edits. Registered here so /nearby comes before GET /:id.
spotWriteRoutes(spotsRouter);

const isId = (id) => mongoose.isValidObjectId(id);
const milesBetween = (a, b) => {
  const R = 3958.8;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};
const personOf = (u) => (u ? { username: u.username, name: u.displayName || `${u.firstName} ${u.lastName}`.trim(), avatar: { color: u.avatar?.color || 'blue', initials: u.avatar?.initials || '', url: u.avatar?.url || '' } } : null);

/**
 * GET /api/spots/:id: everything the Spot details page shows. Hidden spots are only shown to their poster and admins.
 * `open` is computed from the hours (status, label, closesSoon, openLate, open24h, labels); `updated` is the latest
 * applied community update ({ field, at, by: { username, name, avatar } | null }) for "Updated by @maya 2 days ago".
 */
spotsRouter.get('/:id', async (req, res) => {
  if (!isId(req.params.id)) return res.status(404).json({ error: 'That spot doesn’t exist.' });
  const spot = await Spot.findById(req.params.id);
  const viewer = req.user;
  const isMine = !!(viewer && spot?.createdBy?.equals(viewer._id));
  if (!spot || spot.inactive || spot.status === 'removed' || (spot.status === 'hidden' && !isMine && viewer?.role !== 'admin')) {
    return res.status(404).json({ error: 'That spot doesn’t exist.' });
  }
  const [reviews, saved, updated, friends] = await Promise.all([
    Review.find({ spot: spot._id }).sort({ createdAt: -1 }).limit(50).populate('user', 'username firstName lastName displayName avatar blocked'),
    viewer ? isSavedMap(viewer._id, 'spot', [spot._id]).then((m) => m.get(String(spot._id)) || null) : null,
    lastUpdate(spot._id, viewer, personOf),
    viewer ? friendsSavedMap(viewer, [spot._id]) : new Map(),
  ]);
  const blockedEither = (u) => viewer && u && (viewer.blocked?.some((b) => b.equals(u._id)) || u.blocked?.some((b) => b.equals(viewer._id)));
  const visible = reviews.filter((r) => !blockedEither(r.user));
  const ratingCount = reviews.length;
  const avgRating = ratingCount ? Math.round((reviews.reduce((n, r) => n + r.rating, 0) / ratingCount) * 10) / 10 : null;
  const p = spot.toPublic();
  const poster = !p.isOfficial && spot.createdBy ? await User.findById(spot.createdBy).select('username firstName lastName displayName avatar blocked deactivatedAt').lean() : null;
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  const open = openStatus(spot);
  res.json({
    spot: {
      ...p,
      photo: p.photos[0] || null,
      avgRating,
      ratingCount,
      distanceMi: Number.isFinite(lat) && Number.isFinite(lng) ? Math.round(milesBetween({ lat, lng }, p) * 10) / 10 : null,
      open: { status: open.status, label: open.label, closesSoon: open.closesSoon, openLate: open.openLate, open24h: open.open24h, labels: open.labels },
      saved: !!saved,
      isSaved: !!saved,
      saveCount: spot.saveCount || 0,
      friendsSaved: friends.get(String(spot._id)) || null,
      mySave: saved ? { note: saved.note, collectionIds: saved.collectionIds, savedAt: saved.savedAt } : null, // the viewer's own note ("Your note")
      isMine,
      postedBy: poster && !poster.deactivatedAt && !blockedEither(poster) ? personOf(poster) : null, // "Posted by @username" on community spots
      updated,
      reviews: visible.slice(0, 20).map((r) => ({ id: r._id.toString(), rating: r.rating, text: r.text, at: r.createdAt, user: r.anonymous ? null : personOf(r.user) })),
    },
  });
});

/** "Not interested": hide a spot from this student's Discover feed (DELETE undoes it). */
spotsRouter.post('/:id/hide', requireAuth, async (req, res) => {
  if (!isId(req.params.id) || !(await Spot.exists({ _id: req.params.id }))) return res.status(404).json({ error: 'That spot doesn’t exist.' });
  await HiddenSpot.updateOne({ user: req.user._id, spot: req.params.id }, { $setOnInsert: { user: req.user._id, spot: req.params.id } }, { upsert: true });
  await logEvent(req.user._id, req.params.id, 'hide', { surface: 'discover' });
  res.json({ ok: true, hidden: true });
});

spotsRouter.delete('/:id/hide', requireAuth, async (req, res) => {
  if (!isId(req.params.id)) return res.status(404).json({ error: 'That spot doesn’t exist.' });
  const { deletedCount } = await HiddenSpot.deleteOne({ user: req.user._id, spot: req.params.id });
  if (deletedCount) await logEvent(req.user._id, req.params.id, 'unhide', { surface: 'discover' });
  res.json({ ok: true, hidden: false });
});

// ------------------------------------------------------------------ Discussion (Agent 3, docs/discussion-plan.md 2.5, 2.9)
// A spot and its new_spot Discussion post share one conversation: these are that post's comments (CommentNode trees,
// same query as GET /api/posts/:id/comments). Post or reply with POST /api/posts/:postId/comments. The post is made on
// the fly for spots that don't have one yet. "Discussions" = threads that link the spot.

/** GET /api/spots/:id/comments?sort=&parent=&comment=&cursor= → { comments, nextCursor, count, sort, postId, postUrl } */
spotsRouter.get('/:id/comments', async (req, res) => {
  if (!isId(req.params.id)) return res.status(404).json({ error: 'That spot doesn’t exist.' });
  const spotPost = await ensureSpotPost(req.params.id);
  if (!spotPost) return res.status(404).json({ error: 'That spot doesn’t exist.' });
  const { post, ctx } = await loadVisiblePost(req.user, spotPost._id);
  const out = await commentNodes(post, req.user, { ctx, ...commentQuery(req.query) });
  const home = visibleTablesOf(post, ctx)[0];
  res.json({ ...out, postId: String(post._id), postUrl: postUrl(home.handle, post._id), locked: !!post.lockedAt });
});

/** GET /api/spots/:id/discussions?cursor= → { posts: PostCard[], nextCursor } (threads linking the spot, newest first) */
spotsRouter.get('/:id/discussions', async (req, res) => {
  if (!isId(req.params.id)) return res.status(404).json({ error: 'That spot doesn’t exist.' });
  const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : undefined;
  res.json(await linkedDiscussions(req.params.id, req.user, { cursor }));
});
