import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { Comment, LIMITS } from '../models/Post.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { isTest } from '../config.js';
import { isId, bad, notFound, cleanText, commentTree } from '../lib/posts.js';
import { loadVisiblePost, commentNodeOf, idStr } from '../lib/discussPosts.js';
import { createComment, loadOwnComment, editComment, deleteComment, deleteCommentsOf } from '../lib/discussWrites.js';
import { ensureSpotPost } from '../lib/discussSpots.js';
import { invalid, objectId } from './posts.js';

/*
 * The posting feature's comment routes, kept as a thin alias of Discussion's post comments so its clients keep
 * working. Spot comments are the comments of the spot's new_spot post (one conversation: Spot details and the
 * Discussion post show the same comments). Writes go through lib/discussWrites.js (paths, bans, locks,
 * notifications); reads keep the posting feature's CommentView tree (3 levels, ?root=).
 *   POST   /api/comments { parentType: 'thread' | 'spot', parentId, replyTo, text, photo, spotId, anonymous }
 *          → 201 { comment }  (CommentView; spot → the spot's post)
 *   GET    /api/comments?parentType=&parentId=&sort=top|new|old&root= → { comments: CommentView[], count }
 *   PATCH  /api/comments/:id { text, photo, spotId | spot } → { comment, node }   (author; node = Discussion CommentNode)
 *   DELETE /api/comments/:id → { ok, deleted: 'soft' | 'removed' } (author or admin)
 * New clients use /api/posts/:id/comments and /api/spots/:id/comments (CommentNode trees, 8 levels).
 */
export const commentsRouter = Router();

export const CAPS = { commentsPerDay: 100 };
const PARENT_GONE = 'This discussion isn’t available. It may have been deleted.';

const burst = rateLimit({
  windowMs: 60 * 1000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false,
  keyGenerator: (req) => `u:${req.user._id}`, skip: () => isTest,
  message: { error: 'You’re commenting very fast. Wait a minute and try again.' },
});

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

const updateSchema = z.object({ text, photo: photoRef, spotId: z.union([objectId, z.null()]), spot: z.union([objectId, z.null()]) }).partial().strict();

/** The post being commented on (a thread, or a spot's new_spot post), if the viewer may see it. */
async function loadParent(req, parentType, parentId) {
  if (!isId(String(parentId))) throw notFound(PARENT_GONE);
  let postId = parentId;
  if (parentType === 'spot') {
    const post = await ensureSpotPost(parentId);
    if (!post) throw notFound(PARENT_GONE);
    postId = idStr(post);
  } else if (parentType !== 'thread') throw bad('Say what you’re commenting on.');
  try {
    return await loadVisiblePost(req.user, postId);
  } catch (err) {
    if (err.status === 404) throw notFound(PARENT_GONE);
    throw err;
  }
}

/** The posting feature's tree parent descriptor for a post. */
const legacyParent = (post) => ({ type: 'thread', doc: post, opId: post.author, anonymousThread: !!post.isAnonymous });

/** One comment as a CommentView (no replies), for create / edit answers. */
async function legacyView(req, comment, post) {
  const { comments } = await commentTree(req.user, [comment], { parent: legacyParent(post), rootId: comment._id });
  return { ...comments[0], depth: comment.depth, replies: [], moreReplies: 0 };
}

// ------------------------------------------------------------------ create

commentsRouter.post('/', requireAuth, burst, async (req, res) => {
  const parsed = createSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw invalid(parsed.error);
  const d = parsed.data;
  const { post, ctx } = await loadParent(req, d.parentType, d.parentId);
  const comment = await createComment(req.user, post, { parent: d.replyTo, text: d.text, photo: d.photo, spot: d.spotId, anonymous: d.anonymous }, { ctx });
  res.status(201).json({ comment: await legacyView(req, comment, post) });
});

// ------------------------------------------------------------------ read

commentsRouter.get('/', async (req, res) => {
  const parentType = String(req.query.parentType || '');
  if (!['thread', 'spot'].includes(parentType)) throw bad('Say which thread or spot.');
  const { post } = await loadParent(req, parentType, String(req.query.parentId || ''));
  const sort = ['top', 'new', 'old'].includes(req.query.sort) ? req.query.sort : 'top';
  const root = typeof req.query.root === 'string' && isId(req.query.root) ? req.query.root : null;
  const all = await Comment.find({ post: post._id }, { editHistory: 0 }).sort({ createdAt: 1 }).limit(5000).lean();
  if (req.query.root && !root) throw notFound('That comment isn’t available. It may have been deleted.');
  if (root && !all.some((c) => idStr(c) === root)) throw notFound('That comment isn’t available. It may have been deleted.');
  res.json(await commentTree(req.user, all, { parent: legacyParent(post), sort, rootId: root }));
});

// ------------------------------------------------------------------ edit, delete

commentsRouter.patch('/:id', requireAuth, async (req, res) => {
  const comment = await loadOwnComment(req.user, req.params.id);
  const parsed = updateSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw invalid(parsed.error);
  const d = parsed.data;
  const r = await editComment(req.user, comment, { text: d.text, photo: d.photo, spot: d.spot !== undefined ? d.spot : d.spotId });
  res.json({ comment: await legacyView(req, r.comment, r.post), node: await commentNodeOf(r.comment, r.post, req.user) });
});

commentsRouter.delete('/:id', requireAuth, async (req, res) => {
  const comment = await loadOwnComment(req.user, req.params.id, { allowAdmin: true });
  res.json({ ok: true, deleted: await deleteComment(req.user, comment) });
});

export { deleteCommentsOf };
