import mongoose from 'mongoose';
import { isOfficialSource } from '../../../shared/spotSource.js';
import { Group, GroupMember, GroupBan, Invite, JoinRequest, Message, StudySession } from '../models/Group.js';
import { User } from '../models/User.js';
import { Spot } from '../models/Spot.js';
import { displayNameOf, personCard, personCards, relationshipsFor, blockedEitherWay } from './friends.js';
import { resolveSettings } from './settings.js';
import * as realtime from '../realtime/index.js';

/*
 * Groups: shared helpers for every route that reads or changes a group (groups, DMs, messages, realtime).
 *
 * Access rules in one place:
 *  - private groups and DMs exist only for their members: everyone else gets the same 404 as a missing group
 *  - public / invite-only groups can be seen (card) by anyone signed in who isn't banned; content needs membership
 *  - roles: owner > admin > member
 */
const { ObjectId } = mongoose.Types;
const idStr = (v) => String(v?._id ?? v);
export const isId = (v) => typeof v === 'string' ? ObjectId.isValid(v) && /^[a-f0-9]{24}$/i.test(v) : v instanceof ObjectId;
const oid = (v) => (v instanceof ObjectId ? v : new ObjectId(idStr(v)));

// ---------------------------------------------------------------- Errors

/** An error with an HTTP status. Thrown from helpers and routes; `groupErrors` turns it into { error }. */
export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export const GROUP_NOT_FOUND = 'This group isn’t available. It may have been deleted, or you don’t have access.';
/** The one 404 for "missing" and "private, not yours": the bodies must match so a private group can't be detected. */
export const notFound = () => new HttpError(404, GROUP_NOT_FOUND, { code: 'not_found' });

/** App-wide error middleware: only HttpError (anything else goes on to the app's 500). */
// eslint-disable-next-line no-unused-vars
export function httpErrors(err, req, res, next) {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, ...err.extra });
  return next(err);
}

/** Express error middleware for group routes: HttpError → its status and { error, ...extra }; anything else goes on to the app's 500. */
// eslint-disable-next-line no-unused-vars
export function groupErrors(err, req, res, next) {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, ...err.extra });
  if (err?.name === 'CastError') return res.status(404).json({ error: GROUP_NOT_FOUND, code: 'not_found' });
  return next(err);
}

// ---------------------------------------------------------------- Membership

const ROLE_RANK = { member: 1, admin: 2, owner: 3 };
export const roleAtLeast = (role, min = 'member') => (ROLE_RANK[role] || 0) >= (ROLE_RANK[min] || 1);

/** The viewer's GroupMember (lean) or null. */
export async function membershipOf(groupId, userId) {
  if (!isId(idStr(groupId)) || !userId) return null;
  return GroupMember.findOne({ group: oid(groupId), user: oid(userId) }).lean();
}

export async function isBanned(groupId, userId) {
  return !!(await GroupBan.exists({ group: oid(groupId), user: oid(userId) }));
}

/**
 * Loads a group and checks what the signed-in viewer may do.
 * role: the least role needed ('member' | 'admin' | 'owner'), or null to only require that the viewer can SEE the
 * group (public / invite-only card, or a member of a private one).
 * Returns { group (lean), member (lean | null) }.
 * Throws 404 for unknown groups, private groups and DMs the viewer isn't in, and groups that banned the viewer
 * when it's private; 403 when the viewer can see the group but lacks the role.
 */
export async function requireMember(req, groupId, { role = 'member' } = {}) {
  const viewer = req.user;
  if (!viewer) throw new HttpError(401, 'Sign in to continue.');
  if (!isId(idStr(groupId))) throw notFound();
  const [group, member] = await Promise.all([Group.findById(groupId).lean(), membershipOf(groupId, viewer._id)]);
  if (!group) throw notFound();
  if (!member) {
    if (group.isDirect || group.privacy === 'private') throw notFound();
    if (!role) {
      if (await isBanned(group._id, viewer._id)) throw new HttpError(403, 'You can’t join this group.', { code: 'banned' });
      return { group, member: null };
    }
    throw new HttpError(403, 'Join this group to see its messages.', { code: 'not_member' });
  }
  if (role && !roleAtLeast(member.role, role)) {
    throw new HttpError(403, role === 'owner' ? 'Only the group owner can do that.' : 'Only group admins can do that.', { code: 'forbidden' });
  }
  return { group, member };
}

