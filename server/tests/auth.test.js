import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { devInbox } from '../src/lib/mailer.js';
import { hashToken } from '../src/lib/auth.js';

let mongo;
let app;

const yearsAgo = (n, extraDays = 0) => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - n);
  d.setUTCDate(d.getUTCDate() + extraDays);
  return d.toISOString().slice(0, 10);
};

const valid = (over = {}) => ({
  email: 'priya.sharma@berkeley.edu',
  username: 'priya_s',
  password: 'carrels-and-coffee-42',
  firstName: 'Priya',
  lastName: 'Sharma',
  birthday: '2006-03-04',
  gradYear: new Date().getUTCFullYear() + 3,
  major: 'Computer Science',
  acceptTerms: true,
  ...over,
});

const signup = (body, agent = request(app)) => agent.post('/api/auth/signup').send(body);

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('calspots-test'));
  app = createApp();
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  await User.deleteMany({});
  await User.syncIndexes();
  devInbox().length = 0;
});

describe('sign up', () => {
  it('creates an account, signs the student in and never returns the password hash', async () => {
    const agent = request.agent(app);
    const res = await signup(valid(), agent);
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ username: 'priya_s', email: 'priya.sharma@berkeley.edu', birthday: '2006-03-04', major: 'Computer Science' });
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|\$2[aby]\$/);
    expect(res.headers['set-cookie'][0]).toMatch(/cs_session=.*HttpOnly/i);
    const me = await agent.get('/api/auth/me');
    expect(me.body.user.username).toBe('priya_s');
  });

  it('lowercases the email and accepts upper case input', async () => {
    const res = await signup(valid({ email: 'Priya.Sharma@Berkeley.EDU' }));
    expect(res.status).toBe(201);
    expect(res.body.user.email).toBe('priya.sharma@berkeley.edu');
  });

  it.each([
    ['a non-Berkeley email', { email: 'priya@gmail.com' }, 'email'],
    ['a look-alike domain', { email: 'priya@berkeley.edu.evil.com' }, 'email'],
    ['a Berkeley subdomain', { email: 'priya@eecs.berkeley.edu' }, 'email'],
    ['a short username', { username: 'pr' }, 'username'],
    ['a username with spaces', { username: 'priya s' }, 'username'],
    ['a reserved username', { username: 'Admin' }, 'username'],
    ['a short password', { password: 'short1' }, 'password'],
    ['a password with no number', { password: 'onlylettershere' }, 'password'],
    ['a password containing the username', { password: 'my-priya_s-pass-9' }, 'password'],
    ['a password containing the email name', { password: 'priya.sharma2024!' }, 'password'],
    ['an impossible birthday', { birthday: '2005-02-30' }, 'birthday'],
    ['someone under 13', { birthday: yearsAgo(13, 1) }, 'birthday'],
    ['a grad year far away', { gradYear: 2099 }, 'gradYear'],
    ['an empty first name', { firstName: '  ' }, 'firstName'],
    ['unchecked terms', { acceptTerms: false }, 'acceptTerms'],
  ])('rejects %s', async (_label, over, field) => {
    const res = await signup(valid(over));
    expect(res.status).toBe(400);
    expect(res.body.fields[field]).toBeTruthy();
  });

  it('accepts someone who turned 13 today', async () => {
    const res = await signup(valid({ birthday: yearsAgo(13) }));
    expect(res.status).toBe(201);
  });

  it('allows no grad year and no major', async () => {
    const res = await signup(valid({ gradYear: '', major: '' }));
    expect(res.status).toBe(201);
    expect(res.body.user.gradYear).toBeNull();
  });

  it('rejects a duplicate username in different case, and a duplicate email', async () => {
    await signup(valid());
    const sameName = await signup(valid({ email: 'other@berkeley.edu', username: 'PRIYA_S' }));
    expect(sameName.status).toBe(409);
    expect(sameName.body.fields.username).toMatch(/taken/);
    const sameEmail = await signup(valid({ username: 'someone_else' }));
    expect(sameEmail.status).toBe(409);
    expect(sameEmail.body.fields.email).toMatch(/already an account/);
  });

  it('reports username availability', async () => {
    await signup(valid());
    expect((await request(app).get('/api/auth/username-available?u=Priya_S')).body.available).toBe(false);
    expect((await request(app).get('/api/auth/username-available?u=new_name')).body.available).toBe(true);
    expect((await request(app).get('/api/auth/username-available?u=a')).body.available).toBe(false);
  });
});

