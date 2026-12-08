import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Spot } from '../src/models/Spot.js';
import { Session, LoginEvent, Notification, Review } from '../src/models/Activity.js';
import { Save } from '../src/models/Save.js';
import { PostMedia, SpotEdit, Thread } from '../src/models/Post.js';
import {
  CATEGORIES, FEATURES, CONFLICTS, CATEGORY_LABELS, FEATURE_LABELS, findConflict, toggleFeature, migrateCategory, migrateFeatures,
  validateHours, openState, emptyHours, matchesFilters, weekRows, isNewSpot,
} from '../../shared/taxonomy.js';
import { hoursFromText, openStatus } from '../src/lib/hours.js';
import { migrateTaxonomy, migrateSpotFeatures } from '../src/migrations/2026-12-taxonomy.js';
import { nameSimilarity } from '../src/lib/spotForm.js';
import { SEED_SPOTS } from '../src/seed.js';

let mongo;
let app;

const account = (n) => ({
  email: `tax${n}@berkeley.edu`, username: `tax_${n}`, password: `silent-carrel-${n}0x`,
  firstName: ['Maya', 'Jonah', 'Priya', 'Diego'][(n - 1) % 4], lastName: 'Okafor',
  birthday: '2005-04-02', gradYear: new Date().getUTCFullYear() + 2, major: 'Statistics', acceptTerms: true,
});
async function student(n) {
  const agent = request.agent(app);
  agent.set('User-Agent', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15');
  const res = await agent.post('/api/auth/signup').send(account(n));
  expect(res.status).toBe(201);
  return { agent, user: await User.findOne({ usernameLower: `tax_${n}` }) };
}
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5d5e8c80000000049454e44ae426082', 'hex');
const upload = async (who) => (await who.agent.post('/api/uploads?kind=spot').set('Content-Type', 'image/png').send(PNG).expect(201)).body.url;

const MOFFITT = { lat: 37.8726, lng: -122.2608 };
const week = (day) => Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [d, day]));
const hoursDay = (open, close) => ({ mode: 'hours', ranges: [{ open, close }] });
async function form(who, extra = {}) {
  return {
    name: 'Moffitt Library, 5th floor', category: 'library', features: ['silent', 'outlets', 'wifi'], ...MOFFITT,
    building: 'Moffitt Library', floorOrRoom: '5th floor', description: 'Carrels along the windows.',
    hours: week(hoursDay('08:00', '02:00')), accessNotes: 'Cal ID after 10pm', photos: [await upload(who)], ...extra,
  };
}

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('calspots-taxonomy-test'));
  app = createApp();
});
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await Promise.all([User, Session, LoginEvent, Notification, Review, Save, Spot, PostMedia, SpotEdit, Thread].map((m) => m.deleteMany({})));
  await Promise.all([User.syncIndexes(), Spot.syncIndexes()]);
});

// Berkeley times (PST, UTC-8 in December). 2026-12-08 is a Tuesday.
const at = (iso) => new Date(`${iso}-08:00`);

