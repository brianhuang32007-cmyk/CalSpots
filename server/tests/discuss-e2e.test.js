/*
 * Discussion end-to-end flows (spec Part 13), through the real HTTP API with real signed-up students, on top of the
 * seed spots and the full demo world. The database is an in-memory REPLICA SET, so POST /api/spots runs the real
 * spot + new_spot post transaction (createSpotWithPost reports transactional: true there).
 *
 *   1 post a study spot → Map, Discover, t/general, poster's profile (Spots and Posts), search
 *   2 thread linked to a spot in t/Econ101A → the Table, members' and followers' Home, spot details, author's profile
 *   3 comment on a New spot post → the same comment on Spot details
 *   4 anonymous post → on no profile, no API response reveals the author, only the author's own anonymous filter
 *   5 private Table post → invisible to non-members in feeds, search, profiles, crossposts and direct links
 *   6 follow someone → their new post in your Home
 *   7 block someone → named content hidden both ways everywhere; anonymous content still shows everywhere
 *   8 delete a spot → its Discussion post updates, nothing breaks; a spot others reviewed is hidden instead
 *   9 search a person by name and @username, open the profile, each activity tab with its privacy rules
 *
 * The flows run in order and share the students and content made by earlier ones.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Spot } from '../src/models/Spot.js';
import { Review } from '../src/models/Activity.js';
import { Table, TableMember } from '../src/models/Table.js';
import { Follow, PostView, PostHide, PostFollow } from '../src/models/Social.js';
import { Thread, Comment, Vote, PostMedia } from '../src/models/Post.js';
import { Save } from '../src/models/Save.js';
import { Event } from '../src/models/Discover.js';
import { syncSeedSpots } from '../src/seed.js';
import { seedDemo } from '../src/demo/generate.js';
import { runDiscussMigrations } from '../src/lib/migrations.js';
import { createSpotWithPost } from '../src/lib/discussSpots.js';

let replSet;
let app;

// Names nobody in the demo world has, so a JSON scan for them can't hit someone else.
const PEOPLE = {
  poster: ['Ottoline', 'Vasquez-Brandt'],
  writer: ['Thaddeus', 'Okonkwo-Lind'],
  member: ['Rosalind', 'Achterberg'],
  fan: ['Peregrine', 'Saltonstall'],
  anon: ['Zephyrine', 'Quillfeather'],
  lurker: ['Barnaby', 'Wolstenholme'],
  insider: ['Clementine', 'Abernathy-Roe'],
  outsider: ['Ignatius', 'Fairweather'],
  blocker: ['Henrietta', 'Mapplethorpe'],
  blocked: ['Lysander', 'Pemberton-Hale'],
  reviewer: ['Evangeline', 'Thistlewood'],
  finder: ['Cosimo', 'Ravensworth'],
};

/** A real student through POST /api/auth/signup, with a cookie-keeping agent. */
async function student(key) {
  const [firstName, lastName] = PEOPLE[key];
  const username = `e2e_${key}`;
  const agent = request.agent(app);
  agent.set('User-Agent', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15');
  const res = await agent.post('/api/auth/signup').send({
    email: `${username}@berkeley.edu`, username, password: `quiet-carrel-${key}-0x`, firstName, lastName,
    birthday: '2005-04-02', gradYear: new Date().getUTCFullYear() + 2, major: 'Statistics', acceptTerms: true,
  });
  expect(res.status).toBe(201);
  const user = await User.findOne({ usernameLower: username });
  return { agent, user, username, firstName, lastName, key };
}
const S = {}; // students by key, made once in beforeAll

/** GET that must not fail on our side (no 500s anywhere in a flow). Returns the response. */
async function get(who, url, status = 200) {
  const res = await (who ? who.agent : request(app)).get(url);
  if (res.status !== status) throw new Error(`GET ${url} → ${res.status} (wanted ${status}): ${JSON.stringify(res.body).slice(0, 300)}`);
  return res;
}
/** Every page of a cursor list (feed, Table posts, search, activity). */
async function allItems(who, url, key = 'items', max = 25) {
  const items = [];
  let cursor = null;
  for (let i = 0; i < max; i += 1) {
    const sep = url.includes('?') ? '&' : '?';
    const res = await get(who, `${url}${cursor ? `${sep}cursor=${encodeURIComponent(cursor)}` : ''}`);
    items.push(...(res.body[key] || []));
    cursor = res.body.nextCursor;
    if (!cursor) break;
  }
  return items;
}
const postIds = (items) => items.filter((i) => !i.kind || i.kind === 'post').map((i) => i.id);
/** Post ids inside ActivityItems (posts, and spot items carrying their new_spot post). */
const activityPostIds = (items) => items.flatMap((i) => [i.post?.id].filter(Boolean));
const FEEDS = ['home', 'popular', 'all'];
const SORTS = ['hot', 'new', 'top', 'rising'];
const homeNew = (who) => allItems(who, '/api/discuss/feed?feed=home&sort=new');
const forYou = (who) => allItems(who, '/api/discuss/feed?feed=home&sort=for_you');
const search = (who, q, type) => get(who, `/api/discuss/search?q=${encodeURIComponent(q)}${type ? `&type=${type}` : ''}`);
const activity = (who, owner, type, status = 200) => get(who, `/api/users/${owner.username}/activity?type=${type}`, status);

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5d5e8c80000000049454e44ae426082', 'hex');
const upload = async (who) => (await who.agent.post('/api/uploads?kind=spot').set('Content-Type', 'image/png').send(PNG).expect(201)).body.url;
const week = (day) => Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [d, day]));

/** The full spot form with the new taxonomy (13 categories, 10 features, structured hours). */
async function spotForm(who, extra = {}) {
  return {
    name: 'Kerr Campus Lounge nook', category: 'lounge', features: ['outlets', 'wifi', 'couches', 'silent'],
    lat: 37.8695, lng: -122.2502, building: 'Clark Kerr Campus', floorOrRoom: 'Building 10, 2nd floor',
    description: 'Two couches by the window and a long table with outlets.',
    hours: week({ mode: 'hours', ranges: [{ open: '08:00', close: '23:00' }] }), accessNotes: 'Cal ID after 8pm',
    photos: [await upload(who)], ...extra,
  };
}

