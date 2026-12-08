import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Spot } from '../src/models/Spot.js';
import { Review } from '../src/models/Activity.js';
import { Save } from '../src/models/Save.js';
import { insertSaves } from '../src/lib/saves.js';
import { Event, Friendship, HiddenSpot } from '../src/models/Discover.js';
import { Group, GroupMember, Message, StudySession, Poll } from '../src/models/Group.js';
import { syncSeedSpots, SEED_SPOTS } from '../src/seed.js';
import { buildDemo, clearDemo, seedDemo } from '../src/demo/generate.js';
import { DEMO_PHOTOS } from '../src/demo/photos.js';
import { Thread, Comment, Vote } from '../src/models/Post.js';
import { Collection } from '../src/models/Collection.js';
import { COMMUNITY_SPOTS } from '../src/demo/communitySpots.js';
import { inArea } from '../src/lib/spotForm.js';
import { openStatus, parseHours } from '../src/lib/hours.js';

let mongo;
let app;
let n = 0;

async function newStudent() {
  n += 1;
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/signup').send({
    email: `disc${n}@berkeley.edu`, username: `disc_${n}`, password: `quiet-carrel-${n}0x`,
    firstName: 'Ada', lastName: 'Lee', birthday: '2005-04-02', gradYear: null, major: '', acceptTerms: true,
  });
  expect(res.status).toBe(201);
  return { agent, user: await User.findOne({ usernameLower: `disc_${n}` }) };
}
const spotNamed = (name) => Spot.findOne({ name });

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('calspots-discover-test'));
  app = createApp();
  await syncSeedSpots();
});
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await Promise.all([Event, HiddenSpot, Save, Review].map((m) => m.deleteMany({ isDemo: { $ne: true } })));
});

describe('hours', () => {
  const tue3pm = new Date('2026-12-08T15:00:00-08:00');
  const sat1230am = new Date('2026-12-12T00:30:00-08:00');
  it('reads the hours formats used by the seed spots', () => {
    expect(openStatus('', tue3pm)).toMatchObject({ status: 'unknown', label: 'Hours not listed' });
    expect(openStatus('Weekdays noon–5pm', tue3pm).label).toBe('Open until 5pm');
    expect(openStatus('Weekdays noon–5pm', sat1230am).label).toBe('Closed · opens Mon noon');
    expect(openStatus('Mon 12–8pm, Tue 10am–8pm, Wed–Sat 10am–6pm', tue3pm).label).toBe('Open until 8pm');
    expect(openStatus('Open until 1am', sat1230am)).toMatchObject({ status: 'open', label: 'Open until 1am' });
    expect(openStatus('Open 24 hours', sat1230am)).toMatchObject({ status: 'open', openLate: true });
    expect(openStatus('8 AM – 10 PM', tue3pm).label).toBe('Open until 10pm');
    expect(parseHours('call ahead')).toBeNull();
  });
  it('understands every hours string in the seed file', () => {
    for (const s of SEED_SPOTS.filter((x) => x.hours)) expect(parseHours(s.hours), s.hours).not.toBeNull();
  });
});

