import { decorateSpots } from './spotSaves.js';
import { isOfficialSource } from '../../../shared/spotSource.js';
import mongoose from 'mongoose';
import { Group, GroupMember, Message, StudySession, Poll, REACTION_EMOJI } from '../models/Group.js';
import { User } from '../models/User.js';
import { Spot } from '../models/Spot.js';
import { openStatus } from './hours.js';
import { displayNameOf, personCard, personCards, blockedEitherWay } from './friends.js';
import { resolveSettings } from './settings.js';
import { notify } from './notify.js';
import { HttpError, systemMessageView, setLastMessage, isMuted, roleAtLeast } from './groups.js';
import { publish } from '../realtime/index.js';

/*
 * Messaging: the one MessageView serializer (plus SessionView and PollView), the text sanitizer, publishing
 * message events and new-message notifications. Routes live in routes/messages.js.
 *
 * Blocking: a message whose sender is blocked either way (the viewer blocked them, or they blocked the viewer)
 * reaches the viewer only as a placeholder { blocked: true } with its content emptied, over REST and over sockets.
 */
const { ObjectId } = mongoose.Types;
const idStr = (v) => String(v?._id ?? v);
const oid = (v) => (v instanceof ObjectId ? v : new ObjectId(idStr(v)));
const isOid = (v) => typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v);

export const MAX_TEXT = 4000;
export const PREVIEW_CHARS = 120;
export const BLOCKED_TEXT = 'Message from a blocked user';
export const NOTIFY_GAP_MS = 2 * 60 * 1000; // one new_message notification per group per 2 minutes (mentions skip this)
export const EVERYONE_MENTION_MAX_MEMBERS = 25; // in bigger groups only admins can @everyone

// ------------------------------------------------------------------ sanitizing

/**
 * Plain text as stored: NFC, \n line endings, no control characters (tab and newline kept), no bidi override or
 * zero-width formatting characters (used to disguise links and names), no lone surrogates, at most 3 blank lines
 * in a row, trimmed, at most `max` characters. The client always renders it as text, never as HTML.
 */
export function sanitizeText(input, { max = MAX_TEXT } = {}) {
  let s = String(input ?? '');
  if (typeof s.toWellFormed === 'function') s = s.toWellFormed();
  s = s.normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '')
    .replace(/[​‎‏‪-‮⁠⁦-⁩﻿]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim();
  if (s.length > max) {
    s = s.slice(0, max);
    if (/[\uD800-\uDBFF]$/.test(s)) s = s.slice(0, -1);
  }
  return s;
}

/** True when the raw input is longer than allowed (checked before sanitizing so nothing is silently cut). */
export const tooLong = (input, max = MAX_TEXT) => String(input ?? '').length > max;

// ------------------------------------------------------------------ small pieces

/** The cover photo with its credit (cards must show the credit), or null. */
const coverPhoto = (spot) => {
  const p = spot?.photos?.find((x) => x.isCover) || spot?.photos?.[0];
  return p ? { url: p.url, width: p.width, height: p.height, credit: p.credit || '', sourceUrl: p.sourceUrl || '', license: p.license || '', isPlaceholder: !!p.isPlaceholder } : null;
};

/** SpotCard-lite: what a chat card needs about a spot. */
export function spotLite(spot, now = new Date()) {
  if (!spot || spot.inactive) return null;
  const [lng, lat] = spot.location?.coordinates || [null, null];
  const open = openStatus(spot, now); // structured hours first, the old hours text as a fallback
  return {
    id: idStr(spot),
    name: spot.name,
    category: spot.category,
    isOfficial: isOfficialSource(spot.source),
    photo: coverPhoto(spot),
    avgRating: spot.ratingCount ? spot.avgRating : null,
    ratingCount: spot.ratingCount || 0,
    features: spot.features || [],
    open: { status: open.status, label: open.label },
    lat,
    lng,
  };
}

