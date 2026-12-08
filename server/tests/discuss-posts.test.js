import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer, MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Spot } from '../src/models/Spot.js';
import { Session, LoginEvent, Notification, Review } from '../src/models/Activity.js';
import { Friendship, Event } from '../src/models/Discover.js';
import { Table, TableMember } from '../src/models/Table.js';
import { PostHide, PostFollow } from '../src/models/Social.js';
import { Thread, Comment, Vote, Report, PostMedia } from '../src/models/Post.js';
import { Save } from '../src/models/Save.js';
import { blockUser } from '../src/lib/friends.js';
import { ensureGeneralTable } from '../src/lib/migrations.js';
import { buildingKey } from '../src/recommend/util.js';
import { postCards, notifyRemoved, commentItems } from '../src/lib/discussPosts.js';
import { createSpotWithPost, onSpotDeleted, onSpotHidden, ensureSpotPost } from '../src/lib/discussSpots.js';

let mongo;
let app;

const NAMES = [['Maya', 'Okafor'], ['Jonah', 'Park'], ['Priya', 'Raman'], ['Diego', 'Alvarez'], ['Wen', 'Li'], ['Sofia', 'Marchetti']];
const account = (n) => ({
  email: `discuss${n}@berkeley.edu`, username: `discuss_${n}`, password: `quiet-carrel-${n}0x`,
  firstName: NAMES[(n - 1) % NAMES.length][0], lastName: NAMES[(n - 1) % NAMES.length][1],
  birthday: '2005-04-02', gradYear: new Date().getUTCFullYear() + 2, major: 'Statistics', acceptTerms: true,
});

async function student(n) {
  const agent = request.agent(app);
  agent.set('User-Agent', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15');
  const res = await agent.post('/api/auth/signup').send(account(n));
  expect(res.status).toBe(201);
  return { agent, user: await User.findOne({ usernameLower: `discuss_${n}` }), n };
}

const identityOf = (s) => [String(s.user._id), s.user.username, s.user.firstName, s.user.lastName, s.user.email];
const expectNoIdentity = (body, s) => {
  const json = JSON.stringify(body);
  for (const bit of identityOf(s)) expect(json).not.toContain(bit);
};

const newPost = (who, extra = {}) => who.agent.post('/api/posts').send({ title: 'Where is quiet after 10pm?', body: 'Moffitt 4 is packed.', label: 'late_night', ...extra });
const comment = (who, postId, extra = {}) => who.agent.post(`/api/posts/${postId}/comments`).send({ text: 'Try Kresge.', ...extra });
const comments = (who, postId, q = '') => who.agent.get(`/api/posts/${postId}/comments${q ? `?${q}` : ''}`);
const vote = (who, targetType, targetId, value) => who.agent.post('/api/votes').send({ targetType, targetId, value });
const notesOf = async (who) => (await who.agent.get('/api/me/notifications')).body.notifications;

async function makeTable(owner, handle, extra = {}) {
  const t = await Table.create({ handle, displayName: handle, owner: owner?.user._id || null, memberCount: 1, ...extra });
  if (owner) await TableMember.create({ table: t._id, user: owner.user._id, role: 'owner', status: 'active' });
  return t;
}
const join = (table, who, extra = {}) => TableMember.create({ table: table._id, user: who.user._id, role: 'member', status: 'active', ...extra });

/** A chain of comments, each replying to the one before. Returns their ids. */
async function chain(post, people, n) {
  const ids = [];
  let parent = null;
  for (let i = 0; i < n; i += 1) {
    const res = await comment(people[i % people.length], post.id, { text: `Level ${i}`, parent });
    expect(res.status).toBe(201);
    ids.push(res.body.comment.id);
    parent = res.body.comment.id;
  }
  return ids;
}

const clearAll = () => Promise.all([
  User, Session, LoginEvent, Notification, Friendship, Event, Spot, Review, Table, TableMember, PostHide, PostFollow,
  Thread, Comment, Vote, Report, Save, PostMedia,
].map((m) => m.deleteMany({})));

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('calspots-discuss-posts-test'));
  app = createApp();
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});
afterEach(() => vi.restoreAllMocks());
beforeEach(async () => {
  await clearAll();
  await Promise.all([User.syncIndexes(), Vote.syncIndexes(), Thread.syncIndexes(), Table.syncIndexes(), TableMember.syncIndexes(), PostFollow.syncIndexes(), PostHide.syncIndexes(), Save.syncIndexes()]);
  await ensureGeneralTable();
});

// ------------------------------------------------------------------ posts

