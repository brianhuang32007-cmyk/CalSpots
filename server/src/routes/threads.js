import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { User } from '../models/User.js';
import { Spot } from '../models/Spot.js';
import { Thread, Comment, Vote, SavedThread, Report, PostMedia, TOPICS, LIMITS } from '../models/Post.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { isTest } from '../config.js';
import { fieldErrors } from '../lib/validation.js';
import { AREA } from './spots.js';
import {
  idStr, isId, isAdmin, bad, notFound, forbidden, unauthorized, cleanText, cleanLine, normalizeClassTag, classTagKeyOf, hotScore, SORTS,
  encodeCursor, cursorFilter, assertUnderCap, blockedSetFor, threadViews, canSeeThread, resolveMentions, actorName, snippet, notifyPerson,
} from '../lib/posts.js';
import { mediaIdFromUrl } from './uploads.js';
import { deleteCommentsOf } from './comments.js';

/*
 * Discussion threads.
 *   POST   /api/threads                 → 201 { thread }
 *   GET    /api/threads?topic=&spotId=&classTag=&q=&author=&saved=1&mine=1&sort=hot|new|top&cursor= → { threads, nextCursor }
 *   GET    /api/threads/tags?q=         → { tags: [{ tag, count }] }
 *   GET    /api/threads/:id             → { thread }
 *   PATCH  /api/threads/:id             → { thread } (author)
 *   DELETE /api/threads/:id             → { ok } (author or admin)
 *   POST / DELETE /api/threads/:id/save → { saved }
 */
export const threadsRouter = Router();

export const CAPS = { threadsPerDay: 20 };
const DAY = 24 * 60 * 60 * 1000;
const PAGE = 20;
const NOT_FOUND = 'This thread isn’t available. It may have been deleted.';

const burst = rateLimit({
  windowMs: 60 * 1000, limit: 6, standardHeaders: 'draft-8', legacyHeaders: false,
  keyGenerator: (req) => `u:${req.user._id}`, skip: () => isTest,
  message: { error: 'You’re posting very fast. Wait a minute and try again.' },
});

const line = (schema) => z.preprocess(cleanLine, schema);
const text = (schema) => z.preprocess(cleanText, schema);
const objectId = z.string().regex(/^[a-f0-9]{24}$/i, 'That isn’t a valid id');
const inArea = (lat, lng) => lat >= AREA.south && lat <= AREA.north && lng >= AREA.west && lng <= AREA.east;

/** A photo from POST /api/uploads: its url (/api/media/<id>) or { id } / { url }. */
const photoRef = z.union([z.string(), z.object({ id: z.string().optional(), url: z.string().optional() }).passthrough()]);

const fields = {
  title: line(z.string({ error: 'Add a title' }).min(3, 'Write a title of at least 3 characters').max(LIMITS.title, `Keep the title under ${LIMITS.title} characters`)),
  body: text(z.string().max(LIMITS.body, `Keep it under ${LIMITS.body.toLocaleString('en-US')} characters`)),
  topic: z.enum(TOPICS, { error: 'Pick a topic' }),
  classTag: line(z.string().max(LIMITS.classTag, `Keep the class under ${LIMITS.classTag} characters`)),
  spotIds: z.array(objectId, { error: 'Pick spots from the list' }).max(LIMITS.spots, `Link up to ${LIMITS.spots} spots`),
  photos: z.array(photoRef).max(LIMITS.photos, `Add up to ${LIMITS.photos} photos`),
  location: z.union([
    z.null(),
    z.object({
      lat: z.number().finite(),
      lng: z.number().finite(),
      label: line(z.string().max(LIMITS.locationLabel, `Keep the place name under ${LIMITS.locationLabel} characters`)).optional().default(''),
    }).strict().refine((l) => inArea(l.lat, l.lng), 'Put the pin somewhere in Berkeley'),
  ]),
};

const createSchema = z.object({
  title: fields.title,
  body: fields.body.optional().default(''),
  topic: fields.topic,
  classTag: fields.classTag.optional().default(''),
  spotIds: fields.spotIds.optional().default([]),
  photos: fields.photos.optional().default([]),
  location: fields.location.optional().default(null),
  anonymous: z.boolean().optional().default(false),
}).strict();

