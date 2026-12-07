import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Table, TableMember } from '../src/models/Table.js';
import { Follow, PostView, PostHide, PostFollow } from '../src/models/Social.js';
import { Thread, Post, Comment } from '../src/models/Post.js';
import { Event } from '../src/models/Discover.js';
import { syncSeedSpots } from '../src/seed.js';
import { seedDemo } from '../src/demo/generate.js';
import { runDiscussMigrations } from '../src/lib/migrations.js';
import { parseSearch, rankTable, searchDiscuss, suggestDiscuss } from '../src/lib/discussSearch.js';

let mongo;
let app;
let agent;
let me;
const t = {};
const people = {};
let crewPosts;

const search = (qs) => agent.get(`/api/discuss/search?${qs}`);

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('calspots-discuss-search-test'));
  app = createApp();
  await Promise.all([Table, TableMember, Follow, PostView, PostHide, PostFollow, Thread, Comment, Event].map((m) => m.init()));
  await syncSeedSpots();
  await runDiscussMigrations();
  await seedDemo({ now: new Date() });
  for (const x of await Table.find().lean()) t[x.handleLower] = x;
  for (const u of await User.find({ isDemo: true }).sort({ createdAt: 1 }).lean()) if (!people[u.firstName]) people[u.firstName] = u;
  crewPosts = new Set((await Post.find({ tables: t.thursdaypsetcrew._id }, { _id: 1 }).lean()).map((p) => String(p._id)));
  agent = request.agent(app);
  const res = await agent.post('/api/auth/signup').send({
    email: 'ds1@berkeley.edu', username: 'ds_searcher', password: 'quiet-carrel-search0x',
    firstName: 'Sam', lastName: 'Searcher', birthday: '2005-04-02', gradYear: null, major: '', acceptTerms: true,
  });
  expect(res.status).toBe(201);
  me = await User.findOne({ usernameLower: 'ds_searcher' });
});
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });

describe('parsing and Table ranking (pure)', () => {
  it('t/ and @ modes, folding, too-short text', () => {
    expect(parseSearch('t/Econ')).toMatchObject({ mode: 'tables', compact: 'econ', tooShort: false });
    expect(parseSearch('@maya')).toMatchObject({ mode: 'people', compact: 'maya' });
    expect(parseSearch('  Café Strada ')).toMatchObject({ mode: null, text: 'cafe strada', compact: 'cafestrada' });
    expect(parseSearch('e').tooShort).toBe(true);
    expect(parseSearch('t/e').tooShort).toBe(false);
  });
  it('tiers: exact, starts with, word prefix, text, typo', () => {
    const econ = { handleLower: 'econ101a', handle: 'Econ101A', displayName: 'ECON 101A' };
    expect(rankTable(econ, parseSearch('econ101a'))).toBe(1);
    expect(rankTable(econ, parseSearch('ECON 101A'))).toBe(1);
    expect(rankTable(econ, parseSearch('econ'))).toBe(2);
    expect(rankTable({ handleLower: 'latenight', handle: 'latenight', displayName: 'Late Night Study' }, parseSearch('night study'))).toBe(3);
    expect(rankTable(econ, parseSearch('microeconomics'), true)).toBe(4);
    expect(rankTable(econ, parseSearch('econ10a'))).toBe(5);
    expect(rankTable(econ, parseSearch('ecno101a'))).toBe(5);
    expect(rankTable(econ, parseSearch('physics'))).toBeNull();
  });
});

describe('Tables', () => {
  it('exact handle first, then prefixes', async () => {
    const res = await search('q=finals&type=tables');
    expect(res.status).toBe(200);
    expect(res.body.type).toBe('tables');
    expect(res.body.items[0].handle).toBe('finals');
    const moffitt = await search('q=moffitt&type=tables');
    expect(moffitt.body.items[0].handle).toBe('moffitt');
    const econ = await search('q=econ&type=tables');
    expect(econ.body.items[0].handle).toBe('Econ101A');
    expect(econ.body.items[0]).toMatchObject({ memberCount: expect.any(Number), membership: null, category: 'class' });
  });
  it('small typos: "econ10a" finds t/Econ101A', async () => {
    const res = await search('q=econ10a&type=tables');
    expect(res.body.items[0]?.handle).toBe('Econ101A');
    const t2 = await search(`q=${encodeURIComponent('t/latenite')}`);
    expect(t2.body.items.map((x) => x.handle)).toContain('latenight');
  });
  it('"t/" searches only Tables, whatever type is asked', async () => {
    const res = await search(`q=${encodeURIComponent('t/math')}&type=posts`);
    expect(res.body.type).toBe('tables');
    expect(res.body.items.length).toBeGreaterThan(0);
    expect(res.body.items.every((x) => x.handle && x.memberCount !== undefined && !x.title)).toBe(true);
    expect(res.body.items[0].handle).toBe('Math1A');
  });
  it('private Tables never show for non-members, and do for members', async () => {
    for (const q of ['ThursdayPsetCrew', 'pset', 'thursday pset crew']) {
      const res = await search(`q=${encodeURIComponent(q)}&type=tables`);
      expect(res.body.items.map((x) => x.handle)).not.toContain('ThursdayPsetCrew');
    }
    const sofia = await User.findById(people.Sofia._id);
    const mine = await searchDiscuss({ viewer: sofia, q: 'ThursdayPsetCrew', type: 'tables' });
    expect(mine.items[0].handle).toBe('ThursdayPsetCrew');
    expect(mine.items[0].membership.status).toBe('active');
    // A pending requester is not a member yet.
    const daniel = await User.findById(people.Daniel._id);
    expect((await searchDiscuss({ viewer: daniel, q: 'ThursdayPsetCrew', type: 'tables' })).items.map((x) => x.handle)).not.toContain('ThursdayPsetCrew');
  });
});

