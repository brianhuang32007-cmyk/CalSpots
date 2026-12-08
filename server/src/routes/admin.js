import { Router } from 'express';
import { z } from 'zod';
import { User } from '../models/User.js';
import { Spot } from '../models/Spot.js';
import { Group, Message } from '../models/Group.js';
import { Thread, Comment, Report } from '../models/Post.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { idStr, isId, isAdmin, bad, notFound, forbidden, snippet, ANONYMOUS } from '../lib/posts.js';
import { displayNameOf } from '../lib/friends.js';
import { Table } from '../models/Table.js';
import { logModAction } from '../lib/tables.js';
import { spotLite } from '../lib/messages.js';
import { normalizeSource } from '../../../shared/spotSource.js';

/*
 * Moderation (User.role === 'admin'; set with `npm run make-admin -- <username>`).
 *   GET  /api/admin/reports?status=open|resolved&targetType= → { items: ReportItem[] } (one item per reported target)
 *        Discussion: targetType 'table' (target: { title, handle, type, status, memberCount, owner, link }) and 'user'
 *        (target: { title, username, link }); ?targetType=table|user gives the "Reported Tables / people" lists.
 *   POST /api/admin/reports/:id/resolve { action: 'restore' | 'remove' } → { ok, targetStatus }
 *        :id is any report id of the target; every open report on that target is resolved.
 * Anonymous threads and comments stay anonymous here too.
 * Tables: remove → Table status 'removed' (gone for everyone, 404), restore → 'active'; both logged as ModActions.
 * Users: the reports are closed (account actions happen elsewhere).
 */
export const adminRouter = Router();

adminRouter.use(requireAuth, (req, res, next) => {
  if (!isAdmin(req.user)) throw forbidden('Only CalSpots moderators can open this page.');
  next();
});

const personOf = (u) => (u ? { username: u.username, name: displayNameOf(u) } : { deleted: true, name: 'Deleted user' });

