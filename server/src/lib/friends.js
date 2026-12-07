import mongoose from 'mongoose';
import { User } from '../models/User.js';
import { Friendship, pairKey } from '../models/Discover.js';
import { resolveSettings } from './settings.js';
import { removeFollowsBetween } from './follows.js';

/*
 * Friends: shared helpers for every route that lists or relates people.
 * One Friendship record per pair (see models/Discover.js). User.blocked is the source of truth for blocks.
 */
const { ObjectId } = mongoose.Types;

export const REQUEST_TTL_MS = 30 * 24 * 60 * 60 * 1000; // pending / declined requests count for 30 days
export const DAILY_REQUEST_CAP = 40;

const idStr = (v) => String(v?._id ?? v);
const oid = (v) => (v instanceof ObjectId ? v : new ObjectId(idStr(v)));
const toOids = (ids) => [...new Set((ids || []).map(idStr))].filter((s) => ObjectId.isValid(s)).map((s) => new ObjectId(s));

/** Oldest createdAt a pending / declined request may have and still count. */
export const requestCutoff = (now = new Date()) => new Date(now.getTime() - REQUEST_TTL_MS);
/** True when a pending or declined record is older than 30 days (counts as nothing). */
export const isExpired = (f, now = new Date()) =>
  (f.status === 'pending' || f.status === 'declined') && new Date(f.createdAt).getTime() < requestCutoff(now).getTime();

export { pairKey };

/** Ids (strings) of everyone the user is friends with. */
export async function friendIdsOf(userId) {
  const id = oid(userId);
  const rows = await Friendship.find({ status: 'accepted', $or: [{ requester: id }, { recipient: id }] }, { requester: 1, recipient: 1 }).lean();
  return rows.map((r) => (r.requester.equals(id) ? idStr(r.recipient) : idStr(r.requester)));
}

/**
 * How the viewer relates to each of `otherIds`.
 * status: 'self' | 'none' | 'friends' | 'request_sent' | 'request_received' | 'blocked'
 * 'blocked' means the VIEWER blocked them. Someone who blocked the viewer reads as 'none' (never revealed);
 * callers hide those people with blockedEitherWay. request_sent also covers a declined, unexpired request
 * the viewer sent (the decline is silent). requestId is set for request_sent / request_received.
 */
export async function relationshipsFor(viewerId, otherIds) {
  const out = new Map();
  const vid = idStr(viewerId);
  const others = [...new Set((otherIds || []).map(idStr))];
  if (!others.length) return out;
  const [viewer, rows] = await Promise.all([
    User.findById(vid, { blocked: 1 }).lean(),
    Friendship.find({ pair: { $in: others.filter((o) => o !== vid).map((o) => pairKey(vid, o)) } }).lean(),
  ]);
  const blocked = new Set((viewer?.blocked || []).map(idStr));
  const byOther = new Map(rows.map((r) => [idStr(r.requester) === vid ? idStr(r.recipient) : idStr(r.requester), r]));
  const now = new Date();
  for (const o of others) {
    if (o === vid) { out.set(o, { status: 'self', requestId: null }); continue; }
    if (blocked.has(o)) { out.set(o, { status: 'blocked', requestId: null }); continue; }
    const r = byOther.get(o);
    let rel = { status: 'none', requestId: null };
    if (r && !isExpired(r, now)) {
      const iAsked = idStr(r.requester) === vid;
      if (r.status === 'accepted') rel = { status: 'friends', requestId: null };
      else if (r.status === 'pending') rel = { status: iAsked ? 'request_sent' : 'request_received', requestId: idStr(r._id) };
      else if (r.status === 'declined' && iAsked) rel = { status: 'request_sent', requestId: idStr(r._id) };
    }
    out.set(o, rel);
  }
  return out;
}

