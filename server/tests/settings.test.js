import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Spot } from '../src/models/Spot.js';
import { Session, LoginEvent, Image, Review, Notification } from '../src/models/Activity.js';
import { Save } from '../src/models/Save.js';
import { devInbox } from '../src/lib/mailer.js';
import { deliveryFor, inQuietHours, notify } from '../src/lib/notify.js';
import { migrateNoCrowd } from '../src/migrations/2026-12-no-crowd.js';
import { DEMO_TABLES, DEMO_DISCUSS_POSTS } from '../src/demo/discussContent.js';
import { formatAddress, reverseGeocode } from '../src/lib/geocode.js';

let mongo;
let app;

const account = (n = 1, over = {}) => ({
  email: `student${n}@berkeley.edu`, username: `student_${n}`, password: `quiet-carrel-${n}0x`,
  firstName: 'Sam', lastName: ['Lee', 'Park', 'Chen', 'Diaz'][n - 1] || 'Lee', birthday: '2005-04-02', gradYear: new Date().getUTCFullYear() + 2, major: 'Statistics', acceptTerms: true, ...over,
});

/** Signs up and returns a cookie-keeping agent, with a browser-like User-Agent. */
async function agentFor(n = 1, ua = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15') {
  const agent = request.agent(app);
  agent.set('User-Agent', ua);
  const res = await agent.post('/api/auth/signup').send(account(n));
  expect(res.status).toBe(201);
  return agent;
}

async function signIn(n = 1, ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17.0 Mobile/15E148 Safari/604.1') {
  const agent = request.agent(app);
  agent.set('User-Agent', ua);
  const res = await agent.post('/api/auth/signin').send({ identifier: `student_${n}`, password: account(n).password });
  return { agent, res };
}

const lastCode = () => /code is (\d{6})/.exec(devInbox()[0].text)[1];
// Smallest valid files of each type (magic bytes are what the server checks).
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5d5e8c80000000049454e44ae426082', 'hex');

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('calspots-settings-test'));
  app = createApp();
});
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await Promise.all([User, Spot, Session, LoginEvent, Image, Review, Save, Notification].map((m) => m.deleteMany({})));
  await User.syncIndexes();
  devInbox().length = 0;
});

describe('profile', () => {
  it('updates profile fields and validates them', async () => {
    const a = await agentFor(1);
    const ok = await a.patch('/api/me/profile').send({ displayName: 'Sammy', pronouns: 'they/them', bio: 'Third floor of Moffitt, every night.', residence: 'Unit 2', avatarColor: 'teal', study: { spotTypes: ['library', 'tea'], lookFor: ['quiet'], times: ['late_night'], mode: 'solo', noise: 'silent' } });
    expect(ok.status).toBe(200);
    expect(ok.body.user).toMatchObject({ displayName: 'Sammy', pronouns: 'they/them', residence: 'Unit 2', avatar: { color: 'teal', url: null } });
    expect(ok.body.user.study).toMatchObject({ spotTypes: ['library', 'boba'], lookFor: ['silent'], mode: 'solo' }); // old keys map to the new lists
    expect(ok.body.stats).toEqual({ spotsPosted: 0, reviewsWritten: 0, averageRatingGiven: null, helpfulVotes: 0 });

    const badBio = await a.patch('/api/me/profile').send({ bio: 'x'.repeat(161) });
    expect(badBio.status).toBe(400);
    expect(badBio.body.fields.bio).toBeTruthy();
    expect((await a.patch('/api/me/profile').send({ residence: 'Mars' })).body.fields.residence).toBeTruthy();
    expect((await a.patch('/api/me/profile').send({ study: { spotTypes: ['bowling'] } })).status).toBe(400);
    expect((await a.patch('/api/me/profile').send({ email: 'x@berkeley.edu' })).status).toBe(400); // email isn't editable here
  });

  it('changes the username only when it is free', async () => {
    const a = await agentFor(1);
    await agentFor(2);
    expect((await a.patch('/api/me/profile').send({ username: 'STUDENT_2' })).body.fields.username).toMatch(/taken/);
    const ok = await a.patch('/api/me/profile').send({ username: 'night_owl' });
    expect(ok.body.user.username).toBe('night_owl');
    expect((await request(app).get('/api/users/student_1')).status).toBe(404); // old link stops working
    expect((await request(app).get('/api/users/night_owl')).status).toBe(200);
  });

  it('uploads, replaces and removes a profile photo, rejecting non-images', async () => {
    const a = await agentFor(1);
    const up = await a.post('/api/me/images/avatar').set('Content-Type', 'image/png').send(PNG);
    expect(up.status).toBe(201);
    const url = up.body.user.avatar.url;
    const img = await request(app).get(url);
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/png');
    const again = await a.post('/api/me/images/avatar').set('Content-Type', 'image/png').send(PNG);
    expect(again.body.user.avatar.url).not.toBe(url);
    expect(await Image.countDocuments()).toBe(1); // old one removed
    const fake = await a.post('/api/me/images/avatar').set('Content-Type', 'image/png').send(Buffer.from('not really a png'));
    expect(fake.status).toBe(400);
    const removed = await a.delete('/api/me/images/avatar');
    expect(removed.body.user.avatar.url).toBeNull();
    expect(await Image.countDocuments()).toBe(0);
  });
});

