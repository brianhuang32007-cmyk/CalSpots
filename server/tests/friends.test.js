import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Session, LoginEvent, Notification } from '../src/models/Activity.js';
import { Friendship, pairKey } from '../src/models/Discover.js';
import { devInbox } from '../src/lib/mailer.js';
import {
  friendIdsOf, relationshipsFor, mutualCounts, mutualFriends, blockedEitherWay, canFind, canSendRequest, personCard, DAILY_REQUEST_CAP,
} from '../src/lib/friends.js';

let mongo;
let app;

const NAMES = [['Maya', 'Okafor'], ['Jonah', 'Park'], ['Priya', 'Raman'], ['Diego', 'Alvarez'], ['Wen', 'Li'], ['Sofia', 'Marchetti']];
const account = (n) => ({
  email: `friend${n}@berkeley.edu`, username: `friend_${n}`, password: `quiet-carrel-${n}0x`,
  firstName: NAMES[(n - 1) % NAMES.length][0], lastName: NAMES[(n - 1) % NAMES.length][1],
  birthday: '2005-04-02', gradYear: new Date().getUTCFullYear() + 2, major: 'Statistics', acceptTerms: true,
});

/** Signs up student n; returns { agent, user } (user re-read from the db). */
async function student(n) {
  const agent = request.agent(app);
  agent.set('User-Agent', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15');
  const res = await agent.post('/api/auth/signup').send(account(n));
  expect(res.status).toBe(201);
  return { agent, user: await User.findOne({ usernameLower: `friend_${n}` }) };
}
const fresh = (u) => User.findById(u._id);
const ago = (days) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);
/** Moves a record's createdAt back in time (timestamps are immutable through mongoose). */
const age = (id, days) => Friendship.collection.updateOne({ _id: new mongoose.Types.ObjectId(String(id)) }, { $set: { createdAt: ago(days) } });

async function befriend(a, b) {
  const sent = await a.agent.post('/api/friends/requests').send({ username: b.user.username });
  expect(sent.status).toBe(201);
  const ok = await b.agent.post(`/api/friends/requests/${sent.body.requestId}/accept`);
  expect(ok.status).toBe(200);
  return sent.body.requestId;
}

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('calspots-friends-test'));
  app = createApp();
});
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await Promise.all([User, Session, LoginEvent, Notification, Friendship].map((m) => m.deleteMany({})));
  await Promise.all([User.syncIndexes(), Friendship.syncIndexes()]);
  devInbox().length = 0;
});