/** For each of `otherIds`, how many friends they share with the viewer. */
export async function mutualCounts(viewerId, otherIds) {
  const vid = idStr(viewerId);
  const others = [...new Set((otherIds || []).map(idStr))];
  const out = new Map(others.map((o) => [o, 0]));
  const mine = await friendIdsOf(vid);
  const targets = others.filter((o) => o !== vid);
  if (!mine.length || !targets.length) return out;
  const F = toOids(mine);
  const T = toOids(targets);
  const rows = await Friendship.find(
    { status: 'accepted', $or: [{ requester: { $in: T }, recipient: { $in: F } }, { recipient: { $in: T }, requester: { $in: F } }] },
    { requester: 1, recipient: 1 }
  ).lean();
  const tset = new Set(targets);
  for (const r of rows) {
    const a = idStr(r.requester);
    const b = idStr(r.recipient);
    // A row between two targets that are also the viewer's friends counts for both ends.
    if (tset.has(a) && mine.includes(b)) out.set(a, (out.get(a) || 0) + 1);
    if (tset.has(b) && mine.includes(a)) out.set(b, (out.get(b) || 0) + 1);
  }
  return out;
}

/** The friends the viewer and `otherId` share (active accounts), as lean User docs, sorted by name. */
export async function mutualFriends(viewerId, otherId, { limit = 50 } = {}) {
  if (idStr(viewerId) === idStr(otherId)) return [];
  const [mine, theirs] = await Promise.all([friendIdsOf(viewerId), friendIdsOf(otherId)]);
  const theirSet = new Set(theirs);
  const shared = mine.filter((id) => theirSet.has(id));
  if (!shared.length) return [];
  const users = await User.find({ _id: { $in: toOids(shared) }, deactivatedAt: null }).lean();
  users.sort((a, b) => displayNameOf(a).localeCompare(displayNameOf(b)));
  return limit ? users.slice(0, limit) : users;
}

/** Ids (strings) the viewer blocked plus ids of everyone who blocked the viewer. */
export async function blockedEitherWay(viewer) {
  const out = new Set((viewer?.blocked || []).map(idStr));
  if (!viewer?._id) return out;
  const blockers = await User.find({ blocked: viewer._id }, { _id: 1 }).lean();
  blockers.forEach((u) => out.add(idStr(u)));
  return out;
}

const isBlockedEitherWay = (a, b) =>
  (a.blocked || []).some((x) => idStr(x) === idStr(b._id)) || (b.blocked || []).some((x) => idStr(x) === idStr(a._id));

/** True when the two share at least one friend. `friendsOfA` saves a query when the caller already has it. */
async function haveMutual(a, b, friendsOfA) {
  const F = toOids(friendsOfA ?? (await friendIdsOf(a)));
  if (!F.length) return false;
  const bid = oid(b);
  return !!(await Friendship.exists({ status: 'accepted', $or: [{ requester: bid, recipient: { $in: F } }, { recipient: bid, requester: { $in: F } }] }));
}

/**
 * May `viewer` find `target` in search / suggestions? (target's privacy.searchable, blocks, deactivation)
 * friendsOfViewer: optional array / Set of the viewer's friend ids, to skip a query when checking many targets.
 */
export async function canFind(viewer, target, { friendsOfViewer } = {}) {
  if (!viewer || !target || target.deactivatedAt) return false;
  if (idStr(viewer) === idStr(target)) return true;
  if (isBlockedEitherWay(viewer, target)) return false;
  const mode = resolveSettings(target.settings).privacy.searchable;
  if (mode === 'everyone') return true;
  if (mode === 'no_one') return false;
  const friends = friendsOfViewer ? [...friendsOfViewer].map(idStr) : await friendIdsOf(viewer._id);
  if (friends.includes(idStr(target))) return true;
  return haveMutual(viewer._id, target._id, friends);
}

/**
 * May `sender` send `recipient` a friend request? Checks self, deactivation, blocks and the recipient's
 * privacy.friendRequests. Does not look at existing requests / friendships (the route does).
 * Returns { ok, reason?, code?, status? }: status is the HTTP status a route should answer with.
 */
export async function canSendRequest(sender, recipient) {
  const no = (status, code, reason) => ({ ok: false, status, code, reason });
  if (!sender || !recipient || recipient.deactivatedAt) return no(404, 'not_found', 'There’s no CalSpots profile with that username.');
  if (idStr(sender) === idStr(recipient)) return no(400, 'self', 'You can’t send yourself a friend request.');
  if ((recipient.blocked || []).some((x) => idStr(x) === idStr(sender))) return no(404, 'not_found', 'There’s no CalSpots profile with that username.');
  if ((sender.blocked || []).some((x) => idStr(x) === idStr(recipient))) return no(403, 'blocked', 'You blocked this person. Unblock them first.');
  const mode = resolveSettings(recipient.settings).privacy.friendRequests;
  if (mode === 'no_one') return no(403, 'privacy', 'This person isn’t accepting friend requests.');
  if (mode === 'friends_of_friends' && !(await haveMutual(sender._id, recipient._id))) {
    return no(403, 'privacy', 'Only friends of their friends can send this person a request.');
  }
  return { ok: true };
}