describe('settings', () => {
  it('merges partial updates, keeps defaults and rejects unknown keys', async () => {
    const a = await agentFor(1);
    const me = await a.get('/api/me');
    expect(me.body.user.settings.appearance.theme).toBe('light');
    const res = await a.patch('/api/me/settings/notifications').send({ types: { weekly_digest: { email: false } }, quietHours: { enabled: true } });
    expect(res.status).toBe(200);
    expect(res.body.settings.notifications.types.weekly_digest).toEqual({ email: false, inApp: false });
    expect(res.body.settings.notifications.types.review_reply).toEqual({ email: true, inApp: true });
    expect(res.body.settings.notifications.quietHours).toEqual({ enabled: true, start: '22:00', end: '08:00' });
    expect((await a.patch('/api/me/settings/appearance').send({ theme: 'neon' })).status).toBe(400);
    expect((await a.patch('/api/me/settings/privacy').send({ sellMyData: true })).status).toBe(400);
    expect((await a.patch('/api/me/settings/nope').send({})).status).toBe(404);
    expect((await a.patch('/api/me/settings/map').send({ zoom: 22 })).status).toBe(400);
  });

  it('forgets the map position when that privacy setting is turned off', async () => {
    const a = await agentFor(1);
    expect((await a.put('/api/me/map-position').send({ lat: 37.87, lng: -122.26, zoom: 16 })).body.saved).toBe(true);
    await a.patch('/api/me/settings/privacy').send({ rememberMapPosition: false });
    expect((await a.get('/api/me')).body.user.lastMapPosition).toBeNull();
    expect((await a.put('/api/me/map-position').send({ lat: 37.87, lng: -122.26, zoom: 16 })).body.saved).toBe(false);
  });
});