/**
 * May this member do `action` in this group?
 * action: send | addMembers | editInfo | pin | createSessions (follow group.permissions: 'everyone' or 'admins')
 *         manageMembers (admins) | delete (owner)
 * DMs: both people can send, pin and plan sessions; there's nothing to edit or manage.
 */
export function can(group, member, action) {
  if (!group || !member) return false;
  const role = member.role || 'member';
  if (group.isDirect) return ['send', 'pin', 'createSessions'].includes(action);
  if (action === 'delete') return role === 'owner';
  if (action === 'manageMembers') return roleAtLeast(role, 'admin');
  const rule = group.permissions?.[action];
  if (!rule) return false;
  return rule === 'everyone' || roleAtLeast(role, 'admin');
}

/** Mongo filter for browse / search / suggestions: public and invite-only groups (never private, never DMs) minus groups that banned the viewer. */
export async function visibleGroupFilter(viewerId) {
  const filter = { privacy: { $in: ['public', 'invite_only'] }, isDirect: { $ne: true } };
  if (viewerId) {
    const bans = await GroupBan.find({ user: oid(viewerId) }, { group: 1 }).lean();
    if (bans.length) filter._id = { $nin: bans.map((b) => b.group) };
  }
  return filter;
}

// ---------------------------------------------------------------- Serializers

const imageUrl = (id) => (id ? `/api/images/${id}` : null);
export const initialsOf = (name) => {
  const all = String(name || '').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  if (!all.length) return '?';
  // "Econ 101A Midterm Grind" → EM: prefer words that start with a letter.
  const lettered = all.filter((w) => /^\p{L}/u.test(w));
  const words = lettered.length ? lettered : all;
  return (words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[1][0]).toUpperCase();
};
const spotPhotoUrl = (spot) => spot?.photos?.[0]?.url || null;
export const isMuted = (member, now = new Date()) => !!member?.mutedUntil && new Date(member.mutedUntil) > now;

/** "Maya", "Maya Chen" … the short name used in previews. */
const shortName = (user) => (user ? displayNameOf(user) : 'Someone');

/** Plain-text line for a system message ("Maya added Jordan"). Shared with Messaging so history reads the same. */
export function systemText(kind, actorName, targetName, detail = '') {
  const a = actorName || 'Someone';
  const t = targetName || 'someone';
  switch (kind) {
    case 'created': return `${a} created the group${detail ? ` “${detail}”` : ''}`;
    case 'joined': return `${a} joined`;
    case 'left': return `${a} left`;
    case 'added': return `${a} added ${t}`;
    case 'removed': return `${a} removed ${t}`;
    case 'renamed': return `${a} renamed the group to “${detail}”`;
    case 'photo': return detail === 'removed' ? `${a} removed the group photo` : `${a} changed the group photo`;
    case 'privacy': return `${a} made the group ${detail === 'invite_only' ? 'invite only' : detail}`;
    case 'session': return `${a} ${detail || 'planned a study session'}`;
    case 'poll': return `${a} ${detail || 'started a poll'}`;
    case 'pinned': return `${a} pinned a message`;
    case 'role': return detail === 'owner' ? `${t} is now the owner` : detail === 'admin' ? `${a} made ${t} an admin` : `${a} removed ${t} as an admin`;
    default: return detail || '';
  }
}

const personLite = (u) => (u ? { id: idStr(u), username: u.username, name: displayNameOf(u) } : null);

