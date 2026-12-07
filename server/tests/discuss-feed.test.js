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
import { hotScore } from '../src/discuss/contract.js';
import { formulaFeed, risingScores, newPostCount } from '../src/lib/discussFeed.js';
import {
  forYouPosts, explainPosts, postParams, applyDiversity, decayFactor, predictActions, weightedScore, adjustmentsFor,
  seenFilter, crosspostFilter, tableAccessFilter, blockedAuthorFilter, baseMatch, freshInNetworkFactor, servedHash, encodeForYouCursor, decodeForYouCursor, suggestTables, pickTrending,
} from '../src/recommend/posts/index.js';

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const oid = () => new mongoose.Types.ObjectId();
const ids = (items) => items.filter((i) => i.kind === 'post').map((i) => i.id);

let mongo;
let app;
let now;
const t = {}; // demo Tables by handleLower
const people = {}; // demo users by first name

async function signUp(n) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/signup').send({
    email: `df${n}@berkeley.edu`, username: `df_${n}`, password: `quiet-carrel-${n}0x`,
    firstName: 'Feed', lastName: 'Tester', birthday: '2005-04-02', gradYear: null, major: '', acceptTerms: true,
  });
  expect(res.status).toBe(201);
  return { agent, user: await User.findOne({ usernameLower: `df_${n}` }) };
}