describe('crowd and check-in removal', () => {
  it('rejects the removed settings and never returns them', async () => {
    const a = await agentFor(1);
    expect((await a.patch('/api/me/settings/privacy').send({ showCheckIns: true })).status).toBe(400);
    expect((await a.patch('/api/me/settings/notifications').send({ types: { crowd_alerts: { email: true } } })).status).toBe(400);
    const s = (await a.get('/api/me')).body.user.settings;
    expect(s.privacy).not.toHaveProperty('showCheckIns');
    expect(s.notifications.types).not.toHaveProperty('crowd_alerts');
  });

  it('migration unsets stored keys, deletes crowd notifications and relabels crowd posts and Tables, idempotently', async () => {
    const a = await agentFor(1);
    const db = mongoose.connection.db;
    const u = await User.findOne({});
    await db.collection('users').updateOne({ _id: u._id }, { $set: { 'settings.privacy.showCheckIns': true, 'settings.notifications.types.crowd_alerts': { email: true, inApp: true }, 'settings.privacy.showSaved': true } });
    await db.collection('notifications').insertMany([{ user: u._id, type: 'crowd_alerts', title: 'x' }, { user: u._id, type: 'review_reply', title: 'y' }]);
    await db.collection('tables').insertMany([
      { handle: 'a', handleLower: 'a', labels: [{ key: 'hours', name: 'Hours change' }, { key: 'crowd', name: 'Crowd report' }] },
      { handle: 'b', handleLower: 'b', labels: [{ key: 'crowd', name: 'Crowd report' }, { key: 'spot_update', name: 'Spot update' }] },
    ]);
    await db.collection('threads').insertMany([{ label: 'crowd', title: 'p1' }, { label: 'hours', title: 'p2' }]);

    const first = await migrateNoCrowd();
    expect(first).toEqual({ users: 1, notifications: 1, tables: 2, posts: 1 });
    const stored = await db.collection('users').findOne({ _id: u._id });
    expect(stored.settings.privacy).toEqual({ showSaved: true });
    expect(stored.settings.notifications?.types?.crowd_alerts).toBeUndefined();
    expect(await db.collection('notifications').countDocuments({})).toBe(1);
    expect((await db.collection('tables').findOne({ handle: 'a' })).labels.map((l) => l.key)).toEqual(['hours', 'spot_update']);
    expect((await db.collection('tables').findOne({ handle: 'b' })).labels.map((l) => l.key)).toEqual(['spot_update']);
    expect((await db.collection('threads').find({}).toArray()).map((t) => t.label).sort()).toEqual(['hours', 'spot_update']);
    expect(await migrateNoCrowd()).toEqual({ users: 0, notifications: 0, tables: 0, posts: 0 });
    // The strict schemas accept the cleaned data again.
    expect((await a.patch('/api/me/settings/privacy').send({ showSaved: false })).status).toBe(200);
    await db.collection('tables').deleteMany({}); await db.collection('threads').deleteMany({});
  });

  it('demo content has no crowd label', () => {
    expect(JSON.stringify(DEMO_TABLES)).not.toMatch(/crowd/i);
    expect(DEMO_DISCUSS_POSTS.some((p) => p.label === 'crowd')).toBe(false);
  });
});

describe('notification delivery rules', () => {
  const at = (hhmmPacific) => new Date(`2026-12-07T${hhmmPacific}:00-08:00`);
  it('follows per-type choices', () => {
    expect(deliveryFor({}, 'review_reply', at('12:00'))).toMatchObject({ email: true, inApp: true });
    expect(deliveryFor({}, 'finals_reminders', at('12:00'))).toMatchObject({ email: false, inApp: true });
  });
  it('stops everything while paused', () => {
    const until = new Date(Date.now() + 3600e3).toISOString();
    expect(deliveryFor({ notifications: { pausedUntil: until } }, 'review_reply')).toMatchObject({ email: false, inApp: false, reason: 'paused' });
    expect(deliveryFor({ notifications: { pausedUntil: 'forever' } }, 'review_reply')).toMatchObject({ email: false, inApp: false });
    expect(deliveryFor({ notifications: { pausedUntil: new Date(Date.now() - 1000).toISOString() } }, 'review_reply').inApp).toBe(true);
  });
  it('holds back in-app alerts during quiet hours, in local time, across midnight', () => {
    const s = { notifications: { quietHours: { enabled: true, start: '22:00', end: '08:00' }, timeZone: 'America/Los_Angeles' } };
    expect(deliveryFor(s, 'review_reply', at('23:30'))).toMatchObject({ email: true, inApp: false, reason: 'quiet_hours' });
    expect(deliveryFor(s, 'review_reply', at('07:59')).inApp).toBe(false);
    expect(deliveryFor(s, 'review_reply', at('08:00')).inApp).toBe(true);
    expect(inQuietHours('13:00', '12:00', '14:00')).toBe(true);
    expect(inQuietHours('11:00', '12:00', '14:00')).toBe(false);
  });
});

