import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { User } from '../models/User.js';
import { Thread, Report, PostMedia, TOPICS, LIMITS } from '../models/Post.js';
import { Save } from '../models/Save.js';
import { saveTarget, unsaveTarget } from '../lib/saves.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { isTest } from '../config.js';
import {
  isId, bad, notFound, unauthorized, cleanLine, classTagKeyOf, SORTS, encodeCursor, cursorFilter, blockedSetFor, threadViews,
} from '../lib/posts.js';
import { hiddenTableIds } from '../lib/tables.js';
import { loadVisiblePost, postCards, notBlockedFilter } from '../lib/discussPosts.js';
import { createPost, editPost, deletePost, deleteThreadCascade, deleteCommentsOf, crosspostCounts } from '../lib/discussWrites.js';
import { postFields, invalid } from './posts.js';

/*
 * The posting feature's thread routes, kept as a thin alias of Discussion's posts (/api/posts) so its clients
 * keep working. Writes go through lib/discussWrites.js (Tables, labels, bans, edit history, counters,
 * notifications); answers keep the posting feature's ThreadView (lib/posts.js threadViews).
 *   POST   /api/threads { …thread form, tables?, label? } → 201 { thread, post }   (post: Discussion PostCard)
 *          No tables → t/general. topic stays required here; label (a Table label key) wins when given.
 *   GET    /api/threads?topic=&spotId=&classTag=&q=&author=&saved=1&mine=1&sort=hot|new|top&cursor= → { threads, nextCursor }
 *          (thread posts only; private-Table posts only for members; blocked authors' named posts left out)
 *   GET    /api/threads/tags?q=         → { tags: [{ tag, count }] }
 *   GET    /api/threads/:id             → { thread }
 *   PATCH  /api/threads/:id             → { thread } (author)
 *   DELETE /api/threads/:id             → { ok } (author or admin; removes it with its comments)
 *   POST / DELETE /api/threads/:id/save → { saved }
 */
export const threadsRouter = Router();

export const CAPS = { threadsPerDay: 20 };
const PAGE = 20;
const NOT_FOUND = 'This thread isn’t available. It may have been deleted.';

const burst = rateLimit({
  windowMs: 60 * 1000, limit: 6, standardHeaders: 'draft-8', legacyHeaders: false,
  keyGenerator: (req) => `u:${req.user._id}`, skip: () => isTest,
  message: { error: 'You’re posting very fast. Wait a minute and try again.' },
});

const createSchema = z.object({
  title: postFields.title,
  body: postFields.body.optional().default(''),
  topic: postFields.topic,
  label: postFields.label.optional(),
  tables: postFields.tables.optional().default([]),
  classTag: postFields.classTag.optional().default(''),
  spotIds: postFields.spotIds.optional().default([]),
  photos: postFields.photos.optional().default([]),
  location: postFields.location.optional().default(null),
  anonymous: z.boolean().optional().default(false),
}).strict();

const updateSchema = z.object({
  title: postFields.title,
  body: postFields.body,
  topic: postFields.topic,
  classTag: postFields.classTag,
  spotIds: postFields.spotIds,
  photos: postFields.photos,
  location: postFields.location,
}).partial().strict();

/** The thread if the viewer may see it (same rules as /api/posts, legacy 404 text). */
async function loadThread(req) {
  if (!isId(req.params.id)) throw notFound(NOT_FOUND);
  try {
    return (await loadVisiblePost(req.user, req.params.id)).post;
  } catch (err) {
    if (err.status === 404) throw notFound(NOT_FOUND);
    throw err;
  }
}

const viewOf = async (req, post) => (await threadViews(req.user, [post]))[0];

// ------------------------------------------------------------------ create

threadsRouter.post('/', requireAuth, burst, async (req, res) => {
  const parsed = createSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw invalid(parsed.error);
  const post = await createPost(req.user, parsed.data);
  const [card] = await postCards([post], req.user);
  res.status(201).json({ thread: await viewOf(req, post), post: card || null });
});

// ------------------------------------------------------------------ list, tags, detail