describe('shared lists', () => {
  it('has exactly the 13 categories and 10 features, with these labels', () => {
    expect(CATEGORIES.map((c) => c.label)).toEqual(['Library', 'Cafe', 'Boba shop', 'Lounge', 'Cafeteria', 'Office space', 'Study room', 'Residence hall', 'Lab', 'Classroom', 'Courtyard', 'Outdoor', 'Other']);
    expect(FEATURES.map((f) => f.label)).toEqual(['Wi-Fi', 'Outlets', 'Food allowed', 'Silent', 'Talking allowed', 'Individual desks', 'Couches', 'Natural light', 'Scenic view', 'Cal ID required']);
    expect(CATEGORY_LABELS.boba).toBe('Boba shop');
    expect(FEATURE_LABELS.talking).toBe('Talking allowed');
    expect(CONFLICTS).toEqual([['silent', 'talking']]);
  });

  it('Silent and Talking allowed turn each other off', () => {
    expect(findConflict(['silent', 'wifi', 'talking'])).toEqual(['silent', 'talking']);
    expect(findConflict(['silent', 'wifi'])).toBeNull();
    expect(toggleFeature(['silent', 'wifi'], 'talking')).toEqual(['wifi', 'talking']);
    expect(toggleFeature(['talking'], 'silent')).toEqual(['silent']);
    expect(toggleFeature(['wifi', 'outlets'], 'wifi')).toEqual(['outlets']);
  });

  it('maps old keys: tea → boba, student_center → lounge, coworking → office; quiet → silent, group → talking, late removed', () => {
    expect(['tea', 'student_center', 'coworking', 'library'].map(migrateCategory)).toEqual(['boba', 'lounge', 'office', 'library']);
    expect(migrateFeatures(['quiet', 'outlets', 'group', 'late', 'quiet'])).toEqual(['silent', 'outlets', 'talking']);
    expect(migrateSpotFeatures(['quiet', 'group', 'wifi'])).toEqual(['silent', 'wifi']); // the conflict rule wins
  });

  it('filters: category chips are alternatives (Cafes include boba), the rest must all hold', () => {
    const boba = { category: 'boba', features: ['talking'] };
    const lib = { category: 'library', features: ['silent', 'outlets'] };
    expect(matchesFilters(boba, ['cafe'])).toBe(true);
    expect(matchesFilters(lib, ['library', 'cafe'])).toBe(true);
    expect(matchesFilters(lib, ['silent', 'outlets'])).toBe(true);
    expect(matchesFilters(lib, ['silent', 'wifi'])).toBe(false);
    expect(matchesFilters(lib, ['quiet'])).toBe(true); // old name
    expect(matchesFilters(lib, ['open_now'], { state: { openNow: true } })).toBe(true);
    expect(matchesFilters(lib, ['near_me'], { miles: 0.3 })).toBe(true);
    expect(matchesFilters(lib, ['near_me'])).toBe(false);
  });
});

describe('hours', () => {
  it('validates structured hours: two ranges at most, no overlaps, past-midnight closes allowed', () => {
    expect(validateHours(null)).toEqual({ ok: true, value: null });
    const ok = validateHours({ mon: { mode: 'hours', ranges: [{ open: '13:00', close: '17:00' }, { open: '08:00', close: '12:00' }] }, sat: { mode: 'hours', ranges: [{ open: '18:00', close: '02:00' }] } });
    expect(ok.ok).toBe(true);
    expect(ok.value.mon.ranges.map((r) => r.open)).toEqual(['08:00', '13:00']); // sorted
    expect(ok.value.tue).toEqual({ mode: 'unknown', ranges: [] }); // missing days: Not sure
    expect(validateHours({ mon: { mode: 'hours', ranges: [{ open: '08:00', close: '14:00' }, { open: '12:00', close: '17:00' }] } }).ok).toBe(false);
    expect(validateHours({ mon: { mode: 'hours', ranges: [{ open: '08:00', close: '10:00' }, { open: '11:00', close: '12:00' }, { open: '13:00', close: '14:00' }] } }).ok).toBe(false);
    expect(validateHours({ mon: { mode: 'hours', ranges: [{ open: '8am', close: '10:00' }] } }).ok).toBe(false);
    expect(validateHours({ mon: { mode: 'hours', ranges: [] } }).ok).toBe(false);
    expect(validateHours({ funday: { mode: 'closed' } }).ok).toBe(false);
  });

  it('reads hours text into structured hours: 24 hours, closed days, split hours, past midnight', () => {
    expect(hoursFromText('Open 24 hours').fri).toEqual({ mode: 'all_day', ranges: [] });
    const weekdays = hoursFromText('Weekdays noon–5pm');
    expect(weekdays.mon).toEqual(hoursDay('12:00', '17:00'));
    expect(weekdays.sun).toEqual({ mode: 'closed', ranges: [] });
    expect(hoursFromText('Mon 8am–noon, Mon 1pm–5pm').mon.ranges).toEqual([{ open: '08:00', close: '12:00' }, { open: '13:00', close: '17:00' }]);
    expect(hoursFromText('Open until 1am').tue).toEqual(hoursDay('07:00', '01:00'));
    expect(hoursFromText('call ahead')).toBeNull();
    for (const s of SEED_SPOTS.filter((x) => x.hours)) expect(hoursFromText(s.hours), s.hours).not.toBeNull();
  });

  it('computes Open now, Closes soon (within 60 min), Open late (past 10pm) and Open 24 hours', () => {
    const h = { ...emptyHours(), tue: hoursDay('08:00', '22:30'), wed: hoursDay('18:00', '02:00'), thu: { mode: 'all_day', ranges: [] }, fri: { mode: 'all_day', ranges: [] }, sat: { mode: 'closed', ranges: [] } };
    expect(openState(h, at('2026-12-08T15:00'))).toMatchObject({ status: 'open', label: 'Open until 10:30pm', openNow: true, closesSoon: false, openLate: true, labels: ['open_late'] });
    expect(openState(h, at('2026-12-08T21:45'))).toMatchObject({ closesSoon: true, labels: ['closes_soon', 'open_late'] });
    expect(openState(h, at('2026-12-08T23:00'))).toMatchObject({ status: 'closed', label: 'Closed · opens tomorrow 6pm' });
    // Wednesday's 6pm–2am still counts at 1am Thursday, and Thursday is 24 hours.
    expect(openState(h, at('2026-12-10T01:00'))).toMatchObject({ status: 'open', label: 'Open 24 hours', open24h: true, labels: ['open_24h'] });
    expect(openState({ ...h, thu: { mode: 'closed', ranges: [] } }, at('2026-12-10T01:30'))).toMatchObject({ status: 'open', label: 'Open until 2am', closesSoon: true, openLate: true });
    expect(openState(h, at('2026-12-12T10:00'))).toMatchObject({ status: 'closed', label: 'Closed today' });
    expect(openState(null, at('2026-12-08T10:00'))).toMatchObject({ status: 'unknown', label: 'Hours not listed', labels: [] });
    expect(openState(emptyHours(), at('2026-12-08T10:00')).label).toBe('Hours not listed');
    expect(weekRows(h, at('2026-12-08T10:00')).find((r) => r.isToday)).toMatchObject({ day: 'tue', text: '8am–10:30pm' });
  });

  it('lib/hours reads structured hours first and the old text as a fallback', () => {
    const tue3pm = at('2026-12-08T15:00');
    expect(openStatus({ hours: week(hoursDay('09:00', '17:00')), hoursText: 'Open 24 hours' }, tue3pm).label).toBe('Open until 5pm');
    expect(openStatus({ hours: null, hoursText: 'Open 24 hours' }, tue3pm)).toMatchObject({ status: 'open', open24h: true });
    expect(openStatus({ hours: null, hoursText: '' }, tue3pm).label).toBe('Hours not listed');
    expect(openStatus('Weekdays noon–5pm', tue3pm).label).toBe('Open until 5pm');
  });

  it('a spot is new for 7 days', () => {
    const now = new Date();
    expect(isNewSpot(new Date(now - 6 * 86400000), now)).toBe(true);
    expect(isNewSpot(new Date(now - 8 * 86400000), now)).toBe(false);
  });
});

