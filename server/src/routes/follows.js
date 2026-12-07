import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import mongoose from 'mongoose';
import { User } from '../models/User.js';
import { Follow } from '../models/Social.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { isTest } from '../config.js';
import { blockedEitherWay, personCards, relationshipsFor } from '../lib/friends.js';
import { CARD_FIELDS } from '../lib/userSearch.js';
import { encodeCursor, decodeCursor } from '../discuss/contract.js';
import {
  canFollow, followUser, unfollowUser, followCounts, followingSet, followsToday, DAILY_FOLLOW_CAP, FOLLOW_LIST_PAGE,
} from '../lib/follows.js';
import { profileActivity, ACTIVITY_TYPES } from '../lib/profileActivity.js';

/*
 * Discussion profiles (docs/discussion-plan.md 2.8): follows, follower / following lists, profile activity.
 * Mounted inside usersRouter (routes/users.js) before its /:username routes, so /:username/:tab never sees these.
 *
 *   POST   /api/users/:username/follow       → { isFollowing: true, followerCount, followingCount }
 *   DELETE /api/users/:username/follow       → { isFollowing: false, followerCount, followingCount }
 *   GET    /api/users/:username/followers    → { people: (PersonCard & { isFollowing })[], nextCursor, count }
 *   GET    /api/users/:username/following    → same
 *   GET    /api/users/:username/activity?type=&sort=&cursor= → { items: ActivityItem[], nextCursor, type, sort }
 */
export const followsRouter = Router();
const { ObjectId } = mongoose.Types;

const NOT_FOUND = 'There’s no CalSpots profile with that username.';
const usernameOf = (req) => String(req.params.username || '').trim().toLowerCase().replace(/^@/, '');
const findOwner = (req) => User.findOne({ usernameLower: usernameOf(req) });

// Following: 30 a minute per student (and DAILY_FOLLOW_CAP a day, checked in the route).
const followLimit = rateLimit({
  windowMs: 60 * 1000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false,
  keyGenerator: (req) => `follow:${req.user._id}`, skip: () => isTest,
  message: { error: 'You’re following people very fast. Wait a minute and try again.' },
});

/**
 * What a viewer may see of a profile's Discussion side. Blocked either way, deactivated or missing → 404.
 * limited: profileVisibility only_me and the viewer isn't a friend (or self) → only the basics.
 * Returns { owner, privacy, isSelf, limited } or { status, error }.
 */
export async function profileAccess(viewer, owner) {
  if (!owner || owner.deactivatedAt) return { status: 404, error: NOT_FOUND };
  const isSelf = !!viewer?._id && viewer._id.equals(owner._id);
  if (!isSelf && viewer?._id) {
    const blocked = (owner.blocked || []).some((id) => id.equals(viewer._id)) || (viewer.blocked || []).some((id) => id.equals(owner._id));
    if (blocked) return { status: 404, error: NOT_FOUND };
  }
  const privacy = owner.resolvedSettings().privacy;
  // Friendship only matters for a private profile: skip that query (a round trip on every activity page) otherwise.
  const privateProfile = privacy.profileVisibility === 'only_me';
  let isFriend = false;
  if (!isSelf && viewer?._id && privateProfile) isFriend = (await relationshipsFor(viewer._id, [owner._id])).get(owner._id.toString())?.status === 'friends';
  const limited = !isSelf && privateProfile && !isFriend;
  return { owner, privacy, isSelf, limited };
}

// ---------------------------------------------------------------- follow / unfollow

followsRouter.post('/:username/follow', requireAuth, followLimit, async (req, res) => {
  const target = await findOwner(req);
  const ok = await canFollow(req.user, target);
  if (!ok.ok) return res.status(ok.status).json({ error: ok.reason, code: ok.code });
  const already = await Follow.exists({ follower: req.user._id, following: target._id });
  if (!already && (await followsToday(req.user._id)) >= DAILY_FOLLOW_CAP) {
    return res.status(429).json({ error: 'You’ve followed a lot of people today. Try again tomorrow.', code: 'daily_cap' });
  }
  const { created } = await followUser(req.user, target, { surface: typeof req.body?.surface === 'string' ? req.body.surface.slice(0, 20) : 'profile' });
  const counts = await followCounts(target._id);
  res.status(created ? 201 : 200).json({ isFollowing: true, ...counts });
});