describe('account security', () => {
  it('changes the password, keeps this device signed in and signs out the others', async () => {
    const a = await agentFor(1);
    const { agent: phone } = await signIn(1);
    expect((await phone.get('/api/auth/me')).body.user).not.toBeNull();
    const wrong = await a.post('/api/me/password').send({ currentPassword: 'nope-nope-12', newPassword: 'brand-new-floor-55' });
    expect(wrong.body.fields.currentPassword).toBeTruthy();
    const ok = await a.post('/api/me/password').send({ currentPassword: account(1).password, newPassword: 'brand-new-floor-55' });
    expect(ok.body).toMatchObject({ ok: true, signedOutOtherDevices: 1 });
    expect((await a.get('/api/auth/me')).body.user).not.toBeNull();
    expect((await phone.get('/api/auth/me')).body.user).toBeNull();
  });

  it('lists sessions with device details and signs out one or all others', async () => {
    const a = await agentFor(1);
    const { agent: phone } = await signIn(1);
    const list = (await a.get('/api/me/sessions')).body.sessions;
    expect(list).toHaveLength(2);
    expect(list.find((s) => s.current)).toMatchObject({ device: 'Mac', browser: 'Safari' });
    const other = list.find((s) => !s.current);
    expect(other.device).toBe('iPhone');
    expect((await a.delete(`/api/me/sessions/${other.id}`)).body.ok).toBe(true);
    expect((await phone.get('/api/auth/me')).body.user).toBeNull();
    await signIn(1); await signIn(1);
    expect((await a.post('/api/me/sessions/revoke-others')).body.signedOut).toBe(2);
    expect((await a.get('/api/me/sessions')).body.sessions).toHaveLength(1);
  });

  it('keeps the last 10 sign-ins, including failed ones', async () => {
    await agentFor(1);
    await request(app).post('/api/auth/signin').send({ identifier: 'student_1', password: 'wrong-password-1' });
    const { agent } = await signIn(1);
    const logins = (await agent.get('/api/me/logins')).body.logins;
    expect(logins[0]).toMatchObject({ success: true, device: 'iPhone' });
    expect(logins[1].success).toBe(false);
    for (let i = 0; i < 12; i++) await signIn(1);
    expect((await agent.get('/api/me/logins')).body.logins).toHaveLength(10);
  });

  it('turns on two-step verification and then asks for an emailed code at sign-in', async () => {
    const a = await agentFor(1);
    expect((await a.post('/api/me/2fa/start')).body.ok).toBe(true);
    expect((await a.post('/api/me/2fa/confirm').send({ code: '000000' })).status).toBe(400);
    const on = await a.post('/api/me/2fa/confirm').send({ code: lastCode() });
    expect(on.body.user.twoFactorEnabled).toBe(true);

    const step1 = await request(app).post('/api/auth/signin').send({ identifier: 'student_1', password: account(1).password });
    expect(step1.body).toMatchObject({ twoFactor: true });
    expect(step1.headers['set-cookie']).toBeUndefined();
    const fresh = request.agent(app);
    expect((await fresh.post('/api/auth/2fa/verify').send({ challengeId: step1.body.challengeId, code: '123456' })).status).toBe(400);
    const step2 = await fresh.post('/api/auth/2fa/verify').send({ challengeId: step1.body.challengeId, code: lastCode() });
    expect(step2.status).toBe(200);
    expect((await fresh.get('/api/auth/me')).body.user.username).toBe('student_1');
    expect((await fresh.post('/api/auth/2fa/verify').send({ challengeId: step1.body.challengeId, code: lastCode() })).status).toBe(400); // single use

    expect((await a.post('/api/me/2fa/disable').send({ password: 'wrong' })).status).toBe(400);
    expect((await a.post('/api/me/2fa/disable').send({ password: account(1).password })).body.user.twoFactorEnabled).toBe(false);
  });

  it('accepts a backup email for password resets', async () => {
    const a = await agentFor(1);
    expect((await a.patch('/api/me/account').send({ backupEmail: 'student1@berkeley.edu' })).body.fields.backupEmail).toBeTruthy();
    expect((await a.patch('/api/me/account').send({ backupEmail: 'sam.lee@gmail.com' })).body.user.backupEmail).toBe('sam.lee@gmail.com');
    await request(app).post('/api/auth/forgot-password').send({ email: 'Sam.Lee@gmail.com' });
    expect(devInbox()[0].to).toBe('sam.lee@gmail.com');
  });
});

