import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Spot } from '../src/models/Spot.js';
import { Table, TableMember, ModAction, handleProblem, isReservedHandle, RESERVED_HANDLES } from '../src/models/Table.js';
import { Follow, PostView, PostHide, PostFollow, POST_VIEW_TTL_DAYS } from '../src/models/Social.js';
import { Thread, Post, Comment, Vote } from '../src/models/Post.js';
import { Event } from '../src/models/Discover.js';
import { syncSeedSpots } from '../src/seed.js';
import { seedDemo, clearDemo } from '../src/demo/generate.js';
import { seedDiscuss, clearDiscuss } from '../src/demo/discuss.js';
import { DEMO_TABLES } from '../src/demo/discussContent.js';
import {
  runDiscussMigrations, migrateThreadsToPosts, migrateSpotPosts, backfillCommentPaths, ensureGeneralTable,
} from '../src/lib/migrations.js';
import {
  hotScore, wilsonLowerBound, controversy, risingScore, upvoteRatio, timeWindowStart, pathSegment, idFromSegment,
  childPath, depthOfPath, parentPathOf, ancestorIdsOf, descendantsRegex, encodeCursor, decodeCursor, postView,
  commentView, tableRef, bodyPreview, HOT_EPOCH_MS, PATH_SEGMENT_LENGTH,
} from '../src/discuss/contract.js';
import { resolveSettings } from '../src/lib/settings.js';

const oid = () => new mongoose.Types.ObjectId();

// ------------------------------------------------------------------ pure helpers

describe('ranking', () => {
  it('hot: log of the score plus time since 2026-01-01', () => {
    const at = new Date(HOT_EPOCH_MS);
    expect(hotScore(0, 0, at)).toBe(0);
    expect(hotScore(10, 0, at)).toBe(1);
    expect(hotScore(0, 100, at)).toBe(-2);
    expect(hotScore(1, 0, at)).toBe(0); // log10(1) = 0
    // 12.5 hours later = +1, the same as 10x the votes
    expect(hotScore(1, 0, new Date(HOT_EPOCH_MS + 45000 * 1000))).toBeCloseTo(hotScore(10, 0, at), 6);
    // newer with a few votes beats older with more
    expect(hotScore(3, 0, new Date('2026-12-07T12:00:00Z'))).toBeGreaterThan(hotScore(40, 2, new Date('2026-12-05T12:00:00Z')));
  });
  it('best: Wilson lower bound puts 10 up / 0 down above 12 up / 8 down', () => {
    expect(wilsonLowerBound(0, 0)).toBe(0);
    expect(wilsonLowerBound(10, 0)).toBeGreaterThan(wilsonLowerBound(12, 8));
    expect(wilsonLowerBound(10, 0)).toBeCloseTo(0.7225, 3);
    expect(wilsonLowerBound(100, 0)).toBeGreaterThan(wilsonLowerBound(10, 0));
    expect(wilsonLowerBound(0, 5)).toBe(0);
  });
  it('controversial: (up + down)^(min/max), 0 when one-sided', () => {
    expect(controversy(10, 0)).toBe(0);
    expect(controversy(10, 10)).toBe(20);
    expect(controversy(50, 50)).toBeGreaterThan(controversy(90, 10));
    expect(controversy(2, 1)).toBeCloseTo(Math.sqrt(3), 5);
  });
  it('rising: recent activity over age, only under 24 hours', () => {
    const now = new Date('2026-12-07T12:00:00Z');
    const hoursAgo = (h) => new Date(now.getTime() - h * 3600000);
    expect(risingScore({ recentVotes: 6, recentComments: 2, createdAt: hoursAgo(1), now })).toBeCloseTo(10 / 3 ** 1.2, 5);
    expect(risingScore({ recentVotes: 6, recentComments: 2, createdAt: hoursAgo(1), now })).toBeGreaterThan(risingScore({ recentVotes: 6, recentComments: 2, createdAt: hoursAgo(10), now }));
    expect(risingScore({ recentVotes: 50, createdAt: hoursAgo(25), now })).toBe(0);
    expect(risingScore({ createdAt: hoursAgo(1), now })).toBe(0);
  });
  it('upvote ratio and time windows', () => {
    expect(upvoteRatio(0, 0)).toBe(1);
    expect(upvoteRatio(3, 1)).toBe(0.75);
    const now = new Date('2026-12-07T00:00:00Z');
    expect(timeWindowStart('week', now).toISOString()).toBe('2026-11-30T00:00:00.000Z');
    expect(timeWindowStart('all', now)).toBeNull();
    expect(timeWindowStart('bogus', now)).toBeNull();
  });
});