const updateSchema = z.object({
  title: fields.title,
  body: fields.body,
  topic: fields.topic,
  classTag: fields.classTag,
  spotIds: fields.spotIds,
  photos: fields.photos,
  location: fields.location,
}).partial().strict();

const invalid = (error) => bad('Check the highlighted fields.', { fields: fieldErrors(error) });

/** Spot ids → ObjectIds of spots that exist; 400 when any is unknown. */
async function checkSpots(ids) {
  const uniq = [...new Set(ids.map((s) => s.toLowerCase()))];
  if (!uniq.length) return [];
  const found = await Spot.find({ _id: { $in: uniq } }, { _id: 1 }).lean();
  if (found.length !== uniq.length) throw bad('One of those spots couldn’t be found. Pick it again.', { fields: { spotIds: 'One of those spots couldn’t be found' } });
  return uniq.map((id) => found.find((s) => idStr(s) === id)._id);
}

/** Uploaded photos → [{ url, width, height }]; each must be the poster's own thread upload. */
async function checkPhotos(refs, owner, keep = []) {
  const keepByUrl = new Map(keep.map((p) => [p.url, p]));
  const out = [];
  for (const ref of refs) {
    const url = typeof ref === 'string' ? ref : ref.url || (ref.id ? `/api/media/${ref.id}` : '');
    if (keepByUrl.has(url)) { out.push(keepByUrl.get(url)); continue; } // already on the thread (editing)
    const id = mediaIdFromUrl(url) || (typeof ref === 'object' && isId(ref.id) ? ref.id : null);
    const media = id ? await PostMedia.findOne({ _id: id, owner: owner._id, kind: 'thread' }, { width: 1, height: 1 }).lean() : null;
    if (!media) throw bad('One of those photos couldn’t be found. Add it again.', { fields: { photos: 'One of those photos couldn’t be found' } });
    out.push({ url: `/api/media/${idStr(media)}`, width: media.width, height: media.height });
  }
  return out;
}

async function loadThread(req) {
  if (!isId(req.params.id)) throw notFound(NOT_FOUND);
  const thread = await Thread.findById(req.params.id);
  if (!thread || !canSeeThread(req.user, thread, await blockedSetFor(req.user))) throw notFound(NOT_FOUND);
  return thread;
}

const isAuthor = (req, thread) => !!req.user && thread.author.equals(req.user._id);

async function notifyThreadMentions(thread, author, users) {
  const who = actorName(author, thread.isAnonymous);
  await Promise.all(users.map((u) => notifyPerson(u, author, 'mentioned', {
    title: `${who} mentioned you in a thread`,
    body: `“${snippet(thread.title, 80)}”`,
    link: `/discussion/${idStr(thread)}`,
  })));
}

// ------------------------------------------------------------------ create

threadsRouter.post('/', requireAuth, burst, async (req, res) => {
  const parsed = createSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw invalid(parsed.error);
  const d = parsed.data;
  await assertUnderCap(Thread, { author: req.user._id }, CAPS.threadsPerDay, DAY, 'You’ve started a lot of threads today. Try again tomorrow.');
  const [spots, photos] = await Promise.all([checkSpots(d.spotIds), checkPhotos(d.photos, req.user)]);
  const now = new Date();
  const thread = await Thread.create({
    title: d.title,
    body: d.body,
    topic: d.topic,
    ...normalizeClassTag(d.classTag),
    spots,
    photos,
    location: d.location,
    author: req.user._id,
    isAnonymous: d.anonymous,
    hotScore: hotScore(0, now),
    createdAt: now,
  });
  await notifyThreadMentions(thread, req.user, await resolveMentions(req.user, `${d.title}\n${d.body}`));
  const [view] = await threadViews(req.user, [thread.toObject()]);
  res.status(201).json({ thread: view });
});

// ------------------------------------------------------------------ list, tags, detail