async function previews(targets) {
  const ids = (type) => targets.filter((t) => t.targetType === type).map((t) => t.targetId);
  const [threads, comments, spots, messages, groups] = await Promise.all([
    Thread.find({ _id: { $in: ids('thread') } }, { title: 1, body: 1, topic: 1, status: 1, author: 1, isAnonymous: 1, createdAt: 1 }).lean(),
    Comment.find({ _id: { $in: ids('comment') } }, { text: 1, status: 1, author: 1, isAnonymous: 1, parentType: 1, parentId: 1, createdAt: 1 }).lean(),
    Spot.find({ _id: { $in: ids('spot') } }, { name: 1, createdBy: 1 }).lean(),
    Message.find({ _id: { $in: ids('message') } }, { text: 1, group: 1, sender: 1, deletedAt: 1, createdAt: 1 }).lean(),
    Group.find({ _id: { $in: ids('group') } }, { name: 1, isDirect: 1 }).lean(),
  ]);
  const named = [
    ...threads.filter((t) => !t.isAnonymous).map((t) => t.author),
    ...comments.filter((c) => !c.isAnonymous).map((c) => c.author),
    ...spots.map((s) => s.createdBy),
    ...messages.map((m) => m.sender),
  ].filter(Boolean);
  const users = new Map((await User.find({ _id: { $in: named } }, { username: 1, firstName: 1, lastName: 1, displayName: 1, settings: 1 }).lean()).map((u) => [idStr(u), u]));
  const who = (id, anonymous) => (anonymous ? { ...ANONYMOUS } : personOf(users.get(idStr(id))));
  const out = new Map();
  threads.forEach((t) => out.set(`thread:${idStr(t)}`, { title: t.title, text: snippet(t.body, 280), topic: t.topic, status: t.status, author: who(t.author, t.isAnonymous), createdAt: t.createdAt, link: `/discussion/${idStr(t)}` }));
  comments.forEach((c) => out.set(`comment:${idStr(c)}`, {
    text: snippet(c.text, 280), status: c.status, author: who(c.author, c.isAnonymous), createdAt: c.createdAt,
    link: `${c.parentType === 'thread' ? '/discussion' : '/spots'}/${idStr(c.parentId)}?comment=${idStr(c)}`,
  }));
  spots.forEach((s) => out.set(`spot:${idStr(s)}`, { title: s.name, author: s.createdBy ? who(s.createdBy, false) : null, link: `/spots/${idStr(s)}` }));
  messages.forEach((m) => out.set(`message:${idStr(m)}`, { text: m.deletedAt ? '' : snippet(m.text, 280), status: m.deletedAt ? 'deleted' : 'active', author: who(m.sender, false), createdAt: m.createdAt, link: `/groups/${idStr(m.group)}` }));
  groups.forEach((g) => out.set(`group:${idStr(g)}`, { title: g.isDirect ? 'Direct message' : g.name, link: `/groups/${idStr(g)}` }));
  // Discussion: reported Tables and people.
  const [tables, people] = await Promise.all([
    Table.find({ _id: { $in: ids('table') } }, { handle: 1, displayName: 1, description: 1, type: 1, status: 1, memberCount: 1, owner: 1, reportCount: 1, createdAt: 1 }).lean(),
    User.find({ _id: { $in: ids('user') } }, { username: 1, firstName: 1, lastName: 1, displayName: 1, settings: 1, deactivatedAt: 1 }).lean(),
  ]);
  const owners = new Map((await User.find({ _id: { $in: tables.map((t) => t.owner).filter(Boolean) } }, { username: 1, firstName: 1, lastName: 1, displayName: 1, settings: 1 }).lean()).map((u) => [idStr(u), u]));
  tables.forEach((t) => out.set(`table:${idStr(t)}`, {
    title: `t/${t.handle}`, text: snippet(t.description, 280), handle: t.handle, displayName: t.displayName, type: t.type, status: t.status,
    memberCount: t.memberCount || 0, author: t.owner ? personOf(owners.get(idStr(t.owner))) : { anonymous: false, system: true, name: 'CalSpots' },
    createdAt: t.createdAt, link: `/t/${t.handle}`,
  }));
  people.forEach((u) => out.set(`user:${idStr(u)}`, {
    title: displayNameOf(u), username: u.username, status: u.deactivatedAt ? 'deactivated' : 'active', author: personOf(u), link: `/u/${u.username}`,
  }));
  return out;
}

// Official / community (docs/map-plan.md 1.3): only moderators can change a spot's source.
//   POST /api/admin/spots/:id/promote → { spot }  community → official (promotedAt, promotedBy set; createdBy kept)
//   POST /api/admin/spots/:id/demote  → { spot }  official → community; built-in spots (no poster) can't be demoted
async function setSpotSource(req, res, to) {
  if (!isId(req.params.id)) throw notFound('That spot doesn’t exist.');
  const spot = await Spot.findById(req.params.id);
  if (!spot || spot.status === 'removed') throw notFound('That spot doesn’t exist.');
  const was = normalizeSource(spot.source);
  if (to === 'community' && !spot.createdBy) throw bad('Built-in spots can’t be made community spots.');
  if (was !== to) {
    spot.source = to;
    spot.promotedAt = to === 'official' ? new Date() : null;
    spot.promotedBy = to === 'official' ? req.user._id : null;
    await spot.save();
    console.log(`[admin] spot ${idStr(spot)} "${spot.name}" ${was} -> ${to} by ${req.user.username}`);
  }
  res.json({ spot: { ...spotLite(spot), source: to, isOfficial: to === 'official', promotedAt: spot.promotedAt || null } });
}
adminRouter.post('/spots/:id/promote', (req, res) => setSpotSource(req, res, 'official'));
adminRouter.post('/spots/:id/demote', (req, res) => setSpotSource(req, res, 'community'));

const REPORT_TARGET_FILTER = ['spot', 'thread', 'comment', 'message', 'group', 'table', 'user'];