followsRouter.delete('/:username/follow', requireAuth, async (req, res) => {
  const target = await findOwner(req);
  if (!target) return res.status(404).json({ error: NOT_FOUND, code: 'not_found' });
  await unfollowUser(req.user._id, target._id); // allowed even when blocked or private, so nobody gets stuck following
  const counts = await followCounts(target._id);
  res.json({ isFollowing: false, ...counts });
});

// ---------------------------------------------------------------- follower / following lists

async function followList(req, res, direction) {
  const owner = await findOwner(req);
  const p = await profileAccess(req.user, owner);
  if (p.error) return res.status(p.status).json({ error: p.error });
  if (p.limited) return res.status(403).json({ error: 'This profile is private.', private: true });

  // direction 'followers': rows where following = owner, the person is row.follower; 'following' the reverse.
  const mine = direction === 'followers' ? 'following' : 'follower';
  const theirs = direction === 'followers' ? 'follower' : 'following';
  const hidden = await blockedEitherWay(req.user);
  const filter = { [mine]: owner._id };
  if (hidden.size) filter[theirs] = { $nin: [...hidden].map((id) => new ObjectId(id)) };
  const c = decodeCursor(req.query.cursor);
  if (c?.at && ObjectId.isValid(c.id)) {
    const at = new Date(c.at);
    filter.$or = [{ createdAt: { $lt: at } }, { createdAt: at, _id: { $lt: new ObjectId(c.id) } }];
  }

  const people = [];
  let last = null;
  let more = false;
  // Deactivated accounts are skipped, so a page may need a second read.
  for (let round = 0; round < 5 && people.length < FOLLOW_LIST_PAGE; round += 1) {
    const q = { ...filter };
    if (last) q.$or = [{ createdAt: { $lt: last.createdAt } }, { createdAt: last.createdAt, _id: { $lt: last._id } }];
    const need = FOLLOW_LIST_PAGE - people.length;
    const rows = await Follow.find(q).sort({ createdAt: -1, _id: -1 }).limit(need + 1).lean();
    more = rows.length > need;
    const page = rows.slice(0, need);
    if (!page.length) break;
    last = page[page.length - 1];
    const users = await User.find({ _id: { $in: page.map((r) => r[theirs]) }, deactivatedAt: null }, CARD_FIELDS).lean();
    const byId = new Map(users.map((u) => [u._id.toString(), u]));
    for (const r of page) {
      const u = byId.get(r[theirs].toString());
      if (u) people.push({ user: u, row: r });
    }
    if (!more) break;
  }

  const users = people.map((x) => x.user);
  const listFilter = { [mine]: owner._id, ...(hidden.size ? { [theirs]: { $nin: [...hidden].map((id) => new ObjectId(id)) } } : {}) };
  const [cards, iFollow, visible] = await Promise.all([
    personCards(req.user._id, users),
    followingSet(req.user._id, users.map((u) => u._id)),
    // count = what this viewer's list holds: people blocked either way and deactivated accounts are left out, so
    // the number in the list's title always matches the list (the profile header keeps the stored public count).
    Follow.aggregate([
      { $match: listFilter },
      { $lookup: { from: User.collection.name, localField: theirs, foreignField: '_id', as: 'u', pipeline: [{ $match: { deactivatedAt: null } }, { $project: { _id: 1 } }] } },
      { $match: { 'u.0': { $exists: true } } },
      { $count: 'n' },
    ]),
  ]);
  res.json({
    people: cards.map((card) => ({ ...card, isFollowing: iFollow.has(card.id) })),
    nextCursor: more && last ? encodeCursor({ at: last.createdAt.toISOString(), id: last._id.toString() }) : null,
    count: visible[0]?.n || 0,
  });
}

followsRouter.get('/:username/followers', requireAuth, (req, res) => followList(req, res, 'followers'));
followsRouter.get('/:username/following', requireAuth, (req, res) => followList(req, res, 'following'));

// ---------------------------------------------------------------- activity

followsRouter.get('/:username/activity', async (req, res) => {
  const owner = await findOwner(req);
  const p = await profileAccess(req.user, owner);
  if (p.error) return res.status(p.status).json({ error: p.error });
  if (p.limited) return res.status(403).json({ error: 'This profile is private.', private: true });
  const type = ACTIVITY_TYPES.includes(req.query.type) ? req.query.type : 'overview';
  const out = await profileActivity(req.user || null, p, { type, sort: req.query.sort, cursor: req.query.cursor });
  if (out.error) return res.status(out.status).json({ error: out.error, code: out.code });
  res.json(out);
});