const SPOT_FIELDS = { source: 1, name: 1, category: 1, categoryOther: 1, photos: 1, avgRating: 1, ratingCount: 1, features: 1, hours: 1, hoursText: 1, location: 1, inactive: 1 };
const USER_FIELDS = { username: 1, firstName: 1, lastName: 1, displayName: 1, avatar: 1, major: 1, gradYear: 1, settings: 1, blocked: 1 };

/** The short line shown for a message in previews, reply quotes and notifications. */
export function previewOf(msg, { spotName, pollQuestion } = {}) {
  if (msg.deletedAt) return 'Message deleted';
  const text = String(msg.text || '').replace(/\s+/g, ' ').trim();
  const cut = (s) => (s.length > PREVIEW_CHARS ? `${s.slice(0, PREVIEW_CHARS - 1)}…` : s);
  switch (msg.type) {
    case 'photo': {
      const n = (msg.attachments || []).length;
      return cut(text || (n > 1 ? `${n} photos` : 'Photo'));
    }
    case 'file': return cut(text || `File: ${msg.attachments?.[0]?.name || 'attachment'}`);
    case 'spot': return cut(text || `Spot: ${spotName || 'a study spot'}`);
    case 'location': return cut(msg.location?.label ? `Location: ${msg.location.label}` : 'Shared a location');
    case 'live_location': return 'Sharing live location';
    case 'session': return cut(`Study session${spotName ? ` at ${spotName}` : ''}`);
    case 'poll': return cut(`Poll: ${pollQuestion || text || ''}`.trim());
    default: return cut(text);
  }
}

/** live → { expiresAt, endedAt, active }. Expiry is judged on every read, so it never depends on the cron tick. */
export function liveView(live, now = new Date()) {
  if (!live) return null;
  const expiresAt = live.expiresAt ? new Date(live.expiresAt) : null;
  const endedAt = live.endedAt ? new Date(live.endedAt) : expiresAt && expiresAt <= now ? expiresAt : null;
  return { expiresAt, endedAt, updatedAt: live.updatedAt || null, active: !endedAt };
}

export const pollClosed = (poll, now = new Date()) => !!poll.closedAt || (!!poll.closesAt && new Date(poll.closesAt) <= now);
export const liveActive = (msg, now = new Date()) => !!msg.live && liveView(msg.live, now).active;

// ------------------------------------------------------------------ batch context

function cardFor(ctx, id) {
  if (!id) return null;
  return ctx.cards.get(idStr(id)) || null;
}

async function loadContext(msgs, viewer, { blockedIds, now = new Date() } = {}) {
  const ctx = { now, viewerId: viewer ? idStr(viewer) : null, blockedIds: blockedIds || new Set(), users: new Map(), cards: new Map(), spots: new Map(), sessions: new Map(), polls: new Map(), replies: new Map() };
  const sessionIds = msgs.map((m) => m.session).filter(Boolean);
  const pollIds = msgs.map((m) => m.poll).filter(Boolean);
  const replyIds = msgs.map((m) => m.replyTo).filter(Boolean);
  const [sessions, polls, replies] = await Promise.all([
    sessionIds.length ? StudySession.find({ _id: { $in: sessionIds } }).lean() : [],
    pollIds.length ? Poll.find({ _id: { $in: pollIds } }).lean() : [],
    replyIds.length ? Message.find({ _id: { $in: replyIds } }, { sender: 1, type: 1, text: 1, attachments: 1, deletedAt: 1, spot: 1, location: 1, poll: 1, group: 1 }).lean() : [],
  ]);
  sessions.forEach((s) => ctx.sessions.set(idStr(s), s));
  polls.forEach((p) => ctx.polls.set(idStr(p), p));
  replies.forEach((r) => ctx.replies.set(idStr(r), r));

  const userIds = new Set();
  const add = (v) => v && userIds.add(idStr(v));
  for (const m of msgs) { add(m.sender); add(m.system?.actor); add(m.system?.target); }
  for (const s of sessions) {
    add(s.createdBy);
    (s.rsvps || []).filter((r) => r.status === 'going').slice(0, 12).forEach((r) => add(r.user));
  }
  replies.forEach((r) => add(r.sender));
  const spotIds = new Set();
  for (const m of msgs) if (m.spot) spotIds.add(idStr(m.spot));
  sessions.forEach((s) => s.spot && spotIds.add(idStr(s.spot)));
  replies.forEach((r) => r.spot && spotIds.add(idStr(r.spot)));
  polls.forEach((p) => (p.options || []).forEach((o) => o.spot && spotIds.add(idStr(o.spot))));

  const [users, spots] = await Promise.all([
    userIds.size ? User.find({ _id: { $in: [...userIds].map(oid) } }, USER_FIELDS).lean() : [],
    spotIds.size ? Spot.find({ _id: { $in: [...spotIds].map(oid) } }, SPOT_FIELDS).lean() : [],
  ]);
  users.forEach((u) => ctx.users.set(idStr(u), u));
  spots.forEach((s) => ctx.spots.set(idStr(s), s));
  const cards = viewer ? await personCards(viewer._id, users) : users.map((u) => personCard(u));
  cards.forEach((c) => ctx.cards.set(c.id, c));
  return ctx;
}

