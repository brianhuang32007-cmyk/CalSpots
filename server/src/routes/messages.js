import { decorateSpots } from '../lib/spotSaves.js';
import express, { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { Group, GroupMember, Message, StudySession, Poll, ChatFile, REACTION_EMOJI } from '../models/Group.js';
import { User } from '../models/User.js';
import { Spot } from '../models/Spot.js';
import { Feedback } from '../models/Activity.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { isTest } from '../config.js';
import { blockedEitherWay, personCards } from '../lib/friends.js';
import {
  HttpError, requireMember, membershipOf, can, roleAtLeast, groupErrors, systemMessage, unreadFor, isMuted, isId,
} from '../lib/groups.js';
import {
  sanitizeText, tooLong, MAX_TEXT, messageViews, messageView, sessionView, pollView, publishMessage, publishParent,
  recordLastMessage, checkSendRate, resolveMentions, notifyNewMessage, markRead, nearestSpot, previewOf, liveView,
  pollClosed, spotLite, idStr, oid,
} from '../lib/messages.js';
import { saveUpload, copyUpload, openUpload, deleteUploads, attachmentOf, readMultipart, UploadError, MAX_FILE_BYTES } from '../lib/storage.js';
import { fetchPreview, firstUrl, PreviewError } from '../lib/linkPreview.js';
import { publish, eventsSince } from '../realtime/index.js';

/*
 * Chat routes. Mounted at /api (paths below are absolute under it). Every route needs a signed-in student and
 * checks group membership / role on the server: private groups and DMs answer 404 to non-members, exactly like a
 * missing group; public / invite-only groups answer 403 { code: 'not_member' } for content.
 */
export const messagesRouter = Router();
const r = messagesRouter;

const MSG_NOT_FOUND = 'That message isn’t available anymore.';
const LIVE_CAP_MS = 8 * 60 * 60 * 1000;
const LIVE_DURATIONS = { '15m': 15 * 60 * 1000, '1h': 60 * 60 * 1000, until_stopped: LIVE_CAP_MS };
const UPLOADS_PER_HOUR = 30;
const MAX_PHOTOS = 6;
const MAX_PINS = 50;

const fail = (status, error, extra) => new HttpError(status, error, extra);
const bad = (error, extra) => fail(400, error, extra);
const clampInt = (v, lo, hi, dflt) => {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const previewLimit = rateLimit({
  windowMs: 60 * 60 * 1000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false, skip: () => isTest,
  keyGenerator: (req) => `preview:${req.user?._id}`,
  message: { error: 'Too many link previews this hour. Links still send; they just won’t get a preview card.' },
});

/** A message in this group, or 404. */
async function loadMessage(group, mid) {
  if (!isId(String(mid || ''))) throw fail(404, MSG_NOT_FOUND);
  const msg = await Message.findOne({ _id: oid(mid), group: group._id }).lean();
  if (!msg) throw fail(404, MSG_NOT_FOUND);
  return msg;
}

async function viewerBlocked(req) {
  if (!req._blocked) req._blocked = await blockedEitherWay(req.user);
  return req._blocked;
}

const viewOne = async (req, msg) => messageView(msg, req.user, { blockedIds: await viewerBlocked(req) });

/** In a DM, sending is off when either person blocked the other. */
async function assertCanSend(req, group, member) {
  if (!can(group, member, 'send')) throw fail(403, 'Only admins can send messages in this group.', { code: 'forbidden' });
  if (group.isDirect) {
    const other = await GroupMember.findOne({ group: group._id, user: { $ne: req.user._id } }, { user: 1 }).lean();
    if (!other) throw fail(403, 'This conversation has ended.', { code: 'forbidden' });
    if ((await viewerBlocked(req)).has(idStr(other.user))) throw fail(403, 'You can’t message this person.', { code: 'blocked' });
  }
}

const coordsSchema = z.object({
  lat: z.coerce.number().finite().min(-90).max(90),
  lng: z.coerce.number().finite().min(-180).max(180),
  accuracy: z.coerce.number().finite().min(0).max(100000).nullish(),
});

/** File ids from attachments [{ id } | { fileId } | { url: '/api/files/<id>' }]. */
function attachmentIds(list) {
  if (!Array.isArray(list)) return [];
  return list.map((a) => {
    const raw = typeof a === 'string' ? a : a?.id || a?.fileId || (String(a?.url || '').match(/\/api\/files\/([a-f0-9]{24})$/i) || [])[1];
    return isId(String(raw || '')) ? String(raw) : null;
  });
}

/**
 * Creates, publishes and notifies one new message. `fields` are already validated. Returns the Message (lean).
 * Handles clientId retries: the same clientId from the same sender returns the first message.
 */
async function createAndAnnounce(req, group, fields, { preview } = {}) {
  let msg;
  try {
    msg = (await Message.create({ group: group._id, sender: req.user._id, createdAt: new Date(), ...fields })).toObject();
  } catch (err) {
    if (err?.code === 11000 && fields.clientId) {
      const existing = await Message.findOne({ sender: req.user._id, clientId: fields.clientId }).lean();
      if (existing) return { msg: existing, duplicate: true };
    }
    throw err;
  }
  const member = await GroupMember.findOne({ group: group._id, user: req.user._id });
  await Promise.all([
    recordLastMessage(msg, preview || {}),
    member ? markRead(member, msg) : null,
  ]);
  await publishMessage(msg, 'message:new');
  await notifyNewMessage(group, msg, req.user, { preview: preview?.line });
  return { msg, duplicate: false };
}

// ================================================================== messages

/**
 * GET /api/groups/:id/messages?before|after|around=<msgId>&limit=40
 * → { messages (oldest first), hasMore (older exist), hasMoreNewer, firstUnreadId, readers: { userId: lastReadMessageId } }
 */
r.get('/groups/:id/messages', requireAuth, async (req, res) => {
  const { group, member } = await requireMember(req, req.params.id);
  const limit = clampInt(req.query.limit, 1, 100, 40);
  const base = { group: group._id };
  const older = async (c, n) => {
    const q = c ? { ...base, $or: [{ createdAt: { $lt: c.createdAt } }, { createdAt: c.createdAt, _id: { $lt: c._id } }] } : base;
    const rows = await Message.find(q).sort({ createdAt: -1, _id: -1 }).limit(n + 1).lean();
    return { rows: rows.slice(0, n).reverse(), more: rows.length > n };
  };
  const newer = async (c, n) => {
    const q = { ...base, $or: [{ createdAt: { $gt: c.createdAt } }, { createdAt: c.createdAt, _id: { $gt: c._id } }] };
    const rows = await Message.find(q).sort({ createdAt: 1, _id: 1 }).limit(n + 1).lean();
    return { rows: rows.slice(0, n), more: rows.length > n };
  };
  let rows;
  let hasMore = false;
  let hasMoreNewer = false;
  const { before, after, around } = req.query;
  if (before) {
    const c = await loadMessage(group, before);
    const o = await older(c, limit);
    rows = o.rows; hasMore = o.more; hasMoreNewer = true;
  } else if (after) {
    const c = await loadMessage(group, after);
    const n = await newer(c, limit);
    rows = n.rows; hasMoreNewer = n.more; hasMore = true;
  } else if (around) {
    const c = await loadMessage(group, around);
    const half = Math.floor(limit / 2);
    const [o, n] = await Promise.all([older(c, half), newer(c, Math.max(0, limit - half - 1))]);
    rows = [...o.rows, c, ...n.rows]; hasMore = o.more; hasMoreNewer = n.more;
  } else {
    const o = await older(null, limit);
    rows = o.rows; hasMore = o.more;
  }
  const blockedIds = await viewerBlocked(req);
  let firstUnreadId = null;
  if (!before && !after) {
    const since = member.lastReadAt || member.joinedAt;
    const first = await Message.findOne(
      { group: group._id, ...(since ? { createdAt: { $gt: since } } : {}), sender: { $ne: req.user._id, $nin: [...blockedIds].map(oid) }, type: { $ne: 'system' }, deletedAt: null },
      { _id: 1 }
    ).sort({ createdAt: 1, _id: 1 }).lean();
    firstUnreadId = first ? idStr(first) : null;
  }
  const readerRows = await GroupMember.find({ group: group._id, user: { $ne: req.user._id }, lastReadMessageId: { $ne: null } }, { user: 1, lastReadMessageId: 1 })
    .sort({ lastReadAt: -1 }).limit(200).lean();
  const readers = {};
  readerRows.filter((m) => !blockedIds.has(idStr(m.user))).forEach((m) => { readers[idStr(m.user)] = idStr(m.lastReadMessageId); });
  res.json({ messages: await messageViews(rows, req.user, { blockedIds }), hasMore, hasMoreNewer, firstUnreadId, readers });
});

const sendSchema = z.object({
  clientId: z.string().trim().min(1).max(64).regex(/^[\w:.-]+$/, 'Invalid clientId').optional(),
  type: z.enum(['text', 'link', 'spot', 'location', 'photo', 'file']).default('text'),
  text: z.string().optional().default(''),
  replyTo: z.string().nullish(),
  mentions: z.array(z.string()).max(50).optional().default([]),
  spotId: z.string().nullish(),
  location: coordsSchema.extend({ label: z.string().max(200).optional() }).nullish(),
  attachments: z.array(z.any()).max(MAX_PHOTOS).optional().default([]),
});

/**
 * POST /api/groups/:id/messages { clientId, type, text, replyTo, mentions, spotId, location, attachments }
 * → 201 { message } (200 { message, duplicate: true } when this clientId was already sent)
 */
r.post('/groups/:id/messages', requireAuth, async (req, res) => {
  const { group, member } = await requireMember(req, req.params.id);
  const parsed = sendSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw bad('That message couldn’t be sent. Check what you entered.', { code: 'invalid' });
  const d = parsed.data;
  if (d.clientId) {
    const existing = await Message.findOne({ sender: req.user._id, clientId: d.clientId }).lean();
    if (existing) {
      if (idStr(existing.group) !== idStr(group)) throw bad('That clientId was already used.', { code: 'invalid' });
      return res.status(200).json({ message: await viewOne(req, existing), duplicate: true });
    }
  }
  await assertCanSend(req, group, member);
  if (tooLong(d.text)) throw bad(`Messages can be up to ${MAX_TEXT.toLocaleString('en-US')} characters.`, { code: 'too_long' });
  const text = sanitizeText(d.text);
  const fields = { type: d.type, text, clientId: d.clientId };
  const preview = {};

  if (d.replyTo) {
    if (!isId(String(d.replyTo))) throw bad('The message you replied to isn’t available.');
    const target = await Message.findOne({ _id: oid(d.replyTo), group: group._id, deletedAt: null, type: { $ne: 'system' } }, { _id: 1 }).lean();
    if (!target) throw bad('The message you replied to isn’t available.');
    fields.replyTo = target._id;
  }

  switch (d.type) {
    case 'text':
      if (!text) throw bad('Write a message first.', { code: 'empty' });
      break;
    case 'link': {
      if (!text) throw bad('Write a message first.', { code: 'empty' });
      const url = firstUrl(text);
      if (!url) { fields.type = 'text'; break; }
      try {
        fields.link = await fetchPreview(url);
      } catch {
        fields.link = { url, title: null, description: null, image: null, siteName: null };
      }
      break;
    }
    case 'spot': {
      if (!isId(String(d.spotId || ''))) throw bad('Pick a spot to share.');
      const spot = await Spot.findById(d.spotId, { name: 1 }).lean();
      if (!spot) throw bad('That spot doesn’t exist anymore.');
      fields.spot = spot._id;
      preview.spotName = spot.name;
      break;
    }
    case 'location': {
      if (!d.location) throw bad('Your location wasn’t included. Try again.');
      const { lat, lng, accuracy, label } = d.location;
      fields.location = { lat, lng, accuracy: accuracy ?? null, label: sanitizeText(label || '', { max: 80 }), nearestSpot: await nearestSpot(lat, lng) };
      break;
    }
    case 'photo':
    case 'file': {
      const ids = attachmentIds(d.attachments);
      if (!ids.length || ids.some((x) => !x)) throw bad(d.type === 'photo' ? 'Add a photo first.' : 'Add a file first.');
      if (d.type === 'file' && ids.length !== 1) throw bad('Send one file at a time.');
      if (new Set(ids).size !== ids.length) throw bad('The same file is attached twice.');
      const files = await ChatFile.find({ _id: { $in: ids.map(oid) }, owner: req.user._id, group: group._id }, { data: 0 }).lean();
      if (files.length !== ids.length) throw bad('One of those uploads couldn’t be found. Attach it again.');
      if (files.some((f) => f.kind !== (d.type === 'photo' ? 'photo' : 'file') && !(d.type === 'file' && f.kind === 'photo'))) {
        throw bad('Photos and files go in separate messages.');
      }
      if (await Message.exists({ 'attachments.fileId': { $in: files.map((f) => f._id) } })) throw bad('That upload was already sent. Attach it again to send it twice.');
      const byId = new Map(files.map((f) => [idStr(f), f]));
      fields.attachments = ids.map((id) => ({ ...attachmentOf(byId.get(id)), fileId: byId.get(id)._id }));
      break;
    }
    default:
      throw bad('That kind of message can’t be sent here.');
  }

  const mentions = await resolveMentions(group, member, text, d.mentions);
  Object.assign(fields, mentions);
  await checkSendRate(group, member, req.user._id);
  const { msg, duplicate } = await createAndAnnounce(req, group, fields, { preview });
  res.status(duplicate ? 200 : 201).json({ message: await viewOne(req, msg), ...(duplicate ? { duplicate: true } : {}) });
});

/** PATCH /api/groups/:id/messages/:mid { text, mentions } — own text / link messages only. → { message } */
r.patch('/groups/:id/messages/:mid', requireAuth, async (req, res) => {
  const { group, member } = await requireMember(req, req.params.id);
  const msg = await loadMessage(group, req.params.mid);
  if (idStr(msg.sender) !== idStr(req.user)) throw fail(403, 'You can only edit your own messages.', { code: 'forbidden' });
  if (msg.deletedAt) throw fail(409, 'That message was deleted.', { code: 'deleted' });
  if (!['text', 'link'].includes(msg.type)) throw bad('Only text messages can be edited.');
  const raw = req.body?.text;
  if (typeof raw !== 'string') throw bad('Write a message first.', { code: 'empty' });
  if (tooLong(raw)) throw bad(`Messages can be up to ${MAX_TEXT.toLocaleString('en-US')} characters.`, { code: 'too_long' });
  const text = sanitizeText(raw);
  if (!text) throw bad('A message can’t be empty. Delete it instead.', { code: 'empty' });
  const set = { text, editedAt: new Date(), ...(await resolveMentions(group, member, text, req.body?.mentions)) };
  const url = firstUrl(text);
  if (msg.type === 'link' && url !== msg.link?.url) {
    if (!url) { set.type = 'text'; set.link = null; } else {
      try { set.link = await fetchPreview(url); } catch { set.link = { url, title: null, description: null, image: null, siteName: null }; }
    }
  }
  const updated = await Message.findOneAndUpdate({ _id: msg._id }, { $set: set }, { returnDocument: 'after' }).lean();
  const g = await Group.findById(group._id, { lastMessage: 1 }).lean();
  if (g?.lastMessage?.id && idStr(g.lastMessage.id) === idStr(msg)) {
    await Group.updateOne({ _id: group._id }, { $set: { 'lastMessage.preview': previewOf(updated) } });
  }
  await publishMessage(updated, 'message:update');
  res.json({ message: await viewOne(req, updated) });
});

/** DELETE /api/groups/:id/messages/:mid — own message, or any message as an admin / owner. → { message } */
r.delete('/groups/:id/messages/:mid', requireAuth, async (req, res) => {
  const { group, member } = await requireMember(req, req.params.id);
  const msg = await loadMessage(group, req.params.mid);
  if (msg.type === 'system') throw bad('Group updates can’t be deleted.');
  const mine = idStr(msg.sender) === idStr(req.user);
  if (!mine && (group.isDirect || !roleAtLeast(member.role, 'admin'))) throw fail(403, 'You can only delete your own messages.', { code: 'forbidden' });
  if (msg.deletedAt) return res.json({ message: await viewOne(req, msg) });
  const now = new Date();
  const updated = await Message.findOneAndUpdate(
    { _id: msg._id },
    { $set: { deletedAt: now, deletedBy: req.user._id, text: '', attachments: [], link: null, location: null, mentions: [], mentionsEveryone: false, reactions: [], pinnedAt: null, pinnedBy: null, ...(msg.live ? { 'live.endedAt': msg.live.endedAt || now } : {}) } },
    { returnDocument: 'after' }
  ).lean();
  await deleteUploads((msg.attachments || []).map((a) => a.fileId));
  if (msg.session) await StudySession.updateOne({ _id: msg.session, cancelledAt: null }, { $set: { cancelledAt: now } });
  if (msg.poll) await Poll.updateOne({ _id: msg.poll, closedAt: null }, { $set: { closedAt: now } });
  const g = await Group.findById(group._id, { lastMessage: 1 }).lean();
  if (g?.lastMessage?.id && idStr(g.lastMessage.id) === idStr(msg)) {
    await Group.updateOne({ _id: group._id }, { $set: { 'lastMessage.preview': 'Message deleted' } });
  }
  await publishMessage(updated, 'message:update');
  res.json({ message: await viewOne(req, updated) });
});

/** POST /api/groups/:id/messages/:mid/reactions { emoji } toggles the viewer's reaction. → { message } */
r.post('/groups/:id/messages/:mid/reactions', requireAuth, async (req, res) => {
  const { group } = await requireMember(req, req.params.id);
  const emoji = req.body?.emoji;
  if (!REACTION_EMOJI.includes(emoji)) throw bad('Pick one of the reactions.');
  const msg = await loadMessage(group, req.params.mid);
  if (msg.deletedAt || msg.type === 'system') throw fail(409, 'You can’t react to that message.', { code: 'deleted' });
  if (msg.sender && (await viewerBlocked(req)).has(idStr(msg.sender))) throw fail(404, MSG_NOT_FOUND);
  const me = req.user._id;
  const has = (msg.reactions || []).some((x) => x.emoji === emoji && (x.users || []).some((u) => idStr(u) === idStr(me)));
  if (has) {
    await Message.updateOne({ _id: msg._id }, { $pull: { 'reactions.$[r].users': me } }, { arrayFilters: [{ 'r.emoji': emoji }] });
    await Message.updateOne({ _id: msg._id }, { $pull: { reactions: { users: { $size: 0 } } } });
  } else {
    const done = await Message.updateOne({ _id: msg._id, 'reactions.emoji': emoji }, { $addToSet: { 'reactions.$.users': me } });
    if (!done.matchedCount) await Message.updateOne({ _id: msg._id, 'reactions.emoji': { $ne: emoji } }, { $push: { reactions: { emoji, users: [me] } } });
    if (!done.matchedCount) await Message.updateOne({ _id: msg._id, 'reactions.emoji': emoji }, { $addToSet: { 'reactions.$.users': me } });
  }
  const updated = await Message.findById(msg._id).lean();
  await publishMessage(updated, 'message:update');
  res.json({ message: await viewOne(req, updated) });
});

/** GET /api/groups/:id/messages/:mid/reactions → { reactions: [{ emoji, users: PersonCard[] }] } */
r.get('/groups/:id/messages/:mid/reactions', requireAuth, async (req, res) => {
  const { group } = await requireMember(req, req.params.id);
  const msg = await loadMessage(group, req.params.mid);
  const blocked = await viewerBlocked(req);
  const ids = [...new Set((msg.reactions || []).flatMap((x) => (x.users || []).map(idStr)))].filter((u) => !blocked.has(u));
  const users = ids.length ? await User.find({ _id: { $in: ids.map(oid) }, deactivatedAt: null }).lean() : [];
  const cards = new Map((await personCards(req.user._id, users)).map((c) => [c.id, c]));
  const reactions = REACTION_EMOJI.map((emoji) => ({
    emoji,
    users: [...new Set((msg.reactions || []).filter((x) => x.emoji === emoji).flatMap((x) => (x.users || []).map(idStr)))].map((u) => cards.get(u)).filter(Boolean),
  })).filter((x) => x.users.length);
  res.json({ reactions });
});

/** POST / DELETE /api/groups/:id/messages/:mid/pin (permission 'pin'). → { message } */
r.post('/groups/:id/messages/:mid/pin', requireAuth, async (req, res) => {
  const { group, member } = await requireMember(req, req.params.id);
  if (!can(group, member, 'pin')) throw fail(403, 'Only admins can pin messages in this group.', { code: 'forbidden' });
  const msg = await loadMessage(group, req.params.mid);
  if (msg.deletedAt || msg.type === 'system') throw bad('That message can’t be pinned.');
  if (msg.pinnedAt) return res.json({ message: await viewOne(req, msg) });
  if ((await Message.countDocuments({ group: group._id, pinnedAt: { $ne: null } })) >= MAX_PINS) throw fail(409, `A group can have up to ${MAX_PINS} pinned messages. Unpin one first.`, { code: 'too_many' });
  const updated = await Message.findOneAndUpdate({ _id: msg._id }, { $set: { pinnedAt: new Date(), pinnedBy: req.user._id } }, { returnDocument: 'after' }).lean();
  await publishMessage(updated, 'message:update');
  if (!group.isDirect) await systemMessage(group, 'pinned', { actor: req.user._id });
  res.json({ message: await viewOne(req, updated) });
});

r.delete('/groups/:id/messages/:mid/pin', requireAuth, async (req, res) => {
  const { group, member } = await requireMember(req, req.params.id);
  if (!can(group, member, 'pin')) throw fail(403, 'Only admins can unpin messages in this group.', { code: 'forbidden' });
  const msg = await loadMessage(group, req.params.mid);
  const updated = await Message.findOneAndUpdate({ _id: msg._id }, { $set: { pinnedAt: null, pinnedBy: null } }, { returnDocument: 'after' }).lean();
  await publishMessage(updated, 'message:update');
  res.json({ message: await viewOne(req, updated) });
});

/** POST /api/groups/:id/messages/:mid/forward { toGroupIds[] (≤ 5) } → { messages: MessageView[] } */
r.post('/groups/:id/messages/:mid/forward', requireAuth, async (req, res) => {
  const { group } = await requireMember(req, req.params.id);
  const msg = await loadMessage(group, req.params.mid);
  if (msg.deletedAt || !['text', 'link', 'photo', 'file', 'spot', 'location'].includes(msg.type)) throw bad('That message can’t be forwarded.');
  if (msg.sender && (await viewerBlocked(req)).has(idStr(msg.sender))) throw fail(404, MSG_NOT_FOUND);
  const targets = [...new Set((Array.isArray(req.body?.toGroupIds) ? req.body.toGroupIds : []).map(String))];
  if (!targets.length) throw bad('Pick a chat to forward to.');
  if (targets.length > 5) throw bad('Forward to up to 5 chats at a time.');
  // Check every target first so nothing is sent when one of them fails.
  const checked = [];
  for (const gid of targets) {
    const t = await requireMember(req, gid);
    await assertCanSend(req, t.group, t.member);
    await checkSendRate(t.group, t.member, req.user._id);
    checked.push(t);
  }
  const out = [];
  for (const t of checked) {
    const fields = { type: msg.type, text: msg.text || '', link: msg.link || null, spot: msg.spot || null, location: msg.location || null, forwarded: true };
    if (msg.attachments?.length) {
      fields.attachments = [];
      for (const a of msg.attachments) {
        const copy = a.fileId ? await copyUpload(a.fileId, { owner: req.user._id, group: t.group._id }) : null;
        if (copy) fields.attachments.push({ ...attachmentOf(copy), fileId: copy._id });
      }
      if (!fields.attachments.length) continue;
    }
    const spotName = msg.spot ? (await Spot.findById(msg.spot, { name: 1 }).lean())?.name : null;
    const { msg: created } = await createAndAnnounce(req, t.group, fields, { preview: { spotName } });
    out.push(created);
  }
  res.status(201).json({ messages: await messageViews(out, req.user, { blockedIds: await viewerBlocked(req) }) });
});

/** POST /api/groups/:id/messages/:mid/report { reason } → 201 { ok } */
r.post('/groups/:id/messages/:mid/report', requireAuth, async (req, res) => {
  const { group } = await requireMember(req, req.params.id);
  const msg = await loadMessage(group, req.params.mid);
  const reason = sanitizeText(req.body?.reason || '', { max: 500 });
  if (reason.length < 3) throw bad('Tell us briefly what’s wrong.', { fields: { reason: 'Write at least a few words' } });
  if (idStr(msg.sender) === idStr(req.user)) throw bad('You can’t report your own message.');
  const sender = msg.sender ? await User.findById(msg.sender, { username: 1 }).lean() : null;
  await Feedback.create({
    user: req.user._id,
    kind: 'report',
    subject: `Message in ${group.isDirect ? 'a direct message' : `group “${group.name}”`}`.slice(0, 120),
    message: [reason, '', `Message ${idStr(msg)} in group ${idStr(group)}${sender ? ` from @${sender.username}` : ''}:`, (msg.text || `[${msg.type}]`).slice(0, 1200)].join('\n').slice(0, 2000),
    page: `/groups/${idStr(group)}`,
    replyTo: req.user.email || '',
  });
  res.status(201).json({ ok: true });
});

/** GET /api/groups/:id/messages/:mid/seen → { users: PersonCard[] } (members whose read position is at or past it) */
r.get('/groups/:id/messages/:mid/seen', requireAuth, async (req, res) => {
  const { group } = await requireMember(req, req.params.id);
  const msg = await loadMessage(group, req.params.mid);
  const blocked = await viewerBlocked(req);
  const rows = await GroupMember.find({ group: group._id, lastReadAt: { $gte: msg.createdAt }, user: { $nin: [msg.sender, req.user._id].filter(Boolean) } }, { user: 1 })
    .sort({ lastReadAt: 1 }).limit(200).lean();
  const ids = rows.map((x) => x.user).filter((u) => !blocked.has(idStr(u)));
  const users = ids.length ? await User.find({ _id: { $in: ids }, deactivatedAt: null }).lean() : [];
  res.json({ users: await personCards(req.user._id, users) });
});

// ================================================================== reads, unread, search, shared

/** POST /api/groups/:id/read { messageId } → { unread, mentioned } */
r.post('/groups/:id/read', requireAuth, async (req, res) => {
  const { group, member } = await requireMember(req, req.params.id);
  const msg = await loadMessage(group, req.body?.messageId);
  const moved = await markRead(member, msg);
  const fresh = await GroupMember.findById(member._id).lean();
  const counts = (await unreadFor(req.user._id, [fresh], { blockedIds: await viewerBlocked(req) })).get(idStr(group)) || { unread: 0, mentioned: false };
  if (moved) {
    await Promise.all([
      publish(`group:${idStr(group)}`, 'read', { groupId: idStr(group), userId: idStr(req.user), messageId: idStr(msg) }),
      publish(`user:${idStr(req.user)}`, 'unread', { groupId: idStr(group), unread: counts.unread, mentioned: counts.mentioned }),
    ]);
  }
  res.json({ unread: counts.unread, mentioned: counts.mentioned });
});

/** GET /api/chat/unread → { total, groups: { [groupId]: n }, mentioned: { [groupId]: true } } (total skips muted chats) */
r.get('/chat/unread', requireAuth, async (req, res) => {
  const members = await GroupMember.find({ user: req.user._id }).lean();
  const counts = await unreadFor(req.user._id, members, { blockedIds: await viewerBlocked(req) });
  const groups = {};
  const mentioned = {};
  let total = 0;
  for (const m of members) {
    const c = counts.get(idStr(m.group));
    if (!c?.unread) continue;
    groups[idStr(m.group)] = c.unread;
    if (c.mentioned) mentioned[idStr(m.group)] = true;
    if (!isMuted(m) && m.notify !== 'none') total += c.unread;
  }
  res.json({ total, groups, mentioned });
});

/** GET /api/chat/sync?since=<ISO> → { events: [{ id, event, room, payload, at }], truncated } for my rooms only */
r.get('/chat/sync', requireAuth, async (req, res) => {
  const since = new Date(String(req.query.since || ''));
  if (Number.isNaN(since.getTime())) throw bad('Send since as an ISO date.');
  const members = await GroupMember.find({ user: req.user._id }, { group: 1 }).lean();
  const rooms = [`user:${idStr(req.user)}`, ...members.map((m) => `group:${idStr(m.group)}`)];
  const out = await eventsSince(rooms, since);
  res.json({ events: out.events, truncated: !!out.truncated, now: new Date().toISOString() });
});

const SEARCH_TYPES = ['text', 'photo', 'spot', 'file', 'link', 'session', 'poll', 'location'];

/** GET /api/groups/:id/search?q=&from=<username>&type=&cursor=<msgId> → { messages (newest first), nextCursor } */
r.get('/groups/:id/search', requireAuth, async (req, res) => {
  const { group } = await requireMember(req, req.params.id);
  const q = sanitizeText(req.query.q || '', { max: 100 });
  const type = req.query.type ? String(req.query.type) : '';
  if (type && !SEARCH_TYPES.includes(type)) throw bad('Unknown message type.');
  const blocked = await viewerBlocked(req);
  const filter = { group: group._id, deletedAt: null, type: type || { $ne: 'system' }, sender: { $nin: [...blocked].map(oid) } };
  if (req.query.from) {
    const u = await User.findOne({ usernameLower: String(req.query.from).replace(/^@/, '').toLowerCase() }, { _id: 1 }).lean();
    if (!u || blocked.has(idStr(u))) return res.json({ messages: [], nextCursor: null });
    filter.sender = u._id;
  }
  if (q) {
    const re = new RegExp(escapeRe(q), 'i');
    filter.$or = [{ text: re }, { 'attachments.name': re }, { 'link.title': re }, { 'location.label': re }];
  }
  if (!q && !type && !req.query.from) return res.json({ messages: [], nextCursor: null });
  if (req.query.cursor) {
    const c = await loadMessage(group, req.query.cursor);
    filter.$and = [{ $or: [{ createdAt: { $lt: c.createdAt } }, { createdAt: c.createdAt, _id: { $lt: c._id } }] }];
  }
  const limit = 30;
  const rows = await Message.find(filter).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).lean();
  const page = rows.slice(0, limit);
  res.json({ messages: await messageViews(page, req.user, { blockedIds: blocked }), nextCursor: rows.length > limit ? idStr(page[page.length - 1]) : null });
});

/**
 * GET /api/groups/:id/shared?tab=spots|sessions|photos|files|links&cursor= → { items, nextCursor }
 *   spots:    { messageId, at, senderName, spot: SpotCard-lite }
 *   sessions: SessionView (newest start first)
 *   photos:   { messageId, at, senderName, url, width, height, name }
 *   files:    { messageId, at, senderName, url, name, size, contentType }
 *   links:    { messageId, at, senderName, link }
 */
r.get('/groups/:id/shared', requireAuth, async (req, res) => {
  const { group } = await requireMember(req, req.params.id);
  const tab = String(req.query.tab || 'photos');
  const blocked = await viewerBlocked(req);
  const limit = 30;
  if (tab === 'sessions') {
    const filter = { group: group._id };
    if (req.query.cursor) {
      if (!isId(String(req.query.cursor))) throw bad('Bad cursor.');
      const c = await StudySession.findOne({ _id: oid(req.query.cursor), group: group._id }).lean();
      if (c) filter.$or = [{ startsAt: { $lt: c.startsAt } }, { startsAt: c.startsAt, _id: { $lt: c._id } }];
    }
    const rows = await StudySession.find(filter).sort({ startsAt: -1, _id: -1 }).limit(limit + 1).lean();
    const page = rows.slice(0, limit);
    const items = await Promise.all(page.map((s) => sessionView(s, req.user, { blockedIds: blocked })));
    return res.json({ items, nextCursor: rows.length > limit ? idStr(page[page.length - 1]) : null });
  }
  const byTab = {
    spots: { type: 'spot' },
    photos: { 'attachments.kind': 'photo' },
    files: { 'attachments.kind': 'file' },
    links: { 'link.url': { $type: 'string' } },
  };
  if (!byTab[tab]) throw bad('Unknown tab.');
  const filter = { group: group._id, deletedAt: null, sender: { $nin: [...blocked].map(oid) }, ...byTab[tab] };
  if (req.query.cursor) {
    const c = await loadMessage(group, req.query.cursor);
    filter.$or = [{ createdAt: { $lt: c.createdAt } }, { createdAt: c.createdAt, _id: { $lt: c._id } }];
  }
  const rows = await Message.find(filter).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).lean();
  const page = rows.slice(0, limit);
  const senders = await User.find({ _id: { $in: page.map((m) => m.sender).filter(Boolean) } }).lean();
  const nameOf = new Map((await personCards(req.user._id, senders)).map((c) => [c.id, c.name]));
  const spots = tab === 'spots' ? await Spot.find({ _id: { $in: page.map((m) => m.spot).filter(Boolean) } }).lean() : [];
  const spotById = new Map(spots.map((s) => [idStr(s), s]));
  const items = [];
  for (const m of page) {
    const head = { messageId: idStr(m), at: m.createdAt, senderName: nameOf.get(idStr(m.sender)) || null };
    if (tab === 'spots') { const s = spotById.get(idStr(m.spot)); if (s) items.push({ ...head, spot: spotLite(s) }); }
    if (tab === 'links') items.push({ ...head, link: { url: m.link.url, title: m.link.title || null, description: m.link.description || null, image: m.link.image || null, siteName: m.link.siteName || null } });
    if (tab === 'photos') (m.attachments || []).filter((a) => a.kind === 'photo').forEach((a) => items.push({ ...head, url: a.url, width: a.width ?? null, height: a.height ?? null, name: a.name }));
    if (tab === 'files') (m.attachments || []).filter((a) => a.kind === 'file').forEach((a) => items.push({ ...head, url: a.url, name: a.name, size: a.size, contentType: a.contentType }));
  }
  if (tab === 'spots') await decorateSpots(req.user, items.map((i) => i.spot));
  res.json({ items, nextCursor: rows.length > limit ? idStr(page[page.length - 1]) : null });
});