beforeAll(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  await mongoose.connect(replSet.getUri('calspots-discuss-e2e-test'));
  // Transactions can't create collections, so make them (and their indexes) first.
  const models = [User, Spot, Review, Table, TableMember, Follow, PostView, PostHide, PostFollow, Thread, Comment, Vote, Save, PostMedia, Event];
  await Promise.all(models.map((m) => m.createCollection().catch(() => null)));
  await Promise.all(models.map((m) => m.syncIndexes()));
  app = createApp();
  await syncSeedSpots();
  await runDiscussMigrations();
  await seedDemo({ now: new Date() });
  for (const key of Object.keys(PEOPLE)) S[key] = await student(key);
});
afterAll(async () => {
  await mongoose.disconnect();
  await replSet?.stop();
});

it('the test database is a replica set, so the spot + post write is one transaction', async () => {
  const made = await createSpotWithPost(
    { name: 'Replica check spot', category: 'cafe', location: { type: 'Point', coordinates: [-122.2588, 37.8687] } },
    { user: await User.findById(S.lurker.user._id) }
  );
  expect(made.transactional).toBe(true);
  await Promise.all([Spot.deleteOne({ _id: made.spot._id }), Thread.deleteOne({ _id: made.post._id })]);
  await Table.updateOne({ handleLower: 'general' }, { $inc: { postCount: -1 } });
});

// ------------------------------------------------------------------ 1

const shared = {}; // ids later flows reuse

describe('1 · post a study spot', () => {
  it('shows on the Map, in Discover, in t/general (Table, All, New), on the poster’s profile and in search', async () => {
    const { poster, lurker } = S;
    const res = await poster.agent.post('/api/spots').send(await spotForm(poster));
    expect(res.status).toBe(201);
    const { spot, postId } = res.body;
    expect(spot).toMatchObject({ name: 'Kerr Campus Lounge nook', category: 'lounge', status: 'active', isNew: true });
    expect(spot.features).toEqual(expect.arrayContaining(['outlets', 'wifi', 'couches', 'silent']));
    expect(postId).toMatch(/^[a-f0-9]{24}$/);
    shared.spot1 = spot.id;
    shared.spot1Post = postId;

    // Map
    const map = (await get(null, '/api/spots')).body.spots;
    expect(map.find((s) => s.id === spot.id)).toMatchObject({ name: spot.name, lat: 37.8695, lng: -122.2502 });
    expect((await get(lurker, `/api/spots/${spot.id}`)).body.spot).toMatchObject({ id: spot.id, isMine: false });

    // Discover: the spot is there when searched by name (the feed's own search), and it's a full spot card.
    const disc = (await get(lurker, `/api/discover?q=${encodeURIComponent('Kerr Campus Lounge')}`)).body;
    expect(disc.cards.filter((c) => c.type === 'spot').map((c) => c.spot.id)).toContain(spot.id);
    // ... and in the unfiltered feed somewhere across its pages
    const allDiscover = await allItems(lurker, '/api/discover?limit=30', 'cards', 10);
    expect(allDiscover.filter((c) => c.type === 'spot').map((c) => c.spot.id)).toContain(spot.id);

    // The new_spot post: t/general, with the spot card
    const post = (await get(lurker, `/api/posts/${postId}`)).body.post;
    expect(post).toMatchObject({ id: postId, type: 'new_spot', table: { handle: 'general' }, author: { username: poster.username } });
    expect(post.spot).toMatchObject({ id: spot.id, name: spot.name, available: true });
    expect(post.url).toBe(`/t/general/posts/${postId}`);

    // t/general Table page (New) and the All / Popular feeds sorted New
    expect(postIds(await allItems(lurker, '/api/tables/general/posts?sort=new'))).toContain(postId);
    expect(postIds(await allItems(lurker, '/api/discuss/feed?feed=all&sort=new'))).toContain(postId);
    expect(postIds(await allItems(null, '/api/discuss/feed?feed=all&sort=new'))).toContain(postId); // signed out too

    // Poster's profile: Spots tab (with its post) and Posts tab, seen by someone else and by the poster
    for (const viewer of [lurker, poster]) {
      const spots = (await activity(viewer, poster, 'spots')).body.items;
      expect(spots[0]).toMatchObject({ kind: 'spot', id: spot.id, spot: { id: spot.id, name: spot.name } });
      expect(spots[0].post.id).toBe(postId);
      expect(postIds((await activity(viewer, poster, 'posts')).body.items.map((i) => i.post))).toContain(postId);
    }
    expect((await get(lurker, `/api/users/${poster.username}/spots`)).body.items.map((s) => s.id)).toContain(spot.id);
    expect((await get(lurker, `/api/users/${poster.username}`)).body.profile.stats.spots).toBe(1);

    // Search: Discussion post search finds the new_spot post by its title, suggest too; Discover search found the spot.
    const found = (await search(lurker, 'Kerr Campus Lounge', 'posts')).body.items;
    expect(postIds(found)).toContain(postId);
    const suggest = (await get(lurker, `/api/discuss/search/suggest?q=${encodeURIComponent('Kerr Campus Lounge')}`)).body;
    expect(suggest.posts.map((p) => p.id)).toContain(postId);
  });
});

// ------------------------------------------------------------------ 2

describe('2 · thread linked to a spot in t/Econ101A', () => {
  it('shows in the Table, in members’ and followers’ Home (New and For You), on Spot details and the author’s profile', async () => {
    const { writer, member, fan, lurker } = S;
    expect((await member.agent.post('/api/tables/econ101a/membership')).status).toBe(201);
    expect((await fan.agent.post(`/api/users/${writer.username}/follow`)).status).toBe(201);

    const res = await writer.agent.post('/api/posts').send({
      tables: ['t/econ101a'], label: 'group_study', title: 'Problem set 7 review at the Kerr lounge nook',
      body: 'Going over the Slutsky questions Thursday at 7. Bring the lecture notes.', spots: [shared.spot1],
    });
    expect(res.status).toBe(201);
    const thread = res.body.post;
    shared.econThread = thread.id;
    expect(thread).toMatchObject({ type: 'thread', table: { handle: 'Econ101A' }, label: { key: 'group_study' } });
    expect(thread.spots.map((s) => s.id)).toEqual([shared.spot1]);

    // The Table, every sort it offers
    for (const sort of ['new', 'hot', 'top']) expect(postIds(await allItems(lurker, `/api/tables/econ101a/posts?sort=${sort}`))).toContain(thread.id);

    // Home of a member and of a follower: New and For You
    for (const who of [member, fan]) {
      expect(postIds(await homeNew(who))).toContain(thread.id);
      expect(postIds(await forYou(who))).toContain(thread.id);
    }
    // ...but not Home of someone with no tie to it (sort=new is only joined Tables, friends and follows)
    expect(postIds(await homeNew(lurker))).not.toContain(thread.id);

    // Spot details: "Discussions" lists it
    const disc = (await get(lurker, `/api/spots/${shared.spot1}/discussions`)).body;
    expect(disc.posts.map((p) => p.id)).toContain(thread.id);

    // Author's profile: Posts and Overview
    expect(postIds((await activity(lurker, writer, 'posts')).body.items.map((i) => i.post))).toContain(thread.id);
    expect(activityPostIds((await activity(lurker, writer, 'overview')).body.items)).toContain(thread.id);
  });
});