describe('comment paths and cursors', () => {
  it('segments are fixed-width base36 in id order and round-trip', () => {
    const ids = [new mongoose.Types.ObjectId('000000000000000000000001'), oid(), new mongoose.Types.ObjectId('ffffffffffffffffffffffff')];
    const segs = ids.map(pathSegment);
    segs.forEach((s) => expect(s).toHaveLength(PATH_SEGMENT_LENGTH));
    expect([...segs].sort()).toEqual(segs);
    ids.forEach((id, i) => expect(idFromSegment(segs[i])).toBe(String(id)));
    expect(() => pathSegment('nope')).toThrow();
  });
  it('child paths, depth, parent, ancestors and the branch regex', () => {
    const [a, b, c] = [oid(), oid(), oid()];
    const pa = childPath('', a);
    const pb = childPath(pa, b);
    const pc = childPath(pb, c);
    expect(depthOfPath(pa)).toBe(0);
    expect(depthOfPath(pc)).toBe(2);
    expect(parentPathOf(pc)).toBe(pb);
    expect(parentPathOf(pa)).toBeNull();
    expect(ancestorIdsOf(pc)).toEqual([String(a), String(b)]);
    expect(descendantsRegex(pa).test(pc)).toBe(true);
    expect(descendantsRegex(pa).test(pa)).toBe(false);
    expect(descendantsRegex(pb).test(childPath('', oid()))).toBe(false);
  });
  it('cursors are opaque and reject junk', () => {
    expect(decodeCursor(encodeCursor({ v: 3.5, id: 'x' }))).toEqual({ v: 3.5, id: 'x' });
    expect(decodeCursor('not base64 json')).toBeNull();
    expect(decodeCursor('')).toBeNull();
    expect(decodeCursor(null)).toBeNull();
  });
});

describe('handles, refs and previews', () => {
  it('handle rules: 3–21 letters, numbers, underscores; reserved names refused', () => {
    expect(handleProblem('Econ101A')).toBeNull();
    expect(handleProblem('a_b')).toBeNull();
    expect(handleProblem('ab')).toMatch(/at least 3/);
    expect(handleProblem('x'.repeat(22))).toMatch(/21/);
    expect(handleProblem('late night')).toMatch(/letters, numbers/);
    expect(handleProblem('café')).toMatch(/letters, numbers/);
    for (const h of RESERVED_HANDLES.filter((x) => x.length >= 3)) expect(handleProblem(h.toUpperCase())).toMatch(/reserved/);
    expect(isReservedHandle('General')).toBe(true);
    expect(isReservedHandle('generalchat')).toBe(false);
  });
  it('tableRef and bodyPreview', () => {
    const id = oid();
    expect(tableRef({ _id: id, handle: 'Econ101A', displayName: 'ECON 101A', icon: { imageId: id, color: 'rose', initials: 'E1' }, type: 'public' }))
      .toEqual({ id: String(id), handle: 'Econ101A', displayName: 'ECON 101A', icon: { url: `/api/media/${id}`, color: 'rose', initials: 'E1' }, type: 'public' });
    expect(bodyPreview('**Bold** [link](http://x.y) and ![img](a.png)\n\n- item')).toEqual({ text: 'Bold link and - item', more: false });
    const long = bodyPreview('word '.repeat(200), 50);
    expect(long.more).toBe(true);
    expect(long.text.length).toBeLessThanOrEqual(50);
  });
});

