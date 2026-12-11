// Official / community spots and the map routes (docs/map-plan.md sections 1 and 2). No network: Nominatim is a fake fetch.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Spot } from '../src/models/Spot.js';
import { Review } from '../src/models/Activity.js';
import { Post } from '../src/models/Post.js';
import { syncSeedSpots, SEED_SPOTS } from '../src/seed.js';
import { migrateSource } from '../src/migrations/2026-12-source.js';
import { setFetchForTests, clearGeocodeCaches, placeFromNominatim } from '../src/lib/geocode.js';
import { normalizeSource, isOfficialSource, parseSourceFilter } from '../../shared/spotSource.js';
import { canonicalBuilding } from '../src/lib/buildingAliases.js';

let mongo;
let app;
let n = 0;
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5d5e8c80000000049454e44ae426082', 'hex');

async function student(role = 'user') {
  n += 1;
  const agent = request.agent(app);
  const username = `mapper_${n}`;
  const res = await agent.post('/api/auth/signup').send({
    email: `mapper${n}@berkeley.edu`, username, password: `quiet-carrel-${n}0x`, firstName: 'Sam', lastName: 'Lee',
    birthday: '2005-04-02', gradYear: new Date().getUTCFullYear() + 2, major: 'Statistics', acceptTerms: true,
  });
  expect(res.status).toBe(201);
  const user = await User.findOne({ usernameLower: username });
  if (role === 'admin') await User.updateOne({ _id: user._id }, { $set: { role: 'admin' } });
  return { agent, user, username };
}

const goodSpot = { name: 'Mapper Nook', category: 'library', features: ['silent'], lat: 37.8726, lng: -122.2608, address: 'Somewhere, Berkeley', hours: '8 AM – 2 AM' };
async function postSpot(who, extra = {}) {
  const up = await who.agent.post('/api/uploads?kind=spot').set('Content-Type', 'image/png').send(PNG).expect(201);
  return who.agent.post('/api/spots').send({ ...goodSpot, photos: [up.body.url], ...extra });
}

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('calspots-map-source-test'));
  app = createApp();
  await Post.createIndexes(); // the Discussion search needs the text index
  await Spot.createIndexes(); // autoIndex is off in tests; the nearby check on POST needs the 2dsphere index
  await syncSeedSpots();
});
afterAll(async () => { setFetchForTests(null); await mongoose.disconnect(); await mongo.stop(); });

describe('spot source helpers', () => {
  it('maps old values and treats missing as community', () => {
    expect(normalizeSource('seed')).toBe('official');
    expect(normalizeSource('official')).toBe('official');
    expect(normalizeSource('student')).toBe('community');
    expect(normalizeSource(undefined)).toBe('community');
    expect(isOfficialSource('seed')).toBe(true);
    expect(isOfficialSource('student')).toBe(false);
    expect(parseSourceFilter('seed')).toBe('official');
    expect(parseSourceFilter('both')).toBe('all');
  });
});