describe('friend requests', () => {
  it('sends, shows on both sides, notifies, and accepts', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const sent = await maya.agent.post('/api/friends/requests').send({ username: '@Friend_2' });
    expect(sent.status).toBe(201);
    expect(sent.body).toEqual({ requestId: expect.any(String), relationship: { status: 'request_sent', requestId: sent.body.requestId } });

    // Sending again is a no-op that answers the same way.
    const again = await maya.agent.post('/api/friends/requests').send({ username: 'friend_2' });
    expect(again.status).toBe(200);
    expect(again.body.requestId).toBe(sent.body.requestId);
    expect(await Friendship.countDocuments()).toBe(1);

    const note = await Notification.findOne({ user: jonah.user._id, type: 'friend_request' });
    expect(note).toMatchObject({ title: 'Maya Okafor sent you a friend request', link: '/friends?tab=requests' });

    expect((await jonah.agent.get('/api/friends/requests/count')).body).toEqual({ received: 1 });
    const theirs = (await jonah.agent.get('/api/friends/requests')).body;
    expect(theirs.sent).toEqual([]);
    expect(theirs.received).toHaveLength(1);
    expect(theirs.received[0]).toMatchObject({ id: sent.body.requestId, from: { username: 'friend_1', name: 'Maya Okafor', relationship: { status: 'request_received', requestId: sent.body.requestId } } });
    const mine = (await maya.agent.get('/api/friends/requests')).body;
    expect(mine.received).toEqual([]);
    expect(mine.sent[0]).toMatchObject({ id: sent.body.requestId, to: { username: 'friend_2', relationship: { status: 'request_sent' } } });

    const ok = await jonah.agent.post(`/api/friends/requests/${sent.body.requestId}/accept`);
    expect(ok.status).toBe(200);
    expect(ok.body.relationship).toEqual({ status: 'friends', requestId: null });
    expect(ok.body.friend).toMatchObject({ username: 'friend_1', relationship: { status: 'friends' }, mutualCount: 0 });
    // A second click answers the same way.
    expect((await jonah.agent.post(`/api/friends/requests/${sent.body.requestId}/accept`)).status).toBe(200);

    const accepted = await Notification.findOne({ user: maya.user._id, type: 'friend_accepted' });
    expect(accepted).toMatchObject({ title: 'Jonah Park accepted your friend request', link: '/u/friend_2' });

    for (const [who, other] of [[maya, 'friend_2'], [jonah, 'friend_1']]) {
      const list = (await who.agent.get('/api/friends')).body.friends;
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ username: other, relationship: { status: 'friends' }, friendsSince: expect.any(String) });
    }
    expect((await jonah.agent.get('/api/friends/requests/count')).body).toEqual({ received: 0 });
    expect((await maya.agent.post('/api/friends/requests').send({ username: 'friend_2' })).status).toBe(409);
  });

  it('declines silently: the sender still sees Requested until it expires after 30 days', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const { body: { requestId } } = await maya.agent.post('/api/friends/requests').send({ username: 'friend_2' });
    expect((await jonah.agent.post(`/api/friends/requests/${requestId}/decline`)).body).toEqual({ ok: true });

    expect((await jonah.agent.get('/api/friends/requests')).body.received).toEqual([]);
    expect((await jonah.agent.get('/api/friends/requests/count')).body.received).toBe(0);
    const mine = (await maya.agent.get('/api/friends/requests')).body;
    expect(mine.sent).toHaveLength(1);
    expect((await relationshipsFor(maya.user._id, [jonah.user._id])).get(String(jonah.user._id)).status).toBe('request_sent');
    expect((await relationshipsFor(jonah.user._id, [maya.user._id])).get(String(maya.user._id)).status).toBe('none');
    expect(await Notification.countDocuments({ user: maya.user._id })).toBe(0); // no "declined" notice
    // The recipient can't answer a declined request again.
    expect((await jonah.agent.post(`/api/friends/requests/${requestId}/accept`)).status).toBe(404);
    // Re-sending while declined doesn't nag them.
    expect((await maya.agent.post('/api/friends/requests').send({ username: 'friend_2' })).status).toBe(200);
    expect(await Notification.countDocuments({ user: jonah.user._id, type: 'friend_request' })).toBe(1);

    await age(requestId, 31);
    expect((await maya.agent.get('/api/friends/requests')).body.sent).toEqual([]);
    expect((await relationshipsFor(maya.user._id, [jonah.user._id])).get(String(jonah.user._id)).status).toBe('none');
    const renewed = await maya.agent.post('/api/friends/requests').send({ username: 'friend_2' });
    expect(renewed.status).toBe(201);
    expect(renewed.body.requestId).not.toBe(requestId);
    expect(await Friendship.countDocuments()).toBe(1);
    expect((await jonah.agent.get('/api/friends/requests/count')).body.received).toBe(1);
  });

  it('drops pending requests older than 30 days from the recipient too', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const { body: { requestId } } = await maya.agent.post('/api/friends/requests').send({ username: 'friend_2' });
    await age(requestId, 31);
    expect((await jonah.agent.get('/api/friends/requests')).body.received).toEqual([]);
    expect((await jonah.agent.post(`/api/friends/requests/${requestId}/accept`)).status).toBe(404);
  });

  it('lets only the sender cancel, and only the recipient accept or decline', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const priya = await student(3);
    const { body: { requestId } } = await maya.agent.post('/api/friends/requests').send({ username: 'friend_2' });

    expect((await maya.agent.post(`/api/friends/requests/${requestId}/accept`)).status).toBe(403);
    expect((await maya.agent.post(`/api/friends/requests/${requestId}/decline`)).status).toBe(403);
    expect((await jonah.agent.delete(`/api/friends/requests/${requestId}`)).status).toBe(403);
    expect((await priya.agent.post(`/api/friends/requests/${requestId}/accept`)).status).toBe(404);
    expect((await priya.agent.delete(`/api/friends/requests/${requestId}`)).status).toBe(404);
    expect((await jonah.agent.post('/api/friends/requests/not-an-id/accept')).status).toBe(404);
    expect((await request(app).get('/api/friends')).status).toBe(401);

    expect((await maya.agent.delete(`/api/friends/requests/${requestId}`)).body).toEqual({ ok: true });
    expect(await Friendship.countDocuments()).toBe(0);
    expect((await jonah.agent.get('/api/friends/requests')).body.received).toEqual([]);
    expect((await jonah.agent.post(`/api/friends/requests/${requestId}/accept`)).status).toBe(404);
  });

  it('turns two requests in opposite directions into a friendship', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    await maya.agent.post('/api/friends/requests').send({ username: 'friend_2' });
    const back = await jonah.agent.post('/api/friends/requests').send({ username: 'friend_1' });
    expect(back.status).toBe(200);
    expect(back.body.relationship).toEqual({ status: 'friends', requestId: null });
    expect(back.body.friend).toMatchObject({ username: 'friend_1' });
    expect(await Friendship.countDocuments()).toBe(1);
    expect(await friendIdsOf(maya.user._id)).toEqual([String(jonah.user._id)]);
    expect(await Notification.countDocuments({ user: maya.user._id, type: 'friend_accepted' })).toBe(1);
  });

  it('rejects yourself, unknown people and deactivated accounts', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    expect((await maya.agent.post('/api/friends/requests').send({ username: 'friend_1' })).status).toBe(400);
    expect((await maya.agent.post('/api/friends/requests').send({ username: 'nobody_here' })).status).toBe(404);
    expect((await maya.agent.post('/api/friends/requests').send({})).status).toBe(400);
    await User.updateOne({ _id: jonah.user._id }, { deactivatedAt: new Date() });
    expect((await maya.agent.post('/api/friends/requests').send({ username: 'friend_2' })).status).toBe(404);
  });

  it('removes a friend for both, without notifying anyone', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    await befriend(maya, jonah);
    const before = await Notification.countDocuments();
    expect((await jonah.agent.delete('/api/friends/friend_1')).body).toEqual({ ok: true });
    expect((await maya.agent.get('/api/friends')).body.friends).toEqual([]);
    expect((await jonah.agent.get('/api/friends')).body.friends).toEqual([]);
    expect(await Notification.countDocuments()).toBe(before);
    expect((await maya.agent.delete('/api/friends/friend_2')).status).toBe(404);
    // They can become friends again later.
    expect((await maya.agent.post('/api/friends/requests').send({ username: 'friend_2' })).status).toBe(201);
  });

  it('caps sent requests at 40 a day', async () => {
    const maya = await student(1);
    const others = await User.insertMany(Array.from({ length: DAILY_REQUEST_CAP + 1 }, (_, i) => ({
      firstName: 'Demo', lastName: `Person${i}`, username: `cap_${i}`, usernameLower: `cap_${i}`, email: `cap${i}@berkeley.edu`,
      passwordHash: 'x', birthday: new Date('2005-01-01'), acceptedTermsAt: new Date(),
    })));
    for (let i = 0; i < DAILY_REQUEST_CAP; i += 1) expect((await maya.agent.post('/api/friends/requests').send({ username: `cap_${i}` })).status).toBe(201);
    expect((await maya.agent.post('/api/friends/requests').send({ username: `cap_${DAILY_REQUEST_CAP}` })).status).toBe(429);
    // Requests from yesterday don't count.
    await Friendship.collection.updateMany({ requester: maya.user._id }, { $set: { createdAt: ago(1.5) } });
    expect((await maya.agent.post('/api/friends/requests').send({ username: `cap_${DAILY_REQUEST_CAP}` })).status).toBe(201);
    expect(others).toHaveLength(DAILY_REQUEST_CAP + 1);
  });
});