// ------------------------------------------------------------------ 3

describe('3 · comment on a New spot post', () => {
  it('the same comment is on Spot details (and replies made there show on the post)', async () => {
    const { member, writer, lurker } = S;
    const c = await member.agent.post(`/api/posts/${shared.spot1Post}/comments`).send({ text: 'The window couch has the only outlet that works.' });
    expect(c.status).toBe(201);
    const commentId = c.body.comment.id;

    const onSpot = (await get(lurker, `/api/spots/${shared.spot1}/comments`)).body;
    expect(onSpot.postId).toBe(shared.spot1Post);
    expect(onSpot.count).toBe(1);
    expect(onSpot.comments[0]).toMatchObject({ id: commentId, text: 'The window couch has the only outlet that works.' });

    // A reply sent from Spot details goes to the same post and shows on both
    const reply = await writer.agent.post(`/api/posts/${onSpot.postId}/comments`).send({ parent: commentId, text: 'Confirmed, the left one is dead.' });
    expect(reply.status).toBe(201);
    const onPost = (await get(lurker, `/api/posts/${shared.spot1Post}/comments`)).body;
    const again = (await get(lurker, `/api/spots/${shared.spot1}/comments`)).body;
    expect(onPost.count).toBe(2);
    expect(again.count).toBe(2);
    expect(onPost.comments[0].replies[0].id).toBe(reply.body.comment.id);
    expect(again.comments[0].replies[0].id).toBe(reply.body.comment.id);
    expect((await get(lurker, `/api/posts/${shared.spot1Post}`)).body.post.commentCount).toBe(2);
  });
});

// ------------------------------------------------------------------ 4

describe('4 · anonymous post', () => {
  it('is on no profile, never reveals its author in any response, and only the author sees it under anonymous', async () => {
    const { anon, lurker, fan } = S;
    // Someone who follows the author must not get it in Home through the follow (that would reveal the author).
    expect((await fan.agent.post(`/api/users/${anon.username}/follow`)).status).toBe(201);
    const res = await anon.agent.post('/api/posts').send({
      tables: ['t/econ101a'], label: 'questions', title: 'Is it normal to feel lost in Econ 101A Zanzibarite',
      body: 'Week 12 and the general equilibrium unit makes no sense to me.', anonymous: true,
    });
    expect(res.status).toBe(201);
    const postId = res.body.post.id;
    expect(res.body.post).toMatchObject({ isAnonymous: true, isMine: true, author: { anonymous: true } });
    // Someone replies; the author answers anonymously (only the OP of an anonymous post may comment anonymously);
    // votes and saves too: notifications and lists must not leak either.
    const reply = await lurker.agent.post(`/api/posts/${postId}/comments`).send({ text: 'You are not alone, Zanzibarite.' });
    expect(reply.status).toBe(201);
    const c = await anon.agent.post(`/api/posts/${postId}/comments`).send({ parent: reply.body.comment.id, text: 'Thanks, Zanzibarite helps.', anonymous: true });
    expect(c.status).toBe(201);
    expect(c.body.comment).toMatchObject({ isAnonymous: true, isOP: true });
    // Anonymity can't be borrowed on someone else's post
    expect((await anon.agent.post(`/api/posts/${shared.econThread}/comments`).send({ text: 'x', anonymous: true })).status).toBe(400);
    await lurker.agent.post('/api/votes').send({ targetType: 'thread', targetId: postId, value: 1 }).expect((r) => expect(r.status).toBeLessThan(300));
    await lurker.agent.post(`/api/posts/${postId}/save`).expect((r) => expect(r.status).toBeLessThan(300));

    const bodies = [];
    const grab = async (who, url, status = 200) => { const r = await get(who, url, status); bodies.push({ url, body: r.body }); return r.body; };

    // Profiles: every tab, for other viewers (signed in and out) — the post and comment never show.
    const TABS = ['overview', 'posts', 'comments', 'spots', 'reviews', 'tables', 'upvoted'];
    for (const viewer of [lurker, fan, null]) {
      for (const type of TABS) {
        const r = await (viewer ? viewer.agent : request(app)).get(`/api/users/${anon.username}/activity?type=${type}`);
        expect(r.status).not.toBe(500);
        bodies.push({ url: `activity ${type}`, body: r.body });
        if (r.status === 200) {
          expect(activityPostIds(r.body.items)).not.toContain(postId);
          expect(r.body.items.map((i) => i.comment?.id).filter(Boolean)).not.toContain(c.body.comment.id);
        }
      }
      for (const type of ['saved', 'anonymous']) {
        const r = await (viewer ? viewer.agent : request(app)).get(`/api/users/${anon.username}/activity?type=${type}`);
        expect(r.status).toBe(403);
      }
    }
    const prof = await grab(lurker, `/api/users/${anon.username}`);
    expect(prof.profile.stats.posts).toBe(0);
    expect(prof.profile.stats.comments).toBe(0);

    // The author's own profile tabs: still not under Posts / Comments / Overview, only under anonymous.
    for (const type of ['overview', 'posts', 'comments']) {
      expect(activityPostIds((await activity(anon, anon, type)).body.items)).not.toContain(postId);
    }
    const mine = (await activity(anon, anon, 'anonymous')).body.items;
    expect(activityPostIds(mine)).toContain(postId);
    expect(mine.map((i) => i.comment?.id).filter(Boolean)).toContain(c.body.comment.id);
    expect(mine.every((i) => i.postedAnonymously)).toBe(true);

    // Everywhere else the post or comment shows, as other students see it.
    await grab(lurker, `/api/posts/${postId}`);
    await grab(lurker, `/api/posts/${postId}/comments`);
    await grab(lurker, `/api/posts/${postId}?comment=${c.body.comment.id}`, 200);
    for (const sort of ['new', 'hot', 'top']) bodies.push({ url: `econ ${sort}`, body: { items: await allItems(lurker, `/api/tables/econ101a/posts?sort=${sort}`) } });
    for (const feed of FEEDS) for (const sort of ['new', 'hot']) bodies.push({ url: `${feed} ${sort}`, body: { items: await allItems(lurker, `/api/discuss/feed?feed=${feed}&sort=${sort}`) } });
    bodies.push({ url: 'for you (fan)', body: { items: await forYou(fan) } });
    bodies.push({ url: 'home new (fan)', body: { items: await homeNew(fan) } });
    const posts = await grab(lurker, `/api/discuss/search?q=Zanzibarite&type=posts`);
    expect(postIds(posts.items)).toContain(postId);
    const comments = await grab(lurker, `/api/discuss/search?q=Zanzibarite&type=comments`);
    // Comment search leaves anonymous comments out altogether (commentItems drops them); the named reply is found.
    expect(comments.items.map((i) => i.id)).toEqual(expect.arrayContaining([reply.body.comment.id]));
    expect(comments.items.map((i) => i.id)).not.toContain(c.body.comment.id);
    await grab(lurker, `/api/discuss/search/suggest?q=Zanzibarite`);
    await grab(lurker, '/api/me/notifications');
    await grab(anon, '/api/me/notifications'); // the reply notification to the author, fine to include the replier
    await grab(lurker, `/api/users/${lurker.username}/activity?type=saved`);
    await grab(lurker, `/api/users/${lurker.username}/activity?type=upvoted`);
    await grab(lurker, `/api/users/${lurker.username}/activity?type=comments`);

    // Following the author does not put their anonymous post in your Home through that follow.
    const fanHome = postIds(await homeNew(fan));
    if (fanHome.includes(postId)) {
      // Only acceptable when fan is in the Table anyway; fan is not a member of t/Econ101A.
      expect(await TableMember.exists({ user: fan.user._id, table: (await Table.findOne({ handleLower: 'econ101a' }))._id, status: 'active' })).toBeTruthy();
    }

    // Scan: no response other students got contains the author's id, username, names or email.
    const secrets = [String(anon.user._id), anon.username, anon.firstName, anon.lastName, `${anon.username}@berkeley.edu`];
    for (const { url, body } of bodies) {
      const json = JSON.stringify(body);
      // The author's own notifications and the profile URL lookups are about the author by design.
      if (url.startsWith('activity ') || url === `/api/users/${anon.username}`) {
        // These are the author's profile: their username is the profile itself, but nothing may tie it to the post.
        expect(json).not.toContain(postId);
        expect(json).not.toContain('Zanzibarite');
        continue;
      }
      for (const secret of secrets) {
        if (json.includes(secret)) throw new Error(`${url} reveals the anonymous author (${secret})`);
      }
    }
    // The author's own view of their post never names them either (anonymous form + isMine).
    const own = (await get(anon, `/api/posts/${postId}`)).body.post;
    expect(own).toMatchObject({ isMine: true, author: { anonymous: true } });
    for (const secret of secrets) expect(JSON.stringify(own.author)).not.toContain(secret);
    shared.anonPost = postId;
  });
});

