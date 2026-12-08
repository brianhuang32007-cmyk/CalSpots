import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { Thread, Comment, TOPICS, LIMITS } from '../models/Post.js';
import { saveTarget, unsaveTarget } from '../lib/saves.js';
import { ANSWERABLE_LABELS, LABEL_KEY_RE } from '../models/Table.js';
import { PostHide, PostFollow } from '../models/Social.js';
import { Event } from '../models/Discover.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { isTest } from '../config.js';
import { fieldErrors } from '../lib/validation.js';
import { SHARE_CHANNELS } from '../discuss/contract.js';
import { bad, forbidden, cleanText, cleanLine, actorName, snippet, notifyPerson } from '../lib/posts.js';
import {
  idStr, loadVisiblePost, postDetail, commentNodes, commentNodeOf, logPostEvent, commentNotFound, isMineFor,
  visibleTablesOf, commentUrl, userCanSeePost, commentQuery,
} from '../lib/discussPosts.js';
import {
  createPost, editPost, deletePost, createCrosspost, createComment, loadOwnComment, editComment, deleteComment,
} from '../lib/discussWrites.js';
import { AREA } from './spots.js';

/*
 * Discussion posts (docs/discussion-plan.md 2.4, 2.5). Shapes: PostDetail / CommentNode in discuss/contract.js.
 *   POST   /api/posts { tables[], label, title, body, classTag, spots[], photos[], location, anonymous } → 201 { post }
 *   GET    /api/posts/:id?comment=&sort=          → { post, permalink? }  (permalink: the comments response for ?comment=)
 *   PATCH  /api/posts/:id { title, body, label, classTag, spots, photos, location } → { post }   (author)
 *   DELETE /api/posts/:id                          → { ok, deleted: 'soft' | 'removed' }         (author, site admin)
 *   POST   /api/posts/:id/crosspost { table, title } → 201 { post }
 *   POST   /api/posts/:id/best-answer { commentId | null } → { post }   (author; labels questions / looking)
 *   POST | DELETE /api/posts/:id/hide | follow | save → { hidden } | { following } | { saved }
 *   POST   /api/posts/:id/share { channel: chat | link | native } → { shareCount, counted }
 *   GET    /api/posts/:id/comments?sort=best|top|new|old|controversial&parent=&comment=&cursor=&offset=
 *          → { comments: CommentNode[], nextCursor, count, sort, parent?, focus?, contextFrom?, hasMoreContext? }
 *   POST   /api/posts/:id/comments { parent, text, photo, spot, anonymous } → 201 { comment }
 *   PATCH  /api/posts/:id/comments/:commentId { text, photo, spot } → { comment }   (also PATCH /api/comments/:id)
 *   DELETE /api/posts/:id/comments/:commentId → { ok, deleted: 'soft' | 'removed' } (also DELETE /api/comments/:id)
 * Votes: POST /api/votes { targetType: 'post' | 'thread' | 'comment', targetId, value }. Reports: /api/reports.
 */
export const postsRouter = Router();

const limiter = (limit, message) => rateLimit({
  windowMs: 60 * 1000, limit, standardHeaders: 'draft-8', legacyHeaders: false,
  keyGenerator: (req) => `u:${req.user._id}`, skip: () => isTest, message: { error: message },
});
const postBurst = limiter(6, 'You’re posting very fast. Wait a minute and try again.');
const commentBurst = limiter(20, 'You’re commenting very fast. Wait a minute and try again.');
const actionBurst = limiter(60, 'Slow down a little. Wait a minute and try again.');

// ------------------------------------------------------------------ validation

const line = (schema) => z.preprocess(cleanLine, schema);
const text = (schema) => z.preprocess(cleanText, schema);
export const objectId = z.string().regex(/^[a-f0-9]{24}$/i, 'That isn’t a valid id');
const inArea = (lat, lng) => lat >= AREA.south && lat <= AREA.north && lng >= AREA.west && lng <= AREA.east;
const photoRef = z.union([z.string(), z.object({ id: z.string().optional(), url: z.string().optional() }).passthrough()]);
const tableRefField = z.string().trim().min(1).max(40);

