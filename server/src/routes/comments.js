import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { Spot } from '../models/Spot.js';
import { Thread, Comment, Vote, Report, PostMedia, LIMITS } from '../models/Post.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { isTest } from '../config.js';
import { fieldErrors } from '../lib/validation.js';
import {
  idStr, isId, isAdmin, bad, notFound, forbidden, cleanText, assertUnderCap, blockedSetFor, canSeeThread, commentTree,
  resolveMentions, actorName, snippet, notifyPerson,
} from '../lib/posts.js';
import { mediaIdFromUrl } from './uploads.js';

/*
 * Comments on threads and on spots.
 *   POST   /api/comments { parentType, parentId, replyTo, text, photo, spotId, anonymous } → 201 { comment }
 *   GET    /api/comments?parentType=&parentId=&sort=top|new|old&root= → { comments: CommentView[], count }
 *   PATCH  /api/comments/:id { text, photo, spotId } → { comment } (author)
 *   DELETE /api/comments/:id → { ok, deleted: 'soft' | 'removed' } (author or admin)
 */
export const commentsRouter = Router();

export const CAPS = { commentsPerDay: 100 };
const DAY = 24 * 60 * 60 * 1000;
const PARENT_GONE = 'This discussion isn’t available. It may have been deleted.';
const COMMENT_GONE = 'That comment isn’t available. It may have been deleted.';

const burst = rateLimit({
  windowMs: 60 * 1000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false,
  keyGenerator: (req) => `u:${req.user._id}`, skip: () => isTest,
  message: { error: 'You’re commenting very fast. Wait a minute and try again.' },
});

const objectId = z.string().regex(/^[a-f0-9]{24}$/i, 'That isn’t a valid id');
const text = z.preprocess(cleanText, z.string().max(LIMITS.comment, `Keep comments under ${LIMITS.comment.toLocaleString('en-US')} characters`));
const photoRef = z.union([z.null(), z.string(), z.object({ id: z.string().optional(), url: z.string().optional() }).passthrough()]);

const createSchema = z.object({
  parentType: z.enum(['thread', 'spot'], { error: 'Say what you’re commenting on' }),
  parentId: objectId,
  replyTo: z.union([objectId, z.null()]).optional().default(null),
  text: text.optional().default(''),
  photo: photoRef.optional().default(null),
  spotId: z.union([objectId, z.null()]).optional().default(null),
  anonymous: z.boolean().optional(),
}).strict();

const updateSchema = z.object({ text, photo: photoRef, spotId: z.union([objectId, z.null()]) }).partial().strict();

const invalid = (error) => bad('Check the highlighted fields.', { fields: fieldErrors(error) });

/** The thread or spot being commented on, if the viewer may see it. → { type, doc, opId, anonymousThread, link } */
async function loadParent(req, parentType, parentId, { forWriting = false } = {}) {
  if (!isId(String(parentId))) throw notFound(PARENT_GONE);
  if (parentType === 'thread') {
    const thread = await Thread.findById(parentId).lean();
    if (!thread || !canSeeThread(req.user, thread, await blockedSetFor(req.user))) throw notFound(PARENT_GONE);
    if (forWriting && thread.status !== 'active') throw forbidden('This thread is closed to new comments while moderators review it.');
    return { type: 'thread', doc: thread, opId: thread.author, anonymousThread: !!thread.isAnonymous, link: `/discussion/${idStr(thread)}` };
  }
  if (parentType === 'spot') {
    const spot = await Spot.findById(parentId, { name: 1, createdBy: 1 }).lean();
    if (!spot) throw notFound(PARENT_GONE);
    return { type: 'spot', doc: spot, opId: null, anonymousThread: false, link: `/spots/${idStr(spot)}` };
  }
  throw bad('Say what you’re commenting on.');
}

