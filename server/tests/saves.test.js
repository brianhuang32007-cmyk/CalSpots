import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Spot } from '../src/models/Spot.js';
import { Review } from '../src/models/Activity.js';
import { Table, TableMember } from '../src/models/Table.js';
import { Thread, Comment } from '../src/models/Post.js';
import { Save } from '../src/models/Save.js';
import { Collection } from '../src/models/Collection.js';
import { ensureGeneralTable } from '../src/lib/migrations.js';
import { blockUser } from '../src/lib/friends.js';
import { friendsSavedMap, isSavedMap, savesForList, deleteSavesOf, recount, spotSaveRows } from '../src/lib/saves.js';
import { migrateSaves, LEGACY_SAVED_SPOTS, LEGACY_SAVED_THREADS } from '../src/migrations/2026-12-saves.js';

let mongo;
let app;
let n = 0;

const NAMES = [['Maya', 'Okafor'], ['Jonah', 'Park'], ['Priya', 'Raman'], ['Diego', 'Alvarez'], ['Wen', 'Li'], ['Sofia', 'Marchetti']];

async function student() {
  n += 1;
  const username = `saver_${n}`;
  const agent = request.agent(app);
  const [firstName, lastName] = NAMES[n % NAMES.length];
  const res = await agent.post('/api/auth/signup').send({
    email: `saver${n}@berkeley.edu`, username, password: `quiet-carrel-${n}0x`, firstName, lastName,
    birthday: '2005-04-02', gradYear: new Date().getUTCFullYear() + 2, major: 'Statistics', acceptTerms: true,
  });
  expect(res.status).toBe(201);
  return { agent, user: await User.findOne({ usernameLower: username }), username, firstName, password: `quiet-carrel-${n}0x` };
}

async function befriend(a, b) {
  const sent = await a.agent.post('/api/friends/requests').send({ username: b.username });
  expect(sent.status).toBe(201);
  expect((await b.agent.post(`/api/friends/requests/${sent.body.requestId}/accept`)).status).toBe(200);
}
const setPrivacy = (s, privacy) => User.updateOne({ _id: s.user._id }, { $set: Object.fromEntries(Object.entries(privacy).map(([k, v]) => [`settings.privacy.${k}`, v])) });

const ALL_DAY = Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [d, { mode: 'all_day', ranges: [] }]));
const CLOSED = Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [d, { mode: 'closed', ranges: [] }]));

const makeSpot = (name, extra = {}) => Spot.create({
  name, category: 'library', features: [], location: { type: 'Point', coordinates: [-122.2595, 37.8728] },
  photos: [{ url: `https://example.org/${encodeURIComponent(name)}.jpg`, width: 800, height: 600 }], ...extra,
});

const save = (who, targetType, targetId, extra = {}) => who.agent.post('/api/saves').send({ targetType, targetId: String(targetId), ...extra });
const unsave = (who, targetType, targetId) => who.agent.delete(`/api/saves/${targetType}/${targetId}`);
const list = (who, q = '') => who.agent.get(`/api/saves${q ? `?${q}` : ''}`);
const newPost = (who, extra = {}) => who.agent.post('/api/posts').send({ title: 'Where is quiet after 10pm?', body: 'Moffitt 4 is packed.', label: 'late_night', ...extra });
const newComment = (who, postId, extra = {}) => who.agent.post(`/api/posts/${postId}/comments`).send({ text: 'Try Kresge, the second floor.', ...extra });
const newCollection = async (who, body) => {
  const res = await who.agent.post('/api/collections').send(body);
  expect(res.status).toBe(201);
  return res.body.collection;
};

async function makeTable(owner, handle, extra = {}) {
  const t = await Table.create({ handle, displayName: handle, owner: owner.user._id, memberCount: 1, ...extra });
  await TableMember.create({ table: t._id, user: owner.user._id, role: 'owner', status: 'active' });
  return t;
}

// Spots used in most tests (Doe in the middle of campus; Strada a few blocks south; Kresge north).
let doe;
let strada;
let kresge;
const CAMPUS = 'lat=37.8722&lng=-122.2591';

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('calspots-saves-test'));
  app = createApp();
});
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await mongoose.connection.dropDatabase();
  await Promise.all([User, Save, Collection, Table, TableMember, Thread].map((m) => m.syncIndexes()));
  await ensureGeneralTable();
  doe = await makeSpot('Doe Library North Reading Room', { features: ['silent', 'wifi'], hours: ALL_DAY, building: 'Doe Library' });
  strada = await makeSpot('Caffe Strada', { category: 'cafe', features: ['talking', 'food', 'outlets'], hours: CLOSED, location: { type: 'Point', coordinates: [-122.2547, 37.8690] } });
  kresge = await makeSpot('Kresge Engineering Library', { features: ['silent', 'outlets'], location: { type: 'Point', coordinates: [-122.2577, 37.8747] } });
});

// ------------------------------------------------------------------ save / unsave