export const postFields = {
  title: line(z.string({ error: 'Add a title' }).min(3, 'Write a title of at least 3 characters').max(LIMITS.title, `Keep the title under ${LIMITS.title} characters`)),
  body: text(z.string().max(LIMITS.body, `Keep it under ${LIMITS.body.toLocaleString('en-US')} characters`)),
  label: z.string().regex(LABEL_KEY_RE, 'Pick a label'),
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
  tables: z.array(tableRefField, { error: 'Pick a Table' }).max(3, 'Post to up to 3 Tables'),
};

const createSchema = z.object({
  tables: postFields.tables.optional().default([]),
  table: tableRefField.optional(), // one Table, same as tables: [table]
  label: postFields.label.optional(),
  topic: postFields.topic.optional(),
  title: postFields.title,
  body: postFields.body.optional().default(''),
  classTag: postFields.classTag.optional().default(''),
  spots: postFields.spotIds.optional(),
  spotIds: postFields.spotIds.optional(),
  photos: postFields.photos.optional().default([]),
  location: postFields.location.optional().default(null),
  anonymous: z.boolean().optional().default(false),
}).strict();

const updateSchema = z.object({
  title: postFields.title,
  body: postFields.body,
  label: postFields.label,
  topic: postFields.topic,
  classTag: postFields.classTag,
  spots: postFields.spotIds,
  spotIds: postFields.spotIds,
  photos: postFields.photos,
  location: postFields.location,
}).partial().strict();

const commentText = z.preprocess(cleanText, z.string().max(LIMITS.comment, `Keep comments under ${LIMITS.comment.toLocaleString('en-US')} characters`));
const commentPhoto = z.union([z.null(), z.string(), z.object({ id: z.string().optional(), url: z.string().optional() }).passthrough()]);
const commentCreateSchema = z.object({
  parent: z.union([objectId, z.null()]).optional().default(null),
  text: commentText.optional().default(''),
  photo: commentPhoto.optional().default(null),
  spot: z.union([objectId, z.null()]).optional().default(null),
  anonymous: z.boolean().optional(),
}).strict();
const commentUpdateSchema = z.object({ text: commentText, photo: commentPhoto, spot: z.union([objectId, z.null()]) }).partial().strict();

export const invalid = (error) => bad('Check the highlighted fields.', { fields: fieldErrors(error) });
const parse = (schema, body) => {
  const r = schema.safeParse(body ?? {});
  if (!r.success) throw invalid(r.error);
  return r.data;
};

const detailOf = async (req, post) => postDetail(post, req.user, { viewTable: req.query.table && /^[a-f0-9]{24}$/i.test(String(req.query.table)) ? req.query.table : undefined });
const reload = async (req, id) => (await loadVisiblePost(req.user, id)).post;

// ------------------------------------------------------------------ posts

postsRouter.post('/', requireAuth, postBurst, async (req, res) => {
  const d = parse(createSchema, req.body);
  const post = await createPost(req.user, {
    ...d, tables: d.table ? [d.table, ...d.tables] : d.tables, spotIds: d.spots ?? d.spotIds ?? [],
  });
  res.status(201).json({ post: await detailOf(req, post) });
});

postsRouter.get('/:id', async (req, res) => {
  const { post, ctx } = await loadVisiblePost(req.user, req.params.id);
  const out = { post: await postDetail(post, req.user, { ctx }) };
  if (typeof req.query.comment === 'string' && req.query.comment) {
    out.permalink = await commentNodes(post, req.user, { ctx, comment: req.query.comment, sort: req.query.sort });
  }
  res.json(out);
});

