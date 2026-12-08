import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Spot } from '../src/models/Spot.js';
import { Save } from '../src/models/Save.js';
import { Notification } from '../src/models/Activity.js';
import { Table, TableMember } from '../src/models/Table.js';
import { Thread } from '../src/models/Post.js';
import { Group, GroupMember } from '../src/models/Group.js';
import { ensureGeneralTable } from '../src/lib/migrations.js';
import { NOTIFICATION_TYPES } from '../src/lib/settings.js';
import { forYou } from '../src/recommend/index.js';

// Saved connections (docs/saved-plan.md 3.3): isSaved / saveCount / friendsSaved on every list that returns spots or
// posts, "Saved by me" filters, the two saved-spot notifications, and no query per item.

let mongo;
let app;
let n = 0;
const NAMES = [['Maya', 'Okafor'], ['Jonah', 'Park'], ['Priya', 'Raman'], ['Diego', 'Alvarez'], ['Wen', 'Li'], ['Sofia', 'Marchetti']];

async function student() {
  n += 1;
  const username = `conn_${n}`;
  const agent = request.agent(app);
  const [firstName, lastName] = NAMES[n % NAMES.length];
  const res = await agent.post('/api/auth/signup').send({
    email: `conn${n}@berkeley.edu`, username, password: `quiet-carrel-${n}0x`, firstName, lastName,
    birthday: '2005-04-02', gradYear: new Date().getUTCFullYear() + 2, major: 'Statistics', acceptTerms: true,
  });
  expect(res.status).toBe(201);
  return { agent, user: await User.findOne({ usernameLower: username }), username, firstName };
}
async function befriend(a, b) {
  const sent = await a.agent.post('/api/friends/requests').send({ username: b.username });
  expect(sent.status).toBe(201);
  expect((await b.agent.post(`/api/friends/requests/${sent.body.requestId}/accept`)).status).toBe(200);
}
const setPrivacy = (s, privacy) => User.updateOne({ _id: s.user._id }, { $set: Object.fromEntries(Object.entries(privacy).map(([k, v]) => [`settings.privacy.${k}`, v])) });
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const ALL_DAY = Object.fromEntries(DAYS.map((d) => [d, { mode: 'all_day', ranges: [] }]));
const CLOSED = Object.fromEntries(DAYS.map((d) => [d, { mode: 'closed', ranges: [] }]));
const makeSpot = (name, extra = {}) => Spot.create({
  name, category: 'library', features: ['outlets'], location: { type: 'Point', coordinates: [-122.2595, 37.8728] },
  photos: [{ url: `https://example.org/${encodeURIComponent(name)}.jpg`, width: 800, height: 600 }], ...extra,
});
const save = (who, targetType, targetId) => who.agent.post('/api/saves').send({ targetType, targetId: String(targetId) });
const newPost = (who, extra = {}) => who.agent.post('/api/posts').send({ title: 'Where is quiet after 10pm?', body: 'Moffitt 4 is packed.', label: 'late_night', ...extra });
/** Mongo commands sent while `fn` runs. */
async function countQueries(fn) {
  let q = 0;
  mongoose.set('debug', () => { q += 1; });
  try { await fn(); } finally { mongoose.set('debug', false); }
  return q;
}

let doe;
let kresge;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('calspots-saves-connections-test'));
  app = createApp();
});
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await mongoose.connection.dropDatabase();
  await Promise.all([User, Save, Table, TableMember, Thread, Group, GroupMember].map((m) => m.syncIndexes()));
  await ensureGeneralTable();
  doe = await makeSpot('Doe Library North Reading Room', { features: ['silent', 'wifi'], hours: ALL_DAY, building: 'Doe Library' });
  kresge = await makeSpot('Kresge Engineering Library', { features: ['silent', 'outlets'], location: { type: 'Point', coordinates: [-122.2577, 37.8747] } });
});