// ------------------------------------------------------------------ SessionView / PollView

function renderSession(s, ctx) {
  if (!s) return null;
  const rsvps = (s.rsvps || []).filter((r) => !ctx.blockedIds.has(idStr(r.user)));
  const count = (st) => rsvps.filter((r) => r.status === st).length;
  const mine = ctx.viewerId ? (s.rsvps || []).find((r) => idStr(r.user) === ctx.viewerId) : null;
  return {
    id: idStr(s),
    groupId: idStr(s.group),
    messageId: s.message ? idStr(s.message) : null,
    spot: spotLite(ctx.spots.get(idStr(s.spot)), ctx.now),
    startsAt: s.startsAt,
    endsAt: s.endsAt,
    note: s.note || '',
    createdBy: cardFor(ctx, s.createdBy),
    counts: { going: count('going'), maybe: count('maybe'), no: count('no') },
    going: rsvps.filter((r) => r.status === 'going').map((r) => cardFor(ctx, r.user)).filter(Boolean).slice(0, 8),
    myRsvp: mine?.status || null,
    cancelled: !!s.cancelledAt,
    ended: new Date(s.endsAt) <= ctx.now,
  };
}

function renderPoll(p, ctx) {
  if (!p) return null;
  const voters = new Set();
  const options = (p.options || []).map((o) => {
    (o.votes || []).forEach((v) => voters.add(idStr(v)));
    const spot = o.spot ? ctx.spots.get(idStr(o.spot)) : null;
    return {
      id: o.id,
      text: o.text || spot?.name || '',
      spot: o.spot ? { id: idStr(o.spot), name: spot?.name || o.text || 'Spot', isOfficial: isOfficialSource(spot?.source) } : null,
      votes: (o.votes || []).length,
      mine: !!ctx.viewerId && (o.votes || []).some((v) => idStr(v) === ctx.viewerId),
    };
  });
  return {
    id: idStr(p),
    groupId: idStr(p.group),
    messageId: p.message ? idStr(p.message) : null,
    question: p.question,
    options,
    multiple: !!p.multiple,
    closesAt: p.closesAt || null,
    closed: pollClosed(p, ctx.now),
    totalVoters: voters.size,
    createdBy: p.createdBy ? idStr(p.createdBy) : null,
  };
}

// ------------------------------------------------------------------ MessageView

function replyQuote(r, ctx) {
  if (!r) return null;
  const blocked = r.sender && ctx.blockedIds.has(idStr(r.sender));
  const sender = r.sender ? ctx.users.get(idStr(r.sender)) : null;
  const spotName = r.spot ? ctx.spots.get(idStr(r.spot))?.name : null;
  return {
    id: idStr(r),
    senderName: blocked ? null : sender ? displayNameOf(sender) : null,
    senderId: blocked || !r.sender ? null : idStr(r.sender),
    preview: blocked ? BLOCKED_TEXT : previewOf(r, { spotName }),
    type: r.type,
    deleted: !!r.deletedAt,
  };
}