postsRouter.patch('/:id', requireAuth, async (req, res) => {
  await loadVisiblePost(req.user, req.params.id);
  const d = parse(updateSchema, req.body);
  const { spots, spotIds, ...rest } = d;
  await editPost(req.user, req.params.id, { ...rest, spotIds: spots ?? spotIds });
  res.json({ post: await detailOf(req, await reload(req, req.params.id)) });
});

postsRouter.delete('/:id', requireAuth, async (req, res) => {
  await loadVisiblePost(req.user, req.params.id);
  const deleted = await deletePost(req.user, req.params.id);
  res.json({ ok: true, deleted });
});

postsRouter.post('/:id/crosspost', requireAuth, postBurst, async (req, res) => {
  const d = parse(z.object({
    table: tableRefField,
    title: line(z.string().max(LIMITS.title, `Keep the title under ${LIMITS.title} characters`)).optional().default(''),
  }).strict(), req.body);
  if (d.title && d.title.length < 3) throw bad('Check the highlighted fields.', { fields: { title: 'Write a title of at least 3 characters' } });
  const post = await createCrosspost(req.user, req.params.id, d);
  res.status(201).json({ post: await detailOf(req, post) });
});

postsRouter.post('/:id/best-answer', requireAuth, async (req, res) => {
  const { commentId } = parse(z.object({ commentId: z.union([objectId, z.null()]) }).strict(), req.body);
  const { post, ctx } = await loadVisiblePost(req.user, req.params.id);
  if (!isMineFor(post, ctx)) throw forbidden('Only the person who asked can pick the best answer.');
  if (post.type !== 'thread' || !ANSWERABLE_LABELS.includes(post.label)) {
    throw bad('Only Questions and Looking for a spot posts can have a best answer.', { code: 'not_answerable' });
  }
  if (post.status !== 'active') throw forbidden('This post is closed while moderators review it.');
  let comment = null;
  if (commentId) {
    comment = await Comment.findOne({ _id: commentId, post: post._id }).lean();
    if (!comment || comment.status !== 'active') throw commentNotFound();
    if (!comment.isAnonymous && ctx.blocked.has(idStr(comment.author))) throw commentNotFound();
  }
  await Thread.updateOne({ _id: post._id }, { $set: { bestAnswer: comment?._id || null } });
  if (comment && idStr(comment.author) !== idStr(req.user) && idStr(post.bestAnswer) !== idStr(comment)) {
    const handle = visibleTablesOf(post, ctx)[0]?.handle || 'general';
    if (await userCanSeePost(comment.author, post)) {
      await notifyPerson(comment.author, req.user, 'best_answer', {
        title: `${actorName(req.user, post.isAnonymous)} picked your comment as the best answer`,
        body: `“${snippet(post.title, 80)}”`,
        link: commentUrl(handle, post._id, comment._id),
      });
    }
  }
  res.json({ post: await detailOf(req, await reload(req, req.params.id)) });
});

// ------------------------------------------------------------------ hide, follow, save, share