describe('GET /api/spots', () => {
  it('carries isSaved, saveCount and friendsSaved, and filters with saved=1 and q', async () => {
    const [maya, jonah] = [await student(), await student()];
    await befriend(maya, jonah);
    await setPrivacy(maya, { showSaved: true });
    await save(maya, 'spot', doe._id);
    await save(jonah, 'spot', kresge._id);
    const all = (await jonah.agent.get('/api/spots')).body.spots;
    const d = all.find((s) => s.id === String(doe._id));
    const k = all.find((s) => s.id === String(kresge._id));
    expect(d).toMatchObject({ isSaved: false, saveCount: 1, friendsSaved: { names: [maya.firstName], count: 1 } });
    expect(k).toMatchObject({ isSaved: true, saveCount: 1, friendsSaved: null });
    expect((await jonah.agent.get('/api/spots?saved=1')).body.spots.map((s) => s.id)).toEqual([String(kresge._id)]);
    expect((await jonah.agent.get('/api/spots?q=doe')).body.spots.map((s) => s.id)).toEqual([String(doe._id)]);
    expect((await jonah.agent.get('/api/spots?saved=1&q=doe')).body.spots).toEqual([]);
    // Signed out: counts, no personal fields.
    const anon = (await request(app).get('/api/spots')).body.spots.find((s) => s.id === String(doe._id));
    expect(anon).toMatchObject({ isSaved: false, saveCount: 1, friendsSaved: null });
    expect((await request(app).get('/api/spots?saved=1')).body.spots).toEqual([]);
  });

  it('friendsSaved respects privacy.showSaved and blocks', async () => {
    const [maya, jonah, priya] = [await student(), await student(), await student()];
    await befriend(maya, jonah);
    await befriend(priya, jonah);
    await save(maya, 'spot', doe._id);
    await save(priya, 'spot', doe._id);
    const get = async () => (await jonah.agent.get(`/api/spots/${doe._id}`)).body.spot;
    expect((await get()).friendsSaved).toBeNull(); // showSaved defaults to off
    await setPrivacy(maya, { showSaved: true });
    expect(await get()).toMatchObject({ saveCount: 2, friendsSaved: { names: [maya.firstName], count: 1 } });
    await setPrivacy(priya, { showSaved: true });
    expect((await get()).friendsSaved.count).toBe(2);
    await setPrivacy(priya, { profileVisibility: 'only_me' });
    expect((await get()).friendsSaved.count).toBe(1);
    await User.updateOne({ _id: jonah.user._id }, { $push: { blocked: maya.user._id } });
    expect((await get()).friendsSaved).toBeNull();
  });

  it('costs a fixed number of queries however many spots there are', async () => {
    const [maya, jonah] = [await student(), await student()];
    await befriend(maya, jonah);
    await setPrivacy(maya, { showSaved: true });
    const run = () => countQueries(async () => { expect((await jonah.agent.get('/api/spots')).status).toBe(200); });
    await save(maya, 'spot', doe._id);
    const few = await run();
    for (let i = 0; i < 8; i += 1) { const s = await makeSpot(`Study room ${i}`); await save(maya, 'spot', s._id); await save(jonah, 'spot', s._id); }
    expect(await run()).toBe(few);
  });
});

describe('Discover', () => {
  it('spot cards carry isSaved, saveCount and friendsSaved; friends and crowd saves are a small ranking boost', async () => {
    const [maya, jonah] = [await student(), await student()];
    await befriend(maya, jonah);
    await setPrivacy(maya, { showSaved: true });
    await save(maya, 'spot', doe._id);
    await save(jonah, 'spot', kresge._id);
    const body = (await jonah.agent.get('/api/discover?limit=30')).body;
    const cards = body.cards.filter((c) => c.type === 'spot');
    const d = cards.find((c) => c.spot.id === String(doe._id));
    expect(d.spot).toMatchObject({ isSaved: false, saved: false, saveCount: 1, friendsSaved: { names: [maya.firstName], count: 1 } });
    const k = cards.find((c) => c.spot.id === String(kresge._id));
    if (k) expect(k.spot).toMatchObject({ isSaved: true, saveCount: 1 });

    // Ranking: all else equal, a spot friends saved (and many saved) outranks one nobody saved.
    const a = await makeSpot('Plain Room A');
    const b = await makeSpot('Plain Room B');
    const crowd = await Promise.all([1, 2, 3, 4, 5, 6].map(() => student()));
    for (const c of crowd) await save(c, 'spot', b._id);
    const ex = await forYou({ viewerId: jonah.user._id, limit: 30, debug: true });
    const rankOf = (id) => ex.debug.ranked.find((r) => r.id === String(id));
    expect(rankOf(b._id).signals.popularSaves).toBeGreaterThan(rankOf(a._id).signals.popularSaves);
    expect(rankOf(doe._id).signals.friendSaves).toBeGreaterThan(0);
    expect(rankOf(a._id).signals.friendSaves).toBe(0);
  });
});