/** Every page of a feed through the API. */
async function allPages(agent, qs, max = 20) {
  const items = [];
  let cursor = null;
  for (let i = 0; i < max; i += 1) {
    const res = await agent.get(`/api/discuss/feed?${qs}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    expect(res.status).toBe(200);
    items.push(...res.body.items);
    cursor = res.body.nextCursor;
    if (!cursor) break;
  }
  return items;
}

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('calspots-discuss-feed-test'));
  app = createApp();
  await Promise.all([Table, TableMember, Follow, PostView, PostHide, PostFollow, Thread, Comment, Event].map((m) => m.init()));
  await syncSeedSpots();
  await runDiscussMigrations();
  now = new Date();
  await seedDemo({ now });
  for (const x of await Table.find().lean()) t[x.handleLower] = x;
  for (const u of await User.find({ isDemo: true }).sort({ createdAt: 1 }).lean()) if (!people[u.firstName]) people[u.firstName] = u;
});
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });

describe('formula feeds (Hot, New, Top, Rising)', () => {
  it('New is newest first and pages without repeats', async () => {
    const { agent } = await signUp(1);
    const items = await allPages(agent, 'feed=all&sort=new');
    expect(items.length).toBeGreaterThan(30);
    expect(new Set(ids(items)).size).toBe(items.length);
    const times = items.map((i) => new Date(i.createdAt).getTime());
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });

  it('Hot follows the stored hot score; Top respects the time window and score order', async () => {
    const { agent } = await signUp(2);
    const hot = (await agent.get('/api/discuss/feed?feed=all&sort=hot')).body;
    expect(hot.items.length).toBe(25);
    const stored = new Map((await Post.find({ _id: { $in: ids(hot.items) } }, { hotScore: 1 }).lean()).map((p) => [String(p._id), p.hotScore]));
    const scores = ids(hot.items).map((id) => stored.get(id));
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);

    const day = await allPages(agent, 'feed=all&sort=top&time=day');
    const week = await allPages(agent, 'feed=all&sort=top&time=week');
    const all = await allPages(agent, 'feed=all&sort=top&time=all');
    expect(day.length).toBeGreaterThan(0);
    expect(day.length).toBeLessThan(week.length);
    expect(week.length).toBeLessThan(all.length);
    expect(day.every((p) => now - new Date(p.createdAt) <= DAY + 60000)).toBe(true);
    expect(week.every((p) => now - new Date(p.createdAt) <= 7 * DAY + 60000)).toBe(true);
    for (const list of [day, week, all]) {
      const s = list.map((p) => p.score);
      expect([...s].sort((a, b) => b - a)).toEqual(s);
    }
  });

  it('Rising ranks young posts by recent votes and comments, and never posts over 24 h old', async () => {
    const author = people.Maya;
    const mk = (title, hoursAgo) => Post.create({ title, body: 'x', author: author._id, tables: [t.general._id], createdAt: new Date(Date.now() - hoursAgo * HOUR), hotScore: hotScore(0, 0, new Date(Date.now() - hoursAgo * HOUR)) });
    const fast = await mk('Rising fast test post', 1);
    const slow = await mk('Rising slow test post', 1);
    const old = await mk('Rising old test post', 30);
    const voters = Object.values(people).slice(0, 8);
    const at = new Date(Date.now() - 30 * 60000);
    await Event.insertMany([
      ...voters.map((v) => ({ user: v._id, post: fast._id, table: t.general._id, type: 'post_vote', value: 1, at })),
      ...voters.slice(0, 2).map((v) => ({ user: v._id, post: slow._id, table: t.general._id, type: 'post_vote', value: 1, at })),
      ...voters.map((v) => ({ user: v._id, post: old._id, table: t.general._id, type: 'post_vote', value: 1, at })),
    ]);
    const scores = await risingScores({ force: true });
    expect(scores.get(String(fast._id))).toBeGreaterThan(scores.get(String(slow._id)));
    expect(scores.has(String(old._id))).toBe(false);
    expect((await Post.findById(fast._id).lean()).risingScore).toBeCloseTo(scores.get(String(fast._id)), 6); // stored for Table pages

    const { agent } = await signUp(3);
    const res = await agent.get('/api/discuss/feed?feed=all&sort=rising');
    expect(res.status).toBe(200);
    const list = ids(res.body.items);
    expect(list.indexOf(String(fast._id))).toBeGreaterThanOrEqual(0);
    expect(list.indexOf(String(fast._id))).toBeLessThan(list.indexOf(String(slow._id)));
    expect(list).not.toContain(String(old._id));
    expect(res.body.items.every((p) => now - new Date(p.createdAt) < DAY + HOUR)).toBe(true);
    await Post.deleteMany({ _id: { $in: [fast._id, slow._id, old._id] } });
    await Event.deleteMany({ post: { $in: [fast._id, slow._id, old._id] } });
  });

  it('rejects a cursor from another feed or sort', async () => {
    const { agent } = await signUp(4);
    const first = await agent.get('/api/discuss/feed?feed=all&sort=new');
    const res = await agent.get(`/api/discuss/feed?feed=all&sort=hot&cursor=${encodeURIComponent(first.body.nextCursor)}`);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('bad_cursor');
  });
});

describe('Popular and All visibility', () => {
  const tablesOf = (items) => new Set(items.flatMap((p) => (p.tables || [p.table]).map((x) => x.handle.toLowerCase())));
  it('Popular is public Tables only; All adds restricted ones; private Tables never (even for members)', async () => {
    const { agent } = await signUp(5);
    const popular = await allPages(agent, 'feed=popular&sort=new');
    const all = await allPages(agent, 'feed=all&sort=new');
    expect(tablesOf(popular).has('spotupdates')).toBe(false);
    expect(tablesOf(all).has('spotupdates')).toBe(true);
    for (const list of [popular, all]) expect(tablesOf(list).has('thursdaypsetcrew')).toBe(false);
    // A member of the private Table still doesn't get it in All (unpersonalized); Home has it.
    const member = await User.findById(people.Sofia._id);
    const allForMember = await formulaFeed({ viewer: member, feed: 'all', sort: 'new', limit: 200 });
    expect(tablesOf(allForMember.items).has('thursdaypsetcrew')).toBe(false);
    const home = await formulaFeed({ viewer: member, feed: 'home', sort: 'new', limit: 200 });
    expect(tablesOf(home.items).has('thursdaypsetcrew')).toBe(true);
    // Signed out works for Popular / All, not Home.
    expect((await request(app).get('/api/discuss/feed?feed=popular')).status).toBe(200);
    expect((await request(app).get('/api/discuss/feed?feed=home&sort=new')).status).toBe(401);
  });

  it('Home (by formula) is joined Tables + friends + follows; hidden posts and named posts by blocked authors never show', async () => {
    const { agent, user } = await signUp(6);
    expect((await agent.get('/api/discuss/feed?feed=home&sort=new')).body.items).toEqual([]);
    await TableMember.create({ table: t.cs61b._id, user: user._id });
    await Follow.create({ follower: user._id, following: people.Chloe._id });
    const items = await allPages(agent, 'feed=home&sort=new');
    expect(items.length).toBeGreaterThan(0);
    const posts = await Post.find({ _id: { $in: ids(items) } }).lean();
    expect(posts.every((p) => p.tables.some((x) => String(x) === String(t.cs61b._id)) || (String(p.author) === String(people.Chloe._id) && !p.isAnonymous))).toBe(true);
    const hide = posts[0];
    await PostHide.create({ user: user._id, post: hide._id });
    const anon = await Post.create({ title: 'Anonymous: is the 61B midterm curved?', body: 'x', author: people.Chloe._id, isAnonymous: true, tables: [t.cs61b._id], hotScore: hotScore(0, 0, new Date()) });
    await User.updateOne({ _id: user._id }, { $set: { blocked: [people.Chloe._id] } });
    const after = await allPages(agent, 'feed=home&sort=new');
    expect(ids(after)).not.toContain(String(hide._id));
    const named = (await Post.find({ _id: { $in: ids(after) }, isAnonymous: { $ne: true } }, { author: 1 }).lean()).map((p) => String(p.author));
    expect(named).not.toContain(String(people.Chloe._id));
    // Anonymous posts are never filtered by blocks (leaving them out would tell who wrote them)
    expect(ids(after)).toContain(String(anon._id));
    expect(ids(await allPages(agent, 'feed=all&sort=new'))).toContain(String(anon._id));
    await Post.deleteOne({ _id: anon._id });
  });
});

describe('For You (Home)', () => {
  it('returns post cards with reasons and blend cards; pages never repeat', async () => {
    const sofia = await User.findById(people.Sofia._id);
    const page1 = await forYouPosts({ viewer: sofia, now });
    expect(page1.items.length).toBeGreaterThan(20);
    expect(page1.newSince).toBe(now.toISOString());
    const blend = page1.items.find((i) => i.kind === 'tables_suggestion');
    expect(blend).toBeTruthy();
    expect(blend.id).toBe('tables_suggestion:1');
    expect(blend.tables.length).toBeGreaterThan(0);
    expect(blend.tables.length).toBeLessThanOrEqual(3);
    const joined = new Set((await TableMember.find({ user: sofia._id, status: 'active' }).lean()).map((m) => String(m.table)));
    expect(blend.tables.every((x) => !joined.has(x.id) && x.type !== 'private' && x.reason)).toBe(true);
    const trending = page1.items.find((i) => i.kind === 'trending_post');
    expect(trending?.post?.kind).toBe('post');
    expect(page1.items.filter((i) => i.kind === 'post').some((p) => p.reason)).toBe(true);

    expect(page1.nextCursor).toBeTruthy();
    const page2 = await forYouPosts({ viewer: sofia, cursor: page1.nextCursor });
    const first = new Set([...ids(page1.items), trending?.post?.id].filter(Boolean));
    expect(ids(page2.items).some((id) => first.has(id))).toBe(false);
    expect(page2.newSince).toBe(page1.newSince);
  });

  it('filters hidden, blocked, seen and own posts, and anything older than a week', async () => {
    const { agent, user } = await signUp(7);
    for (const h of ['econ101a', 'latenight', 'moffitt', 'finals', 'general']) await TableMember.create({ table: t[h]._id, user: user._id });
    const before = (await agent.get('/api/discuss/feed?feed=home')).body; // default sort for Home = For You
    const list = ids(before.items);
    expect(list.length).toBeGreaterThan(10);
    const [hide, seen, opened] = list;
    const blockedAuthor = (await Post.findOne({ _id: { $in: list.slice(3) }, isAnonymous: { $ne: true }, author: { $ne: null } }).lean()).author;
    await PostHide.create({ user: user._id, post: hide });
    await User.updateOne({ _id: user._id }, { $set: { blocked: [blockedAuthor] } });
    // Seen through the events endpoint: an impression and an open.
    await agent.post('/api/events').send({ events: [{ type: 'post_impression', postId: seen, surface: 'feed' }, { type: 'post_open', postId: opened, surface: 'post' }] }).expect(204);
    expect(await PostView.countDocuments({ user: user._id })).toBe(2);
    expect((await PostView.findOne({ user: user._id, post: opened }).lean()).opened).toBe(true);
    const mine = await Post.create({ title: 'My own post', body: 'x', author: user._id, tables: [t.econ101a._id], hotScore: hotScore(0, 0, new Date()) });

    const viewer = await User.findById(user._id);
    const out = await explainPosts({ viewer, now: new Date() });
    const shown = ids(out.items);
    expect(shown).not.toContain(hide);
    expect(shown).not.toContain(opened);
    expect(shown).not.toContain(String(mine._id));
    const authors = (await Post.find({ _id: { $in: shown }, isAnonymous: { $ne: true } }, { author: 1 }).lean()).map((p) => String(p.author));
    expect(authors).not.toContain(String(blockedAuthor)); // named posts only: anonymous ones are never filtered by blocks
    const removedBy = new Map(out.debug.removed.map((r) => [r.id, r.filter]));
    expect(removedBy.get(hide)).toBe('hidden');
    expect(removedBy.get(opened)).toBe('previously_seen');
    expect(removedBy.get(String(mine._id))).toBe('own_posts');
    // Seen (only scrolled past) comes back only when the feed would run dry; here it is either gone or marked seen.
    const seenRank = out.debug.ranked.find((r) => r.id === seen);
    if (seenRank) expect(seenRank.signals.seen).toBe(1);
    const created = await Post.find({ _id: { $in: shown } }, { createdAt: 1 }).lean();
    expect(created.every((p) => Date.now() - p.createdAt <= 7 * DAY)).toBe(true);
  });

  it('never shows private-Table posts to non-members (any page), but does to members', async () => {
    const crew = t.thursdaypsetcrew;
    const crewPosts = new Set((await Post.find({ tables: crew._id }, { _id: 1 }).lean()).map((p) => String(p._id)));
    expect(crewPosts.size).toBeGreaterThan(0);
    const members = new Set((await TableMember.find({ table: crew._id, status: 'active' }).lean()).map((m) => String(m.user)));
    for (const name of ['Daniel', 'Mateo', 'Maya', 'Ethan']) { // pending, invited and unrelated students
      const u = await User.findById(people[name]._id);
      expect(members.has(String(u._id))).toBe(false);
      let cursor = null;
      for (let i = 0; i < 6; i += 1) {
        const page = await forYouPosts({ viewer: u, cursor, now });
        const all = page.items.flatMap((x) => (x.kind === 'post' ? [x.id] : x.kind === 'trending_post' ? [x.post.id] : []));
        expect(all.some((id) => crewPosts.has(id))).toBe(false);
        expect(page.items.filter((x) => x.kind === 'tables_suggestion').flatMap((x) => x.tables).some((x) => x.id === String(crew._id))).toBe(false);
        cursor = page.nextCursor;
        if (!cursor) break;
      }
    }
    const grace = await User.findById(people.Grace._id);
    const out = await explainPosts({ viewer: grace, now });
    expect(out.debug.ranked.some((r) => crewPosts.has(r.id)) || out.debug.removed.some((r) => crewPosts.has(r.id))).toBe(true);
  });

  it('spreads the first page across Tables and authors', async () => {
    const maya = await User.findById(people.Maya._id);
    const page = await forYouPosts({ viewer: maya, now });
    const top = page.items.filter((i) => i.kind === 'post').slice(0, 12);
    const tables = top.map((p) => p.table.id);
    const perTable = Math.max(...tables.map((x) => tables.filter((y) => y === x).length));
    expect(new Set(tables).size).toBeGreaterThanOrEqual(5);
    expect(perTable).toBeLessThanOrEqual(4);
    const named = top.filter((p) => p.author?.id).map((p) => p.author.id);
    expect(Math.max(...named.map((x) => named.filter((y) => y === x).length))).toBeLessThanOrEqual(3);
  });

  it('different demo students get different For You', async () => {
    const tops = [];
    for (const name of ['Maya', 'Ethan', 'Sofia', 'Priya', 'Omar', 'Hana']) {
      const u = await User.findById(people[name]._id);
      tops.push(ids((await forYouPosts({ viewer: u, now })).items).slice(0, 10).join(','));
    }
    expect(new Set(tops).size).toBe(tops.length);
  });

  it('a bad For You cursor is a 400', async () => {
    const { agent } = await signUp(8);
    const res = await agent.get('/api/discuss/feed?feed=home&sort=for_you&cursor=nope');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('bad_cursor');
  });
});

describe('new-count', () => {
  it('counts posts in the feed after newSince, not your own, and needs a date', async () => {
    const { agent, user } = await signUp(9);
    await TableMember.create({ table: t.math1a._id, user: user._id });
    const feed = (await agent.get('/api/discuss/feed?feed=home&sort=new')).body;
    expect((await agent.get(`/api/discuss/feed/new-count?since=${feed.newSince}`)).body).toEqual({ count: 0 });
    const later = new Date(new Date(feed.newSince).getTime() + 1000);
    await Post.create({ title: 'Someone else posted', body: 'x', author: people.Maya._id, tables: [t.math1a._id], createdAt: later });
    await Post.create({ title: 'I posted', body: 'x', author: user._id, tables: [t.math1a._id], createdAt: later });
    await Post.create({ title: 'Elsewhere', body: 'x', author: people.Maya._id, tables: [t.unit2._id], createdAt: later });
    expect((await agent.get(`/api/discuss/feed/new-count?since=${feed.newSince}`)).body).toEqual({ count: 1 });
    expect((await agent.get(`/api/discuss/feed/new-count?since=${feed.newSince}&feed=all`)).body.count).toBe(2);
    expect(await newPostCount({ viewer: user, feed: 'all', since: new Date(feed.newSince) })).toBe(2);
    expect((await agent.get('/api/discuss/feed/new-count?since=yesterday')).status).toBe(400);
  });
});

describe('events', () => {
  it('accepts post events next to spot events and ignores unknown posts', async () => {
    const { agent, user } = await signUp(10);
    const post = await Post.findOne({ status: 'active', tables: t.general._id }).lean();
    await agent.post('/api/events').send({ type: 'post_dwell', postId: String(post._id), ms: 4200, surface: 'post' }).expect(204);
    await agent.post('/api/events').set('Content-Type', 'text/plain').send(JSON.stringify({ type: 'post_impression', postId: String(oid()) })).expect(204);
    await agent.post('/api/events').send({ type: 'post_vote', postId: String(post._id) }).expect(400); // server-only type
    const ev = await Event.find({ user: user._id }).lean();
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ type: 'post_dwell', ms: 4200, surface: 'post', spot: null });
    expect(String(ev[0].table)).toBe(String(post.tables[0]));
    expect(await PostView.countDocuments({ user: user._id })).toBe(0); // dwell alone doesn't mark seen
  });
});

describe('For You: fresh in-network posts', () => {
  it('a brand-new post from a joined Table or a followed person lands on page 1 for every demo student', async () => {
    const students = await User.find({ isDemo: true }).sort({ createdAt: 1 }).limit(12).lean();
    const ranks = [];
    for (const viewer of students) {
      const joined = await TableMember.find({ user: viewer._id, status: 'active' }).lean();
      const banned = new Set((await TableMember.find({ user: viewer._id, status: 'banned' }).lean()).map((m) => String(m.table)));
      const joinedSet = new Set(joined.map((m) => String(m.table)));
      // The followed person's post goes in a public Table the viewer hasn't joined (so only the follow brings it in)
      const elsewhere = Object.values(t).find((x) => x.type === 'public' && !x.isSystem && !joinedSet.has(String(x._id)) && !banned.has(String(x._id)));
      const table = joined.map((m) => Object.values(t).find((x) => String(x._id) === String(m.table))).find((x) => x && x.type !== 'private' && !x.isSystem);
      const follow = await Follow.findOne({ follower: viewer._id }).lean();
      const author = students.find((u) => String(u._id) !== String(viewer._id) && (!follow || String(u._id) !== String(follow.following)));
      const fresh = [];
      if (table) fresh.push(await Post.create({ title: `Fresh in t/${table.handle}`, body: 'Just posted', author: author._id, tables: [table._id], hotScore: hotScore(0, 0, new Date()), createdAt: new Date(Date.now() - 20 * 60 * 1000) }));
      if (follow && elsewhere) fresh.push(await Post.create({ title: 'Fresh from someone I follow', body: 'Just posted', author: follow.following, tables: [elsewhere._id], hotScore: hotScore(0, 0, new Date()), createdAt: new Date(Date.now() - 2 * 3600 * 1000) }));
      if (!fresh.length) continue;
      const page = await forYouPosts({ viewer: await User.findById(viewer._id), now: new Date() });
      const order = ids(page.items);
      for (const p of fresh) ranks.push({ who: viewer.firstName, title: p.title, rank: order.indexOf(String(p._id)) });
      await Post.deleteMany({ _id: { $in: fresh.map((p) => p._id) } });
    }
    expect(ranks.length).toBeGreaterThan(5);
    // Page 1 = the first 25 posts (with the boost they rank about 2nd to 16th here)
    const missed = ranks.filter((r) => r.rank < 0 || r.rank >= 25);
    expect(missed).toEqual([]);
  });

  it('the boost is full for 12 hours, eases to nothing at 24, and only counts the viewer’s own sources', () => {
    const { boost } = postParams.MULTIPLIERS.freshInNetwork;
    expect(freshInNetworkFactor(1)).toBe(boost);
    expect(freshInNetworkFactor(12)).toBe(boost);
    expect(freshInNetworkFactor(18)).toBeCloseTo(1 + (boost - 1) / 2);
    expect(freshInNetworkFactor(24)).toBe(1);
    expect(freshInNetworkFactor(100)).toBe(1);
    const q = { now: new Date(), seed: 's' };
    const post = { _id: 'p', createdAt: new Date(Date.now() - 3600 * 1000) };
    expect(adjustmentsFor(q, { id: 'p', post, sources: [{ name: 'tables' }] }).freshInNetwork).toBe(boost);
    expect(adjustmentsFor(q, { id: 'p', post, sources: [{ name: 'popular' }] }).freshInNetwork).toBeUndefined();
    expect(adjustmentsFor(q, { id: 'p', post, sources: [{ name: 'friend_activity' }] }).freshInNetwork).toBeUndefined();
  });
});

describe('pipeline stages (pure)', () => {
  const q = (extra = {}) => ({
    now: new Date(), seed: 's', joined: new Set(), banned: new Set(), hiddenTables: new Set(), tables: new Map(), friends: new Set(), follows: new Set(),
    history: { seen: new Map(), hidden: new Set(), hiddenLater: new Set(), tableActions: new Map(), authorActions: new Map(), tableNegative: new Map(), authorNegative: new Map() },
    ...extra,
  });
  const cand = (id, author, table, score = 1, sources = [{ name: 'tables', strength: 1 }]) => ({ id, score, sources, post: { _id: id, author, tables: [table], createdAt: new Date() }, hyd: { homeTable: table } });

  it('blocks drop named posts only: anonymous posts by a blocked author stay', () => {
    const named = cand('n', 'bad', 'T');
    const anon = { ...cand('a', 'bad', 'T'), post: { ...cand('a', 'bad', 'T').post, isAnonymous: true } };
    const other = cand('o', 'ok', 'T');
    const res = blockedAuthorFilter.filter(q({ blockedIds: new Set(['bad']) }), [named, anon, other]);
    expect(res.kept.map((c) => c.id)).toEqual(['a', 'o']);
    expect(res.removed.map((c) => c.id)).toEqual(['n']);
    const m = baseMatch(q({ blockedIds: new Set([String(oid())]), snapshotAt: new Date() }));
    expect(m.$or).toEqual([{ isAnonymous: true }, { author: { $nin: [expect.anything()] } }]);
    expect(m).not.toHaveProperty('author');
  });

  it('diversity decays repeated authors and Tables', () => {
    const list = [cand('a1', 'u1', 'T1', 10), cand('a2', 'u1', 'T1', 9.9), cand('a3', 'u1', 'T1', 9.8), cand('b1', 'u2', 'T2', 6), cand('c1', 'u3', 'T3', 5)];
    const out = applyDiversity(list).map((c) => c.id);
    expect(out[0]).toBe('a1');
    expect(out.indexOf('b1')).toBeLessThan(out.indexOf('a2'));
    expect(out.indexOf('c1')).toBeLessThan(out.indexOf('a3'));
    expect(decayFactor(0, 0.5, 0.2)).toBe(1);
    expect(decayFactor(1, 0.5, 0.2)).toBeCloseTo(0.6);
  });

  it('value model: negative actions pull the score down; OON discount and new-author boost', () => {
    const good = predictActions({ member: 1, tableAffinity: 1, quality: 1, friendActivity: 1 });
    const bad = predictActions({ negative: 1, downvoted: 1 });
    expect(weightedScore(good)).toBeGreaterThan(weightedScore(bad));
    expect(Object.keys(postParams.ACTION_WEIGHTS).sort()).toEqual(['comment', 'downvote', 'hide', 'open', 'report', 'save', 'share', 'upvote']);
    expect(['hide', 'report', 'downvote'].every((a) => postParams.ACTION_WEIGHTS[a] < 0)).toBe(true);
    const oon = adjustmentsFor(q(), { id: 'x', sources: [{ name: 'popular' }], hyd: {} });
    expect(oon.outOfNetwork).toBe(postParams.MULTIPLIERS.popularOnly);
    expect(adjustmentsFor(q(), { id: 'x', sources: [{ name: 'tables' }], hyd: {} }).outOfNetwork).toBeUndefined();
    expect(adjustmentsFor(q(), { id: 'x', sources: [{ name: 'tables' }], hyd: { newAuthor: true, impressions: 2 } }).newAuthor).toBe(postParams.MULTIPLIERS.newAuthor);
  });

  it('seen backup filter, crosspost dedupe and Table access', () => {
    const seen = new Map([['s1', { opened: false, seenAt: new Date(1) }], ['s2', { opened: true, seenAt: new Date(2) }]]);
    const few = seenFilter.filter(q({ history: { ...q().history, seen } }), [cand('n1', 'u', 'T'), cand('s1', 'u', 'T'), cand('s2', 'u', 'T')]);
    expect(few.kept.map((c) => c.id)).toEqual(['n1', 's1']); // feed would run dry: the scrolled-past one returns
    expect(few.kept[1].hyd.seen).toBe(true);
    expect(few.removed.map((c) => c.id)).toEqual(['s2']); // opened never returns

    const orig = cand('o', 'u', 'T');
    const xp = { ...cand('x', 'v', 'T2'), post: { ...cand('x', 'v', 'T2').post, crosspostOf: 'o' } };
    expect(crosspostFilter.filter(q(), [orig, xp]).kept.map((c) => c.id)).toEqual(['o']);
    const seenOrig = crosspostFilter.filter(q({ history: { ...q().history, seen: new Map([['o', { opened: true }]]) } }), [xp]);
    expect(seenOrig.kept).toEqual([]);

    const tables = new Map([['T', { _id: 'T', type: 'public' }], ['P', { _id: 'P', type: 'private' }]]);
    const res = tableAccessFilter.filter(q({ tables }), [cand('a', 'u', 'T'), { ...cand('b', 'u', 'T'), post: { _id: 'b', tables: ['T', 'X'] } }]);
    expect(res.kept.map((c) => c.id)).toEqual(['a']);
  });

  it('cursor round-trips the served set; blend helpers skip joined / private Tables', () => {
    const served = new Set([servedHash('a'), servedHash('b')]);
    const c = decodeForYouCursor(encodeForYouCursor({ now: new Date(5), snapshotAt: new Date(6), seed: 's', page: 2, served }));
    expect(c.served).toEqual(served);
    expect(c.page).toBe(2);
    expect(() => decodeForYouCursor('junk')).toThrow();

    const tables = new Map([['A', { _id: 'A', type: 'public', memberCount: 9 }], ['B', { _id: 'B', type: 'private', memberCount: 50 }], ['C', { _id: 'C', type: 'public', memberCount: 3 }]]);
    const s = suggestTables(q({ tables, joined: new Set(['A']), similarTables: [{ id: 'B', strength: 1 }, { id: 'C', strength: 0.5 }], friendsInTable: new Map([['C', 2]]) }));
    expect(s.map((x) => x.table._id)).toEqual(['C']);
    expect(s[0].reason).toBe('2 friends are members');

    const tq = q({ tables: new Map([['T', { type: 'public' }], ['P', { type: 'private' }]]) });
    const rest = [{ ...cand('r1', 'u', 'T'), hyd: { homeTable: 'T' } }, { ...cand('r2', 'u', 'P'), hyd: { homeTable: 'P' } }];
    expect(pickTrending(tq, rest, new Map([['r1', 1], ['r2', 5]])).id).toBe('r1');
  });
});