describe('deactivate and delete', () => {
  it('deactivates (hiding the profile) and reactivates on the next sign-in', async () => {
    const a = await agentFor(1);
    expect((await a.post('/api/me/deactivate').send({ password: account(1).password })).body.ok).toBe(true);
    expect((await a.get('/api/auth/me')).body.user).toBeNull();
    expect((await request(app).get('/api/users/student_1')).status).toBe(404);
    const { res } = await signIn(1);
    expect(res.body.reactivated).toBe(true);
    expect((await request(app).get('/api/users/student_1')).status).toBe(200);
  });

  it('deletes the account and keeps reviews as Deleted user when asked', async () => {
    const a = await agentFor(1);
    const spot = await Spot.create({ name: 'Test Spot', category: 'cafe', location: { type: 'Point', coordinates: [-122.26, 37.87] } });
    await a.post(`/api/spots/${spot._id}/reviews`).send({ rating: 4, text: 'Good outlets' });
    const wrong = await a.post('/api/me/delete').send({ username: 'someone', password: account(1).password, keepContent: true });
    expect(wrong.body.fields.username).toBeTruthy();
    expect((await a.post('/api/me/delete').send({ username: 'student_1', password: account(1).password, keepContent: true })).body.ok).toBe(true);
    expect(await User.countDocuments()).toBe(0);
    expect(await Session.countDocuments()).toBe(0);
    const reviews = (await request(app).get(`/api/spots/${spot._id}/reviews`)).body.reviews;
    expect(reviews).toHaveLength(1);
    expect(reviews[0].author).toBe('Deleted user');
  });

  it('deletes everything when asked', async () => {
    const a = await agentFor(1);
    const me = await User.findOne({ usernameLower: 'student_1' });
    const spot = await Spot.create({ name: 'My Spot', category: 'outdoor', createdBy: me._id, location: { type: 'Point', coordinates: [-122.26, 37.87] } });
    await a.post(`/api/spots/${spot._id}/reviews`).send({ rating: 5 });
    await a.post('/api/me/delete').send({ username: 'student_1', password: account(1).password, keepContent: false });
    expect(await Spot.countDocuments()).toBe(0);
    expect(await Review.countDocuments()).toBe(0);
  });
});

describe('privacy and data', () => {
  it('applies visibility settings on the public profile', async () => {
    const a = await agentFor(1);
    await a.patch('/api/me/profile').send({ residence: 'Unit 2', bio: 'hi there' });
    let p = (await request(app).get('/api/users/student_1')).body.profile;
    expect(p).toMatchObject({ name: 'Sam Lee', major: 'Statistics', residence: null, bio: 'hi there' });
    expect(p.tabs).toEqual({ spots: true, reviews: true, saved: false });
    await a.patch('/api/me/settings/privacy').send({ showRealName: false, showMajorYear: false, showResidence: true, showStats: false });
    p = (await request(app).get('/api/users/student_1')).body.profile;
    expect(p).toMatchObject({ name: null, major: null, gradYear: null, residence: 'Unit 2', stats: null });
    expect((await a.get('/api/users/student_1')).body.profile.name).toBe('Sam Lee'); // you always see your own
    await a.patch('/api/me/settings/privacy').send({ profileVisibility: 'only_me' });
    const hidden = await request(app).get('/api/users/student_1');
    expect(hidden.status).toBe(200); // basics only, so the page can still show who it is
    expect(hidden.body.profile).toMatchObject({ isPrivate: true, username: 'student_1' });
    expect(hidden.body.profile.bio).toBeUndefined();
    expect((await request(app).get('/api/users/student_1/saved')).status).toBe(403);
  });

  it('blocks and unblocks people', async () => {
    const a = await agentFor(1);
    const b = await agentFor(2);
    expect((await a.post('/api/me/blocked').send({ username: '@Student_2' })).body.ok).toBe(true);
    expect((await a.post('/api/me/blocked').send({ username: 'student_1' })).status).toBe(400);
    const list = (await a.get('/api/me/blocked')).body.blocked;
    expect(list.map((u) => u.username)).toEqual(['student_2']);
    expect((await b.get('/api/users/student_1')).status).toBe(404); // the blocked person can't see you
    await a.delete(`/api/me/blocked/${list[0].id}`);
    expect((await a.get('/api/me/blocked')).body.blocked).toEqual([]);
    expect((await b.get('/api/users/student_1')).status).toBe(200);
  });

  it('saves spots, records history, clears it and exports everything', async () => {
    const a = await agentFor(1);
    const spot = await Spot.create({ name: 'Glade', category: 'outdoor', location: { type: 'Point', coordinates: [-122.26, 37.87] } });
    await a.put(`/api/me/saved/${spot._id}`);
    await a.put(`/api/me/saved/${spot._id}`); // twice is fine
    expect((await a.get('/api/me/saved')).body.spots.map((s) => s.name)).toEqual(['Glade']);
    await a.post('/api/me/history/search').send({ q: 'quiet' });
    await a.post('/api/me/history/spot').send({ spotId: String(spot._id) });
    const exp = await a.get('/api/me/export');
    expect(exp.headers['content-disposition']).toMatch(/attachment; filename="calspots-data-student_1.json"/);
    expect(exp.body.savedSpots[0].spot).toBe('Glade');
    expect(exp.body.searchHistory[0].q).toBe('quiet');
    expect(exp.body.profile.email).toBe('student1@berkeley.edu');
    expect(JSON.stringify(exp.body)).not.toMatch(/passwordHash|codeHash|tokenHash/);
    await a.post('/api/me/clear').send({ what: 'search' });
    await a.post('/api/me/clear').send({ what: 'recent' });
    const after = await a.get('/api/me/export');
    expect(after.body.searchHistory).toEqual([]);
    expect(after.body.recentlyViewed).toEqual([]);
  });
});