describe('posts', () => {
  it('creates a post in t/general by default or in the Tables picked, with a PostDetail', async () => {
    const maya = await student(1);
    const econ = await makeTable(maya, 'Econ101A', { labels: [{ key: 'questions', name: 'Questions' }, { key: 'notes', name: 'Notes' }] });
    const res = await newPost(maya);
    expect(res.status).toBe(201);
    expect(res.body.post).toMatchObject({
      kind: 'post', type: 'thread', table: { handle: 'general' }, label: { key: 'late_night', name: 'Late night' },
      title: 'Where is quiet after 10pm?', body: 'Moffitt 4 is packed.', bodyPreview: 'Moffitt 4 is packed.', isMine: true,
      author: { username: 'discuss_1' }, score: 0, myVote: 0, following: true, saved: false, locked: false, answered: false,
      badges: [], upvoteRatio: 1, permissions: { canEdit: true, canDelete: true, canComment: true, canPickBestAnswer: false },
    });
    expect(res.body.post.url).toBe(`/t/general/posts/${res.body.post.id}`);
    expect(res.body.post).not.toHaveProperty('editHistory');

    const inEcon = await newPost(maya, { tables: ['t/econ101a'], label: 'notes', title: 'Midterm notes swap' });
    expect(inEcon.status).toBe(201);
    expect(inEcon.body.post).toMatchObject({ table: { handle: 'Econ101A' }, label: { key: 'notes', name: 'Notes' }, topic: 'general' });
    expect((await Table.findById(econ._id)).postCount).toBe(1);
    // Labels come from the Table.
    const badLabel = await newPost(maya, { tables: ['econ101a'], label: 'late_night' });
    expect(badLabel.status).toBe(400);
    expect(badLabel.body.fields.label).toBeTruthy();
    expect((await newPost(maya, { tables: ['nope_nope'] })).status).toBe(404);
    expect((await request(app).post('/api/posts').send({ title: 'Hello there' })).status).toBe(401);
  });

  it('restricted and private Tables: posting rules, and private posts 404 for non-members everywhere', async () => {
    const [maya, jonah, priya] = await Promise.all([1, 2, 3].map(student));
    const restricted = await makeTable(maya, 'Announce', { type: 'restricted' });
    const priv = await makeTable(maya, 'Secret_Room', { type: 'private' });
    await join(priv, jonah);
    await join(restricted, jonah);
    const r = await newPost(jonah, { tables: ['announce'], label: 'general' });
    expect(r.status).toBe(403);
    await TableMember.updateOne({ table: restricted._id, user: jonah.user._id }, { $set: { canPost: true } });
    expect((await newPost(jonah, { tables: ['announce'], label: 'general' })).status).toBe(201);
    // A private Table can't be combined with others.
    expect((await newPost(jonah, { tables: ['secret_room', 'general'] })).status).toBe(400);

    const p = (await newPost(jonah, { tables: ['secret_room'], title: 'Members only plan', body: 'cc @discuss_3 and @discuss_1' })).body.post;
    expect(p.table.type).toBe('private');
    // Non-member (Priya) and signed out: the same 404 as a missing post, on every route.
    const missing = await priya.agent.get(`/api/posts/${new mongoose.Types.ObjectId()}`);
    const hidden = await priya.agent.get(`/api/posts/${p.id}`);
    expect(hidden.status).toBe(404);
    expect(hidden.body).toEqual(missing.body);
    expect((await request(app).get(`/api/posts/${p.id}`)).status).toBe(404);
    expect((await comments(priya, p.id)).status).toBe(404);
    expect((await comment(priya, p.id)).status).toBe(404);
    expect((await vote(priya, 'post', p.id, 1)).status).toBe(404);
    expect((await priya.agent.post(`/api/posts/${p.id}/save`)).status).toBe(404);
    expect((await priya.agent.post(`/api/posts/${p.id}/share`).send({ channel: 'link' })).status).toBe(404);
    expect((await priya.agent.get(`/api/threads/${p.id}`)).status).toBe(404);
    expect((await priya.agent.get('/api/threads')).body.threads.map((t) => t.id)).not.toContain(p.id);
    expect(await postCards([await Thread.findById(p.id).lean()], priya.user)).toEqual([]);
    // Members see it.
    expect((await maya.agent.get(`/api/posts/${p.id}`)).body.post.title).toBe('Members only plan');
    expect((await comment(maya, p.id)).status).toBe(201);
    // Mentions never tell a non-member about a private post; members are told.
    expect(await notesOf(priya)).toEqual([]);
    expect((await notesOf(maya)).map((n) => n.type)).toEqual(['mentioned']);
  });

  it('edits keep the old text privately; deletes leave "[deleted]" while others have commented', async () => {
    const [maya, jonah] = await Promise.all([1, 2].map(student));
    const p = (await newPost(maya)).body.post;
    expect((await jonah.agent.patch(`/api/posts/${p.id}`).send({ title: 'Hijacked' })).status).toBe(403);
    const edited = await maya.agent.patch(`/api/posts/${p.id}`).send({ title: 'Quiet places after 10pm?', body: 'Moffitt 4 was packed again.' });
    expect(edited.status).toBe(200);
    expect(edited.body.post).toMatchObject({ title: 'Quiet places after 10pm?', edited: true, badges: [{ key: 'edited', name: 'Edited' }] });
    expect(JSON.stringify(edited.body)).not.toContain('Moffitt 4 is packed.');
    expect((await jonah.agent.get(`/api/posts/${p.id}`)).body.post).not.toHaveProperty('editHistory');
    const stored = await Thread.findById(p.id).lean();
    expect(stored.editHistory).toEqual([expect.objectContaining({ title: 'Where is quiet after 10pm?', body: 'Moffitt 4 is packed.' })]);

    await comment(jonah, p.id, { text: 'Doe North is open' });
    expect((await jonah.agent.delete(`/api/posts/${p.id}`)).status).toBe(403);
    expect((await maya.agent.delete(`/api/posts/${p.id}`)).body).toEqual({ ok: true, deleted: 'soft' });
    const after = (await jonah.agent.get(`/api/posts/${p.id}`)).body.post;
    expect(after).toMatchObject({ title: '[deleted]', body: '', status: 'deleted', author: { deleted: true } });
    expect((await comments(jonah, p.id)).body.comments[0].text).toBe('Doe North is open');
    expect((await comment(jonah, p.id)).status).toBe(400);
    // Without other people's comments it's removed outright.
    const q = (await newPost(maya, { title: 'Second post here' })).body.post;
    expect((await maya.agent.delete(`/api/posts/${q.id}`)).body.deleted).toBe('removed');
    expect(await Thread.exists({ _id: q.id })).toBeNull();
  });

  it('hide, follow, save and share (counted, de-duplicated) with events', async () => {
    const [maya, jonah] = await Promise.all([1, 2].map(student));
    const p = (await newPost(maya)).body.post;
    expect((await jonah.agent.post(`/api/posts/${p.id}/hide`)).body).toEqual({ hidden: true });
    expect((await jonah.agent.post(`/api/posts/${p.id}/follow`)).body).toEqual({ following: true });
    expect((await jonah.agent.post(`/api/posts/${p.id}/save`)).body).toEqual({ saved: true, isSaved: true });
    const seen = (await jonah.agent.get(`/api/posts/${p.id}`)).body.post;
    expect(seen).toMatchObject({ hidden: true, following: true, saved: true });
    expect((await jonah.agent.delete(`/api/posts/${p.id}/hide`)).body).toEqual({ hidden: false });
    expect((await jonah.agent.post(`/api/posts/${p.id}/share`).send({ channel: 'link' })).body).toEqual({ shareCount: 1, counted: true });
    expect((await jonah.agent.post(`/api/posts/${p.id}/share`).send({ channel: 'link' })).body).toEqual({ shareCount: 1, counted: false });
    expect((await jonah.agent.post(`/api/posts/${p.id}/share`).send({ channel: 'chat' })).body).toEqual({ shareCount: 2, counted: true });
    expect((await jonah.agent.post(`/api/posts/${p.id}/share`).send({ channel: 'fax' })).status).toBe(400);
    const types = (await Event.find({ user: jonah.user._id }).lean()).map((e) => e.type).sort();
    expect(types).toEqual(['post_hide', 'post_save', 'post_share', 'post_share']);
    expect((await jonah.agent.post('/api/reports').send({ targetType: 'post', targetId: p.id, reason: 'spam' })).status).toBe(201);
    expect(await Event.exists({ user: jonah.user._id, type: 'post_report', post: p.id })).toBeTruthy();
    // Followers hear about new comments.
    await comment(maya, p.id, { text: 'Update: Kresge was empty' });
    expect((await notesOf(jonah)).map((n) => n.type)).toEqual(['followed_post_comment']);
  });
});

