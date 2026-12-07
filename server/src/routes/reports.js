import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { Spot } from '../models/Spot.js';
import { Group, GroupMember, Message } from '../models/Group.js';
import { Thread, Comment, Report, REPORT_TARGETS, REPORT_REASONS, LIMITS } from '../models/Post.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { isTest } from '../config.js';
import { fieldErrors } from '../lib/validation.js';
import { idStr, bad, notFound, cleanText, assertUnderCap, blockedSetFor, canSeeThread } from '../lib/posts.js';
import { User } from '../models/User.js';
import { Table } from '../models/Table.js';
import { membershipOf, canView, hiddenTableIds } from '../lib/tables.js';
import { logPostEvent } from '../lib/discussPosts.js';

/*
 * POST /api/reports { targetType: 'spot'|'thread'|'post'|'comment'|'message'|'group'|'table'|'user', targetId, reason, note }
 *   ('post' is stored as 'thread'.) Tables and people are queued for the site admin page (routes/admin.js);
 *   a private Table the reporter isn't in answers 404 like a missing one.
 *   → 201 { ok: true } (200 { ok: true, already: true } when this person already reported it)
 * A thread or comment with open reports from 3 different people is hidden until an admin reviews it
 * (routes/admin.js). Spots, messages and groups are only queued for review for now.
 */
export const reportsRouter = Router();

export const CAPS = { reportsPerDay: 30 };
const DAY = 24 * 60 * 60 * 1000;
const GONE = 'That isn’t available anymore.';

const burst = rateLimit({
  windowMs: 60 * 1000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false,
  keyGenerator: (req) => `u:${req.user._id}`, skip: () => isTest,
  message: { error: 'You’re sending reports very fast. Wait a minute and try again.' },
});

const schema = z.object({
  targetType: z.preprocess((v) => (v === 'post' ? 'thread' : v), z.enum(REPORT_TARGETS, { error: 'Say what you’re reporting' })),
  targetId: z.string().regex(/^[a-f0-9]{24}$/i, 'That isn’t a valid id'),
  reason: z.enum(REPORT_REASONS, { error: 'Pick a reason' }),
  note: z.preprocess(cleanText, z.string().max(LIMITS.reportNote, `Keep the note under ${LIMITS.reportNote} characters`)).optional().default(''),
}).strict();

/** Checks the reporter can see the target. Returns its author id (null when it has none). */
async function authorOfTarget(req, targetType, targetId) {
  const blocked = await blockedSetFor(req.user);
  if (targetType === 'thread') {
    const t = await Thread.findById(targetId, { author: 1, status: 1, tables: 1, isAnonymous: 1 }).lean();
    if (!t || !canSeeThread(req.user, t, blocked)) throw notFound(GONE);
    if (t.tables?.length) { // Discussion: posts only in Tables the reporter can't see (private) are gone for them
      const hidden = new Set((await hiddenTableIds(req.user)).map(idStr));
      if (t.tables.every((id) => hidden.has(idStr(id)))) throw notFound(GONE);
    }
    return t.author;
  }
  if (targetType === 'comment') {
    const c = await Comment.findById(targetId, { author: 1, status: 1, isAnonymous: 1 }).lean();
    if (!c || c.status === 'deleted' || c.status === 'removed' || (!c.isAnonymous && blocked.has(idStr(c.author)))) throw notFound(GONE); // anonymous: blocks don't apply
    return c.author;
  }
  if (targetType === 'spot') {
    const s = await Spot.findById(targetId, { createdBy: 1 }).lean();
    if (!s) throw notFound(GONE);
    return s.createdBy;
  }
  if (targetType === 'message') {
    const m = await Message.findById(targetId, { group: 1, sender: 1, deletedAt: 1 }).lean();
    if (!m || m.deletedAt || !(await GroupMember.exists({ group: m.group, user: req.user._id }))) throw notFound(GONE);
    return m.sender;
  }
  if (targetType === 'table') {
    const table = await Table.findById(targetId, { owner: 1, type: 1, status: 1 }).lean();
    if (!table || !canView(table, req.user, await membershipOf(table._id, req.user._id))) throw notFound(GONE);
    return table.owner;
  }
  if (targetType === 'user') {
    const u = await User.findById(targetId, { deactivatedAt: 1 }).lean();
    if (!u || u.deactivatedAt || (blocked.has(idStr(u)) && !(req.user.blocked || []).some((x) => idStr(x) === idStr(u)))) throw notFound(GONE);
    return u._id;
  }
  const g = await Group.findById(targetId, { privacy: 1 }).lean();
  if (!g || (g.privacy !== 'public' && !(await GroupMember.exists({ group: g._id, user: req.user._id })))) throw notFound(GONE);
  return null;
}

/** Re-counts open reports on a thread or comment and hides it at the threshold. */
export async function applyReportCount(targetType, targetId) {
  if (targetType === 'table') { // counted for the admin page; Tables are never hidden automatically
    const reporters = await Report.distinct('reporter', { targetType, targetId, status: 'open' });
    await Table.updateOne({ _id: targetId }, { $set: { reportCount: reporters.length } });
    return null;
  }
  const Model = targetType === 'thread' ? Thread : targetType === 'comment' ? Comment : null;
  if (!Model) return null;
  const reporters = await Report.distinct('reporter', { targetType, targetId, status: 'open' });
  const n = reporters.length;
  const set = { reportCount: n };
  const doc = await Model.findById(targetId, { status: 1, parentType: 1, parentId: 1 }).lean();
  if (!doc) return null;
  if (n >= LIMITS.autoHideReports && doc.status === 'active') set.status = 'hidden';
  await Model.updateOne({ _id: targetId }, { $set: set });
  if (targetType === 'comment' && set.status && doc.parentType === 'thread') {
    const count = await Comment.countDocuments({ parentType: 'thread', parentId: doc.parentId, status: 'active' });
    await Thread.updateOne({ _id: doc.parentId }, { $set: { commentCount: count } });
  }
  return set.status || doc.status;
}

reportsRouter.post('/', requireAuth, burst, async (req, res) => {
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) throw bad('Check the highlighted fields.', { fields: fieldErrors(parsed.error) });
  const d = parsed.data;
  const author = await authorOfTarget(req, d.targetType, d.targetId);
  if (author && idStr(author) === idStr(req.user)) {
    throw bad(d.targetType === 'user' ? 'You can’t report yourself.' : d.targetType === 'table' ? 'You can’t report your own Table.' : 'You can’t report your own post.');
  }
  const key = { reporter: req.user._id, targetType: d.targetType, targetId: d.targetId };
  if (await Report.exists(key)) return res.json({ ok: true, already: true });
  await assertUnderCap(Report, { reporter: req.user._id }, CAPS.reportsPerDay, DAY, 'You’ve sent a lot of reports today. Try again tomorrow.');
  try {
    await Report.create({ ...key, reason: d.reason, note: d.note });
  } catch (err) {
    if (err?.code === 11000) return res.json({ ok: true, already: true });
    throw err;
  }
  await applyReportCount(d.targetType, d.targetId);
  // Discussion (Agent 3): a post_report event for recommendations (a reported comment counts against its post).
  if (d.targetType === 'thread' || d.targetType === 'comment') {
    const postId = d.targetType === 'thread' ? d.targetId : (await Comment.findById(d.targetId, { post: 1 }).lean())?.post;
    const post = postId ? await Thread.findById(postId, { tables: 1 }).lean() : null;
    if (post) await logPostEvent(req.user._id, post, 'post_report', { surface: d.targetType === 'comment' ? 'comment' : 'post' });
  }
  res.status(201).json({ ok: true });
});