describe('migration', () => {
  it('moves old spot and user data to the new keys, and is idempotent', async () => {
    const db = mongoose.connection.db;
    const ids = await db.collection('spots').insertMany([
      { name: 'Sharetea', category: 'tea', features: ['group', 'late'], hours: 'Open until 1am', note: 'Boba.', source: 'student', location: { type: 'Point', coordinates: [-122.2592, 37.8682] } },
      { name: 'MLK Union', category: 'student_center', features: ['quiet', 'group', 'outlets'], hours: '', note: '', source: 'student', location: { type: 'Point', coordinates: [-122.2597, 37.8691] } },
      { name: 'NextSpace', category: 'coworking', features: ['wifi'], hours: 'call ahead', source: 'student', location: { type: 'Point', coordinates: [-122.2689, 37.8703] } },
    ]);
    await db.collection('users').insertOne({ username: 'old_prefs', usernameLower: 'old_prefs', study: { spotTypes: ['tea', 'library', 'coworking'], lookFor: ['quiet', 'late', 'outlets'] }, settings: { map: { defaultFilters: ['quiet', 'late', 'wifi'] } } });

    const first = await migrateTaxonomy(db);
    expect(first.spots).toMatchObject({ categories: 3, features: 2, hours: 3 });
    expect(first.users.users).toBe(1);
    const [tea, mlk, next] = await Promise.all(Object.values(ids.insertedIds).map((id) => db.collection('spots').findOne({ _id: id })));
    expect(tea).toMatchObject({ category: 'boba', features: ['talking'], hoursText: 'Open until 1am', description: 'Boba.', status: 'active' });
    expect(tea.hours.mon).toEqual(hoursDay('07:00', '01:00'));
    expect(tea.note).toBeUndefined();
    expect(mlk).toMatchObject({ category: 'lounge', features: ['silent', 'outlets'], hours: null });
    expect(next).toMatchObject({ category: 'office', hours: null, hoursText: 'call ahead' }); // unreadable: "Hours not listed"
    const u = await db.collection('users').findOne({ username: 'old_prefs' });
    expect(u.study).toEqual({ spotTypes: ['boba', 'library', 'office'], lookFor: ['silent', 'outlets'] });
    expect(u.settings.map.defaultFilters).toEqual(['silent', 'open_late', 'wifi']);

    const second = await migrateTaxonomy(db);
    expect(second).toEqual({ spots: { categories: 0, features: 0, hours: 0, descriptions: 0, statuses: 0 }, users: { users: 0 } });
    // The model reads migrated spots normally.
    expect((await Spot.findById(tea._id)).toPublic()).toMatchObject({ category: 'boba', note: 'Boba.', description: 'Boba.' });
  });
});