// ================================================================== uploads and files

/**
 * POST /api/groups/:id/uploads — one photo or file, as a raw body (Content-Type: the file's type; name in
 * ?name= or the X-File-Name header, URL-encoded) or multipart/form-data with one file field.
 * → 201 { attachment: { id, kind, url, name, size, contentType, width, height } }
 * Then send it: POST …/messages { type: 'photo' | 'file', attachments: [{ id }] }.
 */
r.post('/groups/:id/uploads', requireAuth, express.raw({ type: () => true, limit: MAX_FILE_BYTES + 256 * 1024 }), async (req, res) => {
  const { group, member } = await requireMember(req, req.params.id);
  await assertCanSend(req, group, member);
  const since = new Date(Date.now() - 60 * 60 * 1000);
  if ((await ChatFile.countDocuments({ owner: req.user._id, createdAt: { $gt: since } })) >= UPLOADS_PER_HOUR) {
    throw fail(429, 'You’ve uploaded a lot this hour. Try again later.', { code: 'rate_limited', retryAfter: 600 });
  }
  const type = String(req.get('content-type') || '');
  let buffer = req.body;
  let name = String(req.query.name || req.get('x-file-name') || '');
  try { name = decodeURIComponent(name); } catch { /* keep as sent */ }
  if (type.toLowerCase().startsWith('multipart/form-data')) {
    const part = readMultipart(req.body, type);
    if (!part) throw bad('Choose a photo or file to send.');
    buffer = part.buffer;
    name = part.name || name;
  }
  const want = req.query.kind === 'photo' ? 'photo' : undefined;
  const file = await saveUpload({ buffer: Buffer.isBuffer(buffer) ? buffer : Buffer.alloc(0), name, owner: req.user._id, group: group._id, want });
  res.status(201).json({ attachment: { id: idStr(file), ...attachmentOf(file) } });
});