describe('saving and unsaving', () => {
  it('saves a spot (201), saving again is a no-op (200), and keeps Spot.saveCount', async () => {
    const maya = await student();
    const first = await save(maya, 'spot', doe._id);
    expect(first.status).toBe(201);
    expect(first.body.save).toMatchObject({ targetType: 'spot', targetId: String(doe._id), note: '', collectionIds: [] });
    expect(first.body.save.savedAt).toBeTruthy();
    const again = await save(maya, 'spot', doe._id);
    expect(again.status).toBe(200);
    expect(again.body.save.savedAt).toBe(first.body.save.savedAt);
    expect(await Save.countDocuments()).toBe(1);
    expect((await Spot.findById(doe._id)).saveCount).toBe(1);

    const jonah = await student();
    await save(jonah, 'spot', doe._id);
    expect((await Spot.findById(doe._id)).saveCount).toBe(2);

    const gone = await unsave(maya, 'spot', doe._id);
    expect(gone.body).toMatchObject({ removed: true, collectionsRemovedFrom: 0, collectionIds: [], note: '' });
    expect((await unsave(maya, 'spot', doe._id)).body.removed).toBe(false);
    expect((await Spot.findById(doe._id)).saveCount).toBe(1);
  });

  it('saves and unsaves posts and comments; notes and collections are for spots only', async () => {
    const [maya, jonah] = [await student(), await student()];
    const post = (await newPost(maya)).body.post;
    const c = (await newComment(jonah, post.id)).body.comment;
    expect((await save(jonah, 'post', post.id)).status).toBe(201);
    expect((await save(maya, 'comment', c.id)).status).toBe(201);
    expect((await save(maya, 'comment', c.id)).status).toBe(200);
    const noted = await save(maya, 'post', post.id, { note: 'read later' });
    expect(noted.status).toBe(400);
    expect(noted.body.code).toBe('spots_only');
    expect((await unsave(jonah, 'post', post.id)).body.removed).toBe(true);
    expect((await unsave(maya, 'comment', c.id)).body.removed).toBe(true);
    expect(await Save.countDocuments()).toBe(0);
  });

  it('rejects bad input and things the user can’t see', async () => {
    const maya = await student();
    expect((await save(maya, 'table', doe._id)).status).toBe(400);
    expect((await save(maya, 'spot', 'nope')).status).toBe(404);
    expect((await save(maya, 'spot', new mongoose.Types.ObjectId())).status).toBe(404);
    expect((await save(maya, 'post', new mongoose.Types.ObjectId())).status).toBe(404);
    expect((await save(maya, 'comment', new mongoose.Types.ObjectId())).status).toBe(404);
    await Spot.updateOne({ _id: kresge._id }, { $set: { status: 'hidden' } });
    expect((await save(maya, 'spot', kresge._id)).status).toBe(404);
    expect((await request(app).post('/api/saves').send({ targetType: 'spot', targetId: String(doe._id) })).status).toBe(401);
    expect((await request(app).get('/api/saves')).status).toBe(401);
  });

  it('notes: up to 200 characters, trimmed, editable with PATCH', async () => {
    const maya = await student();
    const tooLong = await save(maya, 'spot', doe._id, { note: 'x'.repeat(201) });
    expect(tooLong.status).toBe(400);
    expect(tooLong.body.fields.note).toBeTruthy();
    expect(await Save.countDocuments()).toBe(0);
    const ok = await save(maya, 'spot', doe._id, { note: `  ${'y'.repeat(200)}  ` });
    expect(ok.status).toBe(201);
    expect(ok.body.save.note).toBe('y'.repeat(200));
    const patched = await maya.agent.patch(`/api/saves/spot/${doe._id}`).send({ note: 'Window seats by the north wall' });
    expect(patched.status).toBe(200);
    expect(patched.body.save.note).toBe('Window seats by the north wall');
    expect((await maya.agent.patch(`/api/saves/spot/${doe._id}`).send({ note: 'z'.repeat(201) })).status).toBe(400);
    expect((await maya.agent.patch(`/api/saves/spot/${kresge._id}`).send({ note: 'hi' })).status).toBe(404);
    // Saving again with a note replaces it; without one keeps it.
    await save(maya, 'spot', doe._id);
    expect((await Save.findOne({ target: doe._id })).note).toBe('Window seats by the north wall');
  });

  it('undo: unsave returns the collections and note, and saving with them restores both sides', async () => {
    const maya = await student();
    const late = await newCollection(maya, { name: 'Late nights' });
    const finals = await newCollection(maya, { name: 'Finals week' });
    await save(maya, 'spot', doe._id, { note: 'Bring a sweater', collectionIds: [late.id, finals.id] });
    const gone = await unsave(maya, 'spot', doe._id);
    expect(gone.body.removed).toBe(true);
    expect(gone.body.collectionsRemovedFrom).toBe(2);
    expect(gone.body.note).toBe('Bring a sweater');
    expect(gone.body.collectionIds.sort()).toEqual([late.id, finals.id].sort());
    expect((await Collection.findById(late.id)).spots).toHaveLength(0);
    expect((await Collection.findById(late.id)).spotCount).toBe(0);

    const back = await save(maya, 'spot', doe._id, { note: gone.body.note, collectionIds: gone.body.collectionIds });
    expect(back.status).toBe(201);
    expect(back.body.save.note).toBe('Bring a sweater');
    expect(back.body.save.collectionIds.sort()).toEqual([late.id, finals.id].sort());
    for (const id of [late.id, finals.id]) {
      const col = await Collection.findById(id);
      expect(col.spots.map(String)).toEqual([String(doe._id)]);
      expect(col.spotCount).toBe(1);
    }
  });

  it('status and counts', async () => {
    const maya = await student();
    const post = (await newPost(maya)).body.post;
    const c = (await newComment(maya, post.id)).body.comment;
    const col = await newCollection(maya, { name: 'Quiet' });
    await save(maya, 'spot', doe._id, { note: 'Silent floor', collectionIds: [col.id] });
    await save(maya, 'spot', strada._id);
    await save(maya, 'post', post.id);
    await save(maya, 'comment', c.id);
    const status = await maya.agent.get(`/api/saves/status?type=spot&ids=${doe._id},${strada._id},${kresge._id},junk`);
    expect(status.status).toBe(200);
    expect(status.body.saved).toEqual({
      [String(doe._id)]: { note: 'Silent floor', collectionIds: [col.id] },
      [String(strada._id)]: { note: '', collectionIds: [] },
    });
    const many = Array.from({ length: 101 }, () => String(new mongoose.Types.ObjectId())).join(',');
    expect((await maya.agent.get(`/api/saves/status?type=spot&ids=${many}`)).status).toBe(400);
    expect((await maya.agent.get('/api/saves/status?type=nope&ids=')).status).toBe(400);
    expect((await maya.agent.get('/api/saves/counts')).body).toEqual({ spots: 2, posts: 1, comments: 1 });
  });
});