/** POST sets, DELETE clears a per-user marker on a post the viewer can see. */
function toggle(path, key, Model, { field = 'post', event } = {}) {
  postsRouter.post(`/:id/${path}`, requireAuth, actionBurst, async (req, res) => {
    const { post } = await loadVisiblePost(req.user, req.params.id);
    const doc = { user: req.user._id, [field]: post._id };
    const r = await Model.updateOne(doc, { $setOnInsert: doc }, { upsert: true });
    if (event && r.upsertedCount) await logPostEvent(req.user._id, post, event, { value: 1, surface: String(req.query.surface || '').slice(0, 20) });
    res.json({ [key]: true });
  });
  postsRouter.delete(`/:id/${path}`, requireAuth, actionBurst, async (req, res) => {
    if (!/^[a-f0-9]{24}$/i.test(req.params.id)) return res.json({ [key]: false });
    const r = await Model.deleteOne({ user: req.user._id, [field]: req.params.id });
    if (event === 'post_save' && r.deletedCount) {
      const post = await Thread.findById(req.params.id, { tables: 1 }).lean();
      if (post) await logPostEvent(req.user._id, post, event, { value: 0 });
    }
    res.json({ [key]: false });
  });
}
toggle('hide', 'hidden', PostHide, { event: 'post_hide' });
toggle('follow', 'following', PostFollow);
// Save: aliases of POST /api/saves and DELETE /api/saves/post/:id (lib/saves.js writes and logs post_save).
postsRouter.post('/:id/save', requireAuth, actionBurst, async (req, res) => {
  const { post } = await loadVisiblePost(req.user, req.params.id);
  await saveTarget(req.user, 'post', post._id, { skipCheck: true, surface: String(req.query.surface || '') });
  res.json({ saved: true, isSaved: true });
});
postsRouter.delete('/:id/save', requireAuth, actionBurst, async (req, res) => {
  await unsaveTarget(req.user, 'post', req.params.id);
  res.json({ saved: false, isSaved: false });
});

/** The same person sharing the same post on the same channel counts once per 10 minutes. */
const SHARE_DEDUPE_MS = 10 * 60 * 1000;

postsRouter.post('/:id/share', requireAuth, actionBurst, async (req, res) => {
  const { channel } = parse(z.object({ channel: z.enum(SHARE_CHANNELS, { error: 'Say how it was shared' }) }).strict(), req.body);
  const { post } = await loadVisiblePost(req.user, req.params.id);
  if (post.status !== 'active') throw bad('This post can’t be shared right now.', { code: 'closed' });
  const recent = await Event.exists({ user: req.user._id, post: post._id, type: 'post_share', surface: channel, at: { $gt: new Date(Date.now() - SHARE_DEDUPE_MS) } });
  let shareCount = post.shareCount || 0;
  if (!recent) {
    const updated = await Thread.findOneAndUpdate({ _id: post._id }, { $inc: { shareCount: 1 } }, { new: true, projection: { shareCount: 1 } }).lean();
    shareCount = updated?.shareCount ?? shareCount + 1;
    await logPostEvent(req.user._id, post, 'post_share', { surface: channel });
  }
  res.json({ shareCount, counted: !recent });
});

// ------------------------------------------------------------------ comments

postsRouter.get('/:id/comments', async (req, res) => {
  const { post, ctx } = await loadVisiblePost(req.user, req.params.id);
  res.json(await commentNodes(post, req.user, { ctx, ...commentQuery(req.query) }));
});

postsRouter.post('/:id/comments', requireAuth, commentBurst, async (req, res) => {
  const d = parse(commentCreateSchema, req.body);
  const { post, ctx } = await loadVisiblePost(req.user, req.params.id);
  const comment = await createComment(req.user, post, d, { ctx });
  res.status(201).json({ comment: await commentNodeOf(comment, await reload(req, req.params.id), req.user) });
});

/** Edit a comment; answers with its CommentNode. Shared with PATCH /api/comments/:id. */
export async function patchComment(req, { postId } = {}) {
  const comment = await loadOwnComment(req.user, req.params.commentId || req.params.id);
  if (postId && idStr(comment.post || comment.parentId) !== String(postId)) throw commentNotFound();
  const d = parse(commentUpdateSchema, req.body);
  return editComment(req.user, comment, d);
}

postsRouter.patch('/:id/comments/:commentId', requireAuth, async (req, res) => {
  const { comment, post } = await patchComment(req, { postId: req.params.id });
  res.json({ comment: await commentNodeOf(comment, post, req.user) });
});

postsRouter.delete('/:id/comments/:commentId', requireAuth, async (req, res) => {
  const comment = await loadOwnComment(req.user, req.params.commentId, { allowAdmin: true });
  if (idStr(comment.post || comment.parentId) !== req.params.id) throw commentNotFound();
  res.json({ ok: true, deleted: await deleteComment(req.user, comment) });
});