describe('demo data', () => {
  it('builds a realistic, uneven world from the real seed spots only', async () => {
    const spots = (await Spot.find({ source: 'official' }).lean()).map((s) => ({ ...s, lat: s.location.coordinates[1], lng: s.location.coordinates[0] }));
    const w = buildDemo(spots, { now: new Date('2026-12-07T20:00:00Z') });
    expect(w.users).toHaveLength(20);
    expect(w.groups.length).toBeGreaterThanOrEqual(3);
    const spotIds = new Set(spots.map((s) => String(s._id)));
    for (const x of [...w.saves, ...w.reviews, ...w.hidden, ...w.events]) expect(spotIds.has(String(x.spot))).toBe(true);
    // Ratings are spread out, not all 5 stars
    const ratings = new Set(w.reviews.map((r) => r.rating));
    expect(ratings.size).toBeGreaterThanOrEqual(3);
    // More events at popular spots
    const count = (name) => w.events.filter((e) => String(e.spot) === String(spots.find((s) => s.name === name)._id)).length;
    expect(count('Moffitt Library, 4th floor')).toBeGreaterThan(count('Earth Sciences & Map Library'));
    expect(count('Gardner Main Stacks, level C')).toBeGreaterThan(count('Way Station Brew'));
    // Everything is marked as demo
    for (const list of Object.values(w)) for (const doc of list) expect(doc.isDemo).toBe(true);
    // Same seed, same world
    const again = buildDemo(spots, { now: new Date('2026-12-07T20:00:00Z'), makeId: () => new mongoose.Types.ObjectId() });
    expect(again.reviews.map((r) => r.rating)).toEqual(w.reviews.map((r) => r.rating));
  });

  it('seeds and clears without touching real students', async () => {
    const { user: real } = await newStudent();
    const moffitt = await spotNamed('Moffitt Library, 4th floor');
    await insertSaves([{ user: real._id, targetType: 'spot', target: moffitt._id }]);
    const out = await seedDemo({ now: new Date() });
    expect(out.users).toBe(20);
    expect(await User.countDocuments({ isDemo: true })).toBe(20);
    expect(await Event.countDocuments({ isDemo: true })).toBeGreaterThan(500);
    expect(await Friendship.countDocuments({ isDemo: true })).toBeGreaterThan(20);
    expect(await Group.countDocuments({ isDemo: true })).toBeGreaterThanOrEqual(3);
    expect(await Message.countDocuments({ isDemo: true })).toBeGreaterThan(100);
    if (Object.keys(DEMO_PHOTOS).length) expect(await Spot.countDocuments({ 'photos.isDemo': true })).toBeGreaterThan(0);
    // Demo students can't sign in (random password)
    const demo = await User.findOne({ isDemo: true });
    expect((await request(app).post('/api/auth/signin').send({ identifier: demo.username, password: 'password1234' })).status).toBe(401);

    const removed = await clearDemo();
    expect(removed.users).toBe(20);
    for (const m of [User, Event, Review, Save, HiddenSpot, Friendship, Group, GroupMember, Message, StudySession, Poll]) expect(await m.countDocuments({ isDemo: true })).toBe(0);
    expect(await Spot.countDocuments({ 'photos.isDemo': true })).toBe(0);
    expect(await User.exists({ _id: real._id })).toBeTruthy();
    expect(await Save.exists({ user: real._id })).toBeTruthy();
  });
});

describe('demo community spots', () => {
  const counts = async () => ({
    spots: await Spot.countDocuments({ isDemo: true }),
    posts: await Thread.countDocuments({ type: 'new_spot', isDemo: true }),
    reviews: await Review.countDocuments({ isDemo: true, spot: { $in: (await Spot.find({ isDemo: true }, { _id: 1 })).map((x) => x._id) } }),
    saves: await Save.countDocuments({ isDemo: true, targetType: 'spot', target: { $in: (await Spot.find({ isDemo: true }, { _id: 1 })).map((x) => x._id) } }),
  });

  it('seeds ~12 community spots with posts, reviews and saves, leaves official spots alone, and clears them all', async () => {
    const { user: real } = await newStudent();
    const officialBefore = await Spot.countDocuments({ source: 'official' });
    const realSpot = await Spot.create({ name: 'Real student spot', category: 'cafe', source: 'community', createdBy: real._id, location: { type: 'Point', coordinates: [-122.26, 37.87] } });
    await insertSaves([{ user: real._id, targetType: 'spot', target: realSpot._id }]);

    const out = await seedDemo({ now: new Date() });
    expect(out.communitySpots.spots).toBe(COMMUNITY_SPOTS.length);
    expect(await Spot.countDocuments({ source: 'official' })).toBe(officialBefore);
    const demoSpots = await Spot.find({ isDemo: true }).lean();
    expect(demoSpots).toHaveLength(12);
    const demoUserIds = new Set((await User.find({ isDemo: true }, { _id: 1 }).lean()).map((u) => String(u._id)));
    for (const sp of demoSpots) {
      expect(sp.source).toBe('community');
      expect(demoUserIds.has(String(sp.createdBy))).toBe(true);
      expect(inArea(sp.location.coordinates[1], sp.location.coordinates[0])).toBe(true);
      expect(sp.hours).toBeNull();
      expect(sp.saveCount).toBe(await Save.countDocuments({ targetType: 'spot', target: sp._id }));
      const rated = await Review.find({ spot: sp._id }).lean();
      expect(sp.ratingCount).toBe(rated.length);
      expect(new Set(rated.map((x) => String(x.user))).size).toBe(rated.length);
      expect(rated.every((x) => x.isDemo)).toBe(true);
      expect(await Thread.countDocuments({ type: 'new_spot', spot: sp._id, isDemo: true })).toBe(1);
      expect(Date.now() - new Date(sp.createdAt).getTime()).toBeLessThan(62 * 24 * 3600 * 1000);
    }
    expect(demoSpots.filter((x) => x.building).length).toBeGreaterThanOrEqual(9);
    const c = await counts();
    expect(c.posts).toBe(12);
    expect(c.reviews).toBeGreaterThan(20);
    expect(c.saves).toBeGreaterThan(20);
    expect(await Comment.countDocuments({ isDemo: true, post: { $in: (await Thread.find({ type: 'new_spot', isDemo: true }, { _id: 1 })).map((t) => t._id) } })).toBeGreaterThan(5);
    expect(await Event.countDocuments({ isDemo: true, spot: { $in: demoSpots.map((x) => x._id) } })).toBeGreaterThan(100);

    const second = await seedDemo({ now: new Date() }); // seed twice: same world
    expect(second.communitySpots.spots).toBe(12);
    expect(await Spot.countDocuments({ isDemo: true })).toBe(12);
    expect((await counts()).posts).toBe(12);

    const removed = await clearDemo();
    expect(removed.communitySpots.spots).toBe(12);
    expect(await Spot.countDocuments({ isDemo: true })).toBe(0);
    expect(await Spot.countDocuments({ source: 'official' })).toBe(officialBefore);
    expect(await Thread.countDocuments({ type: 'new_spot', spot: { $in: demoSpots.map((x) => x._id) } })).toBe(0);
    for (const m of [Thread, Comment, Vote, Review, Save, Collection, Event]) expect(await m.countDocuments({ isDemo: true })).toBe(0);
    expect(await Save.countDocuments({ target: { $in: demoSpots.map((x) => x._id) } })).toBe(0);
    // Real students and their spots / saves stay
    expect(await User.exists({ _id: real._id })).toBeTruthy();
    expect(await Spot.exists({ _id: realSpot._id })).toBeTruthy();
    expect((await Spot.findById(realSpot._id)).saveCount).toBe(1);
    expect(await Save.exists({ user: real._id })).toBeTruthy();
  });
});