describe('duplicate check', () => {
  it('scores similar names', () => {
    expect(nameSimilarity('Moffitt Library', 'moffitt library!')).toBe(1);
    expect(nameSimilarity('Moffitt', 'Moffitt Library, 4th floor')).toBeGreaterThanOrEqual(0.75);
    expect(nameSimilarity('Caffe Strada', 'Caffè Strada')).toBe(1);
    expect(nameSimilarity('Caffe Strada', 'Doe Library')).toBeLessThan(0.4);
  });

  it('GET /nearby: anything within 30 m, or a very similar name within 300 m', async () => {
    const maya = await student(1);
    const mk = (name, lat, lng) => Spot.create({ name, category: 'library', location: { type: 'Point', coordinates: [lng, lat] }, source: 'student' });
    await mk('Moffitt Library, 4th floor', 37.8728, -122.2607); // ~25 m away
    await mk('Free Speech Movement Cafe', 37.8735, -122.2615); // ~110 m, different name
    await mk('Doe Library North Reading Room', 37.87244, -122.2595); // ~115 m
    const hidden = await mk('Moffitt Library 3rd floor', 37.8727, -122.2606);
    hidden.status = 'hidden';
    await hidden.save();
    const res = await maya.agent.get(`/api/spots/nearby?lat=${MOFFITT.lat}&lng=${MOFFITT.lng}&name=${encodeURIComponent('Moffitt Library')}`).expect(200);
    expect(res.body.matches.map((m) => m.spot.name)).toEqual(['Moffitt Library, 4th floor']);
    expect(res.body.matches[0].distanceM).toBeLessThanOrEqual(30);
    const byName = await maya.agent.get(`/api/spots/nearby?lat=${MOFFITT.lat}&lng=${MOFFITT.lng}&name=${encodeURIComponent('Doe Library, North Reading Room')}`).expect(200);
    expect(byName.body.matches.map((m) => m.spot.name)).toEqual(['Doe Library North Reading Room', 'Moffitt Library, 4th floor']);
    expect(byName.body.matches[0].nameSimilarity).toBeGreaterThanOrEqual(0.75);
    await maya.agent.get('/api/spots/nearby?lat=x').expect(400);
    await request(app).get(`/api/spots/nearby?lat=${MOFFITT.lat}&lng=${MOFFITT.lng}`).expect(401);
  });
});