// ------------------------------------------------------------------ 5

describe('5 · private Table post', () => {
  it('is invisible to non-members in feeds, search, profiles, crossposts and direct links', async () => {
    const { insider, outsider, lurker } = S;
    const t = await insider.agent.post('/api/tables').send({ handle: 'QuietPsetPod', displayName: 'Quiet Pset Pod', type: 'private', category: 'class' });
    expect(t.status).toBe(201);
    // Invite lurker in, so there's a member who isn't the author
    expect((await insider.agent.post('/api/tables/quietpsetpod/invites').send({ usernames: [lurker.username] })).status).toBe(200);
    expect((await lurker.agent.post('/api/tables/quietpsetpod/membership')).status).toBe(201);

    const res = await insider.agent.post('/api/posts').send({ tables: ['t/quietpsetpod'], title: 'Secret Marzipanfrog meetup plan', body: 'Marzipanfrog code word for Thursday.' });
    expect(res.status).toBe(201);
    const postId = res.body.post.id;
    const cm = await lurker.agent.post(`/api/posts/${postId}/comments`).send({ text: 'Marzipanfrog confirmed for Thursday.' });
    expect(cm.status).toBe(201);
    shared.privatePost = postId;

    // Members see it
    expect((await get(lurker, `/api/posts/${postId}`)).body.post.id).toBe(postId);
    expect(postIds(await homeNew(lurker))).toContain(postId);

    // Feeds: home / popular / all, every sort, every page
    for (const feed of FEEDS) {
      for (const sort of [...SORTS, ...(feed === 'home' ? ['for_you'] : [])]) {
        expect(postIds(await allItems(outsider, `/api/discuss/feed?feed=${feed}&sort=${sort}`))).not.toContain(postId);
      }
      if (feed !== 'home') expect(postIds(await allItems(null, `/api/discuss/feed?feed=${feed}&sort=new`))).not.toContain(postId);
    }
    // Search: posts, comments, tables, suggest, and inside the Table
    expect(postIds((await search(outsider, 'Marzipanfrog', 'posts')).body.items)).not.toContain(postId);
    expect((await search(outsider, 'Marzipanfrog', 'comments')).body.items).toHaveLength(0);
    expect((await search(outsider, 'QuietPsetPod', 'tables')).body.items.map((x) => x.handle)).not.toContain('QuietPsetPod');
    expect((await search(outsider, 't/quietpsetpod')).body.items).toHaveLength(0);
    const sug = (await get(outsider, '/api/discuss/search/suggest?q=Marzipanfrog')).body;
    expect([...sug.posts, ...sug.tables]).toHaveLength(0);
    expect((await outsider.agent.get('/api/discuss/search?q=Marzipanfrog&table=quietpsetpod')).status).toBe(404);
    // ...while a member finds it
    expect(postIds((await search(lurker, 'Marzipanfrog', 'posts')).body.items)).toContain(postId);

    // Profiles: the author's and the commenter's, every tab; stats don't count it
    for (const owner of [insider, lurker]) {
      for (const type of ['overview', 'posts', 'comments', 'tables', 'upvoted']) {
        const r = await outsider.agent.get(`/api/users/${owner.username}/activity?type=${type}`);
        expect(r.status).not.toBe(500);
        if (r.status === 200) {
          expect(JSON.stringify(r.body)).not.toContain(postId);
          expect(JSON.stringify(r.body)).not.toContain('Marzipanfrog');
          expect(JSON.stringify(r.body)).not.toContain('QuietPsetPod');
        }
      }
    }
    expect((await get(outsider, `/api/users/${insider.username}`)).body.profile.stats.posts).toBe(0);
    // Even the member's own Tables tab never lists a private Table
    expect(JSON.stringify((await activity(lurker, lurker, 'tables')).body)).not.toContain('QuietPsetPod');

    // Direct links: the same 404 as a post that doesn't exist
    const missing = new mongoose.Types.ObjectId().toString();
    for (const suffix of ['', '/comments', `?comment=${cm.body.comment.id}`]) {
      const a = await outsider.agent.get(`/api/posts/${postId}${suffix}`);
      const b = await outsider.agent.get(`/api/posts/${missing}${suffix}`);
      expect(a.status).toBe(404);
      expect(a.body).toEqual(b.body);
      const anonA = await request(app).get(`/api/posts/${postId}${suffix}`);
      expect(anonA.status).toBe(404);
      expect(anonA.body).toEqual(b.body);
    }
    const tA = await outsider.agent.get('/api/tables/quietpsetpod');
    const tB = await outsider.agent.get('/api/tables/nosuchtable123');
    expect(tA.status).toBe(404);
    expect(tA.body).toEqual(tB.body);
    expect((await outsider.agent.get('/api/tables/quietpsetpod/posts')).status).toBe(404);
    // Writing to it from outside: vote, comment, save, crosspost → the same not-found
    expect((await outsider.agent.post(`/api/posts/${postId}/comments`).send({ text: 'hi' })).status).toBe(404);
    expect((await outsider.agent.post('/api/votes').send({ targetType: 'thread', targetId: postId, value: 1 })).status).toBe(404);
    expect((await outsider.agent.post(`/api/posts/${postId}/crosspost`).send({ table: 't/general' })).status).toBe(404);

    // Crossposts: a member can't crosspost it out of the private Table
    const out = await lurker.agent.post(`/api/posts/${postId}/crosspost`).send({ table: 't/general' });
    expect(out.status).toBeGreaterThanOrEqual(400);
    expect(out.status).toBeLessThan(500);
    expect(await Thread.countDocuments({ crosspostOf: postId })).toBe(0);
    // A public post crossposted INTO the private Table never shows the private copy to outsiders
    const xin = await lurker.agent.post(`/api/posts/${shared.econThread}/crosspost`).send({ table: 't/quietpsetpod', title: 'Marzipanfrog: worth going to?' });
    expect(xin.status).toBe(201);
    const xid = xin.body.post.id;
    expect((await outsider.agent.get(`/api/posts/${xid}`)).status).toBe(404);
    const orig = (await get(outsider, `/api/posts/${shared.econThread}`)).body.post;
    expect(JSON.stringify(orig)).not.toContain('QuietPsetPod');
    expect(orig.crosspostCount ?? 0).toBe(0); // the private copy isn't counted for outsiders... or at all
    for (const feed of ['popular', 'all']) expect(postIds(await allItems(outsider, `/api/discuss/feed?feed=${feed}&sort=new`))).not.toContain(xid);
    expect(postIds((await search(outsider, 'Marzipanfrog', 'posts')).body.items)).not.toContain(xid);
    expect(JSON.stringify((await activity(outsider, lurker, 'posts')).body)).not.toContain(xid);
  });
});