describe('reviews notify spot owners and authors', () => {
  it('sends in-app notifications that follow settings', async () => {
    const owner = await agentFor(1);
    const reviewer = await agentFor(2);
    const me = await User.findOne({ usernameLower: 'student_1' });
    const spot = await Spot.create({ name: 'Owner Spot', category: 'cafe', createdBy: me._id, location: { type: 'Point', coordinates: [-122.26, 37.87] } });
    await reviewer.post(`/api/spots/${spot._id}/reviews`).send({ rating: 5, text: 'Great' });
    let list = (await owner.get('/api/me/notifications')).body.notifications;
    expect(list[0].title).toBe('New review of Owner Spot');
    expect(devInbox().some((m) => m.subject === 'New review of Owner Spot')).toBe(true); // email on by default for this type
    // Owner turns this type off entirely
    await owner.patch('/api/me/settings/notifications').send({ types: { spot_reviewed: { email: false, inApp: false } } });
    const third = await agentFor(3);
    await third.post(`/api/spots/${spot._id}/reviews`).send({ rating: 3 });
    list = (await owner.get('/api/me/notifications')).body.notifications;
    expect(list).toHaveLength(1);
    // Stats count reviews written
    expect((await reviewer.get('/api/me')).body.stats).toMatchObject({ reviewsWritten: 1, averageRatingGiven: 5 });
  });
});