describe('source migration', () => {
  it('turns seed spots official and everything else community, and is idempotent', async () => {
    const owner = await User.create({ email: 'own@berkeley.edu', username: 'owner_x', usernameLower: 'owner_x', passwordHash: 'x', firstName: 'O', lastName: 'W', birthday: new Date('2005-01-01'), gradYear: 2028, major: 'X' }).catch(() => null);
    const ownerId = owner?._id || new mongoose.Types.ObjectId();
    const loc = { type: 'Point', coordinates: [-122.26, 37.87] };
    const base = { category: 'cafe', features: [], location: loc, status: 'active', photos: [] };
    await Spot.collection.insertMany([
      { ...base, name: 'Old seed', source: 'seed', createdBy: null },
      { ...base, name: 'Old seed no source', createdBy: null },
      { ...base, name: 'Old student', source: 'student', createdBy: ownerId },
      { ...base, name: 'Old null source with poster', source: null, createdBy: ownerId },
      { ...base, name: 'Seed-marked but posted by a user', source: 'seed', createdBy: ownerId },
      { ...base, name: 'Already official', source: 'official', createdBy: ownerId, promotedAt: new Date() },
    ]);
    const first = await migrateSource();
    expect(first.official).toBe(2);
    const by = async (name) => (await Spot.findOne({ name }).lean()).source;
    expect(await by('Old seed')).toBe('official');
    expect(await by('Old seed no source')).toBe('official');
    expect(await by('Old student')).toBe('community');
    expect(await by('Old null source with poster')).toBe('community');
    expect(await by('Seed-marked but posted by a user')).toBe('community');
    expect(await by('Already official')).toBe('official'); // an admin's promotion survives
    expect(await migrateSource()).toEqual({ official: 0, community: 0 });
    expect(await Spot.countDocuments({ source: { $in: ['seed', 'student', null] } })).toBe(0);
    await Spot.deleteMany({ name: /^(Old |Seed-marked|Already)/ });
  });

  it('seed sync writes official and matches old seed rows', async () => {
    await Spot.updateOne({ name: 'Soda Hall' }, { $set: { source: 'seed' } });
    const before = await Spot.countDocuments();
    await syncSeedSpots();
    expect(await Spot.countDocuments()).toBe(before); // matched the old row, no duplicate
    expect((await Spot.findOne({ name: 'Soda Hall' })).source).toBe('official');
  });
});

describe('users cannot make a spot official', () => {
  it('POST ignores source and isOfficial from the client', async () => {
    const who = await student();
    const res = await postSpot(who, { source: 'official', isOfficial: true, promotedAt: new Date().toISOString() }).then((r) => { expect(r.status).toBe(201); return r; });
    expect(res.body.spot).toMatchObject({ source: 'community', isOfficial: false });
    const doc = await Spot.findById(res.body.spot.id);
    expect(doc.source).toBe('community');
    expect(doc.promotedAt).toBeNull();
  });

  it('PATCH ignores source too', async () => {
    const who = await student();
    const made = (await postSpot(who, { name: 'Patchable Nook' })).body.spot;
    const res = await who.agent.patch(`/api/spots/${made.id}`).send({ description: 'Still mine', source: 'official', isOfficial: true });
    expect(res.status).toBe(200);
    expect((await Spot.findById(made.id)).source).toBe('community');
    expect(res.body.spot.isOfficial).toBe(false);
  });
});

describe('admin promote and demote', () => {
  it('only admins; promote keeps the poster, demote reverts; built-in spots stay official', async () => {
    const poster = await student();
    const admin = await student('admin');
    const spot = (await postSpot(poster, { name: 'Promotable Nook' })).body.spot;
    expect((await poster.agent.post(`/api/admin/spots/${spot.id}/promote`)).status).toBe(403);
    expect((await request(app).post(`/api/admin/spots/${spot.id}/promote`)).status).toBe(401);
    const up = await admin.agent.post(`/api/admin/spots/${spot.id}/promote`);
    expect(up.status).toBe(200);
    expect(up.body.spot).toMatchObject({ id: spot.id, isOfficial: true, source: 'official' });
    const doc = await Spot.findById(spot.id);
    expect(String(doc.promotedBy)).toBe(String(admin.user._id));
    expect(String(doc.createdBy)).toBe(String(poster.user._id));
    expect((await request(app).get(`/api/spots/${spot.id}`)).body.spot).toMatchObject({ isOfficial: true, postedBy: null });
    expect((await poster.agent.post(`/api/admin/spots/${spot.id}/demote`)).status).toBe(403);
    const down = await admin.agent.post(`/api/admin/spots/${spot.id}/demote`);
    expect(down.body.spot).toMatchObject({ isOfficial: false, source: 'community' });
    expect((await Spot.findById(spot.id)).promotedAt).toBeNull();
    expect((await request(app).get(`/api/spots/${spot.id}`)).body.spot.postedBy).toMatchObject({ username: poster.username });
    const builtIn = await Spot.findOne({ name: 'Soda Hall' });
    expect((await admin.agent.post(`/api/admin/spots/${builtIn._id}/demote`)).status).toBe(400);
    expect((await admin.agent.post('/api/admin/spots/000000000000000000000000/promote')).status).toBe(404);
    expect((await admin.agent.post('/api/admin/spots/nope/promote')).status).toBe(404);
  });
});