// ------------------------------------------------------------------ 6

describe('6 · follow someone', () => {
  it('their new post appears in your Home (New and For You); unfollowing takes it back out', async () => {
    const { finder, reviewer } = S;
    expect((await finder.agent.post(`/api/users/${reviewer.username}/follow`)).status).toBe(201);
    const res = await reviewer.agent.post('/api/posts').send({ title: 'Best window seats in Doe for sunset', body: 'North side, third table.', label: 'general' });
    expect(res.status).toBe(201);
    const postId = res.body.post.id;
    expect(postIds(await homeNew(finder))).toContain(postId);
    expect(postIds(await forYou(finder))).toContain(postId);
    const home = (await homeNew(finder)).find((i) => i.id === postId);
    expect(home.author.username).toBe(reviewer.username);
    // The pill counts it
    const since = new Date(Date.now() - 60 * 1000).toISOString();
    expect((await get(finder, `/api/discuss/feed/new-count?since=${since}`)).body.count).toBeGreaterThanOrEqual(1);
    // Followers list shows the follow
    expect((await get(finder, `/api/users/${reviewer.username}/followers`)).body.people.map((p) => p.username)).toContain(finder.username);

    expect((await finder.agent.delete(`/api/users/${reviewer.username}/follow`)).status).toBe(200);
    expect(postIds(await homeNew(finder))).not.toContain(postId);
    expect((await finder.agent.post(`/api/users/${reviewer.username}/follow`)).status).toBe(201); // back on for flow 9
  });
});

// ------------------------------------------------------------------ 7