// ------------------------------------------------------------------ comment trees

describe('comment trees', () => {
  it('shows 8 levels, then "Continue this thread" (?parent=), with paths and real depth', async () => {
    const [maya, jonah] = await Promise.all([1, 2].map(student));
    const p = (await newPost(maya)).body.post;
    const ids = await chain(p, [maya, jonah], 10);
    const stored = await Comment.find().sort({ createdAt: 1 }).lean();
    expect(stored.map((c) => c.depth)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(stored[3].path.split('.')).toHaveLength(4);

    const res = (await comments(jonah, p.id)).body;
    expect(res.count).toBe(10);
    let node = res.comments[0];
    for (let level = 0; level < 7; level += 1) {
      expect(node).toMatchObject({ id: ids[level], depth: level, text: `Level ${level}`, moreReplies: 0, continueAt: null });
      node = node.replies[0];
    }
    expect(node).toMatchObject({ id: ids[7], depth: 7, replies: [], moreReplies: 1, continueAt: ids[7] });

    const more = (await comments(jonah, p.id, `parent=${ids[7]}`)).body;
    expect(more.parent).toMatchObject({ id: ids[7], replies: [] });
    expect(more.comments[0]).toMatchObject({ id: ids[8], depth: 8, parentId: ids[7] });
    expect(more.comments[0].replies[0]).toMatchObject({ id: ids[9], depth: 9 });
    expect((await comments(jonah, p.id, `parent=${new mongoose.Types.ObjectId()}`)).status).toBe(404);
  });

  it('collapses to 5 replies per node with moreReplies, loads the rest with ?parent=&offset=, pages top level', async () => {
    const [maya, jonah] = await Promise.all([1, 2].map(student));
    const p = (await newPost(maya)).body.post;
    const top = (await comment(jonah, p.id, { text: 'Top' })).body.comment;
    for (let i = 0; i < 7; i += 1) await comment(i % 2 ? maya : jonah, p.id, { text: `Reply ${i}`, parent: top.id });
    const tree = (await comments(jonah, p.id, 'sort=old')).body;
    expect(tree.comments[0].replies.map((r) => r.text)).toEqual(['Reply 0', 'Reply 1', 'Reply 2', 'Reply 3', 'Reply 4']);
    expect(tree.comments[0].moreReplies).toBe(2);
    const rest = (await comments(jonah, p.id, `sort=old&parent=${top.id}&offset=5`)).body;
    expect(rest.comments.map((r) => r.text)).toEqual(['Reply 5', 'Reply 6']);

    // Top-level paging: 50 per page, then nextCursor.
    const many = Array.from({ length: 52 }, (_, i) => ({ parentType: 'thread', parentId: p.id, post: p.id, author: jonah.user._id, text: `Bulk ${i}`, createdAt: new Date(Date.now() + i * 1000) }));
    for (const c of many) await Comment.create(c);
    const page1 = (await comments(jonah, p.id, 'sort=old')).body;
    expect(page1.comments).toHaveLength(50);
    const page2 = (await comments(jonah, p.id, `sort=old&cursor=${page1.nextCursor}`)).body;
    expect(page2.comments).toHaveLength(3);
    expect(page2.nextCursor).toBeNull();
  });

  it('permalinks (?comment=) show up to 3 parents, the comment and its replies; GET /api/posts/:id?comment= includes it', async () => {
    const [maya, jonah] = await Promise.all([1, 2].map(student));
    const p = (await newPost(maya)).body.post;
    const ids = await chain(p, [maya, jonah], 9);
    await comment(jonah, p.id, { text: 'Sibling of level 4', parent: ids[3] });
    const res = (await comments(jonah, p.id, `comment=${ids[6]}`)).body;
    expect(res).toMatchObject({ focus: ids[6], contextFrom: ids[3], hasMoreContext: true });
    expect(res.comments).toHaveLength(1);
    const l3 = res.comments[0];
    expect(l3).toMatchObject({ id: ids[3], moreReplies: 1 }); // the sibling is left out, counted
    expect(l3.replies).toHaveLength(1);
    const focused = l3.replies[0].replies[0].replies[0];
    expect(focused).toMatchObject({ id: ids[6], text: 'Level 6' });
    expect(focused.replies[0].replies[0]).toMatchObject({ id: ids[8] });
    const page = (await jonah.agent.get(`/api/posts/${p.id}?comment=${ids[6]}`)).body;
    expect(page.permalink.focus).toBe(ids[6]);
    expect((await comments(jonah, p.id, `comment=${new mongoose.Types.ObjectId()}`)).status).toBe(404);
  });

  it('"[deleted]" vs "[removed by moderator]"; the author still sees their removed comment', async () => {
    const [maya, jonah, priya] = await Promise.all([1, 2, 3].map(student));
    const p = (await newPost(maya)).body.post;
    const a = (await comment(jonah, p.id, { text: 'Will be deleted' })).body.comment;
    await comment(maya, p.id, { text: 'Reply to A', parent: a.id });
    const b = (await comment(priya, p.id, { text: 'Will be removed' })).body.comment;
    await comment(maya, p.id, { text: 'Reply to B', parent: b.id });
    const c = (await comment(priya, p.id, { text: 'Removed, no replies' })).body.comment;
    expect((await jonah.agent.delete(`/api/posts/${p.id}/comments/${a.id}`)).body).toEqual({ ok: true, deleted: 'soft' });
    await Comment.updateMany({ _id: { $in: [b.id, c.id] } }, { $set: { status: 'removed', removed: { by: maya.user._id, reason: 'Off topic', at: new Date() } } });

    const tree = (await comments(jonah, p.id, 'sort=old')).body.comments;
    expect(tree).toHaveLength(2); // C (removed, no replies) is gone
    expect(tree[0]).toMatchObject({ id: a.id, placeholder: '[deleted]', text: '', author: null, status: 'deleted', replies: [{ text: 'Reply to A' }] });
    expect(tree[1]).toMatchObject({ id: b.id, placeholder: '[removed by moderator]', text: '', author: null, status: 'removed', replies: [{ text: 'Reply to B' }] });
    expectNoIdentity(tree[1].author, priya);
    const own = (await comments(priya, p.id, 'sort=old')).body.comments;
    expect(own.find((x) => x.id === b.id)).toMatchObject({ text: 'Will be removed', status: 'removed', placeholder: null, removed: { reason: 'Off topic' } });
    expect(own.find((x) => x.id === c.id)).toMatchObject({ text: 'Removed, no replies' });
    expect((await comment(maya, p.id, { parent: a.id })).status).toBe(400);
  });

  it('sorts: Best = Wilson (10↑0↓ beats 12↑8↓), Top, New, Old, Controversial', async () => {
    const [maya, jonah] = await Promise.all([1, 2].map(student));
    const p = (await newPost(maya)).body.post;
    const mk = async (text, up, down) => {
      const c = (await comment(jonah, p.id, { text })).body.comment;
      await Comment.updateOne({ _id: c.id }, { $set: { upvotes: up, downvotes: down, score: up - down } });
      return c;
    };
    await mk('A 10-0', 10, 0);
    await mk('B 12-8', 12, 8);
    await mk('D 30-8', 30, 8);
    await mk('E none', 0, 0);
    const order = async (sort) => (await comments(maya, p.id, `sort=${sort}`)).body.comments.map((c) => c.text[0]);
    expect(await order('best')).toEqual(['A', 'D', 'B', 'E']);
    expect(await order('')).toEqual(['A', 'D', 'B', 'E']); // Best is the default
    expect(await order('top')).toEqual(['D', 'A', 'B', 'E']);
    expect(await order('new')).toEqual(['E', 'D', 'B', 'A']);
    expect(await order('old')).toEqual(['A', 'B', 'D', 'E']);
    expect(await order('controversial')).toEqual(['B', 'D', 'A', 'E']);
  });

  it('blocked people: named comments vanish (placeholder when replied to); anonymous ones are not filtered', async () => {
    const [maya, jonah, priya] = await Promise.all([1, 2, 3].map(student));
    const p = (await newPost(priya, { anonymous: true })).body.post;
    const j = (await comment(jonah, p.id, { text: 'Jonah top' })).body.comment;
    await comment(maya, p.id, { text: 'Maya replying', parent: j.id });
    await comment(priya, p.id, { text: 'OP speaking' });
    await blockUser(await User.findById(maya.user._id), await User.findById(jonah.user._id));
    const forMaya = (await comments(maya, p.id, 'sort=old')).body.comments;
    expect(forMaya[0]).toMatchObject({ placeholder: 'Comment from a blocked user', status: 'blocked', author: null, text: '' });
    expectNoIdentity(forMaya, jonah);
    expect(forMaya[1]).toMatchObject({ text: 'OP speaking', author: { anonymous: true } });
    // Anonymous post by Priya: blocking Priya does not hide it (that would reveal who wrote it).
    await blockUser(await User.findById(maya.user._id), await User.findById(priya.user._id));
    expect((await maya.agent.get(`/api/posts/${p.id}`)).status).toBe(200);
  });
});

// ------------------------------------------------------------------ votes

describe('votes', () => {
  it('one vote per person; own votes never count; comment downvotes; scores and caches update; banned members cannot vote', async () => {
    const [maya, jonah, priya] = await Promise.all([1, 2, 3].map(student));
    const p = (await newPost(maya)).body.post;
    expect((await vote(jonah, 'post', p.id, 1)).body).toEqual({ score: 1, myVote: 1 });
    expect((await vote(jonah, 'post', p.id, 1)).body).toEqual({ score: 1, myVote: 1 });
    expect((await vote(priya, 'thread', p.id, -1)).body).toEqual({ score: 0, myVote: -1 });
    expect((await vote(maya, 'post', p.id, 1)).body).toEqual({ score: 0, myVote: 1 });
    expect((await vote(maya, 'post', p.id, -1)).body).toEqual({ score: 0, myVote: -1 });
    const doc = await Thread.findById(p.id).lean();
    expect([doc.score, doc.upvotes, doc.downvotes]).toEqual([0, 1, 1]);
    expect(await Vote.countDocuments({ targetId: p.id })).toBe(3);
    expect((await Event.find({ type: 'post_vote', user: jonah.user._id }).lean()).map((e) => e.value)).toEqual([1]);

    const c = (await comment(jonah, p.id)).body.comment;
    expect((await vote(maya, 'comment', c.id, -1)).body).toEqual({ score: -1, myVote: -1 });
    expect((await vote(priya, 'comment', c.id, -1)).body).toEqual({ score: -2, myVote: -1 });
    expect((await vote(jonah, 'comment', c.id, 1)).body).toEqual({ score: -2, myVote: 1 }); // own
    const stored = await Comment.findById(c.id).lean();
    expect([stored.upvotes, stored.downvotes, stored.bestScore, stored.controversy]).toEqual([0, 2, 0, 0]);
    expect((await vote(priya, 'comment', c.id, 1)).body).toEqual({ score: 0, myVote: 1 });
    const after = await Comment.findById(c.id).lean();
    expect(after.bestScore).toBeGreaterThan(0);
    expect(after.controversy).toBe(2); // 1↑ 1↓ (Jonah's own vote doesn't count)

    // Banned from the post's Table: no votes, no comments.
    const general = await Table.findOne({ handleLower: 'general' });
    await TableMember.create({ table: general._id, user: priya.user._id, status: 'banned', banReason: 'spam' });
    const banned = await vote(priya, 'post', p.id, 1);
    expect(banned.status).toBe(403);
    expect(banned.body.code).toBe('banned');
    expect((await comment(priya, p.id)).body.code).toBe('banned');
  });
});

// ------------------------------------------------------------------ crossposts, best answer, lock

describe('crossposts', () => {
  it('credit the original Table and author (Anonymous when anonymous), count, and never leave a private Table', async () => {
    const [maya, jonah, priya] = await Promise.all([1, 2, 3].map(student));
    const latenight = await makeTable(jonah, 'latenight');
    const priv = await makeTable(maya, 'Secret_Room', { type: 'private' });
    await join(priv, jonah);
    const p = (await newPost(maya, { title: 'Doe after midnight?' })).body.post;
    const x = await jonah.agent.post(`/api/posts/${p.id}/crosspost`).send({ table: 'latenight' });
    expect(x.status).toBe(201);
    expect(x.body.post).toMatchObject({
      type: 'crosspost', table: { handle: 'latenight' }, title: 'Doe after midnight?', author: { username: 'discuss_2' },
      crosspostOf: { id: p.id, available: true, title: 'Doe after midnight?', table: { handle: 'general' }, author: { username: 'discuss_1' } },
      badges: [{ key: 'crosspost', name: 'Crosspost' }],
    });
    expect((await Thread.findById(p.id)).crosspostCount).toBe(1);
    // A crosspost of the crosspost points at the original.
    await makeTable(priya, 'Doe_fans');
    const again = await priya.agent.post(`/api/posts/${x.body.post.id}/crosspost`).send({ table: 'doe_fans', title: 'Late night Doe' });
    expect(again.body.post).toMatchObject({ title: 'Late night Doe', crosspostOf: { id: p.id } });
    expect((await Thread.findById(p.id)).crosspostCount).toBe(2);
    expect((await priya.agent.post(`/api/posts/${p.id}/crosspost`).send({ table: 'general' })).status).toBe(400);
    expect((await priya.agent.post(`/api/posts/${p.id}/crosspost`).send({ table: 'Secret_Room' })).status).toBe(404); // can't see it

    // Private-Table posts can't be crossposted anywhere.
    const secret = (await newPost(jonah, { tables: ['secret_room'], title: 'Members only' })).body.post;
    const leak = await jonah.agent.post(`/api/posts/${secret.id}/crosspost`).send({ table: 'latenight' });
    expect(leak.status).toBe(403);
    expect((await priya.agent.post(`/api/posts/${secret.id}/crosspost`).send({ table: 'latenight' })).status).toBe(404);
    expect((await jonah.agent.get(`/api/posts/${secret.id}`)).body.post.permissions.canCrosspost).toBe(false);

    // Anonymous originals stay anonymous on the crosspost card.
    const anon = (await newPost(maya, { anonymous: true, title: 'Anyone else failing?' })).body.post;
    const ax = await priya.agent.post(`/api/posts/${anon.id}/crosspost`).send({ table: latenight.handle });
    expect(ax.body.post.crosspostOf.author).toEqual({ anonymous: true, name: 'Anonymous student' });
    expectNoIdentity(ax.body, maya);
    expectNoIdentity((await jonah.agent.get(`/api/posts/${ax.body.post.id}`)).body, maya);

    // Original deleted: the crosspost card shows it's gone.
    await comment(priya, p.id);
    await maya.agent.delete(`/api/posts/${p.id}`);
    expect((await priya.agent.get(`/api/posts/${x.body.post.id}`)).body.post.crosspostOf).toMatchObject({ id: p.id, available: false, title: '' });
  });
});

describe('best answer and lock', () => {
  it('only the author, only Questions / Looking for a spot, marks Answered and notifies', async () => {
    const [maya, jonah, priya] = await Promise.all([1, 2, 3].map(student));
    const q = (await newPost(maya, { label: 'questions', title: 'Best place for group study?' })).body.post;
    const c = (await comment(jonah, q.id, { text: 'Moffitt group rooms' })).body.comment;
    expect((await priya.agent.post(`/api/posts/${q.id}/best-answer`).send({ commentId: c.id })).status).toBe(403);
    const ok = await maya.agent.post(`/api/posts/${q.id}/best-answer`).send({ commentId: c.id });
    expect(ok.status).toBe(200);
    expect(ok.body.post).toMatchObject({ answered: true, bestAnswerId: c.id, badges: [{ key: 'answered', name: 'Answered' }], bestAnswer: { id: c.id, isBestAnswer: true } });
    expect((await notesOf(jonah)).find((n) => n.type === 'best_answer')?.title).toBe('Maya Okafor picked your comment as the best answer');
    const tree = (await comments(priya, q.id)).body.comments;
    expect(tree[0]).toMatchObject({ id: c.id, isBestAnswer: true });
    expect((await priya.agent.get('/api/posts/' + q.id)).body.post.answered).toBe(true);
    // Clearing, other labels, comments from other posts.
    expect((await maya.agent.post(`/api/posts/${q.id}/best-answer`).send({ commentId: null })).body.post.answered).toBe(false);
    const chat = (await newPost(maya, { label: 'general', title: 'Just chatting here' })).body.post;
    const r = await maya.agent.post(`/api/posts/${chat.id}/best-answer`).send({ commentId: c.id });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('not_answerable');
    const other = (await comment(jonah, chat.id)).body.comment;
    expect((await maya.agent.post(`/api/posts/${q.id}/best-answer`).send({ commentId: other.id })).status).toBe(404);
    // Deleting the best answer clears it.
    await maya.agent.post(`/api/posts/${q.id}/best-answer`).send({ commentId: c.id });
    await jonah.agent.delete(`/api/comments/${c.id}`);
    expect((await Thread.findById(q.id)).bestAnswer).toBeNull();
  });

  it('locked posts keep their comments but take no new ones (clear error); votes still count', async () => {
    const [maya, jonah] = await Promise.all([1, 2].map(student));
    const p = (await newPost(maya)).body.post;
    await comment(jonah, p.id, { text: 'Before the lock' });
    await Thread.updateOne({ _id: p.id }, { $set: { lockedAt: new Date(), lockedBy: maya.user._id } });
    const r = await comment(jonah, p.id);
    expect(r.status).toBe(403);
    expect(r.body).toMatchObject({ code: 'locked', error: expect.stringMatching(/locked/i) });
    expect((await jonah.agent.post('/api/comments').send({ parentType: 'thread', parentId: p.id, text: 'legacy route' })).status).toBe(403);
    const page = (await jonah.agent.get(`/api/posts/${p.id}`)).body.post;
    expect(page).toMatchObject({ locked: true, permissions: { canComment: false, commentBlockedReason: 'locked' } });
    expect((await comments(jonah, p.id)).body.comments).toHaveLength(1);
    expect((await vote(jonah, 'post', p.id, 1)).body.score).toBe(1);
  });
});

// ------------------------------------------------------------------ anonymity

describe('anonymity', () => {
  it('never leaks the author in posts, cards, comments, crossposts, notifications or activity items', async () => {
    const [maya, jonah, priya] = await Promise.all([1, 2, 3].map(student));
    const p = (await newPost(maya, { anonymous: true, label: 'questions', title: 'Anyone else failing CS 61B?', body: 'Asking for a friend. @discuss_3 you took it?' })).body.post;
    expect(p).toMatchObject({ isAnonymous: true, isMine: true, author: { anonymous: true, name: 'Anonymous student' } });
    expectNoIdentity(p, maya);
    expectNoIdentity((await jonah.agent.get(`/api/posts/${p.id}`)).body, maya);
    expectNoIdentity((await request(app).get(`/api/posts/${p.id}`)).body, maya);
    expectNoIdentity(await postCards([await Thread.findById(p.id).lean()], jonah.user), maya);

    const jc = (await comment(jonah, p.id, { text: 'Same here' })).body.comment;
    expect((await comment(jonah, p.id, { anonymous: true })).status).toBe(400);
    const reply = (await comment(maya, p.id, { parent: jc.id, text: 'Glad it is not just me @discuss_2' })).body.comment;
    expect(reply).toMatchObject({ author: { anonymous: true }, isOP: true, isMine: true, isAnonymous: true, isModerator: false });
    expectNoIdentity(reply, maya);
    const tree = (await comments(jonah, p.id)).body;
    expect(tree.comments[0].replies[0]).toMatchObject({ isOP: true, isMine: false });
    expectNoIdentity(tree, maya);
    expectNoIdentity((await jonah.agent.get(`/api/posts/${p.id}?comment=${reply.id}`)).body, maya);
    // Best answer picked by the anonymous OP.
    await maya.agent.post(`/api/posts/${p.id}/best-answer`).send({ commentId: jc.id });
    expectNoIdentity((await jonah.agent.get(`/api/posts/${p.id}`)).body, maya);
    // Crosspost card.
    await makeTable(priya, 'cs61b');
    const x = (await priya.agent.post(`/api/posts/${p.id}/crosspost`).send({ table: 'cs61b' })).body;
    expect(x.post.crosspostOf.author).toEqual({ anonymous: true, name: 'Anonymous student' });
    expectNoIdentity(x, maya);
    // Activity items (Agent 5): anonymous comments are left out unless asked for (the owner's own list).
    const mine = await Comment.find({ author: maya.user._id }).lean();
    expect(await commentItems(mine, jonah.user)).toEqual([]);
    expect((await commentItems(mine, maya.user, { includeAnonymous: true }))[0]).toMatchObject({ isMine: true, author: { anonymous: true }, post: { id: p.id } });

    const pNotes = await notesOf(priya);
    const jNotes = await notesOf(jonah);
    expect(pNotes.map((n) => n.title)).toContain('Anonymous student mentioned you in a post');
    expect(jNotes.map((n) => n.title)).toEqual(expect.arrayContaining(['Anonymous student replied to your comment', 'Anonymous student picked your comment as the best answer']));
    expectNoIdentity(pNotes, maya);
    expectNoIdentity(jNotes, maya);
    // Removal notices go to the anonymous author without naming them to anyone else.
    await notifyRemoved({ targetType: 'post', target: p.id, reason: 'Duplicate question', by: jonah.user });
    const removed = (await notesOf(maya)).find((n) => n.type === 'post_removed');
    expect(removed).toMatchObject({ title: 'A moderator removed your post in t/general', body: expect.stringContaining('Reason: Duplicate question') });
  });
});

// ------------------------------------------------------------------ spot ↔ Discussion

describe('spot ↔ Discussion (standalone server: sequential writes with compensation)', () => {
  const spotData = (name = 'Moffitt Library 4th floor') => ({ name, category: 'library', features: ['silent', 'outlets'], location: { type: 'Point', coordinates: [-122.2606, 37.8726] }, hours: 'Mo-Fr 08:00-23:00', note: 'Quiet floor' });

  it('creates the spot and its new_spot post in t/general + home-building Tables + allowed "Also share to" Tables', async () => {
    const [maya, jonah] = await Promise.all([1, 2].map(student));
    const building = buildingKey({ _id: new mongoose.Types.ObjectId(), ...spotData() });
    const home = await makeTable(jonah, 'MoffittRegulars', { homeBuilding: building });
    const latenight = await makeTable(jonah, 'latenight');
    const closed = await makeTable(jonah, 'Announce', { type: 'restricted' });
    const user = await User.findById(maya.user._id);
    const r = await createSpotWithPost(spotData(), { user, review: { rating: 5, text: 'Outlets at every desk' }, alsoShareTo: ['latenight', 'announce', 'nope_x'] });
    expect(r.transactional).toBe(false);
    expect(r.skippedTables.sort()).toEqual(['Announce', 'nope_x']);
    const ids = r.post.tables.map(String);
    const general = await Table.findOne({ handleLower: 'general' });
    expect(ids).toEqual([String(general._id), String(home._id), String(latenight._id)]);
    expect(r.post).toMatchObject({ type: 'new_spot', title: 'New spot: Moffitt Library 4th floor', author: maya.user._id });
    expect((await Table.findById(latenight._id)).postCount).toBe(1);

    const detail = (await jonah.agent.get(`/api/posts/${r.post._id}`)).body.post;
    expect(detail).toMatchObject({
      type: 'new_spot', badges: [{ key: 'new_spot', name: 'New spot' }], author: { username: 'discuss_1' },
      spot: { id: String(r.spot._id), name: 'Moffitt Library 4th floor', category: 'library', features: ['silent', 'outlets'], available: true, review: { rating: 5, text: 'Outlets at every desk' } },
      permissions: { canDelete: false },
    });
    // Live rating summary on the card: average + count over all reviews, and the viewer's own rating.
    await Review.create({ spot: r.spot._id, user: jonah.user._id, rating: 3, text: '' });
    const rated = (await jonah.agent.get(`/api/posts/${r.post._id}`)).body.post.spot;
    expect(rated).toMatchObject({ avgRating: 4, ratingCount: 2, myRating: 3 });
    const others = (await maya.agent.get(`/api/posts/${r.post._id}`)).body.post.spot;
    expect(others).toMatchObject({ avgRating: 4, ratingCount: 2, myRating: 5 });
    // Spot edits show on the card (it's read live).
    await Spot.updateOne({ _id: r.spot._id }, { $set: { name: 'Moffitt 4' } });
    expect((await jonah.agent.get(`/api/posts/${r.post._id}`)).body.post.spot.name).toBe('Moffitt 4');
  });

  it('never puts a private Table in the post’s tables: home matches skip it, "Also share to" crossposts into it', async () => {
    const [maya, jonah, priya] = await Promise.all([1, 2, 3].map(student));
    const building = buildingKey({ _id: new mongoose.Types.ObjectId(), ...spotData() });
    const privHome = await makeTable(jonah, 'MoffittSecret', { type: 'private', homeBuilding: building });
    const privShare = await makeTable(jonah, 'StudyCrew', { type: 'private' });
    await join(privShare, maya);
    const notMine = await makeTable(jonah, 'OtherCrew', { type: 'private' });
    const user = await User.findById(maya.user._id);
    const r = await createSpotWithPost(spotData(), { user, alsoShareTo: ['studycrew', 'othercrew'] });
    const general = await Table.findOne({ handleLower: 'general' });
    expect(r.post.tables.map(String)).toEqual([String(general._id)]);
    expect(r.skippedTables).toEqual(['OtherCrew']);
    expect(r.crossposts).toHaveLength(1);
    const x = await Thread.findById(r.crossposts[0]).lean();
    expect(x).toMatchObject({ type: 'crosspost', crosspostOf: r.post._id, tables: [privShare._id] });
    expect(await Thread.countDocuments({ tables: { $in: [privHome._id, notMine._id] } })).toBe(0);
    // Everyone else still sees the spot's post; the crosspost stays inside the private Table.
    expect((await priya.agent.get(`/api/posts/${r.post._id}`)).status).toBe(200);
    expect((await priya.agent.get(`/api/posts/${x._id}`)).status).toBe(404);
    expect((await maya.agent.get(`/api/posts/${x._id}`)).body.post).toMatchObject({ table: { handle: 'StudyCrew' }, crosspostOf: { id: String(r.post._id), available: true } });
    // ensureSpotPost (spots made without a post) follows the same rule.
    const old = await Spot.create({ name: 'Moffitt Library 3rd floor', category: 'library', location: { type: 'Point', coordinates: [-122.2606, 37.8726] }, source: 'seed' });
    const made = await ensureSpotPost(old._id);
    expect(made.tables.map(String)).not.toContain(String(privHome._id));
  });

  it('leaves no orphan when a later write fails (spot and post both gone)', async () => {
    const maya = await student(1);
    const user = await User.findById(maya.user._id);
    const spy = vi.spyOn(Thread, 'create').mockRejectedValueOnce(new Error('post insert failed'));
    await expect(createSpotWithPost(spotData('Doe North'), { user })).rejects.toThrow('post insert failed');
    spy.mockRestore();
    expect(await Spot.countDocuments({ name: 'Doe North' })).toBe(0);
    const spy2 = vi.spyOn(PostFollow, 'create').mockRejectedValueOnce(new Error('follow failed'));
    await expect(createSpotWithPost(spotData('Doe South'), { user, review: { rating: 4, text: 'ok' } })).rejects.toThrow('follow failed');
    spy2.mockRestore();
    expect(await Spot.countDocuments()).toBe(0);
    expect(await Thread.countDocuments({ type: 'new_spot' })).toBe(0);
    expect(await Review.countDocuments()).toBe(0);
  });

  it('spot comments are the new_spot post comments (legacy route, /api/spots/:id/comments, /api/posts/:id/comments)', async () => {
    const [maya, jonah, priya] = await Promise.all([1, 2, 3].map(student));
    const user = await User.findById(maya.user._id);
    const { spot, post } = await createSpotWithPost(spotData(), { user });
    const viaPost = (await comment(jonah, String(post._id), { text: 'Outlets by the windows' })).body.comment;
    const viaLegacy = await priya.agent.post('/api/comments').send({ parentType: 'spot', parentId: String(spot._id), text: 'Open late on Sundays too' });
    expect(viaLegacy.status).toBe(201);
    const fromSpot = (await request(app).get(`/api/spots/${spot._id}/comments?sort=old`)).body;
    const fromPost = (await request(app).get(`/api/posts/${post._id}/comments?sort=old`)).body;
    expect(fromSpot.comments.map((c) => c.id)).toEqual(fromPost.comments.map((c) => c.id));
    expect(fromSpot.comments.map((c) => c.text)).toEqual(['Outlets by the windows', 'Open late on Sundays too']);
    expect(fromSpot).toMatchObject({ postId: String(post._id), postUrl: `/t/general/posts/${post._id}`, count: 2 });
    expect(fromSpot.comments[0].id).toBe(viaPost.id);
    const legacy = (await request(app).get(`/api/comments?parentType=spot&parentId=${spot._id}`)).body;
    expect(legacy.comments).toHaveLength(2);
    expect((await notesOf(maya)).map((n) => n.title)).toContain('Jonah Park commented on Moffitt Library 4th floor');
    expect((await Thread.findById(post._id)).commentCount).toBe(2);

    // Spots without a post (made before Discussion) get one on first use, once.
    const old = await Spot.create({ name: 'Kresge Engineering Library', category: 'library', location: { type: 'Point', coordinates: [-122.2585, 37.8738] }, source: 'seed' });
    const made = (await request(app).get(`/api/spots/${old._id}/comments`)).body;
    expect(made).toMatchObject({ comments: [], count: 0 });
    await ensureSpotPost(old._id);
    expect(await Thread.countDocuments({ type: 'new_spot', spot: old._id })).toBe(1);
    expect((await Thread.findOne({ spot: old._id })).author).toBeNull();
    expect((await request(app).get(`/api/posts/${made.postId}`)).body.post.author).toEqual({ anonymous: false, system: true, name: 'CalSpots' });
  });

  it('Spot details "Discussions" lists threads linking the spot', async () => {
    const maya = await student(1);
    const user = await User.findById(maya.user._id);
    const { spot } = await createSpotWithPost(spotData(), { user });
    const t = (await newPost(maya, { spots: [String(spot._id)], title: 'Moffitt 4 at night' })).body.post;
    expect(t.spots[0]).toMatchObject({ id: String(spot._id), name: 'Moffitt Library 4th floor' });
    const list = (await request(app).get(`/api/spots/${spot._id}/discussions`)).body;
    expect(list.posts.map((x) => x.id)).toEqual([t.id]);
    expect(list.nextCursor).toBeNull();
  });

  it('a deleted or hidden spot turns the card into "This spot is no longer available"; comments stay', async () => {
    const [maya, jonah] = await Promise.all([1, 2].map(student));
    const user = await User.findById(maya.user._id);
    const { spot, post } = await createSpotWithPost(spotData(), { user });
    const thread = (await newPost(jonah, { spots: [String(spot._id)] })).body.post;
    await comment(jonah, String(post._id), { text: 'Loved it' });

    await onSpotHidden(spot._id);
    expect((await jonah.agent.get(`/api/posts/${post._id}`)).body.post.spot).toMatchObject({ available: false, unavailableText: 'This spot is no longer available.' });
    await onSpotHidden(spot._id, { hidden: false });
    expect((await jonah.agent.get(`/api/posts/${post._id}`)).body.post.spot.available).toBe(true);

    await Spot.deleteOne({ _id: spot._id });
    expect(await onSpotDeleted(spot._id)).toBe(String(post._id));
    const card = (await jonah.agent.get(`/api/posts/${post._id}`)).body.post;
    expect(card.spot).toMatchObject({ id: String(spot._id), name: 'Moffitt Library 4th floor', available: false, unavailableText: 'This spot is no longer available.', photo: null });
    expect((await comments(jonah, String(post._id))).body.comments[0].text).toBe('Loved it');
    expect((await jonah.agent.get(`/api/spots/${spot._id}/comments`)).body.count).toBe(1);
    expect((await jonah.agent.get(`/api/posts/${thread.id}`)).body.post.spots).toEqual([]);
  });
});

// Runs last: switches the connection to an in-memory replica set so transactions are real.
describe('spot ↔ Discussion on a replica set (one transaction)', () => {
  let replSet;
  beforeAll(async () => {
    await mongoose.disconnect();
    await mongo.stop();
    mongo = null;
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
    await mongoose.connect(replSet.getUri('calspots-discuss-tx-test'));
    await Promise.all([Spot, Thread, Review, Table, PostFollow, User].map((m) => m.createCollection().catch(() => null)));
    await Promise.all([Thread.syncIndexes(), Table.syncIndexes(), PostFollow.syncIndexes(), Review.syncIndexes()]);
  });
  afterAll(async () => {
    await mongoose.disconnect();
    await replSet?.stop();
  });

  const user = () => User.create({
    firstName: 'Maya', lastName: 'Okafor', username: 'tx_maya', usernameLower: 'tx_maya', email: 'tx_maya@berkeley.edu',
    passwordHash: 'x', birthday: new Date('2005-04-02'), acceptedTermsAt: new Date(),
  });
  const data = (name) => ({ name, category: 'cafe', location: { type: 'Point', coordinates: [-122.2588, 37.8687] } });

  it('commits the spot and post together, and rolls both back when the post fails', async () => {
    const u = await user();
    const ok = await createSpotWithPost(data('Caffe Strada'), { user: u, review: { rating: 4, text: 'Busy but fine' } });
    expect(ok.transactional).toBe(true);
    expect(await Spot.countDocuments()).toBe(1);
    expect(await Thread.countDocuments({ type: 'new_spot', spot: ok.spot._id })).toBe(1);
    expect(await Review.countDocuments({ spot: ok.spot._id })).toBe(1);

    const spy = vi.spyOn(Thread, 'create').mockRejectedValueOnce(new Error('post insert failed'));
    await expect(createSpotWithPost(data('Romeo’s Coffee'), { user: u })).rejects.toThrow('post insert failed');
    spy.mockRestore();
    expect(await Spot.countDocuments({ name: 'Romeo’s Coffee' })).toBe(0);

    const spy2 = vi.spyOn(PostFollow, 'create').mockRejectedValueOnce(new Error('follow failed'));
    await expect(createSpotWithPost(data('The Coffee Lab'), { user: u, review: { rating: 5, text: 'x' } })).rejects.toThrow('follow failed');
    spy2.mockRestore();
    expect(await Spot.countDocuments()).toBe(1);
    expect(await Thread.countDocuments({ type: 'new_spot' })).toBe(1);
    expect(await Review.countDocuments()).toBe(1);
    expect((await Table.findOne({ handleLower: 'general' })).postCount).toBe(1);
  });
});
