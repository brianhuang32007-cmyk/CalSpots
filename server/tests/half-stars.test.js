import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { Review } from '../src/models/Activity.js';
import { syncSeedSpots } from '../src/seed.js';
import { Spot } from '../src/models/Spot.js';
import { isStarRating } from '../src/lib/rating.js';

let mongo;
let app;
let n = 0;

async function newStudent() {
  n += 1;
  const agent = request.agent(app);
  await agent.post('/api/auth/signup').send({
    email: `half${n}@berkeley.edu`, username: `half_${n}`, password: `quiet-carrel-${n}0x`,
    firstName: 'Ada', lastName: 'Lee', birthday: '2005-04-02', gradYear: null, major: '', acceptTerms: true,
  });
  return agent;
}

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  app = createApp();
  await syncSeedSpots();
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

describe('half-star ratings', () => {
  it('accepts 1 to 5 in 0.5 steps only', () => {
    for (const v of [1, 1.5, 3.5, 4.5, 5]) expect(isStarRating(v)).toBe(true);
    for (const v of [0, 0.5, 4.6, 5.5, 6, -1, NaN, '4', null]) expect(isStarRating(v)).toBe(false);
  });

  it('stores a 4.5 review, rejects 4.6, and averages halves exactly', async () => {
    const spot = await Spot.findOne({});
    const a = await newStudent();
    const b = await newStudent();
    await a.post(`/api/spots/${spot._id}/reviews`).send({ rating: 4.6 }).expect(400);
    await a.post(`/api/spots/${spot._id}/reviews`).send({ rating: 0.5 }).expect(400);
    await a.post(`/api/spots/${spot._id}/reviews`).send({ rating: 4.5 }).expect(201);
    expect((await Review.findOne({ spot: spot._id })).rating).toBe(4.5);
    await b.post(`/api/spots/${spot._id}/reviews`).send({ rating: 3 }).expect(201);
    const res = await a.get(`/api/spots/${spot._id}`).expect(200);
    expect(res.body.spot.avgRating).toBe(3.8); // (4.5 + 3) / 2 = 3.75, one decimal
    expect(res.body.spot.ratingCount).toBe(2);
    expect(res.body.spot.reviews.map((r) => r.rating).sort()).toEqual([3, 4.5]);
    const list = await a.get(`/api/spots/${spot._id}/reviews`).expect(200);
    expect(list.body.reviews.map((r) => r.rating).sort()).toEqual([3, 4.5]);
  });

  it('the model refuses a stray quarter star', async () => {
    const spot = await Spot.findOne({});
    await expect(Review.create({ spot: spot._id, user: new mongoose.Types.ObjectId(), rating: 3.7 })).rejects.toThrow();
  });
});