describe('POST /api/spots', () => {
  it('creates a spot with photos, hours, a first review and its Discussion post', async () => {
    const maya = await student(1);
    const body = await form(maya, { review: { rating: 5, text: 'Outlets at every carrel.' } });
    const res = await maya.agent.post('/api/spots').send(body).expect(201);
    expect(res.body.spot).toMatchObject({
      name: 'Moffitt Library, 5th floor', category: 'library', features: ['silent', 'outlets', 'wifi'], building: 'Moffitt Library', floorOrRoom: '5th floor',
      description: 'Carrels along the windows.', accessNotes: 'Cal ID after 10pm', status: 'active', isNew: true,
    });
    expect(res.body.spot.photos).toHaveLength(1);
    expect(res.body.spot.photos[0]).toMatchObject({ url: body.photos[0], isCover: true });
    expect(res.body.spot.hours.sat).toEqual(hoursDay('08:00', '02:00'));
    expect(res.body.spot.hoursCheckedAt).toBeTruthy();
    expect(res.body.postId).toBeTruthy();
    expect(await Thread.exists({ type: 'new_spot', spot: res.body.spot.id })).toBeTruthy();
    expect(await Review.findOne({ spot: res.body.spot.id })).toMatchObject({ rating: 5, text: 'Outlets at every carrel.' });
  });

  it('needs at least one uploaded photo, a category (with words for Other) and valid features', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const base = await form(maya);
    let res = await maya.agent.post('/api/spots').send({ ...base, photos: [] }).expect(400);
    expect(res.body.fields.photos).toMatch(/at least one photo/);
    res = await maya.agent.post('/api/spots').send({ ...base, category: undefined }).expect(400);
    expect(res.body.fields.category).toBeTruthy();
    res = await maya.agent.post('/api/spots').send({ ...base, category: 'other' }).expect(400);
    expect(res.body.fields.categoryOther).toMatch(/what kind of place/i);
    res = await maya.agent.post('/api/spots').send({ ...base, features: ['silent', 'talking'] }).expect(400);
    expect(res.body.fields.features).toMatch(/not both/);
    res = await maya.agent.post('/api/spots').send({ ...base, features: ['hammocks'] }).expect(400);
    expect(res.body.fields.features).toBeTruthy();
    res = await maya.agent.post('/api/spots').send({ ...base, hours: { mon: { mode: 'hours', ranges: [] } } }).expect(400);
    expect(res.body.fields.hours).toMatch(/Monday/);
    res = await maya.agent.post('/api/spots').send({ ...base, accessNotes: 'x'.repeat(201) }).expect(400);
    expect(res.body.fields.accessNotes).toBeTruthy();
    // Someone else's upload, or a URL that isn't an upload.
    await maya.agent.post('/api/spots').send({ ...base, photos: [await upload(jonah)] }).expect(400);
    await maya.agent.post('/api/spots').send({ ...base, photos: ['https://example.org/x.jpg'] }).expect(400);
    const other = await maya.agent.post('/api/spots').send({ ...base, category: 'other', categoryOther: 'Bookstore', features: [] }).expect(201);
    expect(other.body.spot).toMatchObject({ category: 'other', categoryOther: 'Bookstore' });
  });

  it('allows 5 spots a day per student', async () => {
    const maya = await student(1);
    for (let i = 0; i < 5; i += 1) await maya.agent.post('/api/spots').send(await form(maya, { name: `Spot number ${i}`, lat: 37.87 + i * 0.002 })).expect(201);
    const res = await maya.agent.post('/api/spots').send(await form(maya, { name: 'One too many', lat: 37.882 })).expect(429);
    expect(res.body.error).toMatch(/5 spots a day/);
  });
});

describe('PATCH and DELETE /api/spots/:id', () => {
  it('lets the poster change everything except the location', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const { body } = await maya.agent.post('/api/spots').send(await form(maya)).expect(201);
    const id = body.spot.id;
    const second = await upload(maya);
    const res = await maya.agent.patch(`/api/spots/${id}`).send({
      name: 'Moffitt 5', category: 'study_room', features: ['talking', 'wifi'], hours: null, description: 'Group tables.',
      photos: [body.spot.photos[0].url, { url: second, isCover: true }],
    }).expect(200);
    expect(res.body.spot).toMatchObject({ name: 'Moffitt 5', category: 'study_room', features: ['talking', 'wifi'], hours: null, description: 'Group tables.' });
    expect(res.body.spot.photos.map((p) => [p.url, p.isCover])).toEqual([[second, true], [body.spot.photos[0].url, false]]); // cover first
    const moved = await maya.agent.patch(`/api/spots/${id}`).send({ lat: 37.87, lng: -122.26 }).expect(400);
    expect(moved.body.error).toMatch(/location can’t be changed/);
    await maya.agent.patch(`/api/spots/${id}`).send({ address: 'Somewhere else' }).expect(400);
    await maya.agent.patch(`/api/spots/${id}`).send({ features: ['silent', 'talking'] }).expect(400);
    await maya.agent.patch(`/api/spots/${id}`).send({ photos: [] }).expect(400);
    await jonah.agent.patch(`/api/spots/${id}`).send({ name: 'Mine now' }).expect(403);
    const spot = await Spot.findById(id);
    expect(spot.location.coordinates).toEqual([MOFFITT.lng, MOFFITT.lat]);
  });

  it('deletes a spot nobody else reviewed; hides one that others reviewed', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const a = (await maya.agent.post('/api/spots').send(await form(maya, { review: { rating: 4 } })).expect(201)).body.spot.id;
    await jonah.agent.delete(`/api/spots/${a}`).expect(403);
    expect((await maya.agent.delete(`/api/spots/${a}`).expect(200)).body).toMatchObject({ deleted: true });
    expect(await Spot.exists({ _id: a })).toBeNull();
    expect(await Review.countDocuments({ spot: a })).toBe(0);

    const b = (await maya.agent.post('/api/spots').send(await form(maya, { name: 'Kresge corner', lat: 37.874, lng: -122.2582 })).expect(201)).body.spot.id;
    await jonah.agent.post(`/api/spots/${b}/reviews`).send({ rating: 5, text: 'Great' }).expect(201);
    expect((await maya.agent.delete(`/api/spots/${b}`).expect(200)).body).toMatchObject({ hidden: true });
    expect((await Spot.findById(b)).status).toBe('hidden');
    expect(await Review.countDocuments({ spot: b })).toBe(1); // Jonah's review stays
    expect((await request(app).get('/api/spots')).body.spots.some((s) => s.id === b)).toBe(false);
    await jonah.agent.get(`/api/spots/${b}`).expect(404);
    await maya.agent.get(`/api/spots/${b}`).expect(200); // the poster still sees it
  });
});

