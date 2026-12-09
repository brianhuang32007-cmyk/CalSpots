import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Spot } from '../src/models/Spot.js';
import { Thread } from '../src/models/Post.js';
import { syncSeedSpots, SEED_SPOTS } from '../src/seed.js';
import { SHOWCASE_SPOTS } from '../src/lib/showcase.js';
import { runDiscussMigrations } from '../src/lib/migrations.js';

let mongo;
let app;
let agent;
let community;
let dbOnly;

const names = (rows) => rows.map((s) => s.name).sort();

beforeAll(async () => {
  process.env.SHOWCASE = 'on'; // the rest of the suite runs with showcase off (vitest.config.js)
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('calspots-showcase-test'));
  app = createApp();
  await syncSeedSpots();
  // a featured spot that exists only in the database (like the 48 downtown spots)
  dbOnly = await Spot.create({ name: 'Downtown DB-only Cafe', category: 'cafe', source: 'official', location: { type: 'Point', coordinates: [-122.269, 37.87] } });
  agent = request.agent(app);
  const res = await agent.post('/api/auth/signup').send({
    email: 'show2@berkeley.edu', username: 'show_2', password: 'quiet-carrel-90x',
    firstName: 'Ada', lastName: 'Lee', birthday: '2005-04-02', gradYear: null, major: '', acceptTerms: true,
  });
  expect(res.status).toBe(201);
  const owner = await User.findOne({ usernameLower: 'show_2' });
  community = await Spot.create({ name: 'Maya’s hallway nook', category: 'lounge', source: 'community', createdBy: owner._id, location: { type: 'Point', coordinates: [-122.2601, 37.8705] } });
  await syncSeedSpots();
  await runDiscussMigrations();
});
afterAll(async () => { delete process.env.SHOWCASE; await mongoose.disconnect(); await mongo.stop(); });

describe('showcase mode', () => {
  it('has 10 showcase names that all exist in the seed list', () => {
    expect(SHOWCASE_SPOTS).toHaveLength(10);
    for (const n of SHOWCASE_SPOTS) expect(SEED_SPOTS.some((s) => s.name === n), n).toBe(true);
  });

  it('marks every other featured spot inactive and the 10 active', async () => {
    const active = await Spot.find({ source: 'official', inactive: false });
    expect(names(active)).toEqual([...SHOWCASE_SPOTS].sort());
    const off = await Spot.countDocuments({ source: 'official', inactive: true });
    expect(off).toBe(SEED_SPOTS.length - 10 + 1); // the rest of the seed list + the DB-only spot
    expect((await Spot.findById(dbOnly._id)).inactive).toBe(true);
  });

  it('never makes community spots inactive', async () => {
    expect((await Spot.findById(community._id)).inactive).toBe(false);
  });

  it('GET /api/spots lists only the 10 featured plus active community spots, and counts agree', async () => {
    const res = await request(app).get('/api/spots');
    expect(res.status).toBe(200);
    expect(res.body.counts).toMatchObject({ all: 11, official: 10, community: 1 });
    expect(names(res.body.spots)).toEqual([...SHOWCASE_SPOTS, community.name].sort());
  });

  it('GET /api/spots/:id is 404 for an inactive featured spot and fine for a showcase one', async () => {
    expect((await request(app).get(`/api/spots/${dbOnly._id}`)).status).toBe(404);
    const moffitt = await Spot.findOne({ name: 'Moffitt Library, 4th floor' });
    expect((await request(app).get(`/api/spots/${moffitt._id}`)).status).toBe(200);
  });

  it('hides inactive spots’ New spot posts from the Discussion feed and Discover, keeps the showcase ones', async () => {
    const hiddenSpot = await Spot.findOne({ name: 'Bancroft Library Reading Room' });
    const shownSpot = await Spot.findOne({ name: 'Moffitt Library, 4th floor' });
    expect(await Thread.countDocuments({ type: 'new_spot', spot: hiddenSpot._id })).toBe(1);
    const feed = await request(app).get('/api/discuss/feed?feed=all&sort=new');
    expect(feed.status).toBe(200);
    const titles = feed.body.items.map((p) => p.title);
    expect(titles).toContain(shownSpot.name);
    expect(titles).not.toContain(hiddenSpot.name);
    expect(titles).not.toContain(dbOnly.name);

    const disc = await agent.get('/api/discover?limit=30');
    expect(disc.status).toBe(200);
    const text = JSON.stringify(disc.body);
    expect(text).not.toContain(hiddenSpot.name);
    expect(text).not.toContain('Downtown DB-only Cafe');
  });

  it('drops a deleted spot’s New spot post from the feed instead of showing it as unavailable', async () => {
    const gone = await Spot.findOne({ name: 'Caffe Strada' });
    expect(await Thread.countDocuments({ type: 'new_spot', spot: gone._id })).toBe(1);
    await Spot.deleteOne({ _id: gone._id });
    const feed = await request(app).get('/api/discuss/feed?feed=all&sort=new');
    expect(feed.status).toBe(200);
    expect(feed.body.items.some((p) => p.type === 'new_spot' && String(p.spot?.id) === String(gone._id))).toBe(false);
    expect(feed.body.items.map((p) => p.title)).toContain('Moffitt Library, 4th floor');
  });

  it('flipping the switch off reactivates every featured spot', async () => {
    process.env.SHOWCASE = 'off';
    await syncSeedSpots();
    expect(await Spot.countDocuments({ inactive: true })).toBe(0);
    const res = await request(app).get('/api/spots?limit=200');
    expect(res.body.counts.official).toBe(SEED_SPOTS.length + 1);
    expect((await request(app).get(`/api/spots/${dbOnly._id}`)).status).toBe(200);
    process.env.SHOWCASE = 'on';
    await syncSeedSpots();
    expect(await Spot.countDocuments({ source: 'official', inactive: false })).toBe(10);
  });
});