describe('privacy', () => {
  it('friendRequests: no_one blocks everyone; friends_of_friends needs a mutual friend', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const priya = await student(3);
    expect((await jonah.agent.patch('/api/me/settings/privacy').send({ friendRequests: 'no_one' })).status).toBe(200);
    const no = await maya.agent.post('/api/friends/requests').send({ username: 'friend_2' });
    expect(no.status).toBe(403);
    expect(no.body.error).toMatch(/isn’t accepting/);
    expect(await Notification.countDocuments({ user: jonah.user._id })).toBe(0);

    await jonah.agent.patch('/api/me/settings/privacy').send({ friendRequests: 'friends_of_friends' });
    expect((await maya.agent.post('/api/friends/requests').send({ username: 'friend_2' })).status).toBe(403);
    await befriend(jonah, priya); // Jonah can still send his own requests
    await befriend(maya, priya);
    expect((await maya.agent.post('/api/friends/requests').send({ username: 'friend_2' })).status).toBe(201);

    // Someone who limited requests can still send their own; asking back accepts.
    await maya.agent.patch('/api/me/settings/privacy').send({ friendRequests: 'no_one' });
    expect((await jonah.agent.post('/api/friends/requests').send({ username: 'friend_1' })).body.relationship.status).toBe('friends');
    expect((await jonah.agent.patch('/api/me/settings/privacy').send({ friendRequests: 'sometimes' })).status).toBe(400);
  });

  it('stores searchable and showFriends with defaults', async () => {
    const maya = await student(1);
    const me = (await maya.agent.get('/api/me')).body.user.settings.privacy;
    expect(me).toMatchObject({ friendRequests: 'everyone', searchable: 'everyone', showFriends: 'friends' });
    const res = await maya.agent.patch('/api/me/settings/privacy').send({ searchable: 'friends_of_friends', showFriends: 'only_me' });
    expect(res.status).toBe(200);
    expect((await maya.agent.get('/api/me')).body.user.settings.privacy).toMatchObject({ searchable: 'friends_of_friends', showFriends: 'only_me' });
    expect((await maya.agent.patch('/api/me/settings/privacy').send({ showFriends: 'everyone' })).status).toBe(400);
  });
});