describe('POST /api/spots/:id/edits', () => {
  it('applies hours and features now, records the edit and tells the poster', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const id = (await maya.agent.post('/api/spots').send(await form(maya, { hours: null })).expect(201)).body.spot.id;

    const res = await jonah.agent.post(`/api/spots/${id}/edits`).send({ field: 'hours', value: { hours: week(hoursDay('07:30', '23:00')), accessNotes: 'Swipe in after 6pm' } }).expect(201);
    expect(res.body.edit).toMatchObject({ field: 'hours', status: 'applied' });
    expect(res.body.spot.hours.wed).toEqual(hoursDay('07:30', '23:00'));
    expect(res.body.spot.accessNotes).toBe('Swipe in after 6pm');
    const notes = (await maya.agent.get('/api/me/notifications')).body.notifications;
    expect(notes.map((n) => n.title)).toContain('Jonah updated the hours of Moffitt Library, 5th floor');

    const details = (await maya.agent.get(`/api/spots/${id}`)).body.spot;
    expect(details.updated).toMatchObject({ field: 'hours', by: { username: 'tax_2' } });
    expect(details.open.status).toMatch(/open|closed/);
    expect(details.isMine).toBe(true);

    await jonah.agent.post(`/api/spots/${id}/edits`).send({ field: 'features', value: ['silent', 'talking'] }).expect(400);
    const f = await jonah.agent.post(`/api/spots/${id}/edits`).send({ field: 'features', value: ['talking', 'couches', 'group'] }).expect(201);
    expect(f.body.spot.features).toEqual(['talking', 'couches']);
    expect(await SpotEdit.countDocuments({ spot: id, status: 'applied' })).toBe(2);
  });

  it('appends photos; closed and location become pending suggestions', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const id = (await maya.agent.post('/api/spots').send(await form(maya)).expect(201)).body.spot.id;
    const p = await upload(jonah);
    const res = await jonah.agent.post(`/api/spots/${id}/edits`).send({ field: 'photos', value: [p] }).expect(201);
    expect(res.body.spot.photos.map((x) => x.url)).toEqual([expect.any(String), p]);
    expect(res.body.spot.photos[0].isCover).toBe(true);

    const closed = await jonah.agent.post(`/api/spots/${id}/edits`).send({ field: 'closed', value: { note: 'Closed for renovation' } }).expect(201);
    expect(closed.body.edit.status).toBe('pending');
    const loc = await jonah.agent.post(`/api/spots/${id}/edits`).send({ field: 'location', value: { lat: 37.8729, lng: -122.2609 } }).expect(201);
    expect(loc.body.edit.status).toBe('pending');
    expect((await Spot.findById(id)).location.coordinates).toEqual([MOFFITT.lng, MOFFITT.lat]); // not moved yet
    await jonah.agent.post(`/api/spots/${id}/edits`).send({ field: 'location', value: { lat: 37.77, lng: -122.42 } }).expect(400);
    await jonah.agent.post(`/api/spots/${id}/edits`).send({ field: 'name', value: 'x' }).expect(400);
    await request(app).post(`/api/spots/${id}/edits`).send({ field: 'closed', value: true }).expect(401);
  });
});