describe('isOfficial on every spot shape', () => {
  it('is a boolean on the list, details, Discover, saves, recent spots and posts', async () => {
    const who = await student();
    const official = await Spot.findOne({ name: 'Soda Hall' });
    const community = (await postSpot(who, { name: 'Shape Check Nook' })).body.spot;
    const a = who.agent;

    const list = (await a.get('/api/spots')).body.spots;
    expect(list.every((s) => typeof s.isOfficial === 'boolean')).toBe(true);
    expect(list.find((s) => s.id === String(official._id)).isOfficial).toBe(true);
    expect(list.find((s) => s.id === community.id).isOfficial).toBe(false);
    expect((await a.get(`/api/spots/${official._id}`)).body.spot.isOfficial).toBe(true);

    const cards = (await a.get('/api/discover?limit=30')).body.cards.filter((c) => c.type === 'spot');
    expect(cards.length).toBeGreaterThan(0);
    expect(cards.every((c) => typeof c.spot.isOfficial === 'boolean')).toBe(true);

    await a.post('/api/saves').send({ targetType: 'spot', targetId: String(official._id) });
    await a.put(`/api/me/saved/${community.id}`);
    const saved = (await a.get('/api/saves?type=spot')).body.items.filter((i) => i.available);
    expect(saved.map((i) => i.spot.isOfficial).sort()).toEqual([false, true]);
    expect((await a.get('/api/me/saved')).body.spots.every((s) => typeof s.isOfficial === 'boolean')).toBe(true);

    await a.post('/api/me/history/spot').send({ spotId: String(official._id) });
    expect((await a.get('/api/me/recent-spots')).body.spots[0].isOfficial).toBe(true);

    const post = (await a.get(`/api/spots/${community.id}/discussions`)).status;
    expect(post).toBe(200);
    const profileSpots = (await a.get(`/api/users/${who.username}/spots`));
    if (profileSpots.status === 200 && profileSpots.body.spots?.length) expect(profileSpots.body.spots.every((s) => typeof s.isOfficial === 'boolean')).toBe(true);
  });

  it('source filter on saves, Discover and Discussion search', async () => {
    const who = await student();
    const a = who.agent;
    const official = await Spot.findOne({ name: 'Soda Hall' });
    const community = (await postSpot(who, { name: 'Filtered Nook' })).body.spot;
    await a.post('/api/saves').send({ targetType: 'spot', targetId: String(official._id) });
    await a.post('/api/saves').send({ targetType: 'spot', targetId: String(community.id) });
    const only = async (s) => (await a.get(`/api/saves?type=spot&source=${s}`)).body.items.map((i) => i.id);
    expect(await only('official')).toEqual([String(official._id)]);
    expect(await only('community')).toEqual([community.id]);
    expect((await only('all')).length).toBe(2);

    const d = (await a.get('/api/discover?limit=30&source=community')).body.cards.filter((c) => c.type === 'spot');
    expect(d.length).toBeGreaterThan(0);
    expect(d.every((c) => c.spot.isOfficial === false)).toBe(true);
    const dOfficial = (await a.get('/api/discover?limit=30&source=official')).body.cards.filter((c) => c.type === 'spot');
    expect(dOfficial.length).toBeGreaterThan(0);
    expect(dOfficial.every((c) => c.spot.isOfficial === true)).toBe(true);

    const found = (await a.get('/api/discuss/search?q=Filtered&type=posts&source=community')).body.items;
    expect(found.some((p) => p.spot?.id === community.id && p.spot.isOfficial === false)).toBe(true);
    expect((await a.get('/api/discuss/search?q=Filtered&type=posts&source=official')).body.items).toHaveLength(0);
  });
});