describe('postView / commentView (anonymity and private fields)', () => {
  const author = { _id: oid(), role: 'user' };
  const stranger = { _id: oid(), role: 'user' };
  const table = oid();
  const base = {
    _id: oid(), title: 'Is the final cumulative?', body: 'Asking for a friend', author: author._id, isAnonymous: true, tables: [table],
    status: 'active', editHistory: [{ title: 'old', body: 'old body', editedAt: new Date() }], reportCount: 2, isDemo: true, __v: 0, removed: null,
  };
  it('drops the author of anonymous posts for everyone but the author and the admin API', () => {
    const s = postView(base, stranger);
    expect(s.post.author).toBeNull();
    expect(s.isMine).toBe(false);
    expect(s.canSeeAuthor).toBe(false);
    const signedOut = postView(base, null);
    expect(signedOut.post.author).toBeNull();
    const mine = postView(base, author);
    expect(mine.isMine).toBe(true);
    expect(String(mine.post.author)).toBe(String(author._id));
    expect(String(postView(base, stranger, { isAdminApi: true }).post.author)).toBe(String(author._id));
    expect(String(postView({ ...base, isAnonymous: false }, stranger).post.author)).toBe(String(author._id));
  });
  it('never returns edit history, report counts or demo flags', () => {
    for (const v of [postView(base, author), postView(base, stranger, { isAdminApi: true })]) {
      expect(v.post).not.toHaveProperty('editHistory');
      expect(v.post).not.toHaveProperty('reportCount');
      expect(v.post).not.toHaveProperty('isDemo');
      expect(v.post).not.toHaveProperty('__v');
    }
  });
  it('removal details: moderators see who, the author sees why, others nothing', () => {
    const mod = { _id: oid() };
    const removed = { ...base, isAnonymous: false, status: 'removed', removed: { by: mod._id, reason: 'Rule 1', at: new Date() } };
    expect(postView(removed, mod, { moderatorOf: new Set([String(table)]) }).post.removed.by).toEqual(mod._id);
    expect(postView(removed, author).post.removed).toEqual({ reason: 'Rule 1', at: removed.removed.at });
    expect(postView(removed, stranger).post.removed).toBeNull();
  });
  it('deleted posts show [deleted] without author or body', () => {
    const v = postView({ ...base, isAnonymous: false, status: 'deleted' }, stranger);
    expect(v.post).toMatchObject({ title: '[deleted]', body: '', photos: [], author: null });
    expect(v.canSeeAuthor).toBe(false);
  });
  it('comments: placeholders for deleted and removed, author kept from strangers when anonymous', () => {
    const c = { _id: oid(), author: author._id, isAnonymous: true, text: 'thanks!', status: 'active', editHistory: [], reportCount: 0 };
    expect(commentView(c, stranger).comment.author).toBeNull();
    expect(commentView(c, author).isMine).toBe(true);
    const deleted = commentView({ ...c, isAnonymous: false, status: 'deleted' }, author);
    expect(deleted).toMatchObject({ placeholder: '[deleted]', comment: { text: '', author: null } });
    const removed = { ...c, isAnonymous: false, status: 'removed', removed: { by: oid(), reason: 'rude', at: new Date() } };
    expect(commentView(removed, stranger)).toMatchObject({ placeholder: '[removed by moderator]', comment: { text: '', removed: null } });
    expect(commentView(removed, author)).toMatchObject({ placeholder: null, comment: { text: 'thanks!', removed: { reason: 'rude' } } });
    expect(commentView(removed, stranger, { isModerator: true }).placeholder).toBeNull();
  });
});

// ------------------------------------------------------------------ database

let mongo;
let app;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('calspots-discuss-model-test'));
  app = createApp();
  await Promise.all([Table, TableMember, ModAction, Follow, PostView, PostHide, PostFollow, Thread, Comment, Event].map((m) => m.init()));
});
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });

async function signUp(n) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/signup').send({
    email: `dm${n}@berkeley.edu`, username: `dm_${n}`, password: `quiet-carrel-${n}0x`,
    firstName: 'Ada', lastName: 'Lee', birthday: '2005-04-02', gradYear: null, major: '', acceptTerms: true,
  });
  expect(res.status).toBe(201);
  return { agent, user: await User.findOne({ usernameLower: `dm_${n}` }) };
}

describe('models', () => {
  it('Table: handle unique ignoring case, derived fields, default labels, text index weights', async () => {
    const t = await Table.create({ handle: 'Econ101A_test', displayName: 'ECON 101A test', owner: oid() });
    expect(t.handleLower).toBe('econ101a_test');
    expect(t.nameSearch).toBe('econ101a_test econ 101a test');
    expect(t.icon.initials).toBe('ET');
    expect(t.labels.map((l) => l.key)).toContain('questions');
    await expect(Table.create({ handle: 'ECON101A_TEST', displayName: 'dupe' })).rejects.toMatchObject({ code: 11000 });
    await expect(Table.create({ handle: 'no spaces', displayName: 'x' })).rejects.toThrow();
    const idx = await Table.collection.indexes();
    const text = idx.find((i) => i.name === 'table_text');
    expect(text.weights).toEqual({ handle: 10, displayName: 8, description: 3, about: 1 });
    expect(idx.find((i) => i.key.handleLower === 1).unique).toBe(true);
    t.handle = 'renamed';
    await t.save();
    expect((await Table.findById(t._id)).handle).toBe('Econ101A_test'); // immutable
  });
  it('TableMember and Follow are unique per pair; PostView expires after 30 days', async () => {
    const [a, b, table] = [oid(), oid(), oid()];
    await TableMember.create({ table, user: a });
    await expect(TableMember.create({ table, user: a, role: 'moderator' })).rejects.toMatchObject({ code: 11000 });
    await Follow.create({ follower: a, following: b });
    await expect(Follow.create({ follower: a, following: b })).rejects.toMatchObject({ code: 11000 });
    await Follow.create({ follower: b, following: a });
    const ttl = (await PostView.collection.indexes()).find((i) => i.key.seenAt === 1);
    expect(ttl.expireAfterSeconds).toBe(POST_VIEW_TTL_DAYS * 86400);
    await PostHide.create({ user: a, post: oid() });
    await PostFollow.create({ user: a, post: oid() });
  });
  it('Event: spot events need a spot, Discussion events need their target', async () => {
    const user = oid();
    await expect(Event.create({ user, type: 'open' })).rejects.toThrow(/spot/);
    await expect(Event.create({ user, type: 'post_open' })).rejects.toThrow(/post/);
    await expect(Event.create({ user, type: 'table_join' })).rejects.toThrow(/table/);
    await expect(Event.create({ user, type: 'user_follow' })).rejects.toThrow(/targetUser/);
    const e = await Event.create({ user, type: 'post_vote', post: oid(), value: -1 });
    expect(e.spot).toBeNull();
    await Event.create({ user, type: 'open', spot: oid() });
  });
  it('Post is the Thread model; label and topic stay in step; new posts land in t/general', async () => {
    expect(Post).toBe(Thread);
    const general = await ensureGeneralTable();
    expect(general).toMatchObject({ handle: 'general', isSystem: true, owner: null, type: 'public' });
    const author = oid();
    const a = await Post.create({ title: 'Old client', topic: 'finals', author });
    expect(a).toMatchObject({ label: 'finals', topic: 'finals', type: 'thread' });
    expect(a.tables.map(String)).toEqual([String(general._id)]);
    expect(a.lastActivityAt).toBeInstanceOf(Date);
    const b = await Post.create({ title: 'New client', label: 'homework', tables: [oid()], author });
    expect(b).toMatchObject({ label: 'homework', topic: 'general' });
    b.label = 'questions';
    await b.save();
    expect(b.topic).toBe('questions');
    await expect(Post.create({ title: 'no author', label: 'general' })).rejects.toThrow(/author/);
    await Post.create({ title: 'Moffitt', type: 'new_spot', spot: oid() }); // seed spots: no author
    const spot = oid();
    await Post.create({ title: 'One', type: 'new_spot', spot, author });
    await expect(Post.create({ title: 'Two', type: 'new_spot', spot, author })).rejects.toMatchObject({ code: 11000 });
  });
  it('Comment fills post, parent, path and vote caches', async () => {
    const post = await Post.create({ title: 'Tree', label: 'general', author: oid() });
    const top = await Comment.create({ parentType: 'thread', parentId: post._id, author: oid(), text: 'top', upvotes: 10 });
    expect(String(top.post)).toBe(String(post._id));
    expect(top.path).toBe(pathSegment(top._id));
    expect(top.bestScore).toBeCloseTo(wilsonLowerBound(10, 0), 6);
    const reply = await Comment.create({ parentType: 'thread', parentId: post._id, replyTo: top._id, author: oid(), text: 'reply' });
    expect(String(reply.parent)).toBe(String(top._id));
    expect(reply.path).toBe(childPath(top.path, reply._id));
    const deep = await Comment.create({ parentType: 'thread', parentId: post._id, replyTo: reply._id, depth: 9, author: oid(), text: 'deep' });
    expect(depthOfPath(deep.path)).toBe(2);
    expect(deep.depth).toBe(9); // no maximum on stored depth anymore
  });
});