function renderMessage(m, ctx) {
  if (m.type === 'system') {
    const v = systemMessageView(m, { actor: m.system?.actor ? ctx.users.get(idStr(m.system.actor)) : null, target: m.system?.target ? ctx.users.get(idStr(m.system.target)) : null });
    return { ...v, senderId: null, forwarded: false };
  }
  const blocked = !!m.sender && ctx.blockedIds.has(idStr(m.sender));
  const deleted = !!m.deletedAt;
  const hide = blocked || deleted;
  const base = {
    id: idStr(m),
    groupId: idStr(m.group),
    clientId: m.clientId || null,
    type: m.type,
    sender: blocked ? null : cardFor(ctx, m.sender),
    senderId: blocked || !m.sender ? null : idStr(m.sender),
    createdAt: m.createdAt,
    pinned: !!m.pinnedAt && !hide,
    edited: !!m.editedAt && !hide,
    deleted,
    blocked,
    forwarded: !!m.forwarded,
  };
  if (hide) {
    return {
      ...base, text: '', attachments: [], link: null, spot: null, location: null, live: null, session: null, poll: null,
      system: null, replyTo: null, mentions: [], mentionsEveryone: false, reactions: [],
    };
  }
  const reactions = REACTION_EMOJI.map((emoji) => {
    const users = new Set();
    (m.reactions || []).filter((r) => r.emoji === emoji).forEach((r) => (r.users || []).forEach((u) => users.add(idStr(u))));
    ctx.blockedIds.forEach((b) => users.delete(b));
    return { emoji, count: users.size, mine: !!ctx.viewerId && users.has(ctx.viewerId) };
  }).filter((r) => r.count > 0);
  const live = liveView(m.live, ctx.now);
  return {
    ...base,
    text: m.text || '',
    attachments: (m.attachments || []).map((a) => ({ kind: a.kind, url: a.url, name: a.name, size: a.size, contentType: a.contentType, width: a.width ?? null, height: a.height ?? null })),
    link: m.link?.url ? { url: m.link.url, title: m.link.title || null, description: m.link.description || null, image: m.link.image || null, siteName: m.link.siteName || null } : null,
    spot: m.spot ? spotLite(ctx.spots.get(idStr(m.spot)), ctx.now) : null,
    location: m.location
      ? { lat: m.location.lat, lng: m.location.lng, accuracy: m.location.accuracy ?? null, label: m.location.label || '', nearestSpot: m.location.nearestSpot?.id ? { id: idStr(m.location.nearestSpot.id), name: m.location.nearestSpot.name } : null }
      : null,
    live,
    session: m.session ? renderSession(ctx.sessions.get(idStr(m.session)), ctx) : null,
    poll: m.poll ? renderPoll(ctx.polls.get(idStr(m.poll)), ctx) : null,
    system: null,
    replyTo: m.replyTo ? replyQuote(ctx.replies.get(idStr(m.replyTo)), ctx) || { id: idStr(m.replyTo), senderName: null, senderId: null, preview: 'Message deleted', type: 'text', deleted: true } : null,
    mentions: (m.mentions || []).map(idStr),
    mentionsEveryone: !!m.mentionsEveryone,
    reactions,
  };
}

/**
 * MessageViews for many messages (one query per kind of data). viewer: the signed-in user doc, or null for the
 * viewer-neutral copy sent over sockets (mine / myRsvp false or null, nobody blocked).
 * opts.blockedIds: Set of user ids blocked either way (looked up when missing and there is a viewer).
 */
