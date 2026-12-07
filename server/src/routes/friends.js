import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import mongoose from 'mongoose';
import { User } from '../models/User.js';
import { Friendship, pairKey } from '../models/Discover.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { isTest } from '../config.js';
import { notify } from '../lib/notify.js';
import { Notification } from '../models/Activity.js';
import {
  DAILY_REQUEST_CAP, requestCutoff, isExpired, canSendRequest, personCard, personCards, mutualCounts, displayNameOf,
} from '../lib/friends.js';

/*
 * /api/friends: friends list, requests (send, accept, decline, cancel) and unfriending.
 * One Friendship record per pair (models/Discover.js). Blocks live in routes/users.js and routes/me.js.
 */
export const friendsRouter = Router();
friendsRouter.use(requireAuth);

const { ObjectId } = mongoose.Types;
const DAY_MS = 24 * 60 * 60 * 1000;
const sendLimit = rateLimit({ windowMs: 10 * 60 * 1000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false, skip: () => isTest, message: { error: 'You’ve sent a lot of friend requests. Wait a few minutes and try again.' } });

const fail = (res, status, error) => res.status(status).json({ error });
const NO_USER = 'There’s no CalSpots profile with that username.';
const NO_REQUEST = 'That friend request doesn’t exist anymore.';
const usernameParam = (v) => String(v || '').trim().toLowerCase().replace(/^@/, '');
const otherSide = (f, me) => (f.requester.equals(me._id) ? f.recipient : f.requester);
const blockedEither = (a, b) => (a.blocked || []).some((x) => x.equals(b._id)) || (b.blocked || []).some((x) => x.equals(a._id));
const FRIENDS = { status: 'friends', requestId: null };

/** Turns a pending request into a friendship and tells the person who asked. */
async function acceptRequest(f, me, requester) {
  f.status = 'accepted';
  f.respondedAt = new Date();
  await f.save();
  await notify(requester, 'friend_accepted', {
    title: `${displayNameOf(me)} accepted your friend request`,
    link: `/u/${me.username}`,
  });
  const mutual = (await mutualCounts(me._id, [requester._id])).get(String(requester._id)) || 0;
  return personCard(requester, { relationship: FRIENDS, mutualCount: mutual });
}

/** Loads a request by id for the signed-in student. Returns { f, other } or { status, error }. */
async function loadRequest(req, { as }) {
  const id = req.params.id;
  if (!ObjectId.isValid(id)) return { status: 404, error: NO_REQUEST };
  const f = await Friendship.findById(id);
  const me = req.user;
  if (!f || !(f.requester.equals(me._id) || f.recipient.equals(me._id))) return { status: 404, error: NO_REQUEST };
  if (f.status === 'blocked' || isExpired(f)) return { status: 404, error: NO_REQUEST };
  const mine = as === 'recipient' ? f.recipient.equals(me._id) : f.requester.equals(me._id);
  if (!mine) {
    return { status: 403, error: as === 'recipient' ? 'Only the person you sent it to can answer this request.' : 'Only the person who sent this request can cancel it.' };
  }
  // A declined request is invisible to the recipient: to them it doesn't exist.
  if (as === 'recipient' && f.status === 'declined') return { status: 404, error: NO_REQUEST };
  const other = await User.findById(otherSide(f, me));
  if (!other || other.deactivatedAt || blockedEither(me, other)) return { status: 404, error: NO_REQUEST };
  return { f, other };
}