threadsRouter.get('/', async (req, res) => {
  const q = req.query;
  const viewer = req.user;
  const sortKey = SORTS[q.sort] ? q.sort : 'hot';
  const field = SORTS[sortKey];
  const filter = { status: 'active', type: 'thread' }; // new_spot posts and crossposts belong to Discussion's feeds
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
    const rows = await Save.find({ user: viewer._id, targetType: 'post' }, { target: 1 }).sort({ createdAt: -1 }).limit(500).lean();
    and.push({ _id: { $in: rows.map((r) => r.target) } });
  }
  const [blocked, hidden] = await Promise.all([blockedSetFor(viewer), hiddenTableIds(viewer)]);
  if (hidden.length) filter.tables = { $nin: hidden };
  if (blocked.size && q.mine !== '1') and.push(notBlockedFilter(blocked));
  if (q.cursor) {
    const after = cursorFilter(q.cursor, field);
    if (!after) throw bad('That page link is out of date. Reload the list.');
    and.push(after);
  }
  if (and.length) filter.$and = and;
  const rows = await Thread.find(filter, { editHistory: 0 }).sort({ [field]: -1, _id: -1 }).limit(PAGE + 1).lean();
  const page = rows.slice(0, PAGE);
  res.json({
    threads: await threadViews(viewer, page),
    nextCursor: rows.length > PAGE ? encodeCursor(page[page.length - 1], field) : null,
  });
});

/** Class tags for autocomplete: the most used tags whose key starts with what was typed. */
threadsRouter.get('/tags', async (req, res) => {
  const key = classTagKeyOf(req.query.q).slice(0, LIMITS.classTag);
  const hidden = await hiddenTableIds(req.user);
  const match = { status: 'active', classTagKey: key ? { $regex: `^${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}` } : { $ne: '' } };
  if (hidden.length) match.tables = { $nin: hidden };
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
  res.json({ thread: await viewOf(req, await loadThread(req)) });
});

// ------------------------------------------------------------------ edit, delete

threadsRouter.patch('/:id', requireAuth, async (req, res) => {
  await loadThread(req);
  const parsed = updateSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw invalid(parsed.error);
  const post = await editPost(req.user, req.params.id, parsed.data);
  res.json({ thread: await viewOf(req, post) });
});

threadsRouter.delete('/:id', requireAuth, async (req, res) => {
  await loadThread(req);
  await deletePost(req.user, req.params.id, { hard: true });
  res.json({ ok: true });
});

// ------------------------------------------------------------------ save (aliases of /api/saves, lib/saves.js)

threadsRouter.post('/:id/save', requireAuth, async (req, res) => {
  const thread = await loadThread(req);
  await saveTarget(req.user, 'post', thread._id, { skipCheck: true });
  res.json({ saved: true, isSaved: true });
});

threadsRouter.delete('/:id/save', requireAuth, async (req, res) => {
  if (!isId(req.params.id)) throw notFound(NOT_FOUND);
  await unsaveTarget(req.user, 'post', req.params.id);
  res.json({ saved: false, isSaved: false });
});

export { deleteThreadCascade };

/**
 * For account deletion (routes/me.js deleteAccount). Always: open reports and unused uploads go (saves and
 * collections: lib/saves.js deleteSavesOf, called by deleteAccount; others' saves of these posts stay as placeholders).
 * keepContent false: the user's posts (with their comments) and comments are deleted as well (new_spot posts stay
 * with their spot and show "Deleted user").
 * keepContent true: posts and comments stay and show "Deleted user" (anonymous ones stay anonymous).
 */
export async function deletePostsOf(userId, { keepContent = false } = {}) {
  await Report.deleteMany({ reporter: userId, status: 'open' });
  if (keepContent) return;
  const threads = await Thread.find({ author: userId, type: { $ne: 'new_spot' } }, { photos: 1, tables: 1, status: 1, crosspostOf: 1 }).lean();
  for (const thread of threads) {
    // E2E fix (flow 5): crossposts into private Tables were never counted (lib/discussWrites.js crosspostCounts).
    if (thread.crosspostOf && (await crosspostCounts(thread.tables))) await Thread.updateOne({ _id: thread.crosspostOf, crosspostCount: { $gt: 0 } }, { $inc: { crosspostCount: -1 } });
    await deleteThreadCascade(thread, null);
  }
  await deleteCommentsOf(userId);
  await PostMedia.deleteMany({ owner: userId });
}