async function checkPhoto(ref, owner) {
  if (ref == null) return null;
  const url = typeof ref === 'string' ? ref : ref.url || (ref.id ? `/api/media/${ref.id}` : '');
  const id = mediaIdFromUrl(url);
  const media = id ? await PostMedia.findOne({ _id: id, owner: owner._id, kind: 'comment' }, { width: 1, height: 1 }).lean() : null;
  if (!media) throw bad('That photo couldn’t be found. Add it again.', { fields: { photo: 'That photo couldn’t be found' } });
  return { url: `/api/media/${idStr(media)}`, width: media.width, height: media.height };
}

async function checkSpot(spotId) {
  if (!spotId) return null;
  const spot = await Spot.findById(spotId, { _id: 1 }).lean();
  if (!spot) throw bad('That spot couldn’t be found. Pick it again.', { fields: { spotId: 'That spot couldn’t be found' } });
  return spot._id;
}

/** Thread comment counts only count comments people can read. */
async function recount(parent) {
  if (parent.parentType !== 'thread') return;
  const n = await Comment.countDocuments({ parentType: 'thread', parentId: parent.parentId, status: 'active' });
  await Thread.updateOne({ _id: parent.parentId }, { $set: { commentCount: n } });
}

/** One comment as a CommentView (no replies), for create / edit answers. */
async function viewOf(req, comment, parent) {
  const { comments } = await commentTree(req.user, [comment], { parent, rootId: comment._id });
  return { ...comments[0], depth: comment.depth, replies: [], moreReplies: 0 };
}

const hasText = (s) => typeof s === 'string' && s.trim().length > 0;

// ------------------------------------------------------------------ create

commentsRouter.post('/', requireAuth, burst, async (req, res) => {
  const parsed = createSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw invalid(parsed.error);
  const d = parsed.data;
  const parent = await loadParent(req, d.parentType, d.parentId, { forWriting: true });
  await assertUnderCap(Comment, { author: req.user._id }, CAPS.commentsPerDay, DAY, 'You’ve commented a lot today. Try again tomorrow.');

  let replyTo = null;
  if (d.replyTo) {
    replyTo = await Comment.findOne({ _id: d.replyTo, parentType: parent.type, parentId: parent.doc._id }).lean();
    if (!replyTo || (await blockedSetFor(req.user)).has(idStr(replyTo.author))) throw notFound(COMMENT_GONE);
    if (replyTo.status !== 'active') throw bad('That comment was deleted, so it can’t get new replies.');
  }

  const isOP = parent.type === 'thread' && idStr(parent.opId) === idStr(req.user);
  // The OP of an anonymous thread stays anonymous unless they choose otherwise; nobody else can be anonymous.
  const anonymous = d.anonymous ?? (isOP && parent.anonymousThread);
  if (anonymous && !(isOP && parent.anonymousThread)) {
    throw bad('Only the person who posted an anonymous thread can comment anonymously.', { fields: { anonymous: 'Not available here' } });
  }
  const [photo, spot] = await Promise.all([checkPhoto(d.photo, req.user), checkSpot(d.spotId)]);
  if (!hasText(d.text) && !photo) throw bad('Write a comment or add a photo.', { fields: { text: 'Write a comment' } });

  const mentioned = await resolveMentions(req.user, d.text);
  const comment = await Comment.create({
    parentType: parent.type,
    parentId: parent.doc._id,
    replyTo: replyTo?._id || null,
    depth: replyTo ? Math.min(replyTo.depth + 1, LIMITS.maxDepth) : 0,
    author: req.user._id,
    isAnonymous: anonymous,
    text: d.text,
    photo,
    spot,
    mentions: mentioned.map((u) => u._id),
  });
  await recount(comment);

  // Notifications: whoever was replied to, the thread's poster (or the spot's poster), and anyone mentioned.
  const who = actorName(req.user, anonymous);
  const link = `${parent.link}?comment=${idStr(comment)}`;
  const body = snippet(d.text) || 'Sent a photo.';
  const told = new Set([idStr(req.user)]);
  if (replyTo && !told.has(idStr(replyTo.author))) {
    told.add(idStr(replyTo.author));
    await notifyPerson(replyTo.author, req.user, 'comment_reply', { title: `${who} replied to your comment`, body, link });
  }
  if (parent.type === 'thread' && !told.has(idStr(parent.opId))) {
    told.add(idStr(parent.opId));
    await notifyPerson(parent.opId, req.user, 'thread_comment', { title: `${who} commented on your thread`, body: `“${snippet(parent.doc.title, 80)}”: ${body}`, link });
  }
  if (parent.type === 'spot' && parent.doc.createdBy && !told.has(idStr(parent.doc.createdBy))) {
    told.add(idStr(parent.doc.createdBy));
    await notifyPerson(parent.doc.createdBy, req.user, 'spot_comment', { title: `${who} commented on ${parent.doc.name}`, body, link });
  }
  for (const u of mentioned) {
    if (told.has(idStr(u))) continue;
    told.add(idStr(u));
    await notifyPerson(u, req.user, 'mentioned', { title: `${who} mentioned you in a comment`, body, link });
  }

  res.status(201).json({ comment: await viewOf(req, comment.toObject(), parent) });
});