export async function messageViews(msgs, viewer, opts = {}) {
  const list = (msgs || []).filter(Boolean).map((m) => (typeof m.toObject === 'function' ? m.toObject() : m));
  if (!list.length) return [];
  const blockedIds = opts.blockedIds || (viewer ? await blockedEitherWay(viewer) : new Set());
  const ctx = await loadContext(list, viewer, { blockedIds, now: opts.now || new Date() });
  const views = list.map((m) => renderMessage(m, ctx));
  // Saved (plan 3.3): spot cards in chat (shared spots, study sessions) carry isSaved / saveCount / friendsSaved, read
  // once for the page. The viewer-neutral copy sent over sockets (no viewer) is left alone: clients seed from the REST list.
  if (viewer?._id) await decorateSpots(viewer, views.flatMap((v) => [v.spot, v.session?.spot]).filter(Boolean));
  return views;
}

/** The one MessageView serializer (single message). */
export async function messageView(msg, viewer, opts = {}) {
  return (await messageViews([msg], viewer, opts))[0] || null;
}

/** SessionView for one session (lean or doc). */
export async function sessionView(session, viewer, opts = {}) {
  const s = typeof session.toObject === 'function' ? session.toObject() : session;
  const blockedIds = opts.blockedIds || (viewer ? await blockedEitherWay(viewer) : new Set());
  const ctx = await loadContext([{ session: s._id }], viewer, { blockedIds, now: opts.now || new Date() });
  if (!ctx.sessions.has(idStr(s))) ctx.sessions.set(idStr(s), s);
  const view = renderSession(ctx.sessions.get(idStr(s)), ctx);
  if (viewer?._id && view?.spot) await decorateSpots(viewer, [view.spot]);
  return view;
}

/** PollView for one poll. */
export async function pollView(poll, viewer, opts = {}) {
  const p = typeof poll.toObject === 'function' ? poll.toObject() : poll;
  const ctx = await loadContext([{ poll: p._id }], viewer, { blockedIds: new Set(), now: opts.now || new Date() });
  ctx.polls.set(idStr(p), p);
  return renderPoll(p, ctx);
}

// ------------------------------------------------------------------ publishing

const VIEWER_KEYS = new Set(['mine', 'myRsvp', 'relationship', 'mutualCount']);
/**
 * A view without viewer-specific fields, for room payloads (everyone in the room gets the same copy):
 * reactions[].mine, poll.options[].mine, session.myRsvp and people's relationship / mutualCount are removed.
 * Clients keep their own values for those when merging an update.
 */
export function forRoom(value) {
  if (Array.isArray(value)) return value.map(forRoom);
  if (!value || typeof value !== 'object' || value instanceof Date) return value;
  const out = {};
  for (const [k, v] of Object.entries(value)) if (!VIEWER_KEYS.has(k)) out[k] = forRoom(v);
  return out;
}

/**
 * Sends message:new / message:update for a message to everyone in its group.
 * When some members are blocked either way with the sender, nobody gets it through the group room: members get
 * it in their personal rooms, and the blocked ones get the placeholder, so content never reaches them.
 */
export async function publishMessage(msg, event = 'message:update') {
  const m = typeof msg.toObject === 'function' ? msg.toObject() : msg;
  const groupId = idStr(m.group);
  const neutral = forRoom((await messageViews([m], null, { blockedIds: new Set() }))[0]);
  if (!m.sender) {
    await publish(`group:${groupId}`, event, { groupId, message: neutral });
    return;
  }
  const members = await GroupMember.find({ group: m.group }, { user: 1 }).lean();
  const memberIds = members.map((x) => x.user);
  const [sender, blockers] = await Promise.all([
    User.findById(m.sender, { blocked: 1 }).lean(),
    User.find({ _id: { $in: memberIds }, blocked: m.sender }, { _id: 1 }).lean(),
  ]);
  const blockedSet = new Set([...blockers.map(idStr), ...(sender?.blocked || []).map(idStr)]);
  const hidden = memberIds.map(idStr).filter((u) => blockedSet.has(u));
  if (!hidden.length) {
    await publish(`group:${groupId}`, event, { groupId, message: neutral });
    return;
  }
  const placeholder = forRoom((await messageViews([m], null, { blockedIds: new Set([idStr(m.sender)]) }))[0]);
  const visible = memberIds.map(idStr).filter((u) => !blockedSet.has(u));
  await Promise.all([
    visible.length ? publish(visible.map((u) => `user:${u}`), event, { groupId, message: neutral }) : null,
    publish(hidden.map((u) => `user:${u}`), event, { groupId, message: placeholder }),
  ]);
}