adminRouter.get('/reports', async (req, res) => {
  const status = req.query.status === 'resolved' ? 'resolved' : 'open';
  const rows = await Report.aggregate([
    { $match: { status, ...(REPORT_TARGET_FILTER.includes(req.query.targetType) ? { targetType: req.query.targetType } : {}) } },
    { $sort: { createdAt: 1 } },
    {
      $group: {
        _id: { targetType: '$targetType', targetId: '$targetId' },
        reportId: { $first: '$_id' },
        reporters: { $addToSet: '$reporter' },
        reasons: { $push: '$reason' },
        notes: { $push: { reason: '$reason', note: '$note', at: '$createdAt' } },
        firstReportedAt: { $min: '$createdAt' },
        lastReportedAt: { $max: '$createdAt' },
        action: { $last: '$action' },
        resolvedAt: { $max: '$resolvedAt' },
      },
    },
    { $sort: { lastReportedAt: -1 } },
    { $limit: 200 },
  ]);
  const targets = rows.map((r) => ({ targetType: r._id.targetType, targetId: r._id.targetId }));
  const looked = await previews(targets);
  res.json({
    items: rows.map((r) => {
      const reasons = {};
      r.reasons.forEach((x) => { reasons[x] = (reasons[x] || 0) + 1; });
      return {
        id: idStr(r.reportId),
        targetType: r._id.targetType,
        targetId: idStr(r._id.targetId),
        reportCount: r.reporters.length,
        reasons,
        notes: r.notes.filter((n) => n.note).map((n) => ({ reason: n.reason, note: n.note, at: n.at })),
        firstReportedAt: r.firstReportedAt,
        lastReportedAt: r.lastReportedAt,
        action: status === 'resolved' ? r.action : null,
        resolvedAt: status === 'resolved' ? r.resolvedAt : null,
        target: looked.get(`${r._id.targetType}:${idStr(r._id.targetId)}`) || null, // null: the target was deleted
      };
    }),
  });
});

const resolveSchema = z.object({ action: z.enum(['restore', 'remove'], { error: 'Choose restore or remove' }) }).strict();

adminRouter.post('/reports/:id/resolve', async (req, res) => {
  const parsed = resolveSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw bad('Choose restore or remove.');
  const { action } = parsed.data;
  if (!isId(req.params.id)) throw notFound('That report doesn’t exist.');
  const report = await Report.findById(req.params.id).lean();
  if (!report) throw notFound('That report doesn’t exist.');
  const { targetType, targetId } = report;

  let targetStatus = null;
  const Model = targetType === 'thread' ? Thread : targetType === 'comment' ? Comment : null;
  if (Model) {
    const doc = await Model.findById(targetId, { status: 1, parentType: 1, parentId: 1 }).lean();
    if (doc && doc.status !== 'deleted') {
      targetStatus = action === 'restore' ? 'active' : 'removed';
      await Model.updateOne({ _id: targetId }, { $set: { status: targetStatus, reportCount: 0 } });
      if (targetType === 'comment' && doc.parentType === 'thread') {
        const n = await Comment.countDocuments({ parentType: 'thread', parentId: doc.parentId, status: 'active' });
        await Thread.updateOne({ _id: doc.parentId }, { $set: { commentCount: n } });
      }
    } else if (doc) {
      targetStatus = doc.status;
    }
  }
  if (targetType === 'table') {
    const table = await Table.findById(targetId, { status: 1 }).lean();
    if (table) {
      targetStatus = action === 'restore' ? 'active' : 'removed';
      await Table.updateOne({ _id: targetId }, { $set: { status: targetStatus, reportCount: 0 } });
      await logModAction({ table: targetId, moderator: req.user._id, action, targetType: 'table', targetId, detail: { siteAdmin: true } });
    }
  }
  // Spots, messages, groups and users: the reports are closed; acting on them happens in their own tools for now.
  await Report.updateMany({ targetType, targetId, status: 'open' }, { $set: { status: 'resolved', action, resolvedBy: req.user._id, resolvedAt: new Date() } });
  res.json({ ok: true, targetStatus });
});