// ------------------------------------------------------------------ read

commentsRouter.get('/', async (req, res) => {
  const parentType = String(req.query.parentType || '');
  if (!['thread', 'spot'].includes(parentType)) throw bad('Say which thread or spot.');
  const parent = await loadParent(req, parentType, String(req.query.parentId || ''));
  const sort = ['top', 'new', 'old'].includes(req.query.sort) ? req.query.sort : 'top';
  const root = typeof req.query.root === 'string' && isId(req.query.root) ? req.query.root : null;
  const all = await Comment.find({ parentType, parentId: parent.doc._id }).sort({ createdAt: 1 }).limit(5000).lean();
  if (req.query.root && !root) throw notFound(COMMENT_GONE);
  if (root && !all.some((c) => idStr(c) === root)) throw notFound(COMMENT_GONE);
  res.json(await commentTree(req.user, all, { parent, sort, rootId: root }));
});

// ------------------------------------------------------------------ edit, delete

async function loadOwnComment(req, { allowAdmin = false } = {}) {
  if (!isId(req.params.id)) throw notFound(COMMENT_GONE);
  const comment = await Comment.findById(req.params.id);
  if (!comment || comment.status === 'deleted') throw notFound(COMMENT_GONE);
  const mine = comment.author.equals(req.user._id);
  if (!mine && !(allowAdmin && isAdmin(req.user))) {
    if (comment.status !== 'active' || (await blockedSetFor(req.user)).has(idStr(comment.author))) throw notFound(COMMENT_GONE);
    throw forbidden('Only the person who wrote this comment can change it.');
  }
  return comment;
}

commentsRouter.patch('/:id', requireAuth, async (req, res) => {
  const comment = await loadOwnComment(req);
  if (comment.status !== 'active') throw forbidden('This comment is being reviewed by moderators and can’t be edited.');
  const parsed = updateSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw invalid(parsed.error);
  const d = parsed.data;
  const parent = await loadParent(req, comment.parentType, comment.parentId);
  const before = new Set(comment.mentions.map(idStr));
  if (d.text !== undefined) comment.text = d.text;
  if (d.photo !== undefined) comment.photo = d.photo === null ? null : comment.photo?.url === (typeof d.photo === 'string' ? d.photo : d.photo.url) ? comment.photo : await checkPhoto(d.photo, req.user);
  if (d.spotId !== undefined) comment.spot = await checkSpot(d.spotId);
  if (!hasText(comment.text) && !comment.photo) throw bad('Write a comment or add a photo.', { fields: { text: 'Write a comment' } });
  const mentioned = await resolveMentions(req.user, comment.text);
  comment.mentions = mentioned.map((u) => u._id);
  if (Object.keys(d).length) comment.editedAt = new Date();
  await comment.save();
  const who = actorName(req.user, comment.isAnonymous);
  for (const u of mentioned.filter((m) => !before.has(idStr(m)))) {
    await notifyPerson(u, req.user, 'mentioned', { title: `${who} mentioned you in a comment`, body: snippet(comment.text), link: `${parent.link}?comment=${idStr(comment)}` });
  }
  res.json({ comment: await viewOf(req, comment.toObject(), parent) });
});