/**
 * MessageView for a system message (sender null). Messaging's messageView should produce the same shape for
 * stored system messages; this one is used when the system message is created here.
 * system: { kind, actor: { id, username, name }|null, target: same|null, detail }; text: the readable line.
 */
export function systemMessageView(msg, { actor = null, target = null } = {}) {
  const s = msg.system || {};
  return {
    id: idStr(msg), groupId: idStr(msg.group), clientId: null, type: 'system', sender: null,
    text: systemText(s.kind, actor && displayNameOf(actor), target && displayNameOf(target), s.detail),
    attachments: [], link: null, spot: null, location: null, live: null, session: null, poll: null,
    system: { kind: s.kind, actor: personLite(actor), target: personLite(target), detail: s.detail || '' },
    replyTo: null, mentions: [], mentionsEveryone: false, reactions: [], pinned: false, edited: false, deleted: false,
    blocked: false, createdAt: msg.createdAt,
  };
}

/** Sets group.lastMessage / lastMessageAt (only moves forward). Messaging calls this too. */
export async function setLastMessage(groupId, msg, preview) {
  const at = msg.createdAt || new Date();
  await Group.updateOne(
    { _id: oid(groupId), $or: [{ lastMessageAt: null }, { lastMessageAt: { $lte: at } }] },
    { $set: { lastMessageAt: at, lastMessage: { id: msg._id, senderId: msg.sender || null, type: msg.type, preview: String(preview || '').slice(0, 120) } } }
  );
}

/**
 * Creates a system message in the group, updates the group's last message and publishes message:new.
 * actor / target: user docs or ids. Returns the MessageView.
 */
export async function systemMessage(group, kind, { actor = null, target = null, detail = '', at = new Date(), isDemo = false } = {}) {
  const ids = [actor, target].filter(Boolean).map(idStr);
  const users = ids.length ? await User.find({ _id: { $in: ids } }, { username: 1, firstName: 1, lastName: 1, displayName: 1, settings: 1 }).lean() : [];
  const byId = new Map(users.map((u) => [idStr(u), u]));
  const actorDoc = actor ? byId.get(idStr(actor)) || null : null;
  const targetDoc = target ? byId.get(idStr(target)) || null : null;
  const msg = await Message.create({
    group: group._id, sender: null, type: 'system', createdAt: at, isDemo,
    system: { kind, actor: actor ? oid(actor) : null, target: target ? oid(target) : null, detail: String(detail || '') },
  });
  const view = systemMessageView(msg.toObject(), { actor: actorDoc, target: targetDoc });
  await setLastMessage(group._id, msg, view.text);
  publish(`group:${idStr(group)}`, 'message:new', { groupId: idStr(group), message: view });
  return view;
}

/** realtime.publish that never throws (a dropped event must not fail the REST call; clients catch up via sync). */
export function publish(room, event, payload) {
  try {
    const out = realtime.publish(room, event, payload);
    if (out && typeof out.catch === 'function') out.catch((err) => console.error('[realtime] publish failed:', err.message));
  } catch (err) {
    console.error('[realtime] publish failed:', err.message);
  }
}

/** User ids (strings) online right now and willing to show it (privacy.showOnline). Realtime owns presence. */
export async function onlineUserIds(users) {
  if (!users.length) return new Set();
  try {
    const set = await realtime.onlineUsers(users.map(idStr));
    const online = new Set([...(set || [])].map(String));
    return new Set(users.filter((u) => online.has(idStr(u)) && (u.settings === undefined || resolveSettings(u.settings).privacy.showOnline)).map(idStr));
  } catch {
    return new Set();
  }
}

/**
 * Unread counts for a viewer's memberships: messages after their last read, not their own, not deleted,
 * not from people blocked either way. Returns Map groupId → { unread, mentioned }.
 */