describe('7 · block someone', () => {
  it('hides their posts, comments and profile from you everywhere, and yours from them', async () => {
    const { blocker, blocked } = S;
    // Each follows the other and both are in t/Econ101A, so they'd normally see each other everywhere.
    for (const who of [blocker, blocked]) expect((await who.agent.post('/api/tables/econ101a/membership')).status).toBe(201);
    await blocker.agent.post(`/api/users/${blocked.username}/follow`).expect(201);
    await blocked.agent.post(`/api/users/${blocker.username}/follow`).expect(201);
    // Both follow a third student too, so each shows up in that student's follower list
    for (const who of [blocker, blocked]) await who.agent.post(`/api/users/${S.lurker.username}/follow`).expect(201);
    const mk = async (who, title) => (await who.agent.post('/api/posts').send({ tables: ['t/econ101a'], label: 'general', title, body: `${title} body Quokkaberry` })).body.post.id;
    const theirPost = await mk(blocked, 'Quokkaberry notes from the blocked one');
    const myPost = await mk(blocker, 'Quokkaberry notes from the blocker');
    const theirComment = (await blocked.agent.post(`/api/posts/${shared.econThread}/comments`).send({ text: 'Quokkaberry comment by blocked' })).body.comment.id;
    const myComment = (await blocker.agent.post(`/api/posts/${shared.econThread}/comments`).send({ text: 'Quokkaberry comment by blocker' })).body.comment.id;
    // A reply from the blocked student under the blocker's comment, and the other way round
    await blocked.agent.post(`/api/posts/${shared.econThread}/comments`).send({ parent: myComment, text: 'Quokkaberry reply by blocked' }).expect(201);
    // Anonymous posts (each with an anonymous comment by its OP): blocks never apply to them
    const mkAnon = async (who, title) => {
      const id = (await who.agent.post('/api/posts').send({ tables: ['t/econ101a'], label: 'general', title, body: `${title} body Quokkaberry`, anonymous: true })).body.post.id;
      await who.agent.post(`/api/posts/${id}/comments`).send({ text: `${title} anon reply` }).expect(201);
      return id;
    };
    const theirAnon = await mkAnon(blocked, 'Quokkaberry anonymous one');
    const myAnon = await mkAnon(blocker, 'Quokkaberry anonymous two');
    // Before: they see each other
    expect(postIds(await homeNew(blocker))).toContain(theirPost);

    expect((await blocker.agent.post(`/api/users/${blocked.username}/block`)).status).toBe(200);

    for (const [me, them, theirPostId, theirCommentId, theirAnonId] of [[blocker, blocked, theirPost, theirComment, theirAnon], [blocked, blocker, myPost, myComment, myAnon]]) {
      // Feeds
      for (const feed of FEEDS) {
        for (const sort of [...SORTS, ...(feed === 'home' ? ['for_you'] : [])]) {
          const items = await allItems(me, `/api/discuss/feed?feed=${feed}&sort=${sort}`);
          expect(postIds(items)).not.toContain(theirPostId);
          expect(JSON.stringify(items)).not.toContain(them.username);
        }
      }
      // The Table
      for (const sort of ['new', 'hot', 'top']) expect(postIds(await allItems(me, `/api/tables/econ101a/posts?sort=${sort}`))).not.toContain(theirPostId);
      // Search: posts, comments, people, @username, suggest
      expect(postIds((await search(me, 'Quokkaberry', 'posts')).body.items)).not.toContain(theirPostId);
      const foundComments = (await search(me, 'Quokkaberry', 'comments')).body.items;
      expect(foundComments.map((x) => x.id)).not.toContain(theirCommentId);
      expect(JSON.stringify(foundComments)).not.toContain(them.username);
      expect((await search(me, `@${them.username}`)).body.items.map((p) => p.username)).not.toContain(them.username);
      expect((await search(me, them.firstName, 'people')).body.items.map((p) => p.username)).not.toContain(them.username);
      expect((await get(me, `/api/users/search?q=${them.firstName}`)).body.results.map((p) => p.username)).not.toContain(them.username);
      expect(JSON.stringify((await get(me, '/api/discuss/search/suggest?q=Quokkaberry')).body)).not.toContain(them.username);
      // Post page: 404 like a missing post
      const missing = new mongoose.Types.ObjectId().toString();
      const pa = await me.agent.get(`/api/posts/${theirPostId}`);
      expect(pa.status).toBe(404);
      expect(pa.body).toEqual((await me.agent.get(`/api/posts/${missing}`)).body);
      expect((await me.agent.get(`/api/posts/${theirPostId}/comments`)).status).toBe(404);
      // Comment trees: their comments gone (a placeholder at most, never their text or name)
      const tree = JSON.stringify((await get(me, `/api/posts/${shared.econThread}/comments`)).body);
      expect(tree).not.toContain(them.username);
      expect(tree).not.toContain(`Quokkaberry comment by ${them === blocked ? 'blocked' : 'blocker'}`);
      expect(tree).not.toContain(them.firstName);
      // Profile, activity and follow lists
      expect((await me.agent.get(`/api/users/${them.username}/activity?type=overview`)).status).toBe(404);
      expect((await me.agent.get(`/api/users/${them.username}/followers`)).status).toBe(404);
      for (const list of ['followers', 'following']) {
        expect(JSON.stringify((await get(me, `/api/users/${me.username}/${list}`)).body)).not.toContain(them.username);
      }
      // ...and in someone else's follower list
      const third = (await get(me, `/api/users/${S.lurker.username}/followers`)).body.people.map((p) => p.username);
      expect(third).toContain(me.username);
      expect(third).not.toContain(them.username);
      // Commenting or voting on their post is refused like a missing post
      expect((await me.agent.post(`/api/posts/${theirPostId}/comments`).send({ text: 'hi' })).status).toBe(404);
      expect((await me.agent.post('/api/votes').send({ targetType: 'thread', targetId: theirPostId, value: 1 })).status).toBe(404);
      // Following each other again isn't possible
      expect((await me.agent.post(`/api/users/${them.username}/follow`)).status).toBeGreaterThanOrEqual(403);

      // Their ANONYMOUS post and comment still show everywhere (leaving them out would tell who wrote them)
      for (const feed of FEEDS) expect(postIds(await allItems(me, `/api/discuss/feed?feed=${feed}&sort=new`))).toContain(theirAnonId);
      expect(postIds(await forYou(me))).toContain(theirAnonId);
      expect(postIds(await allItems(me, '/api/tables/econ101a/posts?sort=new'))).toContain(theirAnonId);
      expect(postIds((await search(me, 'Quokkaberry', 'posts')).body.items)).toContain(theirAnonId);
      expect((await get(me, '/api/discuss/search/suggest?q=Quokkaberry%20anonymous')).body.posts.length).toBeGreaterThan(0);
      const anonPage = await get(me, `/api/posts/${theirAnonId}`);
      expect(JSON.stringify(anonPage.body)).not.toContain(them.username);
      const anonTree = JSON.stringify((await get(me, `/api/posts/${theirAnonId}/comments`)).body);
      expect(anonTree).toContain('anon reply');
      expect(anonTree).not.toContain(them.username);
      expect((await me.agent.post('/api/votes').send({ targetType: 'thread', targetId: theirAnonId, value: 1 })).status).toBe(200);
      expect((await me.agent.post('/api/reports').send({ targetType: 'post', targetId: theirAnonId, reason: 'spam' })).status).toBe(201);
    }
    // An anonymous mention still reaches the other person; a named one doesn't (both ways)
    for (const [me, them] of [[blocker, blocked], [blocked, blocker]]) {
      await them.agent.post('/api/posts').send({ tables: ['t/econ101a'], label: 'general', title: `Mention ask @${me.username}`, body: 'x', anonymous: true }).expect(201);
      await them.agent.post('/api/posts').send({ tables: ['t/econ101a'], label: 'general', title: `Mention named @${me.username}`, body: 'x' }).expect(201);
      const mentions = (await get(me, '/api/me/notifications')).body.notifications.filter((n) => n.type === 'mentioned');
      expect(mentions.map((n) => n.title)).toEqual(['Anonymous student mentioned you in a post']);
    }
    // The blocked student gets a 404 for the blocker's profile; the blocker sees only the basics (to unblock).
    expect((await blocked.agent.get(`/api/users/${blocker.username}`)).status).toBe(404);
    const basics = (await get(blocker, `/api/users/${blocked.username}`)).body.profile;
    expect(basics).toMatchObject({ viewerBlocked: true, isPrivate: true });
    expect(basics).not.toHaveProperty('stats');
    // Follows were removed both ways
    expect(await Follow.countDocuments({ $or: [{ follower: blocker.user._id, following: blocked.user._id }, { follower: blocked.user._id, following: blocker.user._id }] })).toBe(0);
    // A third person still sees both
    expect(postIds(await allItems(S.lurker, '/api/tables/econ101a/posts?sort=new'))).toEqual(expect.arrayContaining([theirPost, myPost]));
  });
});