describe('blocking', () => {
  it('ends the friendship and open requests, hides both, and unblocks cleanly', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const priya = await student(3);
    await befriend(maya, jonah);
    await priya.agent.post('/api/friends/requests').send({ username: 'friend_1' });

    expect((await maya.agent.post('/api/users/friend_2/block')).body).toEqual({ ok: true });
    expect((await maya.agent.post('/api/users/friend_3/block')).body).toEqual({ ok: true });
    expect((await maya.agent.get('/api/friends')).body.friends).toEqual([]);
    expect((await jonah.agent.get('/api/friends')).body.friends).toEqual([]);
    expect((await maya.agent.get('/api/friends/requests')).body.received).toEqual([]);
    expect((await priya.agent.get('/api/friends/requests')).body.sent).toEqual([]);
    expect(await Friendship.countDocuments({ status: 'blocked', blockedBy: maya.user._id })).toBe(2);
    expect((await fresh(maya.user)).blocked.map(String).sort()).toEqual([String(jonah.user._id), String(priya.user._id)].sort());

    // Hidden both ways: Jonah can't find or ask Maya; Maya must unblock first.
    expect((await jonah.agent.post('/api/friends/requests').send({ username: 'friend_1' })).status).toBe(404);
    expect((await jonah.agent.get('/api/users/friend_1')).status).toBe(404);
    expect((await maya.agent.post('/api/friends/requests').send({ username: 'friend_2' })).status).toBe(403);
    const mayaNow = await fresh(maya.user);
    const jonahNow = await fresh(jonah.user);
    expect([...(await blockedEitherWay(jonahNow))]).toEqual([String(maya.user._id)]);
    expect(await canFind(jonahNow, mayaNow)).toBe(false);
    expect(await canFind(mayaNow, jonahNow)).toBe(false);
    expect((await relationshipsFor(maya.user._id, [jonah.user._id])).get(String(jonah.user._id)).status).toBe('blocked');
    expect((await relationshipsFor(jonah.user._id, [maya.user._id])).get(String(maya.user._id)).status).toBe('none'); // never revealed

    // Settings › Privacy shows the same list.
    expect((await maya.agent.get('/api/me/blocked')).body.blocked.map((b) => b.username).sort()).toEqual(['friend_2', 'friend_3']);

    expect((await maya.agent.delete('/api/users/friend_2/block')).body).toEqual({ ok: true });
    expect((await fresh(maya.user)).blocked.map(String)).toEqual([String(priya.user._id)]);
    expect(await Friendship.countDocuments({ pair: pairKey(maya.user._id, jonah.user._id) })).toBe(0);
    expect((await maya.agent.post('/api/friends/requests').send({ username: 'friend_2' })).status).toBe(201); // starts over, not friends
  });

  it('/api/me/blocked does the same as the block routes', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    await befriend(maya, jonah);
    expect((await maya.agent.post('/api/me/blocked').send({ username: '@friend_2' })).body).toEqual({ ok: true });
    expect((await jonah.agent.get('/api/friends')).body.friends).toEqual([]);
    expect(await Friendship.findOne({ pair: pairKey(maya.user._id, jonah.user._id) })).toMatchObject({ status: 'blocked' });
    expect((await maya.agent.delete(`/api/me/blocked/${jonah.user._id}`)).body).toEqual({ ok: true });
    expect(await Friendship.countDocuments()).toBe(0);
    expect((await maya.agent.post('/api/users/friend_1/block')).status).toBe(400);
    expect((await maya.agent.post('/api/users/nobody_here/block')).status).toBe(404);
    expect((await request(app).post('/api/users/friend_2/block')).status).toBe(401);
  });

  it('keeps the block record while the other person still blocks you', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    await maya.agent.post('/api/users/friend_2/block');
    await jonah.agent.post('/api/users/friend_1/block');
    await maya.agent.delete('/api/users/friend_2/block');
    expect(await Friendship.findOne({ pair: pairKey(maya.user._id, jonah.user._id) })).toMatchObject({ status: 'blocked', blockedBy: jonah.user._id });
    expect((await maya.agent.post('/api/friends/requests').send({ username: 'friend_2' })).status).toBe(404);
  });
});