describe('spot details, hide and events', () => {
  it('shows a spot with its rating, open status and reviews', async () => {
    const { agent, user } = await newStudent();
    const doe = await spotNamed('Doe Library North Reading Room');
    await Review.create({ spot: doe._id, user: user._id, rating: 4, text: 'Quiet tables.' });
    const res = await agent.get(`/api/spots/${doe._id}?lat=37.8719&lng=-122.2585`).expect(200);
    expect(res.body.spot).toMatchObject({ id: String(doe._id), name: doe.name, avgRating: 4, ratingCount: 1, saved: false });
    expect(res.body.spot.open.label).toBeTruthy();
    expect(res.body.spot.distanceMi).toBeLessThan(1);
    expect(res.body.spot.reviews[0]).toMatchObject({ rating: 4, text: 'Quiet tables.', user: { username: user.username } });
    await request(app).get('/api/spots/nope').expect(404);
  });

  it('hides and un-hides a spot, logging both', async () => {
    const { agent, user } = await newStudent();
    const strada = await spotNamed('Caffe Strada');
    await agent.post(`/api/spots/${strada._id}/hide`).expect(200);
    expect(await HiddenSpot.exists({ user: user._id, spot: strada._id })).toBeTruthy();
    await agent.delete(`/api/spots/${strada._id}/hide`).expect(200);
    expect(await HiddenSpot.exists({ user: user._id, spot: strada._id })).toBeFalsy();
    expect((await Event.find({ user: user._id }).lean()).map((e) => e.type).sort()).toEqual(['hide', 'unhide']);
    await request(app).post(`/api/spots/${strada._id}/hide`).expect(401);
  });

  it('records impressions, opens and time on page; saves and ratings are logged by the server', async () => {
    const { agent, user } = await newStudent();
    const fsm = await spotNamed('Free Speech Movement Café');
    await agent.post('/api/events').send({ events: [
      { type: 'impression', spotId: String(fsm._id), surface: 'discover' },
      { type: 'open', spotId: String(fsm._id), surface: 'discover' },
      { type: 'dwell', spotId: String(fsm._id), ms: 42000, surface: 'details' },
      { type: 'save', spotId: String(fsm._id) }, // ignored: the save endpoint logs it
    ] }).expect(204);
    // sendBeacon sends text/plain
    await agent.post('/api/events').set('Content-Type', 'text/plain').send(JSON.stringify({ type: 'impression', spotId: String(fsm._id) })).expect(204);
    await agent.put(`/api/me/saved/${fsm._id}`).expect(200);
    await agent.post(`/api/spots/${fsm._id}/reviews`).send({ rating: 5 }).expect(201);
    const types = (await Event.find({ user: user._id }).lean()).map((e) => e.type).sort();
    expect(types).toEqual(['dwell', 'impression', 'impression', 'open', 'rate', 'save']);
    await agent.post('/api/events').send({ type: 'teleport', spotId: String(fsm._id) }).expect(400);
    await request(app).post('/api/events').send({ type: 'open', spotId: String(fsm._id) }).expect(401);
  });
});