export async function unreadFor(viewerId, members, { blockedIds = new Set() } = {}) {
  const out = new Map();
  if (!members.length) return out;
  const vid = oid(viewerId);
  const or = members.map((m) => {
    const cond = { group: m.group };
    if (m.lastReadAt) cond.createdAt = { $gt: m.lastReadAt };
    else if (m.joinedAt) cond.createdAt = { $gt: m.joinedAt };
    return cond;
  });
  const rows = await Message.aggregate([
    { $match: { $or: or, sender: { $ne: vid, $nin: [...blockedIds].map(oid) }, type: { $ne: 'system' }, deletedAt: null } },
    { $group: { _id: '$group', unread: { $sum: 1 }, mentioned: { $max: { $or: [{ $in: [vid, { $ifNull: ['$mentions', []] }] }, { $eq: ['$mentionsEveryone', true] }] } } } },
  ]);
  for (const r of rows) out.set(idStr(r._id), { unread: r.unread, mentioned: !!r.mentioned });
  return out;
}

/**
 * GroupCard. Pure: everything comes in through options (see groupCards for the bulk loader).
 * opts: viewerMember (lean GroupMember | null), unread, mentioned, other (PersonCard for DMs), homeSpot (lean Spot),
 *       lastSender (lean User), lastBlocked (bool), nextSession (lean StudySession + spotName)
 */
export function groupCard(group, opts = {}) {
  const { viewerMember = null, unread = 0, mentioned = false, other = null, homeSpot = null, lastSender = null, lastBlocked = false, nextSession = null } = opts;
  const name = group.isDirect ? other?.name || 'Direct message' : group.name;
  const photo = group.isDirect && other
    ? { url: other.avatar?.url || null, color: other.avatar?.color || 'blue', initials: other.avatar?.initials || initialsOf(name) }
    : { url: group.photo?.url || imageUrl(group.photo?.imageId), color: group.photo?.color || 'blue', initials: group.photo?.initials || initialsOf(name) };
  const lm = group.lastMessage;
  let lastMessage = null;
  if (lm?.id && group.lastMessageAt) {
    lastMessage = {
      preview: lastBlocked ? 'Message from a blocked user' : lm.preview || '',
      senderName: lm.senderId && lastSender ? (viewerMember && idStr(lm.senderId) === idStr(viewerMember.user) ? 'You' : shortName(lastSender)) : null,
      at: group.lastMessageAt,
    };
  }
  return {
    id: idStr(group),
    name,
    photo,
    description: group.isDirect ? '' : group.description || '',
    topic: group.isDirect ? '' : group.topic || '',
    homeSpot: homeSpot ? { id: idStr(homeSpot), name: homeSpot.name, isOfficial: isOfficialSource(homeSpot.source), photo: spotPhotoUrl(homeSpot) } : null,
    privacy: group.isDirect ? 'private' : group.privacy,
    memberCount: group.memberCount || 0,
    isDirect: !!group.isDirect,
    other: group.isDirect ? other : null,
    lastMessage,
    unread: viewerMember ? unread || 0 : 0,
    mentioned: viewerMember ? !!mentioned : false,
    pinned: !!viewerMember?.pinned,
    muted: isMuted(viewerMember),
    role: viewerMember?.role || null,
    nextSession: nextSession ? { id: idStr(nextSession), startsAt: nextSession.startsAt, spotName: nextSession.spotName || null } : null,
  };
}

/**
 * Bulk GroupCards for a viewer (user doc). groups: lean Group docs. One query per kind of data, not per group.
 * memberships: optional Map groupId → lean GroupMember (loaded when missing).
 */