describe('settings and user fields', () => {
  it('privacy follow settings, discuss view and Discussion notification types', async () => {
    const s = resolveSettings({});
    expect(s.privacy).toMatchObject({ whoCanFollow: 'everyone', showTables: true, showUpvoted: false });
    expect(s.discuss).toEqual({ view: 'card' });
    expect(s.notifications.types.post_removed).toEqual({ email: true, inApp: true });
    expect(s.notifications.types.new_follower).toEqual({ email: false, inApp: true });
    const { agent } = await signUp(1);
    const me = await agent.get('/api/auth/me');
    expect(me.body.user).toMatchObject({ followerCount: 0, followingCount: 0 });
    expect((await agent.patch('/api/me/settings/discuss').send({ view: 'compact' })).body.settings.discuss.view).toBe('compact');
    expect((await agent.patch('/api/me/settings/discuss').send({ view: 'grid' })).status).toBe(400);
    const p = await agent.patch('/api/me/settings/privacy').send({ whoCanFollow: 'friends', showUpvoted: true });
    expect(p.body.settings.privacy).toMatchObject({ whoCanFollow: 'friends', showUpvoted: true, showTables: true });
    expect((await agent.patch('/api/me/settings/privacy').send({ whoCanFollow: 'nobody' })).status).toBe(400);
  });
});