// ------------------------------------------------------------------ lists

describe('GET /api/saves', () => {
  it('spots: SavedItems with spot cards, filters, search and every sort', async () => {
    const maya = await student();
    await Review.create({ spot: strada._id, user: maya.user._id, rating: 5 });
    await save(maya, 'spot', kresge._id, { note: 'Outlets by the stairs' });
    await save(maya, 'spot', strada._id);
    await save(maya, 'spot', doe._id);

    const all = await list(maya, `type=spot&${CAMPUS}`);
    expect(all.status).toBe(200);
    expect(all.body.items.map((i) => i.spot.name)).toEqual(['Doe Library North Reading Room', 'Caffe Strada', 'Kresge Engineering Library']);
    const item = all.body.items[2];
    expect(item).toMatchObject({ kind: 'spot', id: String(kresge._id), note: 'Outlets by the stairs', collectionIds: [], available: true, placeholder: null });
    expect(item.spot).toMatchObject({ id: String(kresge._id), category: 'library', isSaved: true, saved: true, saveCount: 1, features: ['silent', 'outlets'] });
    expect(item.spot.photo.url).toContain('example.org');
    expect(typeof item.spot.distanceMi).toBe('number');
    expect(item.spot.lat).toBeCloseTo(37.8747);
    expect(all.body.items[1].spot).toMatchObject({ avgRating: 5, ratingCount: 1 });
    expect(all.body.nextCursor).toBeNull();

    const names = async (q) => (await list(maya, q)).body.items.map((i) => i.spot.name);
    expect(await names('category=cafe')).toEqual(['Caffe Strada']);
    expect(await names('features=silent,outlets')).toEqual(['Kresge Engineering Library']);
    expect(await names('open=now')).toEqual(['Doe Library North Reading Room']);
    expect(await names('open=late')).toEqual(['Doe Library North Reading Room']);
    expect(await names('q=kresge')).toEqual(['Kresge Engineering Library']);
    expect(await names('q=doe%20library')).toEqual(['Doe Library North Reading Room']);
    expect(await names(`maxMi=0.1&${CAMPUS}`)).toEqual(['Doe Library North Reading Room']);
    expect(await names('sort=name')).toEqual(['Caffe Strada', 'Doe Library North Reading Room', 'Kresge Engineering Library']);
    expect(await names(`sort=closest&${CAMPUS}`)).toEqual(['Doe Library North Reading Room', 'Kresge Engineering Library', 'Caffe Strada']);
    expect((await names('sort=rating'))[0]).toBe('Caffe Strada');
    expect((await names('sort=open_first'))[0]).toBe('Doe Library North Reading Room');
    expect((await list(maya, 'sort=top')).status).toBe(400);
    expect((await list(maya, 'category=castle')).status).toBe(400);
    expect((await list(maya, 'type=everything')).status).toBe(400);

    // Paging with a cursor.
    const p1 = await list(maya, 'limit=2');
    expect(p1.body.items).toHaveLength(2);
    const p2 = await list(maya, `limit=2&cursor=${p1.body.nextCursor}`);
    expect(p2.body.items.map((i) => i.id)).toEqual([String(kresge._id)]);
    expect(p2.body.nextCursor).toBeNull();
    expect((await list(maya, 'cursor=garbage')).status).toBe(400);
  });

  it('posts and comments: kinds, search, Table filter and sorts; content from the Discussion serializers', async () => {
    const [maya, jonah] = [await student(), await student()];
    const econ = await makeTable(maya, 'Econ101A', { labels: [{ key: 'notes', name: 'Notes' }] });
    const a = (await newPost(maya, { title: 'Moffitt after midnight', body: 'Is the 4th floor open?' })).body.post;
    const b = (await newPost(maya, { tables: ['econ101a'], label: 'notes', title: 'Midterm notes swap', body: 'Chapter 3 to 5' })).body.post;
    const c = (await newComment(maya, a.id, { text: 'Kresge stays open until 2am' })).body.comment;
    await Thread.updateOne({ _id: b.id }, { $set: { score: 7 } });
    await save(jonah, 'post', b.id);
    await save(jonah, 'post', a.id);
    await save(jonah, 'comment', c.id);

    const all = await list(jonah, 'type=posts_all');
    expect(all.status).toBe(200);
    expect(all.body.items.map((i) => [i.kind, i.id])).toEqual([['comment', c.id], ['post', a.id], ['post', b.id]]);
    expect(all.body.items[1]).toMatchObject({ kind: 'post', available: true, placeholder: null, note: '', collectionIds: [] });
    expect(all.body.items[1].post).toMatchObject({ kind: 'post', id: a.id, title: 'Moffitt after midnight', isSaved: true, saved: true });
    expect(all.body.items[0].comment).toMatchObject({ id: c.id, text: 'Kresge stays open until 2am', isSaved: true, post: { id: a.id, title: 'Moffitt after midnight' } });
    expect(all.body.items[0].comment.url).toContain(`/comment/${c.id}`);

    const ids = async (q) => (await list(jonah, q)).body.items.map((i) => i.id);
    expect(await ids('type=post')).toEqual([a.id, b.id]);
    expect(await ids('type=comment')).toEqual([c.id]);
    expect(await ids('type=posts_all&q=midterm')).toEqual([b.id]);
    expect(await ids('type=posts_all&q=kresge')).toEqual([c.id]);
    expect(await ids('type=posts_all&table=econ101a')).toEqual([b.id]);
    expect(await ids(`type=posts_all&table=${econ._id}`)).toEqual([b.id]);
    expect(await ids('type=posts_all&table=general')).toEqual([c.id, a.id]);
    expect((await ids('type=post&sort=top'))[0]).toBe(b.id);
    expect(await ids('type=post&sort=newest')).toEqual([b.id, a.id]);
    expect((await list(jonah, 'type=post&sort=closest')).status).toBe(400);
  });

  it('placeholders: spot unavailable, post deleted / removed / no access, comment deleted / removed; never any content', async () => {
    const [maya, jonah] = [await student(), await student()];
    const secret = await makeTable(maya, 'Secret_Room', { type: 'private' });
    await TableMember.create({ table: secret._id, user: jonah.user._id, role: 'member', status: 'active' });
    const open = (await newPost(maya, { title: 'Open post stays' })).body.post;
    const toDelete = (await newPost(maya, { title: 'Delete me soon' })).body.post;
    const toRemove = (await newPost(maya, { title: 'Breaks the rules' })).body.post;
    const priv = (await newPost(maya, { tables: ['secret_room'], title: 'Members only plan', body: 'Meet at 7' })).body.post;
    const c1 = (await newComment(maya, open.id, { text: 'This comment gets deleted' })).body.comment;
    const c2 = (await newComment(maya, open.id, { text: 'This one gets removed' })).body.comment;
    for (const [t, id] of [['post', open.id], ['post', toDelete.id], ['post', toRemove.id], ['post', priv.id], ['comment', c1.id], ['comment', c2.id], ['spot', strada._id], ['spot', kresge._id]]) {
      expect((await save(jonah, t, id)).status).toBe(201);
    }
    await Thread.deleteOne({ _id: toDelete.id });
    await Thread.updateOne({ _id: toRemove.id }, { $set: { status: 'removed' } });
    await TableMember.deleteOne({ table: secret._id, user: jonah.user._id });
    await Comment.updateOne({ _id: c1.id }, { $set: { status: 'deleted', text: '' } });
    await Comment.updateOne({ _id: c2.id }, { $set: { status: 'removed' } });
    await Spot.deleteOne({ _id: strada._id });
    await Spot.updateOne({ _id: kresge._id }, { $set: { status: 'hidden' } });

    const posts = (await list(jonah, 'type=posts_all')).body.items;
    const byId = new Map(posts.map((i) => [i.id, i]));
    expect(byId.get(open.id)).toMatchObject({ available: true, placeholder: null });
    expect(byId.get(toDelete.id)).toEqual({ kind: 'post', id: toDelete.id, savedAt: expect.any(String), note: '', collectionIds: [], available: false, placeholder: 'deleted' });
    expect(byId.get(toRemove.id)).toMatchObject({ available: false, placeholder: 'removed' });
    expect(byId.get(priv.id)).toMatchObject({ available: false, placeholder: 'no_access' });
    expect(byId.get(c1.id)).toMatchObject({ available: false, placeholder: 'deleted' });
    expect(byId.get(c2.id)).toMatchObject({ available: false, placeholder: 'removed' });
    const json = JSON.stringify(posts);
    for (const text of ['Members only plan', 'Meet at 7', 'Breaks the rules', 'This one gets removed']) expect(json).not.toContain(text);
    for (const i of posts.filter((x) => !x.available)) expect(i).not.toHaveProperty('post');

    const spots = (await list(jonah, 'type=spot')).body.items;
    expect(spots).toHaveLength(2);
    for (const s of spots) expect(s).toMatchObject({ kind: 'spot', available: false, placeholder: 'spot_unavailable' });
    expect(JSON.stringify(spots)).not.toContain('Kresge');
    // Filtered lists leave placeholders out; removing a placeholder works.
    expect((await list(jonah, 'type=posts_all&q=open')).body.items.map((i) => i.id)).toEqual([open.id]);
    expect((await unsave(jonah, 'spot', strada._id)).body.removed).toBe(true);
    expect((await jonah.agent.get('/api/saves/counts')).body).toEqual({ spots: 1, posts: 4, comments: 2 });
  });

  it('anonymous posts and comments stay anonymous in saved lists', async () => {
    const [maya, jonah] = [await student(), await student()];
    const post = (await newPost(maya, { title: 'Anonymous question about Moffitt', anonymous: true })).body.post;
    const c = (await newComment(maya, post.id, { text: 'OP here, never mind' })).body.comment;
    await save(jonah, 'post', post.id);
    await save(jonah, 'comment', c.id);
    const res = await list(jonah, 'type=posts_all');
    expect(res.body.items).toHaveLength(2);
    expect(res.body.items.every((i) => i.available)).toBe(true);
    const json = JSON.stringify(res.body);
    for (const bit of [String(maya.user._id), maya.username, maya.user.lastName]) expect(json).not.toContain(bit);
    expect(res.body.items.find((i) => i.kind === 'post').post.author).toMatchObject({ anonymous: true });
  });
});