export async function groupCards(viewer, groups, { memberships } = {}) {
  if (!groups.length) return [];
  const gids = groups.map((g) => g._id);
  const now = new Date();
  const members = memberships || new Map((await GroupMember.find({ group: { $in: gids }, user: viewer._id }).lean()).map((m) => [idStr(m.group), m]));
  const blocked = await blockedEitherWay(viewer);
  const dmIds = groups.filter((g) => g.isDirect).map((g) => g._id);
  const spotIds = groups.map((g) => g.homeSpot).filter(Boolean);
  const senderIds = groups.map((g) => g.lastMessage?.senderId).filter(Boolean);
  // A non-member only sees the next session of a public group (those are on the public map anyway).
  const sessionGroups = groups.filter((g) => members.has(idStr(g)) || g.privacy === 'public').map((g) => g._id);
  const [dmMembers, spots, senders, unread, sessions] = await Promise.all([
    dmIds.length ? GroupMember.find({ group: { $in: dmIds }, user: { $ne: viewer._id } }).lean() : [],
    spotIds.length ? Spot.find({ _id: { $in: spotIds } }, { name: 1, source: 1, photos: 1 }).lean() : [],
    senderIds.length ? User.find({ _id: { $in: senderIds } }, { username: 1, firstName: 1, lastName: 1, displayName: 1, settings: 1 }).lean() : [],
    unreadFor(viewer._id, [...members.values()], { blockedIds: blocked }),
    sessionGroups.length
      ? StudySession.aggregate([
        { $match: { group: { $in: sessionGroups }, cancelledAt: null, endsAt: { $gt: now } } },
        { $sort: { startsAt: 1 } },
        { $group: { _id: '$group', s: { $first: '$$ROOT' } } },
      ])
      : [],
  ]);
  const otherUserIds = dmMembers.map((m) => m.user);
  const otherUsers = otherUserIds.length ? await User.find({ _id: { $in: otherUserIds } }).lean() : [];
  const otherCards = new Map((await personCards(viewer._id, otherUsers)).map((c) => [c.id, c]));
  const otherByGroup = new Map(dmMembers.map((m) => [idStr(m.group), otherCards.get(idStr(m.user)) || null]));
  const spotById = new Map(spots.map((s) => [idStr(s), s]));
  const senderById = new Map(senders.map((u) => [idStr(u), u]));
  const sessionSpots = sessions.length ? await Spot.find({ _id: { $in: sessions.map((r) => r.s.spot) } }, { name: 1 }).lean() : [];
  const sessionSpotName = new Map(sessionSpots.map((s) => [idStr(s), s.name]));
  const sessionByGroup = new Map(sessions.map((r) => [idStr(r._id), { ...r.s, spotName: sessionSpotName.get(idStr(r.s.spot)) || null }]));
  return groups.map((g) => {
    const gid = idStr(g);
    const m = members.get(gid) || null;
    const u = unread.get(gid);
    const senderId = g.lastMessage?.senderId ? idStr(g.lastMessage.senderId) : null;
    return groupCard(g, {
      viewerMember: m,
      unread: u?.unread || 0,
      mentioned: u?.mentioned || false,
      other: otherByGroup.get(gid) || null,
      homeSpot: g.homeSpot ? spotById.get(idStr(g.homeSpot)) : null,
      lastSender: senderId ? senderById.get(senderId) : null,
      lastBlocked: !!senderId && blocked.has(senderId),
      nextSession: sessionByGroup.get(gid) || null,
    });
  });
}

/** Optional serializers from Messaging (lib/messages.js). Loaded lazily so the two files can import each other. */
async function messagingSerializers() {
  try {
    return await import('./messages.js');
  } catch {
    return {};
  }
}

/** Fallback SessionView when Messaging doesn't export sessionView. */
async function sessionViewFallback(s, viewer) {
  const spot = await Spot.findById(s.spot).lean();
  const goingIds = (s.rsvps || []).filter((r) => r.status === 'going').map((r) => r.user);
  const people = await User.find({ _id: { $in: [...goingIds.slice(0, 8), s.createdBy].filter(Boolean) } }).lean();
  const cards = new Map((await personCards(viewer._id, people)).map((c) => [c.id, c]));
  const count = (st) => (s.rsvps || []).filter((r) => r.status === st).length;
  const mine = (s.rsvps || []).find((r) => idStr(r.user) === idStr(viewer));
  const [lng, lat] = spot?.location?.coordinates || [null, null];
  return {
    id: idStr(s),
    spot: spot ? { id: idStr(spot), name: spot.name, category: spot.category, isOfficial: isOfficialSource(spot.source), photo: spotPhotoUrl(spot), avgRating: spot.avgRating, ratingCount: spot.ratingCount, features: spot.features, open: null, lat, lng } : null,
    startsAt: s.startsAt, endsAt: s.endsAt, note: s.note || '',
    createdBy: s.createdBy ? cards.get(idStr(s.createdBy)) || null : null,
    counts: { going: count('going'), maybe: count('maybe'), no: count('no') },
    going: goingIds.slice(0, 8).map((id) => cards.get(idStr(id))).filter(Boolean),
    myRsvp: mine?.status || null,
    cancelled: !!s.cancelledAt,
  };
}