describe('migrations (1.12)', () => {
  it('turns legacy threads, comments and spot comments into Discussion data, idempotently', async () => {
    const author = await User.create({
      firstName: 'Old', lastName: 'Data', username: 'old_data', usernameLower: 'old_data', email: 'old@berkeley.edu',
      passwordHash: 'x', birthday: new Date('2004-01-01'), acceptedTermsAt: new Date(),
    });
    const createdAt = new Date('2026-11-20T10:00:00Z');
    const threadId = oid();
    // Legacy shapes, written raw: no tables / label / type / hotScore, `hot` present, comment depth capped at 2.
    await Thread.collection.insertOne({ _id: threadId, title: 'Legacy', body: '', topic: 'late_night', author: author._id, isAnonymous: false, score: 3, upvotes: 4, downvotes: 1, hot: 99, commentCount: 4, status: 'active', createdAt, updatedAt: createdAt });
    const c = [oid(), oid(), oid(), oid()].sort((x, y) => String(x).localeCompare(String(y)));
    const legacyComment = (id, replyTo, depth, extra = {}) => ({ _id: id, parentType: 'thread', parentId: threadId, replyTo, depth, author: author._id, text: 't', upvotes: 2, downvotes: 0, score: 2, status: 'active', createdAt, updatedAt: createdAt, ...extra });
    await Comment.collection.insertMany([legacyComment(c[0], null, 0), legacyComment(c[1], c[0], 1), legacyComment(c[2], c[1], 2), legacyComment(c[3], c[2], 2)]);
    const spot = await Spot.create({ name: 'Legacy Spot', category: 'cafe', location: { type: 'Point', coordinates: [-122.26, 37.87] }, source: 'student', createdBy: author._id });
    const spotComment = oid();
    await Comment.collection.insertOne({ _id: spotComment, parentType: 'spot', parentId: spot._id, replyTo: null, depth: 0, author: author._id, text: 'Outlets by the window', upvotes: 0, downvotes: 0, score: 0, status: 'active', createdAt, updatedAt: createdAt });

    const first = await runDiscussMigrations();
    expect(first.posts.updated).toBeGreaterThanOrEqual(1);
    expect(first.spots.created).toBeGreaterThanOrEqual(1);
    expect(first.spots.movedComments).toBe(1);

    const general = await Table.findOne({ handleLower: 'general' }).lean();
    const t = await Thread.collection.findOne({ _id: threadId });
    expect(t).toMatchObject({ type: 'thread', label: 'late_night', hotScore: hotScore(4, 1, createdAt) });
    expect(t.tables.map(String)).toEqual([String(general._id)]);
    expect(t).not.toHaveProperty('hot');
    expect(t.lastActivityAt).toEqual(createdAt);

    const comments = await Comment.find({ parentId: threadId }).sort({ path: 1 }).lean();
    expect(comments.map((x) => String(x._id))).toEqual(c.map(String)); // path order = tree order
    expect(depthOfPath(comments[3].path)).toBe(3); // the real depth, not the capped 2
    expect(comments[3].path.startsWith(`${comments[2].path}.`)).toBe(true);
    expect(comments.every((x) => String(x.post) === String(threadId))).toBe(true);
    expect(String(comments[2].parent)).toBe(String(c[1]));
    expect(comments[0].bestScore).toBeCloseTo(wilsonLowerBound(2, 0), 6);

    const spotPost = await Thread.findOne({ type: 'new_spot', spot: spot._id }).lean();
    expect(spotPost).toMatchObject({ title: 'Legacy Spot', label: 'general', commentCount: 1, status: 'active' });
    expect(String(spotPost.author)).toBe(String(author._id));
    expect(spotPost.tables.map(String)).toContain(String(general._id));
    const moved = await Comment.findById(spotComment).lean();
    expect(moved).toMatchObject({ parentType: 'thread' });
    expect(String(moved.parentId)).toBe(String(spotPost._id));
    expect(String(moved.post)).toBe(String(spotPost._id));

    // Second run changes nothing.
    expect(await migrateThreadsToPosts()).toEqual({ updated: 0 });
    expect(await migrateSpotPosts()).toEqual({ created: 0, movedComments: 0 });
    expect((await backfillCommentPaths()).updated).toBe(0);
    expect(await Thread.countDocuments({ type: 'new_spot', spot: spot._id })).toBe(1);
  });
  it('the posting routes write Discussion fields too', async () => {
    const { agent } = await signUp(2);
    const general = await Table.findOne({ handleLower: 'general' }).lean();
    const res = await agent.post('/api/threads').send({ title: 'Where is quiet after 10pm?', body: 'Moffitt 4 is packed.', topic: 'late_night' });
    expect(res.status).toBe(201);
    const stored = await Thread.findById(res.body.thread.id).lean();
    expect(stored).toMatchObject({ type: 'thread', label: 'late_night' });
    expect(stored.tables.map(String)).toEqual([String(general._id)]);
    expect(stored.hotScore).toBeGreaterThan(0);
    const top = await agent.post('/api/comments').send({ parentType: 'thread', parentId: res.body.thread.id, text: 'Try Kresge.' });
    const reply = await agent.post('/api/comments').send({ parentType: 'thread', parentId: res.body.thread.id, replyTo: top.body.comment.id, text: 'Seconded.' });
    const [a, b] = await Promise.all([Comment.findById(top.body.comment.id).lean(), Comment.findById(reply.body.comment.id).lean()]);
    expect(String(a.post)).toBe(res.body.thread.id);
    expect(b.path.startsWith(`${a.path}.`)).toBe(true);
    const voter = await signUp(3);
    await voter.agent.post('/api/votes').send({ targetType: 'thread', targetId: res.body.thread.id, value: 1 });
    await voter.agent.post('/api/votes').send({ targetType: 'comment', targetId: top.body.comment.id, value: 1 });
    expect((await Thread.findById(res.body.thread.id).lean()).hotScore).toBeCloseTo(hotScore(1, 0, stored.createdAt), 6);
    expect((await Comment.findById(top.body.comment.id).lean()).bestScore).toBeCloseTo(wilsonLowerBound(1, 0), 6);
    // The legacy thread list leaves new_spot posts to Discussion.
    const list = await agent.get('/api/threads?sort=new');
    expect(list.body.threads.some((x) => x.title === 'Legacy Spot')).toBe(false);
  });
});