// ------------------------------------------------------------------ collections

describe('collections', () => {
  it('create, add (auto-saves), reorder, remove (stays saved), cover, rename, delete (doesn’t unsave)', async () => {
    const maya = await student();
    const created = await maya.agent.post('/api/collections').send({ name: '  Late   night  ', description: 'Open past midnight', spotIds: [String(doe._id)] });
    expect(created.status).toBe(201);
    const col = created.body.collection;
    expect(col).toMatchObject({ name: 'Late night', description: 'Open past midnight', isPublic: false, spotCount: 1, isMine: true, copiedFrom: null, coverSpotId: null, owner: { username: maya.username } });
    expect(col.cover).toMatchObject({ spotId: String(doe._id), name: 'Doe Library North Reading Room' });
    expect(await Save.exists({ user: maya.user._id, target: doe._id })).toBeTruthy();

    const added = await maya.agent.put(`/api/collections/${col.id}/spots`).send({ add: [String(kresge._id), String(strada._id)] });
    expect(added.status).toBe(200);
    expect(added.body.collection.spotCount).toBe(3);
    expect((await Spot.findById(kresge._id)).saveCount).toBe(1);
    expect((await Save.findOne({ target: kresge._id })).collections.map(String)).toEqual([col.id]);
    expect((await maya.agent.put(`/api/collections/${col.id}/spots`).send({ add: [String(new mongoose.Types.ObjectId())] })).status).toBe(404);

    const reordered = await maya.agent.put(`/api/collections/${col.id}/spots`).send({ order: [String(strada._id), String(doe._id)] });
    expect(reordered.status).toBe(200);
    expect((await Collection.findById(col.id)).spots.map(String)).toEqual([String(strada._id), String(doe._id), String(kresge._id)]);
    const detail = await maya.agent.get(`/api/collections/${col.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.items.map((i) => i.spot.name)).toEqual(['Caffe Strada', 'Doe Library North Reading Room', 'Kresge Engineering Library']);
    expect((await maya.agent.get(`/api/collections/${col.id}?sort=name&category=library`)).body.items.map((i) => i.spot.name)).toEqual(['Doe Library North Reading Room', 'Kresge Engineering Library']);
    expect((await list(maya, `type=spot&collection=${col.id}`)).body.items).toHaveLength(3);

    const cover = await maya.agent.patch(`/api/collections/${col.id}`).send({ coverSpotId: String(kresge._id), name: 'Late nights', isPublic: true });
    expect(cover.status).toBe(200);
    expect(cover.body.collection).toMatchObject({ name: 'Late nights', isPublic: true, coverSpotId: String(kresge._id), cover: { spotId: String(kresge._id) } });
    expect((await maya.agent.patch(`/api/collections/${col.id}`).send({ coverSpotId: String(new mongoose.Types.ObjectId()) })).status).toBe(400);
    expect((await maya.agent.patch(`/api/collections/${col.id}`).send({ name: 'x'.repeat(41) })).status).toBe(400);
    expect((await maya.agent.post('/api/collections').send({ name: '' })).status).toBe(400);
    expect((await maya.agent.post('/api/collections').send({ name: 'Ok', description: 'd'.repeat(301) })).status).toBe(400);

    const removed = await maya.agent.put(`/api/collections/${col.id}/spots`).send({ remove: [String(kresge._id)] });
    expect(removed.body.collection).toMatchObject({ spotCount: 2, coverSpotId: null });
    expect(await Save.findOne({ target: kresge._id })).toMatchObject({ collections: [] });

    const list1 = await maya.agent.get('/api/collections');
    expect(list1.body.collections.map((c) => c.id)).toEqual([col.id]);
    const del = await maya.agent.delete(`/api/collections/${col.id}`);
    expect(del.body).toEqual({ deleted: true, spotCount: 2 });
    expect(await Collection.countDocuments()).toBe(0);
    expect(await Save.countDocuments({ user: maya.user._id })).toBe(3);
    expect(await Save.countDocuments({ collections: { $ne: [] } })).toBe(0);
  });

  it('unsaving a spot removes it from every collection; PATCH collectionIds moves it', async () => {
    const maya = await student();
    const a = await newCollection(maya, { name: 'Quiet' });
    const b = await newCollection(maya, { name: 'Close to class' });
    await save(maya, 'spot', doe._id, { collectionIds: [a.id] });
    const moved = await maya.agent.patch(`/api/saves/spot/${doe._id}`).send({ collectionIds: [b.id] });
    expect(moved.body.save.collectionIds).toEqual([b.id]);
    expect((await Collection.findById(a.id)).spots).toHaveLength(0);
    expect((await Collection.findById(b.id)).spots.map(String)).toEqual([String(doe._id)]);
    await maya.agent.put(`/api/collections/${a.id}/spots`).send({ add: [String(doe._id)] });
    await unsave(maya, 'spot', doe._id);
    for (const id of [a.id, b.id]) expect(await Collection.findById(id)).toMatchObject({ spots: [], spotCount: 0 });
  });

  it('privacy: private collections 404 to others; public ones open, copy, and list on the profile', async () => {
    const [maya, jonah, priya] = [await student(), await student(), await student()];
    const priv = await newCollection(maya, { name: 'Secret spots', spotIds: [String(doe._id)] });
    const pub = await newCollection(maya, { name: 'Best cafés', isPublic: true, spotIds: [String(strada._id), String(doe._id)] });
    await maya.agent.patch(`/api/saves/spot/${strada._id}`).send({ note: 'Maya’s private note' });

    for (const req of [
      jonah.agent.get(`/api/collections/${priv.id}`), jonah.agent.patch(`/api/collections/${priv.id}`).send({ name: 'Mine now' }),
      jonah.agent.delete(`/api/collections/${priv.id}`), jonah.agent.put(`/api/collections/${priv.id}/spots`).send({ add: [String(kresge._id)] }),
      jonah.agent.post(`/api/collections/${priv.id}/copy`), jonah.agent.patch(`/api/collections/${pub.id}`).send({ name: 'Mine now' }),
      jonah.agent.put(`/api/collections/${pub.id}/spots`).send({ remove: [String(doe._id)] }), jonah.agent.delete(`/api/collections/${pub.id}`),
    ]) expect((await req).status).toBe(404);
    expect((await jonah.agent.get(`/api/saves?collection=${pub.id}`)).status).toBe(404);
    // Saving into someone else's collection is ignored.
    const sneaky = await save(jonah, 'spot', kresge._id, { collectionIds: [pub.id] });
    expect(sneaky.body.save.collectionIds).toEqual([]);
    expect((await Collection.findById(pub.id)).spots).toHaveLength(2);

    const seen = await jonah.agent.get(`/api/collections/${pub.id}`);
    expect(seen.status).toBe(200);
    expect(seen.body.collection).toMatchObject({ name: 'Best cafés', isMine: false, spotCount: 2, owner: { username: maya.username } });
    expect(seen.body.items.map((i) => i.spot.name)).toEqual(['Caffe Strada', 'Doe Library North Reading Room']);
    expect(seen.body.items.every((i) => i.note === '' && i.collectionIds.length === 0 && i.spot.isSaved === false)).toBe(true);
    expect(JSON.stringify(seen.body)).not.toContain('private note');

    const profile = await jonah.agent.get(`/api/users/${maya.username}/collections`);
    expect(profile.status).toBe(200);
    expect(profile.body.collections.map((c) => c.name)).toEqual(['Best cafés']);
    expect((await maya.agent.get('/api/collections')).body.collections).toHaveLength(2);

    const copy = await jonah.agent.post(`/api/collections/${pub.id}/copy`);
    expect(copy.status).toBe(201);
    expect(copy.body.collection).toMatchObject({ name: 'Best cafés', isPublic: false, isMine: true, copiedFrom: pub.id, spotCount: 2, owner: { username: jonah.username } });
    expect(await Save.countDocuments({ user: jonah.user._id, targetType: 'spot' })).toBe(3);
    expect((await Save.findOne({ user: jonah.user._id, target: strada._id })).note).toBe('');
    expect((await Spot.findById(strada._id)).saveCount).toBe(2);

    // Blocked either way → 404; the owner's saves and notes never show anywhere else.
    await blockUser(maya.user, priya.user);
    expect((await priya.agent.get(`/api/collections/${pub.id}`)).status).toBe(404);
    expect((await priya.agent.get(`/api/users/${maya.username}/collections`)).status).toBe(404);
    expect((await jonah.agent.get(`/api/saves/status?type=spot&ids=${strada._id}`)).body.saved[String(strada._id)].note).toBe('');
    expect((await jonah.agent.get('/api/saves')).body.items.every((i) => !JSON.stringify(i).includes('private note'))).toBe(true);
  });
});

// ------------------------------------------------------------------ batch helpers

describe('batch helpers', () => {
  it('isSavedMap / savesForList answer for one page; friendsSavedMap respects privacy.showSaved and blocks', async () => {
    const [maya, jonah, priya, diego] = [await student(), await student(), await student(), await student()];
    await befriend(maya, jonah);
    await befriend(maya, priya);
    await befriend(maya, diego);
    await setPrivacy(jonah, { showSaved: true });
    await setPrivacy(diego, { showSaved: true });
    // Priya keeps the default (off).
    for (const s of [jonah, priya, diego]) await save(s, 'spot', doe._id);
    await save(jonah, 'spot', kresge._id);
    await save(maya, 'spot', strada._id);

    const map = await isSavedMap(maya.user._id, 'spot', [doe._id, strada._id]);
    expect([...map.keys()]).toEqual([String(strada._id)]);
    const items = await savesForList(maya.user, [{ id: String(doe._id) }, { id: String(strada._id) }], { type: 'spot' });
    expect(items.map((i) => i.isSaved)).toEqual([false, true]);
    expect(items[1].saved).toBe(true);

    const friends = await friendsSavedMap(maya.user, [doe._id, kresge._id, strada._id]);
    expect(friends.get(String(doe._id)).count).toBe(2);
    expect(friends.get(String(doe._id)).names.sort()).toEqual([jonah.firstName, diego.firstName].sort());
    expect(friends.get(String(kresge._id))).toEqual({ names: [jonah.firstName], count: 1 });
    expect(friends.has(String(strada._id))).toBe(false);

    await blockUser(diego.user, maya.user);
    const after = await friendsSavedMap(await User.findById(maya.user._id).lean(), [doe._id]);
    expect(after.get(String(doe._id))).toEqual({ names: [jonah.firstName], count: 1 });
    // The list's spot cards carry friendsSaved for the viewer.
    await save(maya, 'spot', kresge._id);
    const card = (await list(maya, 'type=spot')).body.items.find((i) => i.id === String(kresge._id)).spot;
    expect(card.friendsSaved).toEqual({ names: [jonah.firstName], count: 1 });
    expect((await spotSaveRows({ user: jonah.user._id })).map((r) => String(r.spot)).sort()).toEqual([String(doe._id), String(kresge._id)].sort());
  });

  it('recount repairs saveCount and two-sided membership; deleteSavesOf removes everything of a user', async () => {
    const maya = await student();
    const col = await newCollection(maya, { name: 'Drifty', spotIds: [String(doe._id), String(kresge._id)] });
    await Spot.updateOne({ _id: doe._id }, { $set: { saveCount: 9 } });
    await Save.deleteOne({ user: maya.user._id, target: kresge._id }); // the collection now holds an unsaved spot
    await Save.updateOne({ user: maya.user._id, target: doe._id }, { $set: { collections: [] } });
    const fixed = await recount();
    expect(fixed.spots).toBeGreaterThanOrEqual(2);
    expect((await Spot.findById(doe._id)).saveCount).toBe(1);
    expect((await Spot.findById(kresge._id)).saveCount).toBe(0);
    expect((await Collection.findById(col.id)).spots.map(String)).toEqual([String(doe._id)]);
    expect((await Save.findOne({ target: doe._id })).collections.map(String)).toEqual([col.id]);
    expect(await recount()).toEqual({ spots: 0, collections: 0, saves: 0 });

    expect(await deleteSavesOf(maya.user._id)).toEqual({ saves: 1, collections: 1 });
    expect((await Spot.findById(doe._id)).saveCount).toBe(0);
  });
});

// ------------------------------------------------------------------ migration

describe('migration from SavedSpot / SavedThread', () => {
  it('copies old saves (createdAt, isDemo kept), backfills saveCount, and is idempotent without resurrecting unsaves', async () => {
    const [maya, jonah] = [await student(), await student()];
    const post = (await newPost(maya)).body.post;
    const db = mongoose.connection.db;
    const t1 = new Date('2026-10-01T18:30:00Z');
    const t2 = new Date('2026-11-12T02:15:00Z');
    await db.collection(LEGACY_SAVED_SPOTS).insertMany([
      { user: maya.user._id, spot: doe._id, isDemo: false, createdAt: t1, updatedAt: t1 },
      { user: jonah.user._id, spot: doe._id, isDemo: true, createdAt: t2, updatedAt: t2 },
      { user: maya.user._id, spot: strada._id }, // no timestamps: the ObjectId time is used
    ]);
    await db.collection(LEGACY_SAVED_THREADS).insertMany([{ user: jonah.user._id, thread: new mongoose.Types.ObjectId(post.id), isDemo: false, createdAt: t2, updatedAt: t2 }]);

    const first = await migrateSaves();
    expect(first).toEqual({ spots: 3, posts: 1, saveCounts: 2 });
    const mayaDoe = await Save.findOne({ user: maya.user._id, target: doe._id }).lean();
    expect(mayaDoe).toMatchObject({ targetType: 'spot', note: '', collections: [], isDemo: false });
    expect(mayaDoe.createdAt.toISOString()).toBe(t1.toISOString());
    expect((await Save.findOne({ user: jonah.user._id, target: doe._id })).isDemo).toBe(true);
    expect(await Save.findOne({ user: jonah.user._id, targetType: 'post' })).toMatchObject({ targetType: 'post' });
    expect((await Spot.findById(doe._id)).saveCount).toBe(2);
    expect((await Spot.findById(strada._id)).saveCount).toBe(1);
    expect((await Spot.findById(kresge._id)).saveCount).toBe(0);

    // The new API sees them.
    expect((await list(maya, 'type=spot')).body.items.map((i) => i.id).sort()).toEqual([String(doe._id), String(strada._id)].sort());
    expect((await list(jonah, 'type=post')).body.items[0]).toMatchObject({ id: post.id, available: true });

    expect(await migrateSaves()).toEqual({ spots: 0, posts: 0, saveCounts: 0 });
    await unsave(maya, 'spot', doe._id);
    expect(await migrateSaves()).toEqual({ spots: 0, posts: 0, saveCounts: 0 });
    expect(await Save.exists({ user: maya.user._id, target: doe._id })).toBeNull();
    expect(await Save.countDocuments()).toBe(3);
  });

  it('runs on an empty database', async () => {
    expect(await migrateSaves()).toEqual({ spots: 0, posts: 0, saveCounts: 0 });
  });
});

// ------------------------------------------------------------------ demo data

describe('demo saves', () => {
  it('adds notes, comment saves and 1–3 collections per demo student, consistent on both sides; clear removes them', async () => {
    const { seedDemoSaves, clearDemoSaves } = await import('../src/demo/saves.js');
    const { insertSaves } = await import('../src/lib/saves.js');
    const real = await student();
    const demo = [];
    for (let i = 0; i < 4; i += 1) {
      demo.push(await User.create({
        email: `demo${i}@berkeley.edu`, emailLower: `demo${i}@berkeley.edu`, username: `demo_saver_${i}`, usernameLower: `demo_saver_${i}`, passwordHash: 'x', firstName: 'Demo', lastName: `Student${i}`,
        birthday: new Date('2005-01-01'), gradYear: 2028, major: 'History', isDemo: true, acceptedTermsAt: new Date(),
      }));
    }
    const post = (await newPost(real, { title: 'Real post with a demo comment' })).body.post;
    await Thread.updateOne({ _id: post.id }, { $set: { isDemo: true } });
    await Comment.create({ parentType: 'thread', parentId: post.id, post: post.id, author: real.user._id, text: 'Demo comment to save', path: 'a', isDemo: true });
    await insertSaves(demo.flatMap((u) => [doe, strada, kresge].map((s) => ({ user: u._id, targetType: 'spot', target: s._id, isDemo: true, createdAt: new Date('2026-11-20T20:00:00Z') }))));
    expect((await Spot.findById(doe._id)).saveCount).toBe(4);

    const out = await seedDemoSaves({ now: new Date('2026-12-07T12:00:00Z') });
    expect(out.collections).toBeGreaterThanOrEqual(4);
    expect(out.collections).toBeLessThanOrEqual(12);
    const cols = await Collection.find({ isDemo: true }).lean();
    for (const c of cols) {
      expect(c.spots.length).toBe(c.spotCount);
      for (const s of c.spots) expect((await Save.findOne({ user: c.user, target: s })).collections.map(String)).toContain(String(c._id));
    }
    expect(await recount()).toEqual({ spots: 0, collections: 0, saves: 0 });
    expect(await Save.countDocuments({ targetType: 'comment', isDemo: true })).toBe(out.comments);

    await save(real, 'spot', doe._id);
    const cleared = await clearDemoSaves(demo.map((u) => u._id));
    expect(cleared.collections).toBe(cols.length);
    expect(await Save.countDocuments()).toBe(1);
    expect((await Spot.findById(doe._id)).saveCount).toBe(1);
  });
});

// ------------------------------------------------------------------ old routes, other callers, account deletion

describe('aliases and callers', () => {
  it('old routes (/api/me/saved, /api/posts/:id/save, /api/threads/:id/save) read and write the new saves', async () => {
    const [maya, jonah] = [await student(), await student()];
    expect((await maya.agent.put(`/api/me/saved/${doe._id}`)).body).toEqual({ ok: true, saved: true, isSaved: true });
    expect(await Save.exists({ user: maya.user._id, targetType: 'spot', target: doe._id })).toBeTruthy();
    expect((await Spot.findById(doe._id)).saveCount).toBe(1);
    const old = await maya.agent.get('/api/me/saved');
    expect(old.body.spots.map((s) => s.id)).toEqual([String(doe._id)]);
    expect((await list(maya, 'type=spot')).body.items.map((i) => i.id)).toEqual([String(doe._id)]);
    const detail = await maya.agent.get(`/api/spots/${doe._id}`);
    expect(detail.body.spot).toMatchObject({ saved: true, isSaved: true, saveCount: 1, mySave: { note: '', collectionIds: [] } });
    expect((await jonah.agent.get(`/api/spots/${doe._id}`)).body.spot).toMatchObject({ saved: false, isSaved: false, mySave: null });
    expect((await maya.agent.delete(`/api/me/saved/${doe._id}`)).body).toEqual({ ok: true, saved: false, isSaved: false });
    expect((await Spot.findById(doe._id)).saveCount).toBe(0);
    expect((await maya.agent.put(`/api/me/saved/${new mongoose.Types.ObjectId()}`)).status).toBe(404);

    const post = (await newPost(maya)).body.post;
    expect((await jonah.agent.post(`/api/posts/${post.id}/save`)).body).toEqual({ saved: true, isSaved: true });
    expect((await jonah.agent.get(`/api/posts/${post.id}`)).body.post).toMatchObject({ saved: true, isSaved: true });
    expect((await jonah.agent.get('/api/saves/counts')).body.posts).toBe(1);
    expect((await jonah.agent.delete(`/api/threads/${post.id}/save`)).body).toEqual({ saved: false, isSaved: false });
    expect((await jonah.agent.post(`/api/threads/${post.id}/save`)).body).toEqual({ saved: true, isSaved: true });
    expect((await jonah.agent.get('/api/threads?saved=1')).body.threads.map((t) => t.id)).toEqual([post.id]);
    // The profile's Saved tab (self only) reads the same saves.
    await save(jonah, 'spot', kresge._id);
    const tab = await jonah.agent.get(`/api/users/${jonah.username}/activity?type=saved`);
    expect(tab.status).toBe(200);
    expect(tab.body.items.map((i) => i.id).sort()).toEqual([post.id, String(kresge._id)].sort());
  });

  it('a spot or post deleted by its poster leaves the saves in place as placeholders', async () => {
    const [maya, jonah] = [await student(), await student()];
    const spot = { id: String((await makeSpot('Third floor nook in Evans', { category: 'study_room', createdBy: maya.user._id, source: 'student' }))._id) };
    await save(jonah, 'spot', spot.id);
    expect((await maya.agent.delete(`/api/spots/${spot.id}`)).status).toBe(200);
    expect(await Spot.exists({ _id: spot.id })).toBeNull();
    expect((await list(jonah, 'type=spot')).body.items).toEqual([expect.objectContaining({ id: spot.id, available: false, placeholder: 'spot_unavailable' })]);
    const post = (await newPost(maya, { title: 'Gone soon' })).body.post;
    await save(jonah, 'post', post.id);
    expect((await maya.agent.delete(`/api/posts/${post.id}`)).status).toBe(200);
    const item = (await list(jonah, 'type=post')).body.items[0];
    expect(item).toMatchObject({ id: post.id, available: false, placeholder: 'deleted' });
    expect(JSON.stringify(item)).not.toContain('Gone soon');
  });

  it('deleting an account deletes its saves and collections (and lowers saveCount)', async () => {
    const [maya, jonah] = [await student(), await student()];
    await newCollection(maya, { name: 'Mine', isPublic: true, spotIds: [String(doe._id), String(strada._id)] });
    await save(jonah, 'spot', doe._id);
    const post = (await newPost(jonah)).body.post;
    await save(maya, 'post', post.id);
    expect((await Spot.findById(doe._id)).saveCount).toBe(2);
    const res = await maya.agent.post('/api/me/delete').send({ username: maya.username, password: maya.password, keepContent: false });
    expect(res.status).toBe(200);
    expect(await Save.countDocuments({ user: maya.user._id })).toBe(0);
    expect(await Collection.countDocuments({ user: maya.user._id })).toBe(0);
    expect((await Spot.findById(doe._id)).saveCount).toBe(1);
    expect((await Spot.findById(strada._id)).saveCount).toBe(0);
    expect(await Save.countDocuments({ user: jonah.user._id })).toBe(1);
  });

  it('the data export lists saves, notes and collections', async () => {
    const maya = await student();
    await newCollection(maya, { name: 'Exam spots', spotIds: [String(doe._id)] });
    await maya.agent.patch(`/api/saves/spot/${doe._id}`).send({ note: 'Seat 14' });
    const data = (await maya.agent.get('/api/me/export')).body;
    expect(data.savedSpots).toEqual([expect.objectContaining({ spot: 'Doe Library North Reading Room', note: 'Seat 14', collections: ['Exam spots'] })]);
    expect(data.collections).toEqual([expect.objectContaining({ name: 'Exam spots', spots: ['Doe Library North Reading Room'] })]);
  });
});