/** GET /api/files/:id — the bytes, for members of the file's group only (404 otherwise). */
r.get('/files/:id', requireAuth, async (req, res) => {
  const missing = () => res.status(404).json({ error: 'That file isn’t available.' });
  if (!isId(String(req.params.id))) return missing();
  const file = await ChatFile.findById(req.params.id, { data: 0 }).lean();
  if (!file) return missing();
  const member = await membershipOf(file.group, req.user._id);
  if (!member) return missing();
  if (idStr(file.owner) !== idStr(req.user)) {
    if ((await viewerBlocked(req)).has(idStr(file.owner))) return missing();
    if (!(await Message.exists({ group: file.group, 'attachments.fileId': file._id, deletedAt: null }))) return missing();
  }
  const opened = await openUpload(file);
  if (!opened) return missing();
  const ascii = file.name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const inline = file.kind === 'photo' && req.query.download !== '1';
  res.set('Content-Type', file.contentType);
  res.set('Content-Length', String(opened.size));
  res.set('Cache-Control', 'private, max-age=3600');
  res.set('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.name)}`);
  res.set('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
  res.set('Cross-Origin-Resource-Policy', 'same-origin');
  if (Buffer.isBuffer(opened.body)) return res.send(opened.body);
  opened.body.on('error', () => res.destroy());
  opened.body.pipe(res);
});

/** GET /api/links/preview?url= → { url, title, description, image, siteName } (400 blocked/invalid, 422 no preview) */
r.get('/links/preview', requireAuth, previewLimit, async (req, res) => {
  try {
    res.json(await fetchPreview(String(req.query.url || '')));
  } catch (err) {
    if (!(err instanceof PreviewError)) throw err;
    const status = err.code === 'invalid' || err.code === 'blocked' ? 400 : 422;
    res.status(status).json({ error: err.message, code: err.code });
  }
});

// ================================================================== study sessions

const sessionSchema = z.object({
  spotId: z.string(),
  startsAt: z.iso.datetime({ offset: true }),
  endsAt: z.iso.datetime({ offset: true }),
  note: z.string().max(400).optional().default(''),
});

async function loadSession(req, sid) {
  if (!isId(String(sid || ''))) throw fail(404, 'That study session isn’t available.');
  const s = await StudySession.findById(sid).lean();
  if (!s) throw fail(404, 'That study session isn’t available.');
  const { group, member } = await requireMember(req, s.group);
  return { session: s, group, member };
}

/** POST /api/groups/:id/sessions { spotId, startsAt, endsAt, note } → 201 { message, session } */
r.post('/groups/:id/sessions', requireAuth, async (req, res) => {
  const { group, member } = await requireMember(req, req.params.id);
  if (!can(group, member, 'createSessions')) throw fail(403, 'Only admins can plan study sessions in this group.', { code: 'forbidden' });
  await assertCanSend(req, group, member);
  const parsed = sessionSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw bad('Pick a spot, a day and a start and end time.', { code: 'invalid' });
  const d = parsed.data;
  if (tooLong(d.note, 280)) throw bad('Keep the note under 280 characters.', { fields: { note: 'Keep the note under 280 characters' } });
  const startsAt = new Date(d.startsAt);
  const endsAt = new Date(d.endsAt);
  const now = Date.now();
  if (startsAt.getTime() < now - 5 * 60 * 1000) throw bad('Pick a start time that hasn’t passed.', { fields: { startsAt: 'That time has passed' } });
  if (startsAt.getTime() > now + 90 * 24 * 3600 * 1000) throw bad('Plan sessions up to 90 days ahead.', { fields: { startsAt: 'Too far ahead' } });
  if (endsAt <= startsAt) throw bad('The session has to end after it starts.', { fields: { endsAt: 'End after the start' } });
  if (endsAt.getTime() - startsAt.getTime() > 12 * 3600 * 1000) throw bad('Sessions can be up to 12 hours long.', { fields: { endsAt: 'Up to 12 hours' } });
  if (!isId(d.spotId)) throw bad('Pick a spot.', { fields: { spotId: 'Pick a spot' } });
  const spot = await Spot.findById(d.spotId, { name: 1 }).lean();
  if (!spot) throw bad('That spot doesn’t exist anymore.', { fields: { spotId: 'Pick another spot' } });
  await checkSendRate(group, member, req.user._id);
  const session = await StudySession.create({
    group: group._id, spot: spot._id, startsAt, endsAt, note: sanitizeText(d.note, { max: 280 }), createdBy: req.user._id,
    rsvps: [{ user: req.user._id, status: 'going', at: new Date() }],
  });
  const { msg } = await createAndAnnounce(req, group, { type: 'session', session: session._id, text: '' }, { preview: { spotName: spot.name } });
  await StudySession.updateOne({ _id: session._id }, { $set: { message: msg._id } });
  const view = await viewOne(req, msg);
  res.status(201).json({ message: view, session: view.session });
});

/** GET /api/sessions/upcoming?scope=public-map|mine → { sessions: [{ id, spot, startsAt, endsAt, note, group, goingCount }] } */
r.get('/sessions/upcoming', requireAuth, async (req, res) => {
  const scope = String(req.query.scope || 'public-map');
  const now = new Date();
  let groupFilter;
  if (scope === 'mine') {
    const members = await GroupMember.find({ user: req.user._id }, { group: 1 }).lean();
    groupFilter = { _id: { $in: members.map((m) => m.group) } };
  } else if (scope === 'public-map') {
    groupFilter = { privacy: 'public', isDirect: { $ne: true } };
  } else throw bad('Unknown scope.');
  const groups = await Group.find(groupFilter, { name: 1, memberCount: 1, privacy: 1, isDirect: 1 }).lean();
  if (!groups.length) return res.json({ sessions: [] });
  const gById = new Map(groups.map((g) => [idStr(g), g]));
  const rows = await StudySession.find({ group: { $in: groups.map((g) => g._id) }, cancelledAt: null, endsAt: { $gt: now }, startsAt: { $lt: new Date(now.getTime() + 14 * 24 * 3600 * 1000) } })
    .sort({ startsAt: 1 }).limit(200).lean();
  const spots = await Spot.find({ _id: { $in: rows.map((s) => s.spot) } }).lean();
  const sById = new Map(spots.map((s) => [idStr(s), s]));
  res.json({
    sessions: rows.filter((s) => sById.has(idStr(s.spot))).map((s) => {
      const g = gById.get(idStr(s.group));
      const spot = spotLite(sById.get(idStr(s.spot)), now);
      return {
        id: idStr(s),
        spot: { id: spot.id, name: spot.name, category: spot.category, isOfficial: spot.isOfficial, lat: spot.lat, lng: spot.lng },
        startsAt: s.startsAt,
        endsAt: s.endsAt,
        note: scope === 'mine' ? s.note || '' : '',
        group: { id: idStr(g), name: g.isDirect ? 'Direct message' : g.name, memberCount: g.memberCount || 0, privacy: g.isDirect ? 'private' : g.privacy },
        goingCount: (s.rsvps || []).filter((x) => x.status === 'going').length,
      };
    }),
  });
});

/** GET /api/sessions/:sid → { session } */
r.get('/sessions/:sid', requireAuth, async (req, res) => {
  const { session } = await loadSession(req, req.params.sid);
  res.json({ session: await sessionView(session, req.user, { blockedIds: await viewerBlocked(req) }) });
});

/** POST /api/sessions/:sid/rsvp { status: 'going' | 'maybe' | 'no' | null } → { session } */
r.post('/sessions/:sid/rsvp', requireAuth, async (req, res) => {
  const { session } = await loadSession(req, req.params.sid);
  const status = req.body?.status ?? null;
  if (status !== null && !['going', 'maybe', 'no'].includes(status)) throw bad('Pick going, maybe or can’t go.');
  if (session.cancelledAt) throw fail(409, 'That session was cancelled.', { code: 'cancelled' });
  if (new Date(session.endsAt) <= new Date()) throw fail(409, 'That session is over.', { code: 'ended' });
  await StudySession.updateOne({ _id: session._id }, { $pull: { rsvps: { user: req.user._id } } });
  if (status) await StudySession.updateOne({ _id: session._id }, { $push: { rsvps: { user: req.user._id, status, at: new Date() } } });
  const fresh = await StudySession.findById(session._id).lean();
  await publishParent(fresh.message);
  res.json({ session: await sessionView(fresh, req.user, { blockedIds: await viewerBlocked(req) }) });
});

/** DELETE /api/sessions/:sid — cancel (creator, or a group admin / owner). → { session } */
r.delete('/sessions/:sid', requireAuth, async (req, res) => {
  const { session, group, member } = await loadSession(req, req.params.sid);
  if (idStr(session.createdBy) !== idStr(req.user) && !roleAtLeast(member.role, 'admin')) throw fail(403, 'Only the person who planned it or an admin can cancel this session.', { code: 'forbidden' });
  if (!session.cancelledAt) {
    await StudySession.updateOne({ _id: session._id }, { $set: { cancelledAt: new Date() } });
    await publishParent(session.message);
    const spot = await Spot.findById(session.spot, { name: 1 }).lean();
    await systemMessage(group, 'session', { actor: req.user._id, detail: `cancelled the study session${spot ? ` at ${spot.name}` : ''}` });
  }
  const fresh = await StudySession.findById(session._id).lean();
  res.json({ session: await sessionView(fresh, req.user, { blockedIds: await viewerBlocked(req) }) });
});

// ================================================================== polls

const pollSchema = z.object({
  question: z.string().max(400),
  options: z.array(z.object({ text: z.string().max(200).optional().default(''), spotId: z.string().nullish() })).min(2).max(6),
  multiple: z.boolean().optional().default(false),
  closesAt: z.iso.datetime({ offset: true }).nullish(),
});

async function loadPoll(req, pid) {
  if (!isId(String(pid || ''))) throw fail(404, 'That poll isn’t available.');
  const p = await Poll.findById(pid).lean();
  if (!p) throw fail(404, 'That poll isn’t available.');
  const { group, member } = await requireMember(req, p.group);
  return { poll: p, group, member };
}

/** POST /api/groups/:id/polls { question, options: [{ text, spotId }], multiple, closesAt } → 201 { message, poll } */
r.post('/groups/:id/polls', requireAuth, async (req, res) => {
  const { group, member } = await requireMember(req, req.params.id);
  await assertCanSend(req, group, member);
  if (!can(group, member, 'createSessions')) throw fail(403, 'Only admins can start polls in this group.', { code: 'forbidden' });
  const parsed = pollSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw bad('A poll needs a question and 2 to 6 options.', { code: 'invalid' });
  const d = parsed.data;
  const question = sanitizeText(d.question, { max: 200 });
  if (!question || tooLong(d.question, 200)) throw bad('Ask a question (up to 200 characters).', { fields: { question: 'Up to 200 characters' } });
  const spotIds = d.options.map((o) => o.spotId).filter(Boolean);
  if (spotIds.some((s) => !isId(s))) throw bad('One of those spots doesn’t exist.');
  const spots = spotIds.length ? await Spot.find({ _id: { $in: spotIds.map(oid) } }, { name: 1 }).lean() : [];
  const spotById = new Map(spots.map((s) => [idStr(s), s]));
  const options = d.options.map((o, i) => {
    const spot = o.spotId ? spotById.get(String(o.spotId)) : null;
    if (o.spotId && !spot) throw bad('One of those spots doesn’t exist anymore.');
    if (tooLong(o.text, 80)) throw bad('Keep each option under 80 characters.');
    const text = sanitizeText(o.text, { max: 80 }) || spot?.name || '';
    if (!text) throw bad('Fill in every option or remove the empty ones.');
    return { id: `o${i + 1}`, text, spot: spot?._id || null, votes: [] };
  });
  if (new Set(options.map((o) => o.text.toLowerCase())).size !== options.length) throw bad('Two options are the same.');
  let closesAt = null;
  if (d.closesAt) {
    closesAt = new Date(d.closesAt);
    if (closesAt.getTime() <= Date.now() + 60 * 1000) throw bad('Pick a closing time in the future.', { fields: { closesAt: 'In the future' } });
    if (closesAt.getTime() > Date.now() + 30 * 24 * 3600 * 1000) throw bad('Polls can stay open up to 30 days.', { fields: { closesAt: 'Up to 30 days' } });
  }
  await checkSendRate(group, member, req.user._id);
  const poll = await Poll.create({ group: group._id, question, options, multiple: d.multiple, closesAt, createdBy: req.user._id });
  const { msg } = await createAndAnnounce(req, group, { type: 'poll', poll: poll._id, text: '' }, { preview: { pollQuestion: question } });
  await Poll.updateOne({ _id: poll._id }, { $set: { message: msg._id } });
  const view = await viewOne(req, msg);
  res.status(201).json({ message: view, poll: view.poll });
});

/** POST /api/polls/:pid/vote { optionIds[] } (empty = take my vote back) → { poll } */
r.post('/polls/:pid/vote', requireAuth, async (req, res) => {
  const { poll } = await loadPoll(req, req.params.pid);
  const ids = [...new Set((Array.isArray(req.body?.optionIds) ? req.body.optionIds : []).map(String))];
  const valid = new Set(poll.options.map((o) => o.id));
  if (ids.some((x) => !valid.has(x))) throw bad('That option isn’t in this poll.');
  if (!poll.multiple && ids.length > 1) throw bad('This poll takes one answer.');
  const now = new Date();
  if (pollClosed(poll, now)) throw fail(409, 'This poll is closed.', { code: 'closed' });
  const open = { _id: poll._id, closedAt: null, $or: [{ closesAt: null }, { closesAt: { $gt: now } }] };
  const pulled = await Poll.updateOne(open, { $pull: { 'options.$[].votes': req.user._id } });
  if (!pulled.matchedCount) throw fail(409, 'This poll is closed.', { code: 'closed' });
  if (ids.length) await Poll.updateOne(open, { $addToSet: { 'options.$[o].votes': req.user._id } }, { arrayFilters: [{ 'o.id': { $in: ids } }] });
  const fresh = await Poll.findById(poll._id).lean();
  await publishParent(fresh.message);
  res.json({ poll: await pollView(fresh, req.user) });
});

/** POST /api/polls/:pid/close — the creator or an admin / owner. → { poll } */
r.post('/polls/:pid/close', requireAuth, async (req, res) => {
  const { poll, member } = await loadPoll(req, req.params.pid);
  if (idStr(poll.createdBy) !== idStr(req.user) && !roleAtLeast(member.role, 'admin')) throw fail(403, 'Only the person who asked or an admin can close this poll.', { code: 'forbidden' });
  if (!poll.closedAt) {
    const now = new Date();
    const closedAt = poll.closesAt && new Date(poll.closesAt) < now ? poll.closesAt : now;
    await Poll.updateOne({ _id: poll._id, closedAt: null }, { $set: { closedAt } });
    await publishParent(poll.message);
  }
  res.json({ poll: await pollView(await Poll.findById(poll._id).lean(), req.user) });
});

/** GET /api/polls/:pid → { poll } */
r.get('/polls/:pid', requireAuth, async (req, res) => {
  const { poll } = await loadPoll(req, req.params.pid);
  res.json({ poll: await pollView(poll, req.user) });
});

// ================================================================== live location

const liveStartSchema = coordsSchema.extend({ duration: z.enum(['15m', '1h', 'until_stopped']) });

/** POST /api/groups/:id/live { duration: '15m' | '1h' | 'until_stopped', lat, lng, accuracy } → 201 { message } */
r.post('/groups/:id/live', requireAuth, async (req, res) => {
  const { group, member } = await requireMember(req, req.params.id);
  await assertCanSend(req, group, member);
  const parsed = liveStartSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw bad('Your location or the sharing time wasn’t included. Try again.', { code: 'invalid' });
  const { lat, lng, accuracy, duration } = parsed.data;
  await checkSendRate(group, member, req.user._id);
  const now = new Date();
  // One live share per person per chat: starting a new one ends the old one.
  const previous = await Message.find({ group: group._id, sender: req.user._id, type: 'live_location', 'live.endedAt': null, 'live.expiresAt': { $gt: now } }).lean();
  for (const p of previous) {
    const ended = await Message.findOneAndUpdate({ _id: p._id }, { $set: { 'live.endedAt': now } }, { returnDocument: 'after' }).lean();
    await publishMessage(ended, 'message:update');
  }
  const fields = {
    type: 'live_location',
    text: '',
    location: { lat, lng, accuracy: accuracy ?? null, label: '', nearestSpot: await nearestSpot(lat, lng) },
    live: { expiresAt: new Date(now.getTime() + LIVE_DURATIONS[duration]), endedAt: null, updatedAt: now },
  };
  const { msg } = await createAndAnnounce(req, group, fields);
  res.status(201).json({ message: await viewOne(req, msg) });
});

async function loadLive(req) {
  if (!isId(String(req.params.mid || ''))) throw fail(404, MSG_NOT_FOUND);
  const msg = await Message.findById(req.params.mid).lean();
  if (!msg || msg.type !== 'live_location') throw fail(404, MSG_NOT_FOUND);
  await requireMember(req, msg.group);
  if (idStr(msg.sender) !== idStr(req.user)) throw fail(403, 'Only the person sharing can update this location.', { code: 'forbidden' });
  return msg;
}

/** POST /api/live/:mid { lat, lng, accuracy } — sender only; 410 { code: 'ended' } once expired or stopped. → { message } */
r.post('/live/:mid', requireAuth, async (req, res) => {
  const msg = await loadLive(req);
  const now = new Date();
  if (msg.deletedAt || !liveView(msg.live, now).active) throw fail(410, 'Live location has ended.', { code: 'ended' });
  const parsed = coordsSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw bad('That location wasn’t valid.', { code: 'invalid' });
  if (msg.live.updatedAt && now - new Date(msg.live.updatedAt) < 2000) throw fail(429, 'Location updates are limited to one every 2 seconds.', { code: 'rate_limited', retryAfter: 2 });
  const { lat, lng, accuracy } = parsed.data;
  const updated = await Message.findOneAndUpdate(
    { _id: msg._id, 'live.endedAt': null, 'live.expiresAt': { $gt: now }, deletedAt: null },
    { $set: { 'location.lat': lat, 'location.lng': lng, 'location.accuracy': accuracy ?? null, 'location.nearestSpot': await nearestSpot(lat, lng), 'live.updatedAt': now } },
    { returnDocument: 'after' }
  ).lean();
  if (!updated) throw fail(410, 'Live location has ended.', { code: 'ended' });
  await publishMessage(updated, 'message:update');
  res.json({ message: await viewOne(req, updated) });
});

/** DELETE /api/live/:mid — stop sharing now. → { message } */
r.delete('/live/:mid', requireAuth, async (req, res) => {
  const msg = await loadLive(req);
  const now = new Date();
  let updated = msg;
  if (liveView(msg.live, now).active) {
    updated = await Message.findOneAndUpdate({ _id: msg._id }, { $set: { 'live.endedAt': now } }, { returnDocument: 'after' }).lean();
    await publishMessage(updated, 'message:update');
  }
  res.json({ message: await viewOne(req, updated) });
});

// ================================================================== errors

// eslint-disable-next-line no-unused-vars
r.use((err, req, res, next) => {
  if (err instanceof UploadError) return res.status(err.status).json({ error: err.message, code: 'bad_file' });
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'That file is over 4 MB. Send a smaller one.', code: 'too_large' });
  return groupErrors(err, req, res, next);
});