describe('demo data', () => {
  it('seeds Tables, posts, trees and per-student activity, and clears all of it', async () => {
    await syncSeedSpots();
    await runDiscussMigrations();
    const realPostsBefore = await Thread.countDocuments({ isDemo: { $ne: true } });
    const now = new Date();
    const { discuss: out } = await seedDemo({ now }); // seedDemo runs seedDiscuss after seedPosts
    expect(out.tables).toBe(DEMO_TABLES.length);
    expect(out.posts).toBeGreaterThanOrEqual(45);
    expect(out.threadsMoved).toBeGreaterThanOrEqual(25);

    const demoPosts = await Thread.find({ isDemo: true }).lean();
    expect(demoPosts.length).toBeGreaterThanOrEqual(75);
    expect(demoPosts.every((p) => p.tables.length >= 1 && p.label && p.lastActivityAt)).toBe(true);
    expect(demoPosts.filter((p) => p.type === 'crosspost').length).toBeGreaterThanOrEqual(2);
    expect(demoPosts.filter((p) => p.bestAnswer).length).toBeGreaterThanOrEqual(5);
    expect(demoPosts.filter((p) => p.pinnedIn.length).length).toBeGreaterThanOrEqual(5);
    expect(demoPosts.some((p) => p.lockedAt)).toBe(true);
    expect(demoPosts.some((p) => p.status === 'removed' && p.removed?.reason)).toBe(true);
    expect(demoPosts.some((p) => p.photos.length)).toBe(true);
    expect(demoPosts.some((p) => p.downvotes > p.upvotes)).toBe(true);
    // Crosspost counts match.
    for (const p of demoPosts.filter((x) => x.crosspostCount)) {
      expect(demoPosts.filter((x) => String(x.crosspostOf) === String(p._id)).length).toBe(p.crosspostCount);
    }
    // Best answers point at a comment of the same post.
    for (const p of demoPosts.filter((x) => x.bestAnswer)) {
      expect(String((await Comment.findById(p.bestAnswer).lean()).post)).toBe(String(p._id));
    }

    const comments = await Comment.find({ isDemo: true }).lean();
    expect(Math.max(...comments.map((x) => depthOfPath(x.path)))).toBeGreaterThanOrEqual(6);
    expect(comments.some((x) => x.status === 'deleted' && x.text === '')).toBe(true);
    expect(comments.some((x) => x.status === 'removed' && x.removed)).toBe(true);
    expect(comments.every((x) => x.path && x.post)).toBe(true);
    // Stored counts agree with the stored votes.
    const sample = demoPosts.filter((p) => p.type === 'thread').slice(0, 10);
    for (const p of sample) {
      const [up, down] = await Promise.all([1, -1].map((value) => Vote.countDocuments({ targetType: 'thread', targetId: p._id, value })));
      expect([p.upvotes, p.downvotes]).toEqual([up, down]);
    }

    const tables = await Table.find({ isDemo: true }).lean();
    expect(tables.find((t) => t.type === 'private')).toBeTruthy();
    expect(tables.find((t) => t.type === 'restricted')).toBeTruthy();
    const moffitt = tables.find((t) => t.handleLower === 'moffitt');
    expect(moffitt.homeSpot).toBeTruthy();
    expect(await Thread.countDocuments({ type: 'new_spot', tables: moffitt._id })).toBeGreaterThanOrEqual(1);
    for (const t of tables) expect(t.memberCount).toBe(await TableMember.countDocuments({ table: t._id, status: 'active' }));
    expect(await TableMember.countDocuments({ isDemo: true, status: 'banned' })).toBe(1);
    expect(await TableMember.countDocuments({ isDemo: true, status: 'pending' })).toBe(1);
    expect(await ModAction.countDocuments({ isDemo: true })).toBeGreaterThan(5);
    const general = await Table.findOne({ handleLower: 'general' }).lean();
    expect(general.memberCount).toBeGreaterThan(10);

    // Follows and counts.
    const follows = await Follow.find({ isDemo: true }).lean();
    expect(follows.length).toBeGreaterThan(10);
    const someone = await User.findById(follows[0].following).lean();
    expect(someone.followerCount).toBe(await Follow.countDocuments({ following: someone._id }));

    // Activity differs per student.
    const demoUsers = await User.find({ isDemo: true }, { _id: 1 }).lean();
    const opened = await Promise.all(demoUsers.slice(0, 6).map((u) => Event.distinct('post', { user: u._id, type: 'post_open' })));
    const keys = new Set(opened.map((list) => list.map(String).sort().join(',')));
    expect(keys.size).toBeGreaterThan(3);
    expect(await PostView.countDocuments({ isDemo: true })).toBeGreaterThan(100);
    expect(await PostHide.countDocuments({ isDemo: true })).toBeGreaterThan(0);
    expect(await Event.countDocuments({ isDemo: true, type: 'post_vote' })).toBeGreaterThan(100);
    // Private Table posts are only seen by members.
    const crew = tables.find((t) => t.type === 'private');
    const crewMembers = new Set((await TableMember.find({ table: crew._id, status: 'active' }).lean()).map((m) => String(m.user)));
    const crewPosts = demoPosts.filter((p) => p.tables.some((t) => String(t) === String(crew._id))).map((p) => p._id);
    const crewViews = await PostView.find({ post: { $in: crewPosts } }).lean();
    expect(crewViews.every((v) => crewMembers.has(String(v.user)))).toBe(true);

    // Clearing: no demo Tables or relations left, real counts restored.
    // An official spot's post: those stay after clearing (demo community spots and their posts are deleted outright).
    const officialSpotIds = await Spot.distinct('_id', { source: 'official' });
    const demoSpotComment = await Comment.findOne({ isDemo: true, post: { $in: await Thread.distinct('_id', { type: 'new_spot', spot: { $in: officialSpotIds } }) } }).lean();
    const spotPost = await Thread.findById(demoSpotComment.post).lean();
    expect(spotPost.commentCount).toBeGreaterThan(0);
    expect(spotPost.score).toBeGreaterThan(0);
    await clearDiscuss();
    await clearDemo();
    expect(await Table.countDocuments({ isDemo: true })).toBe(0);
    expect(await TableMember.countDocuments({})).toBe(await TableMember.countDocuments({ isDemo: { $ne: true } }));
    expect(await Follow.countDocuments({ isDemo: true })).toBe(0);
    expect(await Thread.countDocuments({ isDemo: true })).toBe(0);
    expect(await Thread.countDocuments({ isDemo: { $ne: true } })).toBe(realPostsBefore);
    expect((await Table.findById(general._id).lean()).memberCount).toBe(0);
    expect(await Thread.countDocuments({ tables: { $in: tables.map((t) => t._id) } })).toBe(0);
    const after = await Thread.findById(spotPost._id).lean();
    expect(after).toMatchObject({ commentCount: 0, score: 0 });
  }, 120000);
});