/**
 * GroupDetail = GroupCard & { permissions, allowInviteLinks, slowModeSec, maxSize, createdAt, createdBy, myMember,
 *   canJoin, canRequest, requested, invited, pinnedMessages, upcomingSessions, onlineCount }
 * Non-members (public / invite-only only; callers already 404 private) get no messages or sessions.
 */
export async function groupDetail(viewer, group, { member } = {}) {
  const myMember = member === undefined ? await membershipOf(group._id, viewer._id) : member;
  const [card] = await groupCards(viewer, [group], { memberships: new Map(myMember ? [[idStr(group), myMember]] : []) });
  const isMember = !!myMember;
  const [creator, banned, pendingReq, pendingInvite, memberRows] = await Promise.all([
    group.createdBy ? User.findById(group.createdBy).lean() : null,
    isMember ? false : isBanned(group._id, viewer._id),
    isMember ? null : JoinRequest.findOne({ group: group._id, user: viewer._id, status: 'pending' }, { _id: 1 }).lean(),
    isMember ? null : Invite.findOne({ group: group._id, invitedUser: viewer._id, status: 'pending' }, { _id: 1 }).lean(),
    isMember ? GroupMember.find({ group: group._id }, { user: 1 }).limit(500).lean() : [],
  ]);
  let createdBy = null;
  if (creator) {
    const rel = (await relationshipsFor(viewer._id, [creator._id])).get(idStr(creator));
    createdBy = personCard(creator, { relationship: rel });
  }
  const full = (group.memberCount || 0) >= (group.maxSize || 200);
  let pinnedMessages = [];
  let upcomingSessions = [];
  let onlineCount = 0;
  if (isMember) {
    const ms = await messagingSerializers();
    const [pins, sessions, memberUsers] = await Promise.all([
      Message.find({ group: group._id, pinnedAt: { $ne: null }, deletedAt: null }).sort({ pinnedAt: -1 }).limit(5).lean(),
      StudySession.find({ group: group._id, cancelledAt: null, endsAt: { $gt: new Date() } }).sort({ startsAt: 1 }).limit(3).lean(),
      User.find({ _id: { $in: memberRows.map((m) => m.user) } }, { settings: 1 }).lean(),
    ]);
    const blockedIds = await blockedEitherWay(viewer);
    pinnedMessages = typeof ms.messageView === 'function'
      ? await Promise.all(pins.map((p) => ms.messageView(p, viewer, { blockedIds })))
      : pins.map((p) => ({ id: idStr(p), groupId: idStr(group), type: p.type, text: blockedIds.has(idStr(p.sender)) ? '' : p.text, blocked: blockedIds.has(idStr(p.sender)), createdAt: p.createdAt, pinned: true }));
    upcomingSessions = await Promise.all(sessions.map((s) => (typeof ms.sessionView === 'function' ? ms.sessionView(s, viewer) : sessionViewFallback(s, viewer))));
    onlineCount = (await onlineUserIds(memberUsers)).size;
  }
  return {
    ...card,
    permissions: { ...group.permissions },
    allowInviteLinks: group.allowInviteLinks !== false,
    slowModeSec: group.slowModeSec || 0,
    maxSize: group.maxSize || 200,
    createdAt: group.createdAt,
    createdBy,
    myMember: myMember
      ? { role: myMember.role, notify: myMember.notify, mutedUntil: myMember.mutedUntil, pinned: !!myMember.pinned, sessionReminders: myMember.sessionReminders !== false, lastReadMessageId: myMember.lastReadMessageId ? idStr(myMember.lastReadMessageId) : null }
      : null,
    canJoin: !isMember && !banned && !group.isDirect && group.privacy === 'public' && !full,
    canRequest: !isMember && !banned && !group.isDirect && group.privacy === 'invite_only' && !pendingReq && !full,
    requested: !!pendingReq,
    invited: pendingInvite ? idStr(pendingInvite) : null,
    pinnedMessages,
    upcomingSessions,
    onlineCount,
  };
}