/** The name to show for someone: display name, else first + last, else (real name hidden) their username. */
export function displayNameOf(user, { self = false } = {}) {
  if (user.displayName) return user.displayName;
  const showReal = self || resolveSettings(user.settings).privacy.showRealName;
  return showReal ? `${user.firstName} ${user.lastName}`.trim() : user.username;
}

const initialsOf = (name) => {
  const words = String(name || '').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  return (words.length === 1 ? words[0].slice(0, 1) : words[0][0] + words[words.length - 1][0]).toUpperCase();
};

/**
 * The one serializer for people in lists. Never includes email, birthday or anything private.
 * relationship: from relationshipsFor (defaults to { status: 'none', requestId: null }).
 */
export function personCard(user, { relationship, mutualCount = 0 } = {}) {
  const rel = relationship || { status: 'none', requestId: null };
  const self = rel.status === 'self';
  const privacy = resolveSettings(user.settings).privacy;
  const name = displayNameOf(user, { self });
  const showMajor = self || privacy.showMajorYear;
  return {
    id: idStr(user),
    username: user.username,
    name,
    avatar: { url: user.avatar?.imageId ? `/api/images/${user.avatar.imageId}` : null, color: user.avatar?.color || 'blue', initials: initialsOf(name) },
    major: showMajor ? user.major || null : null,
    gradYear: showMajor ? user.gradYear ?? null : null,
    mutualCount: mutualCount || 0,
    relationship: { status: rel.status, requestId: rel.requestId ?? null },
  };
}

/** Cards for many users at once (relationship + mutual counts looked up in two queries). */
export async function personCards(viewerId, users) {
  const ids = users.map((u) => idStr(u));
  const [rels, mutuals] = await Promise.all([relationshipsFor(viewerId, ids), mutualCounts(viewerId, ids)]);
  return users.map((u) => personCard(u, { relationship: rels.get(idStr(u)), mutualCount: mutuals.get(idStr(u)) }));
}

/**
 * Blocks `target` for `blocker`: adds to User.blocked and turns the pair's record (friendship or requests,
 * either direction) into a 'blocked' record, and removes follows both ways. Both are then hidden from each other everywhere.
 */
export async function blockUser(blocker, target) {
  const now = new Date();
  await User.updateOne({ _id: blocker._id }, { $addToSet: { blocked: target._id } });
  const pair = pairKey(blocker._id, target._id);
  const existing = await Friendship.findOne({ pair });
  if (existing) {
    existing.set({ status: 'blocked', blockedBy: blocker._id, respondedAt: now, requester: blocker._id, recipient: target._id, isDemo: false });
    await existing.save();
  } else {
    try {
      await Friendship.create({ requester: blocker._id, recipient: target._id, status: 'blocked', blockedBy: blocker._id, respondedAt: now });
    } catch (err) {
      if (err?.code !== 11000) throw err; // a record appeared at the same moment: mark it
      await Friendship.updateOne({ pair }, { $set: { status: 'blocked', blockedBy: blocker._id, respondedAt: now } });
    }
  }
  await removeFollowsBetween(blocker._id, target._id); // Discussion follows end both ways (lib/follows.js)
}

/** Unblocks: pulls from User.blocked and removes the 'blocked' record (kept, re-pointed, if they still block you). */
export async function unblockUser(blocker, targetId) {
  const tid = oid(targetId);
  await User.updateOne({ _id: blocker._id }, { $pull: { blocked: tid } });
  const pair = pairKey(blocker._id, tid);
  const theyBlock = await User.exists({ _id: tid, blocked: blocker._id });
  if (theyBlock) await Friendship.updateOne({ pair }, { $set: { status: 'blocked', blockedBy: tid, requester: tid, recipient: blocker._id } });
  else await Friendship.deleteOne({ pair, status: 'blocked' });
}