describe('Discussion', () => {
  it('post cards: linked spots carry the fields, and search honours saved=1', async () => {
    const [maya, jonah] = [await student(), await student()];
    await befriend(maya, jonah);
    await setPrivacy(maya, { showSaved: true });
    await save(maya, 'spot', doe._id);
    const withSpot = (await newPost(maya, { title: 'Quiet corners at Doe', spots: [String(doe._id)] })).body.post;
    const other = (await newPost(maya, { title: 'Quiet corners elsewhere' })).body.post;
    const card = (await jonah.agent.get('/api/discuss/feed?feed=all&sort=new')).body.items.find((c) => c.id === withSpot.id);
    expect(card.spots[0]).toMatchObject({ id: String(doe._id), isSaved: false, saveCount: 1, friendsSaved: { names: [maya.firstName], count: 1 } });
    expect(card).toMatchObject({ isSaved: false });

    await save(jonah, 'post', other.id);
    const all = (await jonah.agent.get('/api/discuss/search').query({ q: 'quiet corners', type: 'posts' })).body.items;
    expect(all.map((c) => c.id).sort()).toEqual([withSpot.id, other.id].sort());
    const only = (await jonah.agent.get('/api/discuss/search').query({ q: 'quiet corners', type: 'posts', saved: '1' })).body.items;
    expect(only.map((c) => c.id)).toEqual([other.id]);
    expect(only[0].isSaved).toBe(true);
  });

  it('a feed page costs a fixed number of queries however many posts link spots', async () => {
    const [maya, jonah] = [await student(), await student()];
    await befriend(maya, jonah);
    await setPrivacy(maya, { showSaved: true });
    const run = () => countQueries(async () => { expect((await jonah.agent.get('/api/discuss/feed?feed=all&sort=new')).status).toBe(200); });
    await save(maya, 'spot', doe._id);
    await newPost(maya, { title: 'Doe at night', spots: [String(doe._id)] });
    const few = await run();
    for (let i = 0; i < 6; i += 1) {
      const s = await makeSpot(`Corner ${i}`);
      await save(maya, 'spot', s._id);
      await newPost(maya, { title: `Corner ${i} review`, spots: [String(s._id)] });
    }
    expect(await run()).toBe(few);
  });
});

describe('profile tabs and notifications lists', () => {
  it('activity spots tab and the old spots tab carry the fields', async () => {
    const [maya, jonah] = [await student(), await student()];
    const mine = await makeSpot('Maya Nook', { createdBy: maya.user._id });
    await save(jonah, 'spot', mine._id);
    const act = (await jonah.agent.get(`/api/users/${maya.username}/activity?type=spots`)).body.items;
    expect(act[0].spot).toMatchObject({ id: String(mine._id), isSaved: true, saveCount: 1, friendsSaved: null });
    const old = (await jonah.agent.get(`/api/users/${maya.username}/spots`)).body.items;
    expect(old[0]).toMatchObject({ isSaved: true, saveCount: 1 });
  });

  it('GET /api/me/notifications attaches a spot card to spot links', async () => {
    const jonah = await student();
    await save(jonah, 'spot', doe._id);
    await Notification.create({ user: jonah.user._id, type: 'new_spots_near', title: 'New near you', link: `/spots/${doe._id}` });
    await Notification.create({ user: jonah.user._id, type: 'friend_request', title: 'Hi', link: '/friends' });
    const list = (await jonah.agent.get('/api/me/notifications')).body.notifications;
    expect(list.find((x) => x.link === `/spots/${doe._id}`).spot).toMatchObject({ id: String(doe._id), name: doe.name, isSaved: true, saveCount: 1 });
    expect(list.find((x) => x.link === '/friends').spot).toBeNull();
  });
});

describe('group chat spot cards', () => {
  it('shared spots and sessions carry the fields; the shared tab too', async () => {
    const [maya, jonah] = [await student(), await student()];
    await befriend(maya, jonah);
    await setPrivacy(maya, { showSaved: true });
    const g = await Group.create({ name: 'Econ 101A', topic: 'ECON', privacy: 'public', createdBy: maya.user._id, memberCount: 2 });
    await GroupMember.create({ group: g._id, user: maya.user._id, role: 'owner', lastReadAt: new Date() });
    await GroupMember.create({ group: g._id, user: jonah.user._id, role: 'member', lastReadAt: new Date() });
    await save(maya, 'spot', doe._id);
    await save(jonah, 'spot', doe._id);
    expect((await maya.agent.post(`/api/groups/${g._id}/messages`).send({ type: 'spot', spotId: String(doe._id), text: 'here' })).status).toBe(201);
    const msgs = (await jonah.agent.get(`/api/groups/${g._id}/messages`)).body.messages;
    expect(msgs.find((m) => m.spot).spot).toMatchObject({ id: String(doe._id), isSaved: true, saveCount: 2, friendsSaved: { names: [maya.firstName], count: 1 } });
    const shared = (await jonah.agent.get(`/api/groups/${g._id}/shared`).query({ tab: 'spots' })).body.items;
    expect(shared[0].spot).toMatchObject({ isSaved: true, saveCount: 2 });
  });
});