describe('posting a spot', () => {
  const good = { name: 'Moffitt 5th floor', category: 'library', features: ['quiet', 'outlets', 'quiet'], lat: 37.8726, lng: -122.2608, address: 'Moffitt Library, Memorial Way, Berkeley', hours: '8 AM – 2 AM' };
  // Spots need a photo uploaded first (POST /api/uploads?kind=spot).
  const withPhoto = async (a, body) => {
    const up = await a.post('/api/uploads?kind=spot').set('Content-Type', 'image/png').send(PNG).expect(201);
    return { ...body, photos: [up.body.url] };
  };

  it('creates a spot at the given location, owned by the poster', async () => {
    const a = await agentFor(51);
    const res = await a.post('/api/spots').send(await withPhoto(a, good)).expect(201);
    // Old keys from older pages map to the new lists (quiet → Silent); the hours text becomes structured hours.
    expect(res.body.spot).toMatchObject({ name: 'Moffitt 5th floor', category: 'library', features: ['silent', 'outlets'], lat: 37.8726, lng: -122.2608, address: 'Moffitt Library, Memorial Way, Berkeley', source: 'community', hoursText: '8 AM – 2 AM' });
    expect(res.body.spot.hours.mon).toEqual({ mode: 'hours', ranges: [{ open: '08:00', close: '02:00' }] });
    const saved = await Spot.findById(res.body.spot.id);
    expect(String(saved.createdBy)).toBe(String((await User.findOne({ usernameLower: 'student_51' }))._id));
    expect((await request(app).get('/api/spots')).body.spots.some((s) => s.id === res.body.spot.id)).toBe(true);
  });

  it('needs a signed-in student, a name, a kind and a pin in Berkeley', async () => {
    await request(app).post('/api/spots').send(good).expect(401);
    const a = await agentFor(52);
    const g = await withPhoto(a, good);
    let res = await a.post('/api/spots').send({ ...g, name: ' ', category: 'castle' }).expect(400);
    expect(Object.keys(res.body.fields)).toEqual(expect.arrayContaining(['name', 'category']));
    res = await a.post('/api/spots').send({ ...g, lat: 37.7749, lng: -122.4194 }).expect(400); // San Francisco
    expect(res.body.fields.location).toMatch(/outside Berkeley/);
    await a.post('/api/spots').send({ ...g, lat: 'here' }).expect(400);
    await a.post('/api/spots').send({ ...g, createdBy: 'someone' }).expect(400);
  });

  it('refuses the same place twice but allows another spot nearby', async () => {
    const a = await agentFor(53);
    await a.post('/api/spots').send(await withPhoto(a, good)).expect(201);
    const dupe = await a.post('/api/spots').send(await withPhoto(a, { ...good, name: 'moffitt 5TH floor', lat: 37.8727 })).expect(409);
    expect(dupe.body.spotId).toBeTruthy();
    await a.post('/api/spots').send(await withPhoto(a, { ...good, name: 'Moffitt 4th floor' })).expect(201);
  });

  it('looks up an address only inside Berkeley', async () => {
    const a = await agentFor(54);
    expect((await a.get('/api/spots/address?lat=37.7749&lng=-122.4194')).body).toEqual({ address: '', inArea: false });
    await a.get('/api/spots/address?lat=x&lng=1').expect(400);
    await request(app).get('/api/spots/address?lat=37.87&lng=-122.26').expect(401);
  });

  it('formats addresses and survives a failed lookup', async () => {
    expect(formatAddress({ amenity: 'Caffe Strada', house_number: '2300', road: 'College Avenue', city: 'Berkeley' })).toBe('Caffe Strada, 2300 College Avenue, Berkeley');
    expect(formatAddress({ road: 'Bancroft Way', city: 'Berkeley' })).toBe('Bancroft Way, Berkeley');
    const fake = async () => ({ ok: true, json: async () => ({ address: { house_number: '2495', road: 'Bancroft Way', city: 'Berkeley' } }) });
    expect(await reverseGeocode(37.8689, -122.2595, { fetchImpl: fake })).toBe('2495 Bancroft Way, Berkeley');
    expect(await reverseGeocode(37.8601, -122.2601, { fetchImpl: async () => { throw new Error('offline'); } })).toBe('');
  });
});

describe('notification bell', () => {
  it('counts unread, marks one or all read, and keeps other students out', async () => {
    const a = await agentFor(41);
    const b = await agentFor(42);
    const me = await User.findOne({ usernameLower: 'student_41' });
    await notify(me, 'friend_request', { title: 'Sam sent you a friend request', link: '/friends' });
    await notify(me, 'new_message', { title: 'New message from Sam', body: 'Moffitt 4th floor?', link: '/discussion' });
    let res = await a.get('/api/me/notifications');
    expect(res.body.unread).toBe(2);
    expect(res.body.notifications.map((n) => n.type)).toEqual(['new_message', 'friend_request']);
    expect((await a.get('/api/me/notifications/unread')).body.unread).toBe(2);
    const id = res.body.notifications[0].id;
    // Another student can't mark it read
    await b.post(`/api/me/notifications/${id}/read`).expect(200);
    expect((await a.get('/api/me/notifications/unread')).body.unread).toBe(2);
    expect((await a.post(`/api/me/notifications/${id}/read`)).body.unread).toBe(1);
    await a.post('/api/me/notifications/not-an-id/read').expect(404);
    await a.post('/api/me/notifications/read').expect(200);
    expect((await a.get('/api/me/notifications/unread')).body.unread).toBe(0);
  });

  it('respects the new friend and message settings', async () => {
    expect(deliveryFor({}, 'friend_request')).toMatchObject({ email: true, inApp: true });
    expect(deliveryFor({}, 'new_message')).toMatchObject({ email: false, inApp: true });
    expect(deliveryFor({ notifications: { types: { new_message: { inApp: false } } } }, 'new_message').inApp).toBe(false);
  });
});

describe('feedback', () => {
  it('saves feedback and problem reports', async () => {
    const a = await agentFor(1);
    const shot = await a.post('/api/me/images/screenshot').set('Content-Type', 'image/png').send(PNG);
    const res = await a.post('/api/feedback').send({ kind: 'problem', message: 'The map froze when I zoomed out.', page: '/map', screenshotId: shot.body.id });
    expect(res.status).toBe(201);
    expect((await a.post('/api/feedback').send({ kind: 'feedback', message: 'hi' })).body.fields.message).toBeTruthy();
    expect((await request(app).get(`/api/images/${shot.body.id}`)).status).toBe(404); // screenshots aren't public
    expect((await a.get(`/api/images/${shot.body.id}`)).status).toBe(200);
  });
});