describe('People', () => {
  it('"@" searches only people (same search as Friends), exact username first', async () => {
    const maya = people.Maya;
    const res = await search(`q=${encodeURIComponent(`@${maya.username}`)}&type=tables`);
    expect(res.body.type).toBe('people');
    expect(res.body.items[0].username).toBe(maya.username);
    expect(res.body.items.every((p) => p.username && p.relationship)).toBe(true);
    const named = await search(`q=${encodeURIComponent(`${maya.firstName} ${maya.lastName}`)}&type=people`);
    expect(named.body.items.map((p) => p.username)).toContain(maya.username);
  });
});

describe('Posts and comments', () => {
  it('finds posts by title words and keeps private-Table posts out', async () => {
    const res = await search('q=scantrons&type=posts');
    expect(res.body.items.length).toBeGreaterThan(0);
    expect(res.body.items[0]).toMatchObject({ kind: 'post' });
    expect(res.body.items[0].title.toLowerCase()).toContain('scantron');
    for (const q of ['Main Stacks', 'least sure', 'Q3', 'my place']) {
      const r = await search(`q=${encodeURIComponent(q)}&type=posts`);
      expect(r.body.items.some((p) => crewPosts.has(p.id))).toBe(false);
    }
    const grace = await User.findById(people.Grace._id);
    const member = await searchDiscuss({ viewer: grace, q: 'least sure', type: 'posts' });
    expect(member.items.some((p) => crewPosts.has(p.id))).toBe(true);
  });
  it('sort new orders by time; search inside a Table stays in it; a hidden Table 404s', async () => {
    const res = await search('q=study&type=posts&sort=new');
    const times = res.body.items.map((p) => new Date(p.createdAt).getTime());
    expect(times.length).toBeGreaterThan(2);
    expect([...times].sort((a, b) => b - a)).toEqual(times);
    const inTable = await search('q=final&type=posts&table=Econ101A');
    expect(inTable.body.table.handle).toBe('Econ101A');
    expect(inTable.body.items.length).toBeGreaterThan(0);
    expect(inTable.body.items.every((p) => p.tables.some((x) => x.handle === 'Econ101A'))).toBe(true);
    expect((await search('q=final&type=posts&table=ThursdayPsetCrew')).status).toBe(404);
    expect((await search('q=final&type=posts&table=nope_nope')).status).toBe(404);
  });
  it('comments come with their post title and Table; private ones never', async () => {
    const res = await search('q=discord&type=comments');
    expect(res.body.items.length).toBeGreaterThan(0);
    const c = res.body.items[0];
    expect(c.text.toLowerCase()).toContain('discord');
    expect(c.post).toMatchObject({ id: expect.any(String), title: expect.any(String), url: expect.stringMatching(/^\/t\/.+\/posts\//) });
    expect(c.post.table.handle).toBeTruthy();
    expect(c).toMatchObject({ replies: [], isMine: false });
    const outlets = await search('q=outlets&type=comments');
    expect(outlets.body.items.some((x) => crewPosts.has(x.post.id))).toBe(false);
  });
  it('blocked people and their named posts disappear; their anonymous posts still show', async () => {
    const before = await search('q=scantrons&type=posts');
    const post = await Post.findById(before.body.items.find((p) => !p.isAnonymous).id).lean();
    const anon = await Post.create({ title: 'Anonymous scantrons question', body: 'Do the scantrons need a pencil?', author: post.author, isAnonymous: true, tables: [t.general._id] });
    await User.updateOne({ _id: me._id }, { $set: { blocked: [post.author] } });
    const after = await search('q=scantrons&type=posts');
    expect(after.body.items.map((p) => p.id)).not.toContain(String(post._id));
    expect(after.body.items.map((p) => p.id)).toContain(String(anon._id));
    const suggest = await agent.get('/api/discuss/search/suggest?q=anonymous%20scantrons');
    expect(suggest.body.posts.map((p) => p.id)).toContain(String(anon._id));
    await User.updateOne({ _id: me._id }, { $set: { blocked: [] } });
    await Post.deleteOne({ _id: anon._id });
  });
});

describe('suggest and recent searches', () => {
  it('suggest returns up to 3 Tables, posts and people', async () => {
    const res = await agent.get('/api/discuss/search/suggest?q=moffitt');
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(['people', 'posts', 'q', 'recent', 'table', 'tables']);
    expect(res.body.table).toBeNull();
    for (const k of ['tables', 'posts', 'people']) expect(res.body[k].length).toBeLessThanOrEqual(3);
    expect(res.body.tables[0].handle).toBe('moffitt');
    expect(res.body.posts.length).toBeGreaterThan(0);
    const tOnly = await agent.get(`/api/discuss/search/suggest?q=${encodeURIComponent('t/moff')}`);
    expect(tOnly.body.tables[0].handle).toBe('moffitt');
    expect(tOnly.body.posts).toEqual([]);
    expect(tOnly.body.people).toEqual([]);
    const atOnly = await agent.get(`/api/discuss/search/suggest?q=${encodeURIComponent(`@${people.Maya.username}`)}`);
    expect(atOnly.body.tables).toEqual([]);
    expect(atOnly.body.posts).toEqual([]);
    expect(atOnly.body.people[0].username).toBe(people.Maya.username);
    const viaLib = await suggestDiscuss({ viewer: me, q: 'x' });
    expect(viaLib).toEqual({ q: 'x', table: null, tables: [], posts: [], people: [], recent: [] });
  });

  it('suggest with table= keeps posts to that Table ("Search in t/x"); a Table you can’t see is ignored', async () => {
    const all = (await agent.get('/api/discuss/search/suggest?q=moffitt')).body.posts;
    const handle = all[all.length - 1].table.handle;
    const scoped = await agent.get(`/api/discuss/search/suggest?q=moffitt&table=${encodeURIComponent(handle)}`);
    expect(scoped.status).toBe(200);
    expect(scoped.body.table.handle).toBe(handle);
    expect(scoped.body.posts.length).toBeGreaterThan(0);
    expect(scoped.body.posts.every((p) => p.tables.some((x) => x.handle === handle))).toBe(true);
    expect(scoped.body.tables[0].handle).toBe('moffitt'); // Tables and people aren't scoped
    const other = Object.values(t).find((x) => x.type === 'public' && x.handle !== handle && !x.isSystem);
    const scopedOther = (await agent.get(`/api/discuss/search/suggest?q=moffitt&table=${other.handle}`)).body.posts;
    expect(scopedOther.every((p) => p.tables.some((x) => x.handle === other.handle))).toBe(true);
    const priv = Object.values(t).find((x) => x.type === 'private');
    const hidden = await agent.get(`/api/discuss/search/suggest?q=moffitt&table=${priv.handle}`);
    expect(hidden.status).toBe(200);
    expect(hidden.body.table).toBeNull();
    expect((await agent.get('/api/discuss/search/suggest?q=moffitt&table=no_such_table')).body.table).toBeNull();
  });

  it('recent searches: newest first, no duplicates, last 10, clear one or all', async () => {
    await agent.delete('/api/discuss/search/recent').expect(204);
    for (const q of ['boba', 'Moffitt', 'econ', 'moffitt']) await search(`q=${q}&type=tables`);
    let recent = (await agent.get('/api/discuss/search/suggest?q=')).body.recent;
    expect(recent.map((r) => r.q)).toEqual(['moffitt', 'econ', 'boba']);
    await search(`q=boba&type=tables&cursor=${encodeURIComponent('x')}`); // later pages don't count
    expect((await agent.get('/api/discuss/search/recent')).body.recent[0].q).toBe('moffitt');
    for (let i = 0; i < 12; i += 1) await search(`q=word${i}&type=posts`);
    recent = (await agent.get('/api/discuss/search/recent')).body.recent;
    expect(recent).toHaveLength(10);
    expect(recent[0].q).toBe('word11');
    await agent.delete('/api/discuss/search/recent?q=WORD11').expect(204);
    expect((await agent.get('/api/discuss/search/recent')).body.recent[0].q).toBe('word10');
    await agent.delete('/api/discuss/search/recent').expect(204);
    expect((await agent.get('/api/discuss/search/recent')).body.recent).toEqual([]);
  });

  it('needs sign-in', async () => {
    expect((await request(app).get('/api/discuss/search?q=moffitt')).status).toBe(401);
    expect((await request(app).get('/api/discuss/search/suggest?q=moffitt')).status).toBe(401);
  });
});
