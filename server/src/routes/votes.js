import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { Thread, Comment, Vote } from '../models/Post.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { isTest } from '../config.js';
import { fieldErrors } from '../lib/validation.js';
import { idStr, bad, notFound, assertUnderCap } from '../lib/posts.js';
import { hotScore, wilsonLowerBound, controversy } from '../discuss/contract.js';
import { accessContext, assertCanWrite, logPostEvent } from '../lib/discussPosts.js';

/*
 * POST /api/votes { targetType: 'post' | 'thread' | 'comment', targetId, value: 1 | -1 | 0 } → { score, myVote }
 * ('post' is stored as 'thread'.) One vote per person per target: sending again changes it, 0 clears it.
 * Comments take downvotes too (Discussion, plan 1.4). Votes on your own post or comment are kept (myVote) but never
 * change its score. Banned members can't vote in that Table; private-Table content is a 404 for non-members.
 * Every counted change updates score, upvotes, downvotes and the ranking caches (post hotScore; comment bestScore and
 * controversy). Post votes are logged as post_vote events (value 1, -1 or 0).
 */
export const votesRouter = Router();

export const CAPS = { votesPerHour: 300 };
const HOUR = 60 * 60 * 1000;
const GONE = 'That post isn’t available. It may have been deleted.';

const burst = rateLimit({
  windowMs: 60 * 1000, limit: 90, standardHeaders: 'draft-8', legacyHeaders: false,
  keyGenerator: (req) => `u:${req.user._id}`, skip: () => isTest,
  message: { error: 'You’re voting very fast. Wait a minute and try again.' },
});

const schema = z.object({
  targetType: z.enum(['post', 'thread', 'comment']),
  targetId: z.string().regex(/^[a-f0-9]{24}$/i, 'That isn’t a valid id'),
  value: z.union([z.literal(1), z.literal(-1), z.literal(0)], { error: 'Vote 1, -1 or 0' }),
}).strict();

/** The target if the voter may vote on it: visible, active, not by someone blocked, not banned in the post's Tables. */
async function loadTarget(user, targetType, targetId) {
  let comment = null;
  let postId = targetId;
  if (targetType === 'comment') {
    comment = await Comment.findById(targetId).lean();
    if (!comment || comment.status !== 'active') throw notFound(GONE);
    postId = comment.post || (comment.parentType === 'thread' ? comment.parentId : null);
    if (!postId) throw notFound(GONE);
  }
  const post = await Thread.findById(postId).lean();
  if (!post) throw notFound(GONE);
  const ctx = await accessContext(user, [post]);
  if (comment && !comment.isAnonymous && idStr(comment.author) !== ctx.vid && ctx.blocked.has(idStr(comment.author))) throw notFound(GONE);
  try {
    assertCanWrite(post, ctx, { action: 'vote' });
  } catch (err) {
    if (err.status === 404 || err.extra?.code === 'closed' || err.extra?.code === 'deleted') throw notFound(GONE);
    throw err;
  }
  return comment ? { Model: Comment, doc: comment, post } : { Model: Thread, doc: post, post };
}

votesRouter.post('/', requireAuth, burst, async (req, res) => {
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) throw bad('Check the vote.', { fields: fieldErrors(parsed.error) });
  const { value } = parsed.data;
  const targetType = parsed.data.targetType === 'post' ? 'thread' : parsed.data.targetType;
  const { Model, doc, post } = await loadTarget(req.user, targetType, parsed.data.targetId);
  const key = { user: req.user._id, targetType, targetId: doc._id };

  let old = 0;
  if (value === 0) {
    const prev = await Vote.findOneAndDelete(key).lean();
    old = prev?.value || 0;
  } else {
    const existing = await Vote.findOne(key, { value: 1 }).lean();
    if (existing?.value !== value) {
      await assertUnderCap(Vote, { user: req.user._id }, CAPS.votesPerHour, HOUR, 'You’ve voted a lot this hour. Try again later.', 'updatedAt');
    }
    let prev;
    try {
      prev = await Vote.findOneAndUpdate(key, { $set: { value } }, { upsert: true, new: false }).lean();
    } catch (err) {
      if (err?.code !== 11000) throw err; // a double click raced the first insert: retry as an update
      prev = await Vote.findOneAndUpdate(key, { $set: { value } }, { new: false }).lean();
    }
    old = prev?.value || 0;
  }

  if (old !== value && targetType === 'thread') await logPostEvent(req.user._id, post, 'post_vote', { value });

  const own = !!doc.author && idStr(doc.author) === idStr(req.user);
  if (old === value || own) return res.json({ score: doc.score || 0, myVote: value });

  const inc = { score: value - old, upvotes: (value === 1) - (old === 1), downvotes: (value === -1) - (old === -1) };
  const updated = await Model.findOneAndUpdate({ _id: doc._id }, { $inc: inc }, { new: true, projection: { score: 1, upvotes: 1, downvotes: 1, createdAt: 1 } }).lean();
  if (updated) {
    const up = Math.max(0, updated.upvotes || 0);
    const down = Math.max(0, updated.downvotes || 0);
    const set = targetType === 'thread'
      ? { hotScore: hotScore(up, down, updated.createdAt) }
      : { bestScore: wilsonLowerBound(up, down), controversy: controversy(up, down) };
    await Model.updateOne({ _id: doc._id }, { $set: set });
  }
  res.json({ score: updated?.score ?? 0, myVote: value });
});