// ---------------------------------------------------------------- Friends list
friendsRouter.get('/', async (req, res) => {
  const me = req.user;
  const rows = await Friendship.find({ status: 'accepted', $or: [{ requester: me._id }, { recipient: me._id }] }).lean();
  const since = new Map(rows.map((f) => [String(otherSide(f, me)), f.respondedAt || f.createdAt]));
  const users = await User.find({ _id: { $in: [...since.keys()] }, deactivatedAt: null, blocked: { $ne: me._id } }).lean();
  const visible = users.filter((u) => !me.blocked.some((b) => b.equals(u._id)));
  const mutuals = await mutualCounts(me._id, visible.map((u) => u._id));
  const friends = visible.map((u) => ({
    ...personCard(u, { relationship: FRIENDS, mutualCount: mutuals.get(String(u._id)) }),
    friendsSince: since.get(String(u._id)),
  }));
  if (req.query.sort === 'name') friends.sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
  else friends.sort((a, b) => new Date(b.friendsSince) - new Date(a.friendsSince));
  res.json({ friends });
});

// ---------------------------------------------------------------- Requests
/** Unexpired requests to me (pending) and from me (pending, or declined: the sender isn't told). */
async function openRequests(me) {
  const cutoff = requestCutoff();
  const [received, sent] = await Promise.all([
    Friendship.find({ recipient: me._id, status: 'pending', createdAt: { $gte: cutoff } }).sort({ createdAt: -1 }).lean(),
    Friendship.find({ requester: me._id, status: { $in: ['pending', 'declined'] }, createdAt: { $gte: cutoff } }).sort({ createdAt: -1 }).lean(),
  ]);
  const ids = [...received.map((f) => f.requester), ...sent.map((f) => f.recipient)];
  const users = await User.find({ _id: { $in: ids }, deactivatedAt: null, blocked: { $ne: me._id } }).lean();
  const ok = users.filter((u) => !me.blocked.some((b) => b.equals(u._id)));
  return { received, sent, users: ok };
}

friendsRouter.get('/requests', async (req, res) => {
  const me = req.user;
  const { received, sent, users } = await openRequests(me);
  const cards = new Map((await personCards(me._id, users)).map((c) => [c.id, c]));
  res.json({
    received: received.filter((f) => cards.has(String(f.requester))).map((f) => ({ id: String(f._id), at: f.createdAt, from: cards.get(String(f.requester)) })),
    sent: sent.filter((f) => cards.has(String(f.recipient))).map((f) => ({ id: String(f._id), at: f.createdAt, to: cards.get(String(f.recipient)) })),
  });
});

friendsRouter.get('/requests/count', async (req, res) => {
  const me = req.user;
  const rows = await Friendship.find({ recipient: me._id, status: 'pending', createdAt: { $gte: requestCutoff() } }, { requester: 1 }).lean();
  if (!rows.length) return res.json({ received: 0 });
  const received = await User.countDocuments({
    _id: { $in: rows.map((f) => f.requester), $nin: me.blocked }, deactivatedAt: null, blocked: { $ne: me._id },
  });
  res.json({ received });
});