// ---------------------------------------------------------------- Changing membership

/** Recounts members onto Group.memberCount (cheap: indexed count). */
export async function syncMemberCount(groupId) {
  const n = await GroupMember.countDocuments({ group: oid(groupId) });
  await Group.updateOne({ _id: oid(groupId) }, { $set: { memberCount: n } });
  return n;
}

/**
 * Adds a user to a group (idempotent). Returns { member, added } — added false when they were already in.
 * system: 'joined' (they joined) | 'added' (`by` added them) | null (no system message, e.g. the creator).
 * Publishes member:update to the group and to the user's personal room (so their sockets join the room).
 */
export async function addMember(group, userId, { role = 'member', by = null, system = 'joined', isDemo = false } = {}) {
  const existing = await GroupMember.findOne({ group: group._id, user: oid(userId) }).lean();
  if (existing) return { member: existing, added: false };
  let member;
  try {
    member = (await GroupMember.create({ group: group._id, user: oid(userId), role, joinedAt: new Date(), lastReadAt: new Date(), isDemo })).toObject();
  } catch (err) {
    if (err?.code === 11000) return { member: await GroupMember.findOne({ group: group._id, user: oid(userId) }).lean(), added: false };
    throw err;
  }
  await Promise.all([
    syncMemberCount(group._id),
    JoinRequest.updateMany({ group: group._id, user: oid(userId), status: 'pending' }, { $set: { status: 'approved', decidedBy: by ? oid(by) : null, decidedAt: new Date() } }),
    Invite.updateMany({ group: group._id, invitedUser: oid(userId), status: 'pending' }, { $set: { status: 'accepted' } }),
  ]);
  const payload = { groupId: idStr(group), userId: idStr(userId), action: 'joined', role };
  publish(`group:${idStr(group)}`, 'member:update', payload);
  publish(`user:${idStr(userId)}`, 'member:update', payload);
  if (system && !group.isDirect) {
    if (system === 'added' && by) await systemMessage(group, 'added', { actor: by, target: userId });
    else await systemMessage(group, 'joined', { actor: userId });
  }
  return { member, added: true };
}

/**
 * Removes a user from a group. action: 'left' | 'removed' | 'banned'. If the owner leaves, ownership passes to the
 * longest-serving admin, else the longest-serving member; when nobody is left the group is deleted.
 * Returns { deleted, newOwnerId }.
 */
export async function removeMember(group, userId, { action = 'left', by = null } = {}) {
  const member = await GroupMember.findOneAndDelete({ group: group._id, user: oid(userId) }).lean();
  if (!member) return { deleted: false, newOwnerId: null };
  const remaining = await syncMemberCount(group._id);
  const payload = { groupId: idStr(group), userId: idStr(userId), action };
  publish(`group:${idStr(group)}`, 'member:update', payload);
  publish(`user:${idStr(userId)}`, 'member:update', payload);
  if (!remaining) {
    await deleteGroupData(group._id);
    return { deleted: true, newOwnerId: null };
  }
  let newOwnerId = null;
  if (member.role === 'owner' && !group.isDirect) {
    const next = (await GroupMember.findOne({ group: group._id, role: 'admin' }).sort({ joinedAt: 1 }).lean())
      || (await GroupMember.findOne({ group: group._id }).sort({ joinedAt: 1 }).lean());
    if (next) {
      await GroupMember.updateOne({ _id: next._id }, { $set: { role: 'owner' } });
      newOwnerId = idStr(next.user);
      const up = { groupId: idStr(group), userId: newOwnerId, action: 'role', role: 'owner' };
      publish(`group:${idStr(group)}`, 'member:update', up);
    }
  }
  if (!group.isDirect) {
    if (action === 'left') await systemMessage(group, 'left', { actor: userId });
    else await systemMessage(group, 'removed', { actor: by, target: userId });
    if (newOwnerId) await systemMessage(group, 'role', { actor: userId, target: newOwnerId, detail: 'owner' });
  }
  return { deleted: false, newOwnerId };
}