describe('email verification', () => {
  it('marks the Berkeley email verified after a code, and only for links sent there', async () => {
    const a = await agentFor(1);
    expect((await a.get('/api/me')).body.user.emailVerified).toBe(false);
    await a.post('/api/me/verify-email/start');
    expect((await a.post('/api/me/verify-email/confirm').send({ code: '999999' })).status).toBe(400);
    expect((await a.post('/api/me/verify-email/confirm').send({ code: lastCode() })).body.user.emailVerified).toBe(true);
  });
  it('does not count a reset link sent to the backup email', async () => {
    const a = await agentFor(2);
    await a.patch('/api/me/account').send({ backupEmail: 'backup2@gmail.com' });
    await request(app).post('/api/auth/forgot-password').send({ email: 'backup2@gmail.com' });
    const token = /token=([A-Za-z0-9_-]+)/.exec(devInbox()[0].text)[1];
    await request(app).post('/api/auth/reset-password').send({ token, password: 'fresh-backup-pass-9' });
    expect((await User.findOne({ usernameLower: 'student_2' })).emailVerifiedAt).toBeNull();
  });
});

describe('concurrent settings saves', () => {
  it('keeps both of two changes sent at the same time', async () => {
    const a = await agentFor(1);
    await Promise.all([
      a.patch('/api/me/settings/appearance').send({ theme: 'berkeley' }),
      a.patch('/api/me/settings/appearance').send({ textSize: 'large' }),
      a.patch('/api/me/settings/accessibility').send({ highContrast: true }),
    ]);
    const s = (await a.get('/api/me')).body.user.settings;
    expect(s.appearance).toMatchObject({ theme: 'berkeley', textSize: 'large' });
    expect(s.accessibility.highContrast).toBe(true);
  });
});

describe('berkeley theme', () => {
  it('saves the berkeley theme', async () => {
    const a = await agentFor(1);
    const res = await a.patch('/api/me/settings/appearance').send({ theme: 'berkeley' });
    expect(res.status).toBe(200);
    expect(res.body.settings.appearance.theme).toBe('berkeley');
    expect((await User.findOne({ usernameLower: 'student_1' })).settings.appearance.theme).toBe('berkeley');
  });
  it('stores the legacy dark theme as berkeley', async () => {
    const a = await agentFor(1);
    const res = await a.patch('/api/me/settings/appearance').send({ theme: 'dark' });
    expect(res.status).toBe(200);
    expect(res.body.settings.appearance.theme).toBe('berkeley');
    expect((await User.findOne({ usernameLower: 'student_1' })).settings.appearance.theme).toBe('berkeley');
    expect((await a.patch('/api/me/settings/appearance').send({ theme: 'sepia' })).status).toBe(400);
  });
  it('reads a stored dark theme back as berkeley', async () => {
    const a = await agentFor(1);
    await User.updateOne({ usernameLower: 'student_1' }, { $set: { 'settings.appearance.theme': 'dark', 'settings.appearance.mapStyle': 'dark' } });
    const s = (await a.get('/api/me')).body.user.settings;
    expect(s.appearance.theme).toBe('berkeley');
    expect(s.appearance.mapStyle).toBe('dark');
  });
  it('treats the removed Match system choice as light', async () => {
    const a = await agentFor(1);
    await User.updateOne({ usernameLower: 'student_1' }, { $set: { 'settings.appearance.theme': 'system' } });
    expect((await a.get('/api/me')).body.user.settings.appearance.theme).toBe('light');
    const res = await a.patch('/api/me/settings/appearance').send({ theme: 'system' });
    expect(res.status).toBe(200);
    expect((await User.findOne({ usernameLower: 'student_1' })).settings.appearance.theme).toBe('light');
  });
  it('keeps dark as a map style', async () => {
    const a = await agentFor(1);
    const res = await a.patch('/api/me/settings/appearance').send({ mapStyle: 'dark' });
    expect(res.body.settings.appearance).toMatchObject({ mapStyle: 'dark', theme: 'light' });
  });
});