describe('saved-spot notifications', () => {
  it('lists both types in the notification settings', () => {
    expect(NOTIFICATION_TYPES).toEqual(expect.arrayContaining(['saved_spot_changed', 'saved_spot_closed']));
  });

  it('hours changes reach savers once a day, never the editor', async () => {
    const [maya, jonah, priya] = [await student(), await student(), await student()];
    const mine = await makeSpot('Maya Nook', { createdBy: maya.user._id, hours: ALL_DAY });
    await save(maya, 'spot', mine._id);
    await save(jonah, 'spot', mine._id);
    await save(priya, 'spot', kresge._id); // saved something else
    const first = await maya.agent.patch(`/api/spots/${mine._id}`).send({ hours: CLOSED });
    expect(first.status).toBe(200);
    const of = (u, type) => Notification.find({ user: u.user._id, type }).lean();
    expect(await of(jonah, 'saved_spot_changed')).toHaveLength(1);
    expect((await of(jonah, 'saved_spot_changed'))[0]).toMatchObject({ link: `/spots/${mine._id}` });
    expect(await of(maya, 'saved_spot_changed')).toHaveLength(0);
    expect(await of(priya, 'saved_spot_changed')).toHaveLength(0);
    // A second change the same day does not notify again; a PATCH that changes no hours does not either.
    await maya.agent.patch(`/api/spots/${mine._id}`).send({ hours: ALL_DAY });
    await maya.agent.patch(`/api/spots/${mine._id}`).send({ name: 'Maya Nook East' });
    expect(await of(jonah, 'saved_spot_changed')).toHaveLength(1);
  });

  it('an applied community hours edit notifies savers, not the editor', async () => {
    const [maya, jonah, priya] = [await student(), await student(), await student()];
    const mine = await makeSpot('Maya Nook', { createdBy: maya.user._id, hours: ALL_DAY });
    await save(jonah, 'spot', mine._id);
    await save(priya, 'spot', mine._id);
    const res = await priya.agent.post(`/api/spots/${mine._id}/edits`).send({ field: 'hours', value: { hours: CLOSED } });
    expect(res.status).toBe(201);
    expect(await Notification.countDocuments({ user: jonah.user._id, type: 'saved_spot_changed' })).toBe(1);
    expect(await Notification.countDocuments({ user: priya.user._id, type: 'saved_spot_changed' })).toBe(0);
  });

  it('deleting or hiding a spot tells everyone who saved it, once, but not the poster', async () => {
    const [maya, jonah, priya] = [await student(), await student(), await student()];
    const mine = await makeSpot('Maya Nook', { createdBy: maya.user._id });
    for (const s of [maya, jonah, priya]) await save(s, 'spot', mine._id);
    expect((await maya.agent.delete(`/api/spots/${mine._id}`)).status).toBe(200);
    const closed = (u) => Notification.find({ user: u.user._id, type: 'saved_spot_closed' }).lean();
    expect(await closed(jonah)).toHaveLength(1);
    expect(await closed(priya)).toHaveLength(1);
    expect(await closed(maya)).toHaveLength(0);
    // Respects the saver's settings: switched off in-app, nothing is stored.
    const other = await makeSpot('Priya Nook', { createdBy: priya.user._id });
    await save(jonah, 'spot', other._id);
    await User.updateOne({ _id: jonah.user._id }, { $set: { 'settings.notifications.types.saved_spot_closed': { email: false, inApp: false } } });
    await priya.agent.delete(`/api/spots/${other._id}`);
    expect(await closed(jonah)).toHaveLength(1);
  });

  it('hiding (others reviewed it) also notifies', async () => {
    const [maya, jonah, priya] = [await student(), await student(), await student()];
    const mine = await makeSpot('Maya Nook', { createdBy: maya.user._id });
    await save(jonah, 'spot', mine._id);
    expect((await priya.agent.post(`/api/spots/${mine._id}/reviews`).send({ rating: 4, text: 'Fine' })).status).toBeLessThan(300);
    const del = await maya.agent.delete(`/api/spots/${mine._id}`);
    expect(del.body.hidden === true || del.body.deleted === true).toBe(true);
    expect(await Notification.countDocuments({ user: jonah.user._id, type: 'saved_spot_closed' })).toBe(1);
  });
});