/** Publishes message:update for the chat message that carries a session or poll. */
export async function publishParent(messageId) {
  if (!messageId) return;
  const msg = await Message.findById(messageId).lean();
  if (msg) await publishMessage(msg, 'message:update');
}

/** Updates the group's last message line for a newly sent message. */
export async function recordLastMessage(msg, extra = {}) {
  await setLastMessage(msg.group, msg, previewOf(msg, extra));
}

// ------------------------------------------------------------------ rate limits

export const MESSAGES_PER_MINUTE = 30;

/**
 * Throws 429 when the sender is over 30 messages a minute, or when slow mode is on and they sent in this group
 * too recently (admins and owners skip slow mode). Counts in the database, so it holds across instances.
 */
export async function checkSendRate(group, member, userId, now = new Date()) {
  const recent = await Message.find({ sender: oid(userId), createdAt: { $gt: new Date(now.getTime() - 60 * 1000) } }, { createdAt: 1 })
    .sort({ createdAt: 1 }).limit(MESSAGES_PER_MINUTE).lean();
  if (recent.length >= MESSAGES_PER_MINUTE) {
    const retryAfter = Math.max(1, Math.ceil((new Date(recent[0].createdAt).getTime() + 60 * 1000 - now.getTime()) / 1000));
    throw new HttpError(429, 'You’re sending messages too fast. Wait a moment.', { code: 'rate_limited', retryAfter });
  }
  const slow = group.slowModeSec || 0;
  if (slow && !group.isDirect && !roleAtLeast(member.role, 'admin')) {
    const last = await Message.findOne({ group: group._id, sender: oid(userId), type: { $ne: 'system' } }, { createdAt: 1 }).sort({ createdAt: -1 }).lean();
    if (last) {
      const wait = new Date(last.createdAt).getTime() + slow * 1000 - now.getTime();
      if (wait > 0) {
        throw new HttpError(429, `Slow mode is on. You can send another message in ${Math.ceil(wait / 1000)} s.`, { code: 'slow_mode', retryAfter: Math.ceil(wait / 1000) });
      }
    }
  }
}

// ------------------------------------------------------------------ mentions

/**
 * Mentions a message may carry: ids the client sent plus @usernames in the text, kept only when they're members.
 * @everyone / @all counts when the sender is an admin, or the group is small.
 */
export async function resolveMentions(group, member, text, ids = []) {
  const wanted = new Set((Array.isArray(ids) ? ids : []).map(String).filter(isOid));
  const names = [...String(text || '').matchAll(/(^|[^\w@])@([a-zA-Z0-9_]{3,20})\b/g)].map((m) => m[2].toLowerCase()).filter((n) => n !== 'everyone' && n !== 'all');
  const byName = names.length ? await User.find({ usernameLower: { $in: names } }, { _id: 1 }).lean() : [];
  byName.forEach((u) => wanted.add(idStr(u)));
  wanted.delete(idStr(member.user));
  let mentions = [];
  if (wanted.size) {
    const rows = await GroupMember.find({ group: group._id, user: { $in: [...wanted].map(oid) } }, { user: 1 }).lean();
    mentions = rows.map((r) => r.user);
  }
  const everyone = /(^|[^\w@])@(everyone|all)\b/i.test(String(text || ''))
    && !group.isDirect && (roleAtLeast(member.role, 'admin') || (group.memberCount || 0) <= EVERYONE_MENTION_MAX_MEMBERS);
  return { mentions: mentions.slice(0, 50), mentionsEveryone: everyone };
}

// ------------------------------------------------------------------ notifications