describe('helpers', () => {
  it('counts and lists mutual friends, and checks friends-of-friends search', async () => {
    const [maya, jonah, priya, diego, wen] = await Promise.all([1, 2, 3, 4, 5].map((n) => student(n)));
    await befriend(maya, priya);
    await befriend(maya, diego);
    await befriend(jonah, priya);
    await befriend(jonah, diego);
    await befriend(priya, diego);
    const counts = await mutualCounts(maya.user._id, [jonah.user._id, priya.user._id, wen.user._id, maya.user._id]);
    expect(counts.get(String(jonah.user._id))).toBe(2);
    expect(counts.get(String(priya.user._id))).toBe(1); // Diego
    expect(counts.get(String(wen.user._id))).toBe(0);
    const mutual = await mutualFriends(maya.user._id, jonah.user._id, { limit: 5 });
    expect(mutual.map((u) => u.username)).toEqual(['friend_4', 'friend_3']); // Diego Alvarez, Priya Raman
    expect(await mutualFriends(maya.user._id, jonah.user._id, { limit: 1 })).toHaveLength(1);

    await jonah.agent.patch('/api/me/settings/privacy').send({ searchable: 'friends_of_friends' });
    const jonahNow = await fresh(jonah.user);
    expect(await canFind(await fresh(maya.user), jonahNow)).toBe(true);
    expect(await canFind(await fresh(wen.user), jonahNow)).toBe(false);
    expect(await canFind(await fresh(wen.user), jonahNow, { friendsOfViewer: [] })).toBe(false);
    await jonah.agent.patch('/api/me/settings/privacy').send({ searchable: 'no_one' });
    expect(await canFind(await fresh(maya.user), await fresh(jonah.user))).toBe(false);
    expect(await canFind(await fresh(jonah.user), await fresh(jonah.user))).toBe(true);

    const rels = await relationshipsFor(maya.user._id, [maya.user._id, priya.user._id, jonah.user._id]);
    expect(rels.get(String(maya.user._id))).toEqual({ status: 'self', requestId: null });
    expect(rels.get(String(priya.user._id))).toEqual({ status: 'friends', requestId: null });
    expect(rels.get(String(jonah.user._id))).toEqual({ status: 'none', requestId: null });

    await wen.agent.patch('/api/me/settings/privacy').send({ friendRequests: 'friends_of_friends' });
    expect(await canSendRequest(await fresh(maya.user), await fresh(wen.user))).toMatchObject({ ok: false, status: 403 });
    expect(await canSendRequest(await fresh(maya.user), await fresh(maya.user))).toMatchObject({ ok: false, status: 400 });
    expect(await canSendRequest(await fresh(maya.user), await fresh(jonah.user))).toEqual({ ok: true });
  });

  it('personCard never includes email or birthday, and respects name / major privacy', async () => {
    const maya = await student(1);
    const u = await fresh(maya.user);
    const card = personCard(u, { mutualCount: 3 });
    expect(Object.keys(card).sort()).toEqual(['avatar', 'gradYear', 'id', 'major', 'mutualCount', 'name', 'relationship', 'username']);
    expect(JSON.stringify(card)).not.toMatch(/berkeley\.edu|2005-04-02|passwordHash|blocked|settings/);
    expect(card).toMatchObject({ name: 'Maya Okafor', avatar: { url: null, color: 'blue', initials: 'MO' }, major: 'Statistics', mutualCount: 3, relationship: { status: 'none', requestId: null } });

    await maya.agent.patch('/api/me/settings/privacy').send({ showRealName: false, showMajorYear: false });
    const hidden = personCard(await fresh(maya.user));
    expect(hidden).toMatchObject({ name: 'friend_1', major: null, gradYear: null });
    expect(personCard(await fresh(maya.user), { relationship: { status: 'self', requestId: null } })).toMatchObject({ name: 'Maya Okafor', major: 'Statistics' });

    await maya.agent.patch('/api/me/profile').send({ displayName: 'Maya O.' });
    expect(personCard(await fresh(maya.user)).name).toBe('Maya O.');

    // The API lists use the same card.
    const jonah = await student(2);
    await befriend(maya, jonah);
    const list = JSON.stringify((await jonah.agent.get('/api/friends')).body);
    expect(list).not.toMatch(/berkeley\.edu|2005-04-02/);
  });

  it('sorts the friends list by name or by most recent', async () => {
    const [maya, jonah, priya, diego] = await Promise.all([1, 2, 3, 4].map((n) => student(n)));
    await befriend(maya, priya);
    await befriend(maya, jonah);
    await befriend(diego, maya);
    await Friendship.collection.updateOne({ pair: pairKey(maya.user._id, jonah.user._id) }, { $set: { respondedAt: ago(10) } });
    const recent = (await maya.agent.get('/api/friends?sort=recent')).body.friends.map((f) => f.username);
    expect(recent).toEqual(['friend_4', 'friend_3', 'friend_2']);
    const byName = (await maya.agent.get('/api/friends?sort=name')).body.friends.map((f) => f.name);
    expect(byName).toEqual(['Diego Alvarez', 'Jonah Park', 'Priya Raman']);
  });

  it('deleting an account removes its friendships', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    await befriend(maya, jonah);
    const res = await jonah.agent.post('/api/me/delete').send({ username: 'friend_2', password: account(2).password, keepContent: false });
    expect(res.status).toBe(200);
    expect(await Friendship.countDocuments()).toBe(0);
    expect((await maya.agent.get('/api/friends')).body.friends).toEqual([]);
  });
});

describe('request spam', () => {
  it('notifies once a day even if the sender cancels and asks again', async () => {
    const a = await student(91);
    const b = await student(92);
    for (let i = 0; i < 3; i += 1) {
      const sent = await a.agent.post('/api/friends/requests').send({ username: b.user.username });
      expect([200, 201]).toContain(sent.status);
      await a.agent.delete(`/api/friends/requests/${sent.body.requestId}`).expect(200);
    }
    expect(await Notification.countDocuments({ user: b.user._id, type: 'friend_request' })).toBe(1);
  });
});
