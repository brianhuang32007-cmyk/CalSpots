import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import mongoose from 'mongoose';
import { z } from 'zod';
import { requireAuth } from '../middleware/requireAuth.js';
import { isTest } from '../config.js';
import { Event } from '../models/Discover.js';
import { Spot } from '../models/Spot.js';
import { logPostEvents, POST_CLIENT_EVENT_TYPES, POST_EVENT_SURFACES } from '../recommend/posts/events.js';
import { FILTER_KEYS, migrateFilter } from '../../../shared/taxonomy.js';

export const discoverRouter = Router();

// Chips, any category or feature key, and the computed hours states (shared/taxonomy.js). Old names
// (quiet, group, late) from older pages map to silent, talking, open_late.
const FILTERS = FILTER_KEYS;

/** GET /api/discover: one page of the student's Discover feed (spot cards plus blended cards). */
discoverRouter.get('/discover', requireAuth, async (req, res) => {
  const filters = String(req.query.filters || '')
    .split(',')
    .map((f) => migrateFilter(f.trim()))
    .filter((f, i, all) => FILTERS.includes(f) && all.indexOf(f) === i);
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  const location = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
  const limit = Math.min(30, Math.max(1, Number(req.query.limit) || 18));
  const q = String(req.query.q || '').trim().slice(0, 80);
  try {
    // Loaded when first needed, so the rest of the API keeps working while the pipeline changes.
    const { forYou } = await import('../recommend/index.js');
    const body = await forYou({ viewerId: req.user._id, cursor: req.query.cursor ? String(req.query.cursor) : null, filters, q, source: String(req.query.source || 'all'), location, limit, now: new Date() });
    res.json(body);
  } catch (err) {
    if (err.code === 'location_needed') return res.status(400).json({ error: 'Turn on location to see spots near you.', code: 'location_needed' });
    if (err.code === 'bad_cursor') return res.status(400).json({ error: 'That page expired. Refresh Discover.', code: 'bad_cursor' });
    throw err;
  }
});

// What the browser may report. Saves, ratings and hides are logged by the server itself where they
// happen, so copies sent from the page are accepted but ignored (no double counting).
const CLIENT_TYPES = ['impression', 'open', 'dwell'];
const SERVER_TYPES = ['save', 'unsave', 'rate', 'hide', 'unhide'];
const spotEventSchema = z.object({
  type: z.enum([...CLIENT_TYPES, ...SERVER_TYPES]),
  spotId: z.string().refine((v) => mongoose.isValidObjectId(v), 'Unknown spot'),
  ms: z.number().int().min(0).max(6 * 60 * 60 * 1000).optional(),
  surface: z.enum(['discover', 'map', 'details', 'saved', 'search']).optional(),
});
// Discussion (plan 1.9): post cards and the post page report post_impression / post_open / post_dwell with a postId.
// They are logged (and mark the post seen for For You) by recommend/posts/events.js; Discover never reads them.
const postEventSchema = z.object({
  type: z.enum(POST_CLIENT_EVENT_TYPES),
  postId: z.string().refine((v) => mongoose.isValidObjectId(v), 'Unknown post'),
  ms: z.number().int().min(0).max(6 * 60 * 60 * 1000).optional(),
  surface: z.enum(POST_EVENT_SURFACES).optional(),
});
const eventSchema = z.union([spotEventSchema, postEventSchema]);
const eventsBody = z.union([eventSchema, z.object({ events: z.array(eventSchema).min(1).max(50) })]);
const eventLimit = rateLimit({ windowMs: 60 * 1000, limit: 120, standardHeaders: 'draft-8', legacyHeaders: false, skip: () => isTest });

/** POST /api/events: interactions the page saw (impressions, opens, time on a spot's page). */
discoverRouter.post('/events', requireAuth, eventLimit, async (req, res) => {
  // sendBeacon posts text/plain; accept a JSON string body too.
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = null; } }
  const parsed = eventsBody.safeParse(body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Those events don’t look right.' });
  const all = 'events' in parsed.data ? parsed.data.events : [parsed.data];
  const list = all.filter((e) => CLIENT_TYPES.includes(e.type));
  if (list.length) {
    const ids = [...new Set(list.map((e) => e.spotId))];
    const known = new Set((await Spot.find({ _id: { $in: ids } }, { _id: 1 }).lean()).map((s) => s._id.toString()));
    const now = new Date();
    const docs = list.filter((e) => known.has(e.spotId)).map((e) => ({ user: req.user._id, spot: e.spotId, type: e.type, ms: e.ms ?? null, surface: e.surface || '', at: now }));
    if (docs.length) await Event.insertMany(docs, { ordered: false });
  }
  await logPostEvents(req.user._id, all.filter((e) => POST_CLIENT_EVENT_TYPES.includes(e.type))); // Discussion posts
  res.status(204).end();
});