/**
 * New-message notifications for everyone in the group except the sender. Rules per member:
 *   - blocked either way with the sender, or notify 'none' → nothing
 *   - mentioned (by name, @everyone, or a reply to their message), and their privacy.mentions allows it → a
 *     'mentioned' notification, even when the chat is muted
 *   - otherwise notify 'mentions' or muted → nothing
 *   - otherwise a 'new_message' notification, at most one per group every 2 minutes (claimed atomically on the
 *     member record, so several instances can't double up)
 * Each notification still goes through notify(), which applies the global settings (per-type, pause, quiet hours).
 */
export async function notifyNewMessage(group, msg, sender, { now = new Date(), preview } = {}) {
  if (!sender || msg.type === 'system') return { notified: 0 };
  const members = await GroupMember.find({ group: group._id, user: { $ne: sender._id } }).lean();
  if (!members.length) return { notified: 0 };
  const users = await User.find({ _id: { $in: members.map((m) => m.user) }, deactivatedAt: null }).lean();
  const byId = new Map(users.map((u) => [idStr(u), { ...u, settings: u.settings || {} }]));
  const senderBlocked = new Set((sender.blocked || []).map(idStr));
  let replyAuthor = null;
  if (msg.replyTo) replyAuthor = (await Message.findById(msg.replyTo, { sender: 1 }).lean())?.sender || null;
  const mentioned = new Set((msg.mentions || []).map(idStr));
  if (replyAuthor) mentioned.add(idStr(replyAuthor));
  const senderName = displayNameOf(sender);
  const line = preview || previewOf(msg);
  const link = `/groups/${idStr(group)}`;
  const where = group.isDirect ? null : group.name;
  let notified = 0;
  await Promise.all(members.map(async (m) => {
    const u = byId.get(idStr(m.user));
    if (!u) return;
    if (senderBlocked.has(idStr(u)) || (u.blocked || []).some((b) => idStr(b) === idStr(sender))) return;
    if (m.notify === 'none') return;
    const privacy = resolveSettings(u.settings).privacy;
    const isMention = (mentioned.has(idStr(u)) || msg.mentionsEveryone) && privacy.mentions !== 'no_one';
    if (isMention) {
      await GroupMember.updateOne({ _id: m._id }, { $set: { lastNotifiedAt: now } });
      await notify(u, 'mentioned', {
        title: where ? `${senderName} mentioned you in ${where}` : `${senderName} mentioned you`,
        body: line,
        link,
      });
      notified += 1;
      return;
    }
    if (m.notify === 'mentions' || isMuted(m, now)) return;
    const claimed = await GroupMember.updateOne(
      { _id: m._id, $or: [{ lastNotifiedAt: null }, { lastNotifiedAt: { $lte: new Date(now.getTime() - NOTIFY_GAP_MS) } }] },
      { $set: { lastNotifiedAt: now } }
    );
    if (!claimed.modifiedCount) return;
    await notify(u, 'new_message', {
      title: group.isDirect ? `${senderName} sent you a message` : `New messages in ${where}`,
      body: group.isDirect ? line : `${senderName}: ${line}`,
      link,
    });
    notified += 1;
  }));
  return { notified };
}

// ------------------------------------------------------------------ reads

/** Marks a member as having read up to `msg` (never moves backwards). Returns true when it moved. */
export async function markRead(member, msg) {
  const at = new Date(msg.createdAt);
  const res = await GroupMember.updateOne(
    { _id: member._id, $or: [{ lastReadAt: null }, { lastReadAt: { $lt: at } }] },
    { $set: { lastReadAt: at, lastReadMessageId: msg._id } }
  );
  return res.modifiedCount > 0;
}

/** Nearest spot within 150 m of a point, as { id, name } or null. */
export async function nearestSpot(lat, lng) {
  try {
    const s = await Spot.findOne(
      { location: { $nearSphere: { $geometry: { type: 'Point', coordinates: [lng, lat] }, $maxDistance: 150 } } },
      { name: 1 }
    ).lean();
    return s ? { id: s._id, name: s.name } : null;
  } catch {
    return null;
  }
}

export { idStr, oid, isOid };
export { Group };