threadsRouter.get('/', async (req, res) => {
  const q = req.query;
  const viewer = req.user;
  const sortKey = SORTS[q.sort] ? q.sort : 'hot';
  const field = SORTS[sortKey];
  const filter = { status: 'active', type: { $ne: 'new_spot' } }; // new_spot posts belong to Discussion's feeds, not this list
  const and = [];
  if (typeof q.topic === 'string' && q.topic) {
    if (!TOPICS.includes(q.topic)) throw bad('Unknown topic.');
    filter.topic = q.topic;
  }
  if (typeof q.spotId === 'string' && q.spotId) {
    if (!isId(q.spotId)) return res.json({ threads: [], nextCursor: null });
    filter.spots = q.spotId;
  }
  if (typeof q.classTag === 'string' && q.classTag) filter.classTagKey = classTagKeyOf(q.classTag);
  if (typeof q.q === 'string' && q.q.trim()) {
    const re = new RegExp(cleanLine(q.q).slice(0, 80).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    and.push({ $or: [{ title: re }, { body: re }, { classTag: re }] });
  }
  if (typeof q.author === 'string' && q.author) {
    // A profile's threads: never the anonymous ones.
    const owner = await User.findOne({ usernameLower: q.author.trim().toLowerCase().replace(/^@/, ''), deactivatedAt: null }, { _id: 1 }).lean();
    if (!owner) return res.json({ threads: [], nextCursor: null });
    filter.author = owner._id;
    filter.isAnonymous = false;
  }
  if (q.mine === '1') {
    if (!viewer) throw unauthorized();
    filter.author = viewer._id;
    filter.status = { $in: ['active', 'hidden'] };
  }
  if (q.saved === '1') {
    if (!viewer) throw unauthorized();
    const rows = await SavedThread.find({ user: viewer._id }, { thread: 1 }).sort({ createdAt: -1 }).limit(500).lean();
    and.push({ _id: { $in: rows.map((r) => r.thread) } });
  }
  const blocked = await blockedSetFor(viewer);
  if (blocked.size && !filter.author) filter.author = { $nin: [...blocked] };
  if (q.cursor) {
    const after = cursorFilter(q.cursor, field);
    if (!after) throw bad('That page link is out of date. Reload the list.');
    and.push(after);
  }
  if (and.length) filter.$and = and;
  const rows = await Thread.find(filter).sort({ [field]: -1, _id: -1 }).limit(PAGE + 1).lean();
  const page = rows.slice(0, PAGE);
  res.json({
    threads: await threadViews(viewer, page),
    nextCursor: rows.length > PAGE ? encodeCursor(page[page.length - 1], field) : null,
  });
});

/** Class tags for autocomplete: the most used tags whose key starts with what was typed. */
threadsRouter.get('/tags', async (req, res) => {
  const key = classTagKeyOf(req.query.q).slice(0, LIMITS.classTag);
  const match = { status: 'active', classTagKey: key ? { $regex: `^${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}` } : { $ne: '' } };
  const rows = await Thread.aggregate([
    { $match: match },
    { $group: { _id: { key: '$classTagKey', tag: '$classTag' }, n: { $sum: 1 } } },
    { $sort: { n: -1 } },
    { $group: { _id: '$_id.key', tag: { $first: '$_id.tag' }, count: { $sum: '$n' } } },
    { $sort: { count: -1, tag: 1 } },
    { $limit: 10 },
  ]);
  res.json({ tags: rows.map((r) => ({ tag: r.tag, count: r.count })) });
});

threadsRouter.get('/:id', async (req, res) => {
  const thread = await loadThread(req);
  const [view] = await threadViews(req.user, [thread.toObject()]);
  res.json({ thread: view });
});

// ------------------------------------------------------------------ edit, delete

threadsRouter.patch('/:id', requireAuth, async (req, res) => {
  const thread = await loadThread(req);
  if (!isAuthor(req, thread)) throw forbidden('Only the person who posted this thread can edit it.');
  if (thread.status === 'removed') throw forbidden('This thread was removed by a moderator.');
  const parsed = updateSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw invalid(parsed.error);
  const d = parsed.data;
  const before = `${thread.title}\n${thread.body}`;
  if (d.title !== undefined) thread.title = d.title;
  if (d.body !== undefined) thread.body = d.body;
  if (d.topic !== undefined) thread.topic = d.topic;
  if (d.classTag !== undefined) Object.assign(thread, normalizeClassTag(d.classTag));
  if (d.spotIds !== undefined) thread.spots = await checkSpots(d.spotIds);
  if (d.photos !== undefined) thread.photos = await checkPhotos(d.photos, req.user, thread.photos.map((p) => p.toObject?.() ?? p));
  if (d.location !== undefined) thread.location = d.location;
  if (Object.keys(d).length) thread.editedAt = new Date();
  await thread.save();
  // Only people newly mentioned by the edit hear about it.
  const already = new Set((await resolveMentions(req.user, before)).map(idStr));
  await notifyThreadMentions(thread, req.user, (await resolveMentions(req.user, `${thread.title}\n${thread.body}`)).filter((u) => !already.has(idStr(u))));
  const [view] = await threadViews(req.user, [thread.toObject()]);
  res.json({ thread: view });
});

/** Removes a thread with everything attached to it (comments, votes, saves, its photos). Reports are resolved. */
export async function deleteThreadCascade(thread, by) {
  const comments = await Comment.find({ parentType: 'thread', parentId: thread._id }, { _id: 1, photo: 1 }).lean();
  const commentIds = comments.map((c) => c._id);
  const mediaIds = [...thread.photos, ...comments.map((c) => c.photo).filter(Boolean)].map((p) => mediaIdFromUrl(p.url)).filter(Boolean);
  await Promise.all([
    Comment.deleteMany({ _id: { $in: commentIds } }),
    Vote.deleteMany({ $or: [{ targetType: 'thread', targetId: thread._id }, { targetType: 'comment', targetId: { $in: commentIds } }] }),
    SavedThread.deleteMany({ thread: thread._id }),
    Report.updateMany(
      { status: 'open', $or: [{ targetType: 'thread', targetId: thread._id }, { targetType: 'comment', targetId: { $in: commentIds } }] },
      { $set: { status: 'resolved', action: 'remove', resolvedBy: by?._id || null, resolvedAt: new Date() } }
    ),
    mediaIds.length ? PostMedia.deleteMany({ _id: { $in: mediaIds } }) : null,
  ]);
  await Thread.deleteOne({ _id: thread._id });
}

threadsRouter.delete('/:id', requireAuth, async (req, res) => {
  const thread = await loadThread(req);
  if (!isAuthor(req, thread) && !isAdmin(req.user)) throw forbidden('Only the person who posted this thread can delete it.');
  await deleteThreadCascade(thread, req.user);
  res.json({ ok: true });
});

// ------------------------------------------------------------------ save

threadsRouter.post('/:id/save', requireAuth, async (req, res) => {
  const thread = await loadThread(req);
  await SavedThread.updateOne({ user: req.user._id, thread: thread._id }, { $setOnInsert: { user: req.user._id, thread: thread._id } }, { upsert: true });
  res.json({ saved: true });
});

threadsRouter.delete('/:id/save', requireAuth, async (req, res) => {
  if (!isId(req.params.id)) throw notFound(NOT_FOUND);
  await SavedThread.deleteOne({ user: req.user._id, thread: req.params.id });
  res.json({ saved: false });
});

/**
 * For account deletion (routes/me.js deleteAccount). Always: saved threads, open reports and unused uploads go.
 * keepContent false: the user's threads (with their comments) and comments are deleted as well.
 * keepContent true: threads and comments stay and show "Deleted user" (anonymous ones stay anonymous).
 */
export async function deletePostsOf(userId, { keepContent = false } = {}) {
  await Promise.all([SavedThread.deleteMany({ user: userId }), Report.deleteMany({ reporter: userId, status: 'open' })]);
  if (keepContent) return;
  const threads = await Thread.find({ author: userId }, { photos: 1 });
  for (const thread of threads) await deleteThreadCascade(thread, null);
  await deleteCommentsOf(userId);
  await PostMedia.deleteMany({ owner: userId });
}