/** Deletes a group and everything in it. */
export async function deleteGroupData(groupId) {
  const g = oid(groupId);
  const { Poll, ChatFile } = await import('../models/Group.js');
  const { Image } = await import('../models/Activity.js');
  const group = await Group.findById(g, { photo: 1 }).lean();
  await Promise.all([
    Message.deleteMany({ group: g }),
    StudySession.deleteMany({ group: g }),
    Poll.deleteMany({ group: g }),
    ChatFile.deleteMany({ group: g }),
    GroupMember.deleteMany({ group: g }),
    GroupBan.deleteMany({ group: g }),
    Invite.deleteMany({ group: g }),
    JoinRequest.deleteMany({ group: g }),
    group?.photo?.imageId ? Image.deleteOne({ _id: group.photo.imageId }) : null,
  ]);
  await Group.deleteOne({ _id: g });
  publish(`group:${idStr(g)}`, 'group:update', { id: idStr(g), groupId: idStr(g), deleted: true });
}

/** Group ids (ObjectIds) the user belongs to. */
export async function groupIdsOf(userId) {
  return (await GroupMember.find({ user: oid(userId) }, { group: 1 }).lean()).map((m) => m.group);
}

/** The public pieces of a group that changed, for group:update (viewer-specific fields are left to a refetch). */
export function groupUpdatePayload(group) {
  return {
    groupId: idStr(group),
    fields: {
      name: group.name, description: group.description, topic: group.topic, privacy: group.privacy,
      photo: { url: group.photo?.url || imageUrl(group.photo?.imageId), color: group.photo?.color || 'blue', initials: group.photo?.initials || initialsOf(group.name) },
      homeSpot: group.homeSpot ? idStr(group.homeSpot) : null, permissions: group.permissions, allowInviteLinks: group.allowInviteLinks,
      slowModeSec: group.slowModeSec, maxSize: group.maxSize, memberCount: group.memberCount,
    },
  };
}

/**
 * Account deletion: leaves every group (ownership passes on, emptied groups are deleted), deletes their DMs,
 * and clears bans, join requests and invites. deleteMessages: also blank out everything they sent.
 */
export async function leaveAllGroups(userId, { deleteMessages = false } = {}) {
  const uid = oid(userId);
  const memberships = await GroupMember.find({ user: uid }, { group: 1 }).lean();
  const groups = memberships.length ? await Group.find({ _id: { $in: memberships.map((m) => m.group) } }).lean() : [];
  for (const g of groups) {
    if (g.isDirect) await deleteGroupData(g._id);
    else await removeMember(g, uid, { action: 'left' });
  }
  await Promise.all([
    GroupBan.deleteMany({ user: uid }),
    JoinRequest.deleteMany({ user: uid }),
    Invite.deleteMany({ $or: [{ invitedUser: uid }, { invitedBy: uid, code: { $exists: false } }] }),
    deleteMessages
      ? Message.updateMany({ sender: uid, deletedAt: null }, { $set: { deletedAt: new Date(), deletedBy: uid, text: '', attachments: [], link: null, location: null } })
      : null,
    Message.updateMany({ 'reactions.users': uid }, { $pull: { 'reactions.$[].users': uid } }),
  ]);
}