describe('GET /api/spots', () => {
  it('filters by bbox, source, category, features, open, q and reports counts', async () => {
    const who = await student();
    const community = (await postSpot(who, { name: 'Bbox Nook', lat: 37.8601, lng: -122.2501, features: ['outlets'] })).body.spot;
    const all = (await request(app).get('/api/spots')).body;
    expect(all.counts.all).toBe(all.spots.length);
    expect(all.counts.official + all.counts.community).toBe(all.counts.all);
    expect(all.counts.official).toBeGreaterThanOrEqual(SEED_SPOTS.length);
    expect(all.counts.community).toBeGreaterThanOrEqual(1);

    const off = (await request(app).get('/api/spots?source=official')).body;
    expect(off.spots.every((s) => s.isOfficial)).toBe(true);
    expect(off.counts).toEqual(all.counts); // counts ignore source
    const com = (await request(app).get('/api/spots?source=community')).body;
    expect(com.spots.every((s) => !s.isOfficial)).toBe(true);
    expect(com.spots.map((s) => s.id)).toContain(community.id);

    const box = (await request(app).get('/api/spots?bbox=-122.2510,37.8595,-122.2490,37.8610')).body;
    expect(box.spots.map((s) => s.id)).toEqual([community.id]);
    expect(box.counts).toEqual({ all: 1, official: 0, community: 1 });
    expect((await request(app).get('/api/spots?bbox=1,2,3')).status).toBe(400);

    const libs = (await request(app).get('/api/spots?category=library')).body.spots;
    expect(libs.length).toBeGreaterThan(5);
    expect(libs.every((s) => s.category === 'library')).toBe(true);
    expect((await request(app).get('/api/spots?category=castle')).status).toBe(400);
    const outlets = (await request(app).get('/api/spots?features=outlets,wifi&category=cafe')).body.spots;
    expect(outlets.every((s) => s.features.includes('outlets') && s.features.includes('wifi'))).toBe(true);
    const q = (await request(app).get('/api/spots?q=morrison')).body.spots;
    expect(q.map((s) => s.name)).toEqual(['Morrison Library']);
    const open24 = (await request(app).get('/api/spots?open=now')).body.spots;
    expect(open24.every((s) => s.open.status === 'open')).toBe(true);
    const late = (await request(app).get('/api/spots?open=late')).body.spots;
    expect(late.every((s) => s.open.openLate)).toBe(true);
    expect((await request(app).get('/api/spots?open=maybe')).status).toBe(400);
  });

  it('adds distance, walking time and sorts', async () => {
    const who = await student();
    const doe = { lat: 37.8724, lng: -122.2596 };
    const url = (extra) => `/api/spots?lat=${doe.lat}&lng=${doe.lng}${extra}`;
    const closest = (await request(app).get(url(''))).body;
    expect(closest.origin).toEqual(doe);
    const d = closest.spots.map((s) => s.distanceM);
    expect(d).toEqual([...d].sort((a, b) => a - b));
    expect(closest.spots[0]).toMatchObject({ walkMin: expect.any(Number), distanceMi: expect.any(Number) });
    expect(closest.spots[0].distanceM).toBeLessThan(120);

    const ring = (await request(app).get(url('&radius=200'))).body.spots;
    expect(ring.length).toBeGreaterThan(2);
    expect(ring.length).toBeLessThan(closest.spots.length);
    expect(ring.every((s) => s.distanceM <= 200)).toBe(true);

    const spot = await Spot.findOne({ name: 'Morrison Library' });
    await Review.create({ spot: spot._id, user: who.user._id, rating: 5, text: 'Great' });
    const byRating = (await request(app).get('/api/spots?sort=rating')).body.spots;
    expect(byRating[0]).toMatchObject({ name: 'Morrison Library', avgRating: 5, ratingCount: 1 });
    expect((await request(app).get('/api/spots?sort=reviews')).body.spots[0].name).toBe('Morrison Library');
    const names = (await request(app).get('/api/spots?sort=name')).body.spots.map((s) => s.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    const newest = (await request(app).get('/api/spots?sort=newest')).body.spots.map((s) => +new Date(s.createdAt));
    expect(newest).toEqual([...newest].sort((a, b) => b - a));
    expect((await request(app).get('/api/spots?sort=sideways')).status).toBe(400);
    expect((await request(app).get('/api/spots?limit=3')).body).toMatchObject({ truncated: true });
    expect((await request(app).get('/api/spots?limit=3')).body.spots).toHaveLength(3);
  });

  it('saved=1 still returns only my saves', async () => {
    const who = await student();
    const soda = await Spot.findOne({ name: 'Soda Hall' });
    await who.agent.post('/api/saves').send({ targetType: 'spot', targetId: String(soda._id) });
    const res = (await who.agent.get('/api/spots?saved=1')).body;
    expect(res.spots.map((s) => s.id)).toEqual([String(soda._id)]);
    expect(res.spots[0]).toMatchObject({ isSaved: true, isOfficial: true });
    expect((await request(app).get('/api/spots?saved=1')).body.spots).toEqual([]);
  });
});

describe('seed building audit', () => {
  it('Doe Library holds the reading rooms and stacks, and aliases agree', async () => {
    const inDoe = (await Spot.find({ building: 'Doe Library' })).map((s) => [s.name, s.floorOrRoom]).sort();
    expect(inDoe).toEqual([
      ['Doe Library North Reading Room', 'North Reading Room'],
      ['Gardner Main Stacks, level C', 'Gardner Main Stacks, level C'],
      ['Morrison Library', 'Morrison Library'],
    ]);
    expect(canonicalBuilding('Doe Memorial Library')).toBe(canonicalBuilding('Doe Library'));
    expect(canonicalBuilding('Doe')).toBe(canonicalBuilding('Doe Library'));
  });
});

describe('places routes', () => {
  const doeReverse = { name: 'Doe Memorial Library', category: 'building', addresstype: 'building', osm_type: 'way', osm_id: 12345, address: { building: 'Doe Memorial Library', road: 'Campanile Way', city: 'Berkeley' } };
  const fakeNominatim = (calls) => async (url, opts) => {
    const u = String(url);
    calls.push({ url: u, ua: opts.headers['User-Agent'] });
    if (u.includes('/reverse')) return { ok: true, json: async () => (u.includes('lat=1.5') ? { error: 'Unable to geocode' } : doeReverse) };
    return { ok: true, json: async () => [{ name: 'Berkeley Art Museum', lat: '37.8688', lon: '-122.2663', address: { road: 'Bancroft Way', city: 'Berkeley' } }] };
  };

  it('maps Nominatim data to a place kind', () => {
    expect(placeFromNominatim(doeReverse, 37.87, -122.26)).toMatchObject({ name: 'Doe Memorial Library', kind: 'building', osmType: 'way', osmId: 12345 });
    expect(placeFromNominatim({ name: 'Caffe Strada', category: 'amenity', address: {} }, 1, 2).kind).toBe('amenity');
    expect(placeFromNominatim({ category: 'highway', addresstype: 'road', address: { road: 'College Ave', city: 'Berkeley' } }, 1, 2)).toMatchObject({ kind: 'street', name: 'College Ave' });
    expect(placeFromNominatim({ error: 'Unable to geocode' }, 1, 2).kind).toBe('none');
  });

  it('reverse: needs sign-in and coordinates, calls Nominatim once with our User-Agent, caches, and says none', async () => {
    const calls = [];
    clearGeocodeCaches();
    setFetchForTests(fakeNominatim(calls));
    const who = await student();
    expect((await request(app).get('/api/places/reverse?lat=37.8724&lng=-122.2596')).status).toBe(401);
    expect((await who.agent.get('/api/places/reverse?lat=abc&lng=1')).status).toBe(400);
    const res = await who.agent.get('/api/places/reverse?lat=37.8724&lng=-122.2596');
    expect(res.status).toBe(200);
    expect(res.body.place).toMatchObject({ name: 'Doe Memorial Library', kind: 'building', osmType: 'way', osmId: 12345, lat: 37.8724, lng: -122.2596, inArea: true });
    expect(calls[0].ua).toMatch(/^CalSpots/);
    expect(calls[0].ua).not.toMatch(/@|brian/i);
    await who.agent.get('/api/places/reverse?lat=37.87241&lng=-122.25962'); // same 4-decimal cell
    expect(calls).toHaveLength(1);
    const none = await who.agent.get('/api/places/reverse?lat=1.5&lng=2.5');
    expect(none.body.place).toMatchObject({ kind: 'none', name: '', inArea: false });
    setFetchForTests(async () => { throw new Error('offline'); });
    const down = await who.agent.get('/api/places/reverse?lat=37.9&lng=-122.3');
    expect(down.status).toBe(200);
    expect(down.body.place.kind).toBe('none');
    setFetchForTests(null);
  });

  it('spots: lists what is inside Doe Library by floor/room, then spots near, closest first', async () => {
    const res = await request(app).get('/api/places/spots?lat=37.8724&lng=-122.2596&building=Doe%20Memorial%20Library');
    expect(res.status).toBe(200);
    expect(res.body.inside.map((s) => s.name)).toEqual(['Gardner Main Stacks, level C', 'Morrison Library', 'Doe Library North Reading Room']);
    expect(res.body.inside.every((s) => s.isOfficial && s.walkMin >= 1)).toBe(true);
    expect(res.body.inside.map((s) => s.floorOrRoom)).toEqual(['Gardner Main Stacks, level C', 'Morrison Library', 'North Reading Room']);
    const insideIds = new Set(res.body.inside.map((s) => s.id));
    expect(res.body.near.length).toBeGreaterThan(0);
    expect(res.body.near.every((s) => !insideIds.has(s.id))).toBe(true);
    const dist = res.body.near.map((s) => s.distanceM);
    expect(dist).toEqual([...dist].sort((a, b) => a - b));
    expect(dist.every((m) => m <= 400)).toBe(true);
    expect(res.body.place.name).toBe('Doe Memorial Library');
    const empty = await request(app).get('/api/places/spots?lat=37.8724&lng=-122.2596');
    expect(empty.body.inside).toEqual([]);
    expect((await request(app).get('/api/places/spots?lat=x&lng=1')).status).toBe(400);
    const far = await request(app).get('/api/places/spots?lat=37.8724&lng=-122.2596&radius=999999');
    expect(far.body.near.every((s) => s.distanceM <= 2000)).toBe(true);
  });

  it('search: spots by name first, then places from Nominatim, no duplicates, needs sign-in', async () => {
    const calls = [];
    clearGeocodeCaches();
    setFetchForTests(fakeNominatim(calls));
    const who = await student();
    expect((await request(app).get('/api/places/search?q=doe')).status).toBe(401);
    const res = await who.agent.get('/api/places/search?q=berkeley art museum');
    // featured spots inside BAMPFA come first, then the Nominatim place
    const results = res.body.results;
    expect(results.at(-1)).toEqual({ kind: 'place', name: 'Berkeley Art Museum', address: 'Berkeley Art Museum, Bancroft Way, Berkeley', lat: 37.8688, lng: -122.2663 });
    expect(results.slice(0, -1).every((r) => r.kind === 'spot' && r.isOfficial)).toBe(true);
    expect(results.map((r) => r.name)).toContain('BAMPFA Library and Study Center');
    expect(new Set(results.map((r) => r.name)).size).toBe(results.length);
    const doe = await who.agent.get('/api/places/search?q=morrison');
    expect(doe.body.results[0]).toMatchObject({ kind: 'spot', name: 'Morrison Library', isOfficial: true });
    expect((await who.agent.get('/api/places/search?q=m')).body.results).toEqual([]);
    setFetchForTests(null);
  });
});