friendsRouter.post('/requests', sendLimit, async (req, res) => {
  const me = req.user;
  const username = usernameParam(req.body?.username);
  if (!username) return fail(res, 400, 'Enter a username.');
  const target = await User.findOne({ usernameLower: username });
  if (!target || target.deactivatedAt || target.blocked.some((b) => b.equals(me._id))) return fail(res, 404, NO_USER);
  if (target._id.equals(me._id)) return fail(res, 400, 'You can’t send yourself a friend request.');
  if (me.blocked.some((b) => b.equals(target._id))) return fail(res, 403, 'You blocked this person. Unblock them first.');

  const pair = pairKey(me._id, target._id);
  let existing = await Friendship.findOne({ pair });
  if (existing?.status === 'blocked') return fail(res, 404, NO_USER); // stale block record: treat like a block
  if (existing && isExpired(existing)) {
    await Friendship.deleteOne({ _id: existing._id, status: { $in: ['pending', 'declined'] } });
    existing = null;
  }
  if (existing?.status === 'accepted') return fail(res, 409, 'You’re already friends.');
  if (existing && existing.requester.equals(me._id)) {
    // Already asked (pending, or silently declined): nothing new to send.
    return res.json({ requestId: String(existing._id), relationship: { status: 'request_sent', requestId: String(existing._id) } });
  }
  if (existing) {
    // They asked me first (even if I declined it earlier): asking back means yes.
    const friend = await acceptRequest(existing, me, target);
    return res.json({ requestId: String(existing._id), relationship: FRIENDS, friend });
  }

  const sentToday = await Friendship.countDocuments({ requester: me._id, createdAt: { $gte: new Date(Date.now() - DAY_MS) }, status: { $ne: 'blocked' } });
  if (sentToday >= DAILY_REQUEST_CAP) return fail(res, 429, `You can send up to ${DAILY_REQUEST_CAP} friend requests a day. Try again tomorrow.`);
  const allowed = await canSendRequest(me, target);
  if (!allowed.ok) return fail(res, allowed.status || 403, allowed.reason);

  let f;
  try {
    f = await Friendship.create({ requester: me._id, recipient: target._id, status: 'pending' });
  } catch (err) {
    if (err?.code === 11000) return fail(res, 409, 'Something changed between you two. Refresh and try again.');
    throw err;
  }
  // Send, cancel, send again: notify once a day at most, so cancelling can't be used to spam someone.
  const title = `${displayNameOf(me)} sent you a friend request`;
  const recent = await Notification.exists({ user: target._id, type: 'friend_request', title, createdAt: { $gte: new Date(Date.now() - DAY_MS) } });
  if (!recent) await notify(target, 'friend_request', { title, link: '/friends?tab=requests' });
  res.status(201).json({ requestId: String(f._id), relationship: { status: 'request_sent', requestId: String(f._id) } });
});

friendsRouter.post('/requests/:id/accept', async (req, res) => {
  const me = req.user;
  if (ObjectId.isValid(req.params.id)) {
    // Double-click / retry after it already went through: answer the same way.
    const done = await Friendship.findOne({ _id: req.params.id, recipient: me._id, status: 'accepted' });
    if (done) {
      const other = await User.findById(done.requester);
      if (other && !other.deactivatedAt && !blockedEither(me, other)) {
        const mutual = (await mutualCounts(me._id, [other._id])).get(String(other._id)) || 0;
        return res.json({ relationship: FRIENDS, friend: personCard(other, { relationship: FRIENDS, mutualCount: mutual }) });
      }
    }
  }
  const r = await loadRequest(req, { as: 'recipient' });
  if (r.error) return fail(res, r.status, r.error);
  if (r.f.status !== 'pending') return fail(res, 404, NO_REQUEST);
  const friend = await acceptRequest(r.f, me, r.other);
  res.json({ relationship: FRIENDS, friend });
});

friendsRouter.post('/requests/:id/decline', async (req, res) => {
  const r = await loadRequest(req, { as: 'recipient' });
  if (r.error) return fail(res, r.status, r.error);
  if (r.f.status !== 'pending') return fail(res, 404, NO_REQUEST);
  r.f.status = 'declined';
  r.f.respondedAt = new Date();
  await r.f.save();
  res.json({ ok: true }); // the sender isn't told: they still see "Requested"
});

friendsRouter.delete('/requests/:id', async (req, res) => {
  const r = await loadRequest(req, { as: 'requester' });
  if (r.error) return fail(res, r.status, r.error);
  if (r.f.status === 'accepted') return fail(res, 409, 'You’re already friends. Remove them as a friend instead.');
  await Friendship.deleteOne({ _id: r.f._id, status: { $in: ['pending', 'declined'] } });
  res.json({ ok: true });
});

// ---------------------------------------------------------------- Unfriend
friendsRouter.delete('/:username', async (req, res) => {
  const me = req.user;
  const other = await User.findOne({ usernameLower: usernameParam(req.params.username) }, { _id: 1 });
  if (!other) return fail(res, 404, NO_USER);
  const out = await Friendship.deleteOne({ pair: pairKey(me._id, other._id), status: 'accepted' });
  if (!out.deletedCount) return fail(res, 404, 'You aren’t friends with this person.');
  res.json({ ok: true }); // ends it for both; nobody is notified
});