// ------------------------------------------------------------------ 8

describe('8 · delete a spot', () => {
  it('its Discussion post says the spot is gone, comments still load, nothing 500s', async () => {
    const { poster, member, lurker } = S;
    // flow 1's spot has the comment thread from flow 3 and the Econ thread linking it
    const del = await poster.agent.delete(`/api/spots/${shared.spot1}`);
    expect(del.status).toBe(200);
    expect(del.body).toMatchObject({ deleted: true, hidden: false });

    expect((await get(null, '/api/spots')).body.spots.map((s) => s.id)).not.toContain(shared.spot1);
    expect((await lurker.agent.get(`/api/spots/${shared.spot1}`)).status).toBe(404);

    const post = (await get(lurker, `/api/posts/${shared.spot1Post}`)).body.post;
    expect(post.spot).toMatchObject({ id: shared.spot1, available: false, unavailableText: 'This spot is no longer available.' });
    const comments = (await get(lurker, `/api/posts/${shared.spot1Post}/comments`)).body;
    expect(comments.count).toBe(2);
    expect(comments.comments[0].text).toBe('The window couch has the only outlet that works.');
    expect((await get(lurker, `/api/spots/${shared.spot1}/comments`)).body.count).toBe(2);
    // The thread that linked the spot drops the link and keeps working
    expect((await get(lurker, `/api/posts/${shared.econThread}`)).body.post.spots).toEqual([]);
    await get(lurker, `/api/spots/${shared.spot1}/discussions`);
    // Commenting still works on the spot's post
    expect((await member.agent.post(`/api/posts/${shared.spot1Post}/comments`).send({ text: 'Sad to see it go.' })).status).toBe(201);

    // Feeds, Table, search and profiles don't break
    for (const feed of FEEDS) for (const sort of SORTS) await allItems(lurker, `/api/discuss/feed?feed=${feed}&sort=${sort}`);
    await forYou(lurker);
    await allItems(lurker, '/api/tables/general/posts?sort=new');
    await search(lurker, 'Kerr Campus Lounge', 'posts');
    await get(lurker, '/api/discuss/search/suggest?q=Kerr');
    for (const type of ['overview', 'posts', 'comments', 'spots']) await activity(lurker, poster, type);
    await activity(poster, poster, 'spots');
    await activity(member, member, 'comments');
    await get(lurker, `/api/users/${poster.username}`);
    await get(lurker, '/api/discover');
    expect((await get(lurker, `/api/users/${poster.username}`)).body.profile.stats.spots).toBe(0);
  });

  it('a spot other students reviewed is hidden instead: off the map, reviews kept, its post marked unavailable', async () => {
    const { poster, reviewer, lurker } = S;
    const made = await poster.agent.post('/api/spots').send(await spotForm(poster, { name: 'Hearst Field Annex steps', category: 'outdoor', features: ['natural_light', 'talking'], lat: 37.8694, lng: -122.2561, hours: null, building: '', floorOrRoom: '', accessNotes: '' }));
    expect(made.status).toBe(201);
    const { spot, postId } = made.body;
    await reviewer.agent.post(`/api/spots/${spot.id}/reviews`).send({ rating: 4, text: 'Sunny in the afternoon.' }).expect(201);
    await reviewer.agent.post(`/api/posts/${postId}/comments`).send({ text: 'Bring a cushion.' }).expect(201);

    const del = await poster.agent.delete(`/api/spots/${spot.id}`);
    expect(del.body).toMatchObject({ hidden: true, deleted: false });
    expect(await Review.countDocuments({ spot: spot.id })).toBe(1);
    expect((await get(null, '/api/spots')).body.spots.map((s) => s.id)).not.toContain(spot.id);
    expect((await lurker.agent.get(`/api/spots/${spot.id}`)).status).toBe(404);
    expect((await get(poster, `/api/spots/${spot.id}`)).body.spot.status).toBe('hidden'); // the poster still sees it
    const post = (await get(lurker, `/api/posts/${postId}`)).body.post;
    expect(post.spot).toMatchObject({ available: false, unavailableText: 'This spot is no longer available.' });
    expect((await get(lurker, `/api/spots/${spot.id}/comments`)).body.count).toBe(1);
    // Others don't see the hidden spot on the poster's profile; the poster does
    expect((await activity(lurker, poster, 'spots')).body.items.map((i) => i.id)).not.toContain(spot.id);
    expect((await get(lurker, `/api/users/${poster.username}/spots`)).body.items.map((s) => s.id)).not.toContain(spot.id);
    expect((await activity(poster, poster, 'spots')).body.items.map((i) => i.id)).toContain(spot.id);
    // Discover never serves it
    const disc = await allItems(lurker, '/api/discover?limit=30', 'cards', 10);
    expect(disc.filter((c) => c.type === 'spot').map((c) => c.spot.id)).not.toContain(spot.id);
    // The reviewer's review stays on their profile
    expect((await activity(reviewer, reviewer, 'reviews')).body.items.length).toBeGreaterThanOrEqual(1);
  });
});

// ------------------------------------------------------------------ 9

