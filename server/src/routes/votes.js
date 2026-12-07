import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { Thread, Comment, Vote } from '../models/Post.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { isTest } from '../config.js';
import { fieldErrors } from '../lib/validation.js';
import { idStr, bad, notFound, assertUnderCap, blockedSetFor, canSeeThread, hotScore } from '../lib/posts.js';
import { wilsonLowerBound, controversy } from '../discuss/contract.js';

/*
 * POST /api/votes { targetType: 'thread' | 'comment', targetId, value: 1 | -1 | 0 } → { score, myVote }
 * One vote per person per target: sending again changes it, 0 clears it. Comments take upvotes only.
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
  targetType: z.enum(['thread', 'comment']),
  targetId: z.string().regex(/^[a-f0-9]{24}$/i, 'That isn’t a valid id'),
  value: z.union([z.literal(1), z.literal(-1), z.literal(0)], { error: 'Vote 1, -1 or 0' }),
}).strict();

/** The target if the voter may see and vote on it (active, not blocked either way, parent visible). */
async function loadTarget(req, targetType, targetId) {
  const blocked = await blockedSetFor(req.user);
  if (targetType === 'thread') {
    const thread = await Thread.findById(targetId).lean();
    if (!thread || thread.status !== 'active' || !canSeeThread(req.user, thread, blocked)) throw notFound(GONE);
    return { Model: Thread, doc: thread };
  }
  const comment = await Comment.findById(targetId).lean();
  if (!comment || comment.status !== 'active' || blocked.has(idStr(comment.author))) throw notFound(GONE);
  if (comment.parentType === 'thread') {
    const thread = await Thread.findById(comment.parentId, { author: 1, status: 1 }).lean();
    if (!thread || thread.status !== 'active' || !canSeeThread(req.user, thread, blocked)) throw notFound(GONE);
  }
  return { Model: Comment, doc: comment };
}

votesRouter.post('/', requireAuth, burst, async (req, res) => {
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) throw bad('Check the vote.', { fields: fieldErrors(parsed.error) });
  const { targetType, targetId, value } = parsed.data;
  if (targetType === 'comment' && value === -1) throw bad('Comments can only be upvoted.', { code: 'no_downvotes' });
  const { Model, doc } = await loadTarget(req, targetType, targetId);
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

  if (old !== value) {
    const inc = { score: value - old, upvotes: (value === 1) - (old === 1), downvotes: (value === -1) - (old === -1) };
    const updated = await Model.findOneAndUpdate({ _id: doc._id }, { $inc: inc }, { new: true, projection: { score: 1, upvotes: 1, downvotes: 1, createdAt: 1 } }).lean();
    if (targetType === 'thread' && updated) await Thread.updateOne({ _id: doc._id }, { $set: { hotScore: hotScore(updated.score, updated.createdAt) } });
    if (targetType === 'comment' && updated) {
      await Comment.updateOne({ _id: doc._id }, { $set: { bestScore: wilsonLowerBound(updated.upvotes, updated.downvotes), controversy: controversy(updated.upvotes, updated.downvotes) } });
    }
    return res.json({ score: updated?.score ?? 0, myVote: value });
  }
  res.json({ score: doc.score || 0, myVote: value });
});