describe('sign in and out', () => {
  beforeEach(async () => { await signup(valid()); });

  it('signs in with the email or the username, in any case', async () => {
    for (const identifier of ['priya.sharma@berkeley.edu', 'PRIYA_S']) {
      const res = await request(app).post('/api/auth/signin').send({ identifier, password: 'carrels-and-coffee-42' });
      expect(res.status).toBe(200);
      expect(res.body.user.username).toBe('priya_s');
    }
  });

  it('gives the same message for a wrong password and an unknown account', async () => {
    const wrong = await request(app).post('/api/auth/signin').send({ identifier: 'priya_s', password: 'nope-nope-12' });
    const unknown = await request(app).post('/api/auth/signin').send({ identifier: 'nobody', password: 'nope-nope-12' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error).toBe(unknown.body.error);
  });

  it('signs out', async () => {
    const agent = request.agent(app);
    await agent.post('/api/auth/signin').send({ identifier: 'priya_s', password: 'carrels-and-coffee-42' });
    expect((await agent.get('/api/auth/me')).body.user).not.toBeNull();
    await agent.post('/api/auth/signout');
    expect((await agent.get('/api/auth/me')).body.user).toBeNull();
  });

  it('blocks writes from another site', async () => {
    const res = await request(app).post('/api/auth/signin').set('Origin', 'https://evil.example').send({ identifier: 'priya_s', password: 'carrels-and-coffee-42' });
    expect(res.status).toBe(403);
  });
});

describe('forgot and reset password', () => {
  const tokenFromInbox = () => /token=([A-Za-z0-9_-]+)/.exec(devInbox()[0].text)[1];

  beforeEach(async () => { await signup(valid()); });

  it('answers the same for unknown emails and sends nothing', async () => {
    const res = await request(app).post('/api/auth/forgot-password').send({ email: 'ghost@berkeley.edu' });
    expect(res.status).toBe(200);
    expect(devInbox()).toHaveLength(0);
  });

  it('emails a link and stores only a hash of the token', async () => {
    const res = await request(app).post('/api/auth/forgot-password').send({ email: 'Priya.Sharma@berkeley.edu' });
    expect(res.status).toBe(200);
    expect(devInbox()).toHaveLength(1);
    expect(devInbox()[0].to).toBe('priya.sharma@berkeley.edu');
    const token = tokenFromInbox();
    const user = await User.findOne({ usernameLower: 'priya_s' });
    expect(user.passwordReset.tokenHash).toBe(hashToken(token));
    expect(user.passwordReset.tokenHash).not.toBe(token);
  });

  it('resets the password once, ends old sessions and rejects reuse', async () => {
    const oldSession = request.agent(app);
    await oldSession.post('/api/auth/signin').send({ identifier: 'priya_s', password: 'carrels-and-coffee-42' });

    await request(app).post('/api/auth/forgot-password').send({ email: 'priya.sharma@berkeley.edu' });
    const token = tokenFromInbox();
    const reset = await request(app).post('/api/auth/reset-password').send({ token, password: 'new-quiet-floor-77' });
    expect(reset.status).toBe(200);

    expect((await request(app).post('/api/auth/signin').send({ identifier: 'priya_s', password: 'carrels-and-coffee-42' })).status).toBe(401);
    expect((await request(app).post('/api/auth/signin').send({ identifier: 'priya_s', password: 'new-quiet-floor-77' })).status).toBe(200);
    expect((await oldSession.get('/api/auth/me')).body.user).toBeNull();

    const reuse = await request(app).post('/api/auth/reset-password').send({ token, password: 'another-pass-88' });
    expect(reuse.status).toBe(400);
    expect(reuse.body.code).toBe('invalid_token');
  });

  it('rejects an expired link', async () => {
    await request(app).post('/api/auth/forgot-password').send({ email: 'priya.sharma@berkeley.edu' });
    const token = tokenFromInbox();
    await User.updateOne({ usernameLower: 'priya_s' }, { 'passwordReset.expiresAt': new Date(Date.now() - 1000) });
    const res = await request(app).post('/api/auth/reset-password').send({ token, password: 'new-quiet-floor-77' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('invalid_token');
  });

  it('applies the password rules on reset', async () => {
    await request(app).post('/api/auth/forgot-password').send({ email: 'priya.sharma@berkeley.edu' });
    const token = tokenFromInbox();
    const weak = await request(app).post('/api/auth/reset-password').send({ token, password: 'short' });
    expect(weak.status).toBe(400);
    expect(weak.body.fields.password).toBeTruthy();
    const identity = await request(app).post('/api/auth/reset-password').send({ token, password: 'priya_s-forever-1' });
    expect(identity.body.fields.password).toMatch(/username or email/);
  });
});

describe('sender address', async () => {
  const { senderFrom } = await import('../src/lib/mailer.js');
  it.each([
    ['CalSpots <me@gmail.com>', 'me@gmail.com', '"CalSpots" <me@gmail.com>'],
    ['CalSpots me@gmail.com', 'me@gmail.com', '"CalSpots" <me@gmail.com>'],
    ['me@gmail.com', 'me@gmail.com', '"CalSpots" <me@gmail.com>'],
    ['CalSpots <other@x.com>', 'me@gmail.com', '"CalSpots" <me@gmail.com>'],
    ['', 'me@gmail.com', '"CalSpots" <me@gmail.com>'],
  ])('turns %j into a valid sender', (from, user, expected) => {
    expect(senderFrom(from, user)).toBe(expected);
  });
});

describe('starter spots', async () => {
  const { syncSeedSpots, SEED_SPOTS, seedDetails } = await import('../src/seed.js');
  const { Spot } = await import('../src/models/Spot.js');
  it('has at least 30 real spots across all categories', () => {
    expect(SEED_SPOTS.length).toBeGreaterThanOrEqual(30);
    expect(new Set(SEED_SPOTS.map((s) => s.name)).size).toBe(SEED_SPOTS.length);
    for (const c of ['library', 'cafe', 'boba', 'lounge', 'outdoor', 'courtyard', 'office']) {
      expect(SEED_SPOTS.some((s) => s.category === c)).toBe(true);
    }
    for (const s of SEED_SPOTS) {
      // campus, downtown and south Berkeley (Elmwood, Adeline)
      expect(s.lat).toBeGreaterThan(37.849);
      expect(s.lat).toBeLessThan(37.88);
      expect(s.lng).toBeGreaterThan(-122.276);
      expect(s.lng).toBeLessThan(-122.245);
    }
  });
  it('renames replaced starter spots in place and hides closed ones', async () => {
    const { syncSeedSpots: sync, SEED_RENAMES, SEED_REMOVED } = await import('../src/seed.js');
    await Spot.deleteMany({});
    const at = { type: 'Point', coordinates: [-122.2595, 37.86905] };
    const old = await Spot.create({ name: 'Equator Coffee', category: 'cafe', location: at, source: 'official' });
    const closed = await Spot.create({ name: SEED_REMOVED[0], category: 'office', location: at, source: 'official' });
    const theirs = await Spot.create({ name: 'Equator Coffee', category: 'cafe', location: at, source: 'community', createdBy: closed._id });
    await sync();
    const renamed = await Spot.findById(old._id).lean();
    expect(renamed.name).toBe(SEED_RENAMES['Equator Coffee']);
    expect(await Spot.countDocuments({ name: SEED_RENAMES['Equator Coffee'] })).toBe(1); // no duplicate added
    expect((await Spot.findById(closed._id).lean()).status).toBe('removed');
    expect((await Spot.findById(theirs._id).lean()).name).toBe('Equator Coffee'); // a person's own spot is never renamed
    await sync();
    expect(await Spot.countDocuments({ name: SEED_RENAMES['Equator Coffee'] })).toBe(1);
  });
  it('adds missing spots once, keeps starter spots current and never touches student spots', async () => {
    await Spot.deleteMany({});
    await Spot.syncIndexes();
    expect(await syncSeedSpots()).toBe(SEED_SPOTS.length);
    expect(await syncSeedSpots()).toBe(0);
    await Spot.updateOne({ name: 'Caffe Strada' }, { description: 'stale', 'location.coordinates': [0, 0] });
    await Spot.create({ name: 'A student’s secret spot', category: 'outdoor', location: { type: 'Point', coordinates: [-122.26, 37.87] }, description: 'mine', source: 'student' });
    await syncSeedSpots();
    const strada = await Spot.findOne({ name: 'Caffe Strada' });
    expect(strada.description).toBe(seedDetails(SEED_SPOTS.find((x) => x.name === 'Caffe Strada')).description);
    expect(strada.location.coordinates).toEqual([-122.25486, 37.86911]);
    expect((await Spot.findOne({ name: 'A student’s secret spot' })).description).toBe('mine');
    expect(await Spot.countDocuments()).toBe(SEED_SPOTS.length + 1);
  });
});

describe('spots API', () => {
  it('lists spots with isOfficial and counts (ratings are null until someone reviews)', async () => {
    const res = await request(app).get('/api/spots');
    expect(res.status).toBe(200);
    expect(res.body.spots.length).toBeGreaterThan(0);
    expect(res.body.spots.every((s) => s.avgRating === null && s.ratingCount === 0 && typeof s.isOfficial === 'boolean')).toBe(true);
    expect(res.body.counts.all).toBe(res.body.spots.length);
  });
});
