import mongoose from 'mongoose';
import { User } from '../models/User.js';
import { Follow } from '../models/Social.js';
import { Friendship, Event, pairKey } from '../models/Discover.js';
import { resolveSettings } from './settings.js';
import { notify } from './notify.js';

/*
 * Follows (docs/discussion-plan.md 1.5, 2.8): one-way, like X, separate from Friends.
 * User.followerCount / followingCount are stored and changed on every write here (never counted on read).
 * Privacy: settings.privacy.whoCanFollow = everyone | friends | no_one (checked for new follows only; existing
 * follows stay when the setting changes, like X). Blocking either way removes follows both ways
 * (lib/friends.js blockUser calls removeFollowsBetween).
 *
 * No import from lib/friends.js here (friends.js imports this file for the block hook).
 */
const { ObjectId } = mongoose.Types;
const idStr = (v) => String(v?._id ?? v);
const oid = (v) => (v instanceof ObjectId ? v : new ObjectId(idStr(v)));

/** Most new follows one student can make in 24 hours (on top of the per-minute route limit). */
export const DAILY_FOLLOW_CAP = 200;
export const FOLLOW_LIST_PAGE = 30;

const areFriends = async (a, b) => !!(await Friendship.exists({ pair: pairKey(a._id, b._id), status: 'accepted' }));

/**
 * May `viewer` start following `target` now? Ignores whether they already follow (unfollowing is always allowed).
 * Returns { ok, status?, code?, reason? }: status is the HTTP status a route answers with.
 * Someone who blocked the viewer reads as not found (404), same as everywhere else.
 */
export async function canFollow(viewer, target) {
  const no = (status, code, reason) => ({ ok: false, status, code, reason });
  if (!viewer?._id) return no(401, 'signed_out', 'Sign in to continue.');
  if (!target || target.deactivatedAt) return no(404, 'not_found', 'There’s no CalSpots profile with that username.');
  if (idStr(viewer) === idStr(target)) return no(400, 'self', 'You can’t follow yourself.');
  if ((target.blocked || []).some((x) => idStr(x) === idStr(viewer))) return no(404, 'not_found', 'There’s no CalSpots profile with that username.');
  if ((viewer.blocked || []).some((x) => idStr(x) === idStr(target))) return no(403, 'blocked', 'You blocked this person. Unblock them first.');
  const mode = resolveSettings(target.settings).privacy.whoCanFollow;
  if (mode === 'no_one') return no(403, 'privacy', 'This person isn’t accepting followers.');
  if (mode === 'friends' && !(await areFriends(viewer, target))) return no(403, 'privacy', 'Only their friends can follow this person.');
  return { ok: true };
}

/** True when `followerId` follows `followingId`. */
export const isFollowing = async (followerId, followingId) =>
  !!followerId && !!(await Follow.exists({ follower: oid(followerId), following: oid(followingId) }));

/** Set of id strings, among `ids`, that `viewerId` follows (one query). */
export async function followingSet(viewerId, ids) {
  if (!viewerId || !ids?.length) return new Set();
  const rows = await Follow.find({ follower: oid(viewerId), following: { $in: ids.map(oid) } }, { following: 1 }).lean();
  return new Set(rows.map((r) => idStr(r.following)));
}

/** Ids (strings) of everyone `userId` follows. */
export async function followingIdsOf(userId) {
  const rows = await Follow.find({ follower: oid(userId) }, { following: 1 }).lean();
  return rows.map((r) => idStr(r.following));
}

/** New follows `userId` made in the last 24 hours (for the daily cap). */
export const followsToday = (userId, now = new Date()) =>
  Follow.countDocuments({ follower: oid(userId), createdAt: { $gte: new Date(now.getTime() - 24 * 60 * 60 * 1000) } });

const bump = (id, field, by) =>
  by > 0
    ? User.updateOne({ _id: oid(id) }, { $inc: { [field]: by } })
    : User.updateOne({ _id: oid(id), [field]: { $gte: -by } }, { $inc: { [field]: by } }).then(async (r) => {
      // Drifted below zero: clamp instead of going negative (npm run recount fixes drift).
      if (!r.matchedCount) await User.updateOne({ _id: oid(id) }, { $set: { [field]: 0 } });
      return r;
    });

/** Stored counts for one user (followers, following). */
export async function followCounts(userId) {
  const u = await User.findById(oid(userId), { followerCount: 1, followingCount: 1 }).lean();
  return { followerCount: Math.max(0, u?.followerCount || 0), followingCount: Math.max(0, u?.followingCount || 0) };
}

/**
 * `viewer` follows `target` (after canFollow). Idempotent: following again changes nothing and sends nothing.
 * On a new follow: both counts +1, a new_follower notification, and a user_follow Event.
 * Returns { created }.
 */
export async function followUser(viewer, target, { surface = 'profile' } = {}) {
  let created = false;
  try {
    const r = await Follow.updateOne(
      { follower: viewer._id, following: target._id },
      { $setOnInsert: { follower: viewer._id, following: target._id, createdAt: new Date() } },
      { upsert: true }
    );
    created = !!r.upsertedCount;
  } catch (err) {
    if (err?.code !== 11000) throw err; // a parallel click made it first
  }
  if (!created) return { created };
  await Promise.all([bump(viewer._id, 'followingCount', 1), bump(target._id, 'followerCount', 1)]);
  const name = viewer.displayName || (resolveSettings(viewer.settings).privacy.showRealName ? `${viewer.firstName} ${viewer.lastName}`.trim() : viewer.username);
  await Promise.all([
    notify(target, 'new_follower', { title: `${name} started following you`, body: '', link: `/u/${viewer.username}` }),
    Event.create({ user: viewer._id, targetUser: target._id, type: 'user_follow', surface }).catch((err) => console.error('[events] not logged:', err.message)),
  ]);
  return { created };
}

/** `viewerId` stops following `targetId`. Idempotent. Returns { removed }. */
export async function unfollowUser(viewerId, targetId) {
  const r = await Follow.deleteOne({ follower: oid(viewerId), following: oid(targetId) });
  if (!r.deletedCount) return { removed: false };
  await Promise.all([bump(viewerId, 'followingCount', -1), bump(targetId, 'followerCount', -1)]);
  return { removed: true };
}

/** Removes follows in both directions between two people (blocking either way) and fixes both counts. */
export async function removeFollowsBetween(aId, bId) {
  const [ab, ba] = await Promise.all([unfollowUser(aId, bId), unfollowUser(bId, aId)]);
  return { removed: Number(ab.removed) + Number(ba.removed) };
}

/** Removes every follow to or from a deleted account and fixes the other side's counts. */
export async function removeAllFollowsOf(userId) {
  const id = oid(userId);
  const rows = await Follow.find({ $or: [{ follower: id }, { following: id }] }, { follower: 1, following: 1 }).lean();
  for (const r of rows) await unfollowUser(r.follower, r.following);
}

/** Who may see follow buttons: canFollow without the reason (for profile responses). */
export const canFollowBool = async (viewer, target) => (await canFollow(viewer, target)).ok;