/** Hard-deletes a comment that has no replies, then any deleted ancestors left with no replies. */
async function removeLeaf(comment, by) {
  let current = comment;
  while (current) {
    const mediaId = mediaIdFromUrl(current.photo?.url);
    await Promise.all([
      Comment.deleteOne({ _id: current._id }),
      Vote.deleteMany({ targetType: 'comment', targetId: current._id }),
      Report.updateMany({ status: 'open', targetType: 'comment', targetId: current._id }, { $set: { status: 'resolved', action: 'remove', resolvedBy: by?._id || null, resolvedAt: new Date() } }),
      mediaId ? PostMedia.deleteOne({ _id: mediaId }) : null,
    ]);
    if (!current.replyTo) break;
    const up = await Comment.findById(current.replyTo).lean();
    current = up && up.status === 'deleted' && !(await Comment.exists({ replyTo: up._id })) ? up : null;
  }
}

commentsRouter.delete('/:id', requireAuth, async (req, res) => {
  const comment = await loadOwnComment(req, { allowAdmin: true });
  const hasReplies = await Comment.exists({ replyTo: comment._id });
  if (hasReplies) {
    const mediaId = mediaIdFromUrl(comment.photo?.url);
    comment.set({ status: 'deleted', text: '', photo: null, spot: null, mentions: [] });
    await comment.save();
    await Promise.all([
      Vote.deleteMany({ targetType: 'comment', targetId: comment._id }),
      mediaId ? PostMedia.deleteOne({ _id: mediaId }) : null,
    ]);
  } else {
    await removeLeaf(comment.toObject(), req.user);
  }
  await recount(comment);
  res.json({ ok: true, deleted: hasReplies ? 'soft' : 'removed' });
});

/**
 * For account deletion: blanks every comment by the user ("Comment deleted" where others replied), then
 * removes the ones nothing hangs under, and fixes thread comment counts.
 */
export async function deleteCommentsOf(userId) {
  const mine = await Comment.find({ author: userId }, { parentType: 1, parentId: 1, photo: 1 }).lean();
  if (!mine.length) return;
  const mediaIds = mine.map((c) => mediaIdFromUrl(c.photo?.url)).filter(Boolean);
  await Comment.updateMany({ author: userId }, { $set: { status: 'deleted', text: '', photo: null, spot: null, mentions: [], isAnonymous: false } });
  await Vote.deleteMany({ targetType: 'comment', targetId: { $in: mine.map((c) => c._id) } });
  if (mediaIds.length) await PostMedia.deleteMany({ _id: { $in: mediaIds } });
  for (let pass = 0; pass < 10; pass += 1) {
    const deleted = await Comment.find({ status: 'deleted', parentId: { $in: [...new Set(mine.map((c) => idStr(c.parentId)))] } }, { _id: 1 }).lean();
    const withReplies = new Set((await Comment.distinct('replyTo', { replyTo: { $in: deleted.map((c) => c._id) } })).map(idStr));
    const leaves = deleted.filter((c) => !withReplies.has(idStr(c)));
    if (!leaves.length) break;
    await Comment.deleteMany({ _id: { $in: leaves.map((c) => c._id) } });
  }
  const threadIds = [...new Set(mine.filter((c) => c.parentType === 'thread').map((c) => idStr(c.parentId)))];
  for (const parentId of threadIds) await recount({ parentType: 'thread', parentId });
}