describe('9 · find a person and open their profile', () => {
  it('finds them by name and @username, and each activity tab loads with its privacy rules', async () => {
    const { finder, reviewer } = S;
    // reviewer has: a post (flow 6), a comment and a review (flow 8), Table membership, an upvote, a save
    await reviewer.agent.post('/api/tables/econ101a/membership').expect(201);
    await reviewer.agent.post('/api/votes').send({ targetType: 'thread', targetId: shared.econThread, value: 1 }).expect((r) => expect(r.status).toBeLessThan(300));
    await reviewer.agent.post(`/api/posts/${shared.econThread}/save`).expect((r) => expect(r.status).toBeLessThan(300));

    // By name (People search, Discussion people search) and by @username (Discussion search and suggest)
    expect((await get(finder, `/api/users/search?q=${encodeURIComponent(`${reviewer.firstName} ${reviewer.lastName}`)}`)).body.results[0].username).toBe(reviewer.username);
    expect((await search(finder, reviewer.firstName, 'people')).body.items.map((p) => p.username)).toContain(reviewer.username);
    const at = (await search(finder, `@${reviewer.username}`)).body;
    expect(at.type).toBe('people');
    expect(at.items[0].username).toBe(reviewer.username);
    expect((await get(finder, `/api/discuss/search/suggest?q=${encodeURIComponent(reviewer.firstName)}`)).body.people.map((p) => p.username)).toContain(reviewer.username);

    // Open the profile
    const prof = (await get(finder, `/api/users/${reviewer.username}`)).body.profile;
    expect(prof).toMatchObject({ username: reviewer.username, isSelf: false, isFollowing: true, canFollow: true });
    expect(prof.activityTabs).toMatchObject({ overview: true, posts: true, comments: true, spots: true, saved: false, anonymous: false, upvoted: false, tables: true });
    expect(prof.stats).toMatchObject({ posts: 1, comments: 1 });

    // Each tab, as someone else
    const items = async (type) => (await activity(finder, reviewer, type)).body.items;
    expect((await items('overview')).length).toBeGreaterThanOrEqual(2);
    expect((await items('posts')).every((i) => i.kind === 'post')).toBe(true);
    expect((await items('comments')).map((i) => i.comment.text)).toContain('Bring a cushion.');
    expect(await items('spots')).toEqual([]);
    expect((await items('reviews')).length).toBe(1);
    expect((await items('tables')).map((i) => i.table.handle)).toContain('Econ101A');
    await activity(finder, reviewer, 'upvoted', 403); // showUpvoted defaults off
    await activity(finder, reviewer, 'saved', 403); // self only
    await activity(finder, reviewer, 'anonymous', 403); // self only
    expect((await get(finder, `/api/users/${reviewer.username}/followers`)).body.people.map((p) => p.username)).toContain(finder.username);
    await get(finder, `/api/users/${reviewer.username}/following`);

    // Privacy switches: hide Tables, show upvotes, hide reviews
    const patch = await reviewer.agent.patch('/api/me/settings/privacy').send({ showTables: false, showUpvoted: true, showReviews: false });
    expect(patch.status).toBe(200);
    await activity(finder, reviewer, 'tables', 403);
    await activity(finder, reviewer, 'reviews', 403);
    expect(activityPostIds(await items('upvoted'))).toContain(shared.econThread);
    const again = (await get(finder, `/api/users/${reviewer.username}`)).body.profile;
    expect(again.activityTabs).toMatchObject({ tables: false, upvoted: true, reviews: false, saved: false });

    // The owner sees every tab, including saved and anonymous
    for (const type of ['overview', 'posts', 'comments', 'spots', 'reviews', 'tables', 'saved', 'upvoted', 'anonymous']) await activity(reviewer, reviewer, type);
    expect(activityPostIds((await activity(reviewer, reviewer, 'saved')).body.items)).toContain(shared.econThread);
    expect((await activity(reviewer, reviewer, 'tables')).body.items.map((i) => i.table.handle)).toContain('Econ101A');

    // Signed out: the public tabs load, the self-only ones don't
    for (const type of ['overview', 'posts', 'comments', 'spots']) await get(null, `/api/users/${reviewer.username}/activity?type=${type}`);
    for (const type of ['saved', 'anonymous', 'tables', 'reviews']) expect((await request(app).get(`/api/users/${reviewer.username}/activity?type=${type}`)).status).toBe(403);

    // A private profile: non-friends get 403 on every tab, the owner still 200
    await reviewer.agent.patch('/api/me/settings/privacy').send({ profileVisibility: 'only_me' }).expect(200);
    for (const type of ['overview', 'posts']) expect((await finder.agent.get(`/api/users/${reviewer.username}/activity?type=${type}`)).status).toBe(403);
    await activity(reviewer, reviewer, 'overview');
    await reviewer.agent.patch('/api/me/settings/privacy').send({ profileVisibility: 'everyone', showTables: true, showUpvoted: false, showReviews: true }).expect(200);
  });
});

// ------------------------------------------------------------------ Part 13 gaps (not covered by the other suites)

describe('permissions and counts the flows touched', () => {
  it('only the author edits or deletes a comment through /api/posts/:id/comments/:commentId', async () => {
    const { member, lurker } = S;
    const post = (await lurker.agent.post('/api/posts').send({ title: 'Who has a spare Cal ID lanyard', label: 'general' })).body.post;
    const c = (await member.agent.post(`/api/posts/${post.id}/comments`).send({ text: 'I do, Doe lobby at 3.' })).body.comment;
    const hijack = await lurker.agent.patch(`/api/posts/${post.id}/comments/${c.id}`).send({ text: 'mine now' });
    expect([403, 404]).toContain(hijack.status);
    expect([403, 404]).toContain((await lurker.agent.delete(`/api/posts/${post.id}/comments/${c.id}`)).status);
    expect((await request(app).patch(`/api/posts/${post.id}/comments/${c.id}`).send({ text: 'x' })).status).toBe(401);
    const ok = await member.agent.patch(`/api/posts/${post.id}/comments/${c.id}`).send({ text: 'I do, Doe lobby at 4.' });
    expect(ok.status).toBe(200);
    expect((await get(lurker, `/api/posts/${post.id}/comments`)).body.comments[0]).toMatchObject({ text: 'I do, Doe lobby at 4.', edited: true });
  });

  it('a crosspost into a private Table never changes the public original’s crosspostCount (create or delete)', async () => {
    const { insider, lurker } = S;
    const original = (await insider.agent.post('/api/posts').send({ title: 'Free printing in the Haas lab tonight', label: 'general' })).body.post;
    const xp = await lurker.agent.post(`/api/posts/${original.id}/crosspost`).send({ table: 't/quietpsetpod' });
    expect(xp.status).toBe(201);
    expect((await Thread.findById(original.id)).crosspostCount).toBe(0);
    const pub = await lurker.agent.post(`/api/posts/${original.id}/crosspost`).send({ table: 't/econ101a' });
    expect(pub.status).toBe(201);
    expect((await get(S.outsider, `/api/posts/${original.id}`)).body.post.crosspostCount).toBe(1);
    expect((await lurker.agent.delete(`/api/posts/${xp.body.post.id}`)).status).toBe(200);
    expect((await Thread.findById(original.id)).crosspostCount).toBe(1); // the private one wasn't counted, so no decrement
    expect((await lurker.agent.delete(`/api/posts/${pub.body.post.id}`)).status).toBe(200);
    expect((await Thread.findById(original.id)).crosspostCount).toBe(0);
  });
});
