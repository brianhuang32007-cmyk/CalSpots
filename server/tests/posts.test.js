import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Spot } from '../src/models/Spot.js';
import { Session, LoginEvent, Notification } from '../src/models/Activity.js';
import { Friendship } from '../src/models/Discover.js';
import { ChatFile } from '../src/models/Group.js';
import { Thread, Comment, Vote, Report, PostMedia, TOPICS } from '../src/models/Post.js';
import { Save } from '../src/models/Save.js';
import { blockUser } from '../src/lib/friends.js';
import { cleanText, cleanLine, normalizeClassTag, mentionNames } from '../src/lib/posts.js';
import { deletePostsOf } from '../src/routes/threads.js';

let mongo;
let app;

const NAMES = [['Maya', 'Okafor'], ['Jonah', 'Park'], ['Priya', 'Raman'], ['Diego', 'Alvarez'], ['Wen', 'Li'], ['Sofia', 'Marchetti']];
const account = (n) => ({
  email: `poster${n}@berkeley.edu`, username: `poster_${n}`, password: `quiet-carrel-${n}0x`,
  firstName: NAMES[(n - 1) % NAMES.length][0], lastName: NAMES[(n - 1) % NAMES.length][1],
  birthday: '2005-04-02', gradYear: new Date().getUTCFullYear() + 2, major: 'Statistics', acceptTerms: true,
});

async function student(n) {
  const agent = request.agent(app);
  agent.set('User-Agent', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15');
  const res = await agent.post('/api/auth/signup').send(account(n));
  expect(res.status).toBe(201);
  return { agent, user: await User.findOne({ usernameLower: `poster_${n}` }), n };
}

const spot = (name, lng = -122.2595, lat = 37.8723) => Spot.create({ name, category: 'library', location: { type: 'Point', coordinates: [lng, lat] }, source: 'seed' });
const newThread = (who, extra = {}) => who.agent.post('/api/threads').send({ title: 'Where is quiet after 10pm?', body: 'Moffitt 4 is packed.', topic: 'late_night', ...extra });
const comment = (who, threadId, extra = {}) => who.agent.post('/api/comments').send({ parentType: 'thread', parentId: threadId, text: 'Try Kresge.', ...extra });
const getComments = (who, threadId, q = '') => who.agent.get(`/api/comments?parentType=thread&parentId=${threadId}${q}`);
const notesOf = async (who) => (await who.agent.get('/api/me/notifications')).body.notifications;

/** Everything that could identify a student, for "never appears in this response" checks. */
const identityOf = (s) => [String(s.user._id), s.user.username, s.user.firstName, s.user.lastName, s.user.email];
const expectNoIdentity = (body, s) => {
  const json = JSON.stringify(body);
  for (const bit of identityOf(s)) expect(json).not.toContain(bit);
};

/** A tiny JPEG: JFIF APP0, an EXIF APP1 with fake GPS text, a 6×4 SOF0 frame, a scan. */
function jpegWithExif() {
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]);
  const exifBody = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), Buffer.from('GPS 37.8723N 122.2595W SERIAL-XYZ', 'latin1')]);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1]), Buffer.from([(exifBody.length + 2) >> 8, (exifBody.length + 2) & 0xff]), exifBody]);
  const sof = Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x04, 0x00, 0x06, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01]);
  const sos = Buffer.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x12, 0x34, 0x56, 0xff, 0xd9]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, app1, sof, sos]);
}
const upload = (who, kind = 'thread', buf = jpegWithExif(), type = 'image/jpeg') =>
  who.agent.post(`/api/uploads?kind=${kind}`).set('Content-Type', type).send(buf);

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('calspots-posts-test'));
  app = createApp();
});
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await Promise.all([User, Session, LoginEvent, Notification, Friendship, Spot, ChatFile, Thread, Comment, Vote, Report, Save, PostMedia].map((m) => m.deleteMany({})));
  await Promise.all([User.syncIndexes(), Vote.syncIndexes(), Report.syncIndexes(), Save.syncIndexes()]);
});

describe('threads', () => {
  it('requires a title and a known topic, and caps lengths', async () => {
    const maya = await student(1);
    const none = await maya.agent.post('/api/threads').send({ body: 'hi' });
    expect(none.status).toBe(400);
    expect(none.body.fields).toMatchObject({ title: expect.any(String), topic: expect.any(String) });
    expect((await newThread(maya, { title: 'ab' })).body.fields.title).toMatch(/at least 3/);
    expect((await newThread(maya, { title: 'x'.repeat(121) })).body.fields.title).toMatch(/120/);
    expect((await newThread(maya, { body: 'x'.repeat(2001) })).body.fields.body).toMatch(/2,000/);
    expect((await newThread(maya, { classTag: 'X'.repeat(25) })).body.fields.classTag).toMatch(/24/);
    expect((await newThread(maya, { topic: 'memes' })).status).toBe(400);
    expect((await newThread(maya, { surprise: true })).status).toBe(400);
    expect(await Thread.countDocuments()).toBe(0);

    for (const topic of TOPICS) expect((await newThread(maya, { topic })).status).toBe(201);
    expect(TOPICS).toEqual(['looking', 'review', 'finals', 'late_night', 'group_study', 'questions', 'lost_found', 'general']);
    // Signed out: no posting.
    expect((await request(app).post('/api/threads').send({ title: 'Hello there', topic: 'general' })).status).toBe(401);
  });

  it('returns a ThreadView with class tag, location and isMine', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const res = await newThread(maya, { classTag: '  econ 101a ', location: { lat: 37.8716, lng: -122.2605, label: 'Sather Gate' } });
    expect(res.status).toBe(201);
    expect(res.body.thread).toMatchObject({
      title: 'Where is quiet after 10pm?', topic: 'late_night', classTag: 'ECON 101A', spots: [], photos: [],
      location: { lat: 37.8716, lng: -122.2605, label: 'Sather Gate' }, isMine: true, isAnonymous: false,
      score: 0, myVote: 0, commentCount: 0, saved: false, edited: false, status: 'active',
      author: { username: 'poster_1', name: 'Maya Okafor' },
    });
    const theirs = await jonah.agent.get(`/api/threads/${res.body.thread.id}`);
    expect(theirs.body.thread.isMine).toBe(false);
    // Location must be in Berkeley.
    expect((await newThread(maya, { location: { lat: 40.7, lng: -74 } })).status).toBe(400);
    // Signed-out readers can read.
    expect((await request(app).get(`/api/threads/${res.body.thread.id}`)).body.thread.isMine).toBe(false);
  });

  it('links up to 3 known spots', async () => {
    const maya = await student(1);
    const spots = await Promise.all(['Moffitt Library', 'Doe Library', 'Kresge Engineering Library', 'Caffe Strada'].map((n) => spot(n)));
    const ids = spots.map((s) => String(s._id));
    const ok = await newThread(maya, { spotIds: ids.slice(0, 3) });
    expect(ok.status).toBe(201);
    expect(ok.body.thread.spots.map((s) => s.name)).toEqual(['Moffitt Library', 'Doe Library', 'Kresge Engineering Library']);
    expect(ok.body.thread.spots[0]).toEqual({ id: ids[0], name: 'Moffitt Library', category: 'library', isOfficial: true, photo: null });
    expect((await newThread(maya, { spotIds: ids })).body.fields.spotIds).toMatch(/up to 3/);
    const unknown = await newThread(maya, { spotIds: [ids[0], new mongoose.Types.ObjectId().toString()] });
    expect(unknown.status).toBe(400);
    expect(unknown.body.fields.spotIds).toBeTruthy();
    expect((await newThread(maya, { spotIds: ['nope'] })).status).toBe(400);
    // Filter by spot.
    const list = await maya.agent.get(`/api/threads?spotId=${ids[1]}`);
    expect(list.body.threads.map((t) => t.id)).toEqual([ok.body.thread.id]);
    expect((await maya.agent.get(`/api/threads?spotId=${ids[3]}`)).body.threads).toEqual([]);
  });

  it('lists with topic / class filters, sorts and pages with a cursor', async () => {
    const maya = await student(1);
    const author = maya.user._id;
    const now = Date.now();
    await Thread.insertMany(Array.from({ length: 25 }, (_, i) => ({
      title: `Thread ${i}`, topic: i % 2 ? 'finals' : 'general', author, score: i % 5, hot: i, createdAt: new Date(now - i * 60000),
      ...(i < 3 ? { classTag: 'CS 61A', classTagKey: 'cs61a' } : {}),
    })));
    const first = await maya.agent.get('/api/threads?sort=new');
    expect(first.body.threads).toHaveLength(20);
    expect(first.body.threads[0].title).toBe('Thread 0');
    const second = await maya.agent.get(`/api/threads?sort=new&cursor=${first.body.nextCursor}`);
    expect(second.body.threads).toHaveLength(5);
    expect(second.body.nextCursor).toBeNull();
    const seen = new Set([...first.body.threads, ...second.body.threads].map((t) => t.id));
    expect(seen.size).toBe(25);
    const top = (await maya.agent.get('/api/threads?sort=top')).body.threads;
    expect(top[0].score).toBe(4);
    expect((await maya.agent.get('/api/threads?sort=hot')).body.threads[0].title).toBe('Thread 24');
    expect((await maya.agent.get('/api/threads?topic=finals')).body.threads.every((t) => t.topic === 'finals')).toBe(true);
    expect((await maya.agent.get('/api/threads?classTag=cs%2061a')).body.threads).toHaveLength(3);
    expect((await maya.agent.get('/api/threads?topic=memes')).status).toBe(400);
    expect((await maya.agent.get('/api/threads?cursor=garbage')).status).toBe(400);
    expect((await maya.agent.get('/api/threads/tags?q=cs')).body.tags).toEqual([{ tag: 'CS 61A', count: 3 }]);
    expect((await maya.agent.get('/api/threads?q=thread%2012')).body.threads.map((t) => t.title)).toEqual(['Thread 12']);
  });

  it('edits (author only), saves and deletes with everything attached', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const t = (await newThread(maya)).body.thread;
    expect((await jonah.agent.patch(`/api/threads/${t.id}`).send({ title: 'Hijacked' })).status).toBe(403);
    const edited = await maya.agent.patch(`/api/threads/${t.id}`).send({ title: 'Quiet places after 10pm?', topic: 'questions' });
    expect(edited.status).toBe(200);
    expect(edited.body.thread).toMatchObject({ title: 'Quiet places after 10pm?', topic: 'questions', edited: true });
    expect((await maya.agent.patch(`/api/threads/${t.id}`).send({ anonymous: true })).status).toBe(400);

    expect((await jonah.agent.post(`/api/threads/${t.id}/save`)).body).toEqual({ saved: true, isSaved: true });
    expect((await jonah.agent.get(`/api/threads/${t.id}`)).body.thread.saved).toBe(true);
    expect((await jonah.agent.get('/api/threads?saved=1')).body.threads.map((x) => x.id)).toEqual([t.id]);
    expect((await jonah.agent.delete(`/api/threads/${t.id}/save`)).body).toEqual({ saved: false, isSaved: false });

    const c = (await comment(jonah, t.id)).body.comment;
    await jonah.agent.post('/api/votes').send({ targetType: 'comment', targetId: c.id, value: 1 });
    expect((await jonah.agent.delete(`/api/threads/${t.id}`)).status).toBe(403);
    expect((await maya.agent.delete(`/api/threads/${t.id}`)).body).toEqual({ ok: true });
    expect(await Thread.countDocuments()).toBe(0);
    expect(await Comment.countDocuments()).toBe(0);
    expect(await Vote.countDocuments()).toBe(0);
    expect((await maya.agent.get(`/api/threads/${t.id}`)).status).toBe(404);
  });
});

describe('anonymous threads', () => {
  it('never reveal the author in any response, and only the OP can comment anonymously', async () => {
    const maya = await student(1); // anonymous poster
    const jonah = await student(2);
    const priya = await student(3);
    const t = (await newThread(maya, { anonymous: true, title: 'Anyone else failing CS 61B?', body: 'Asking for a friend. @poster_3 you took it?', classTag: 'CS 61B' })).body.thread;
    expect(t).toMatchObject({ isAnonymous: true, isMine: true, author: { anonymous: true, name: 'Anonymous student' } });
    expectNoIdentity(t, maya);

    // Others: detail, list, search, profile list.
    expectNoIdentity((await jonah.agent.get(`/api/threads/${t.id}`)).body, maya);
    expect((await jonah.agent.get(`/api/threads/${t.id}`)).body.thread.isMine).toBe(false);
    const list = await jonah.agent.get('/api/threads');
    expect(list.body.threads).toHaveLength(1);
    expectNoIdentity(list.body, maya);
    expectNoIdentity((await jonah.agent.get('/api/threads?q=failing')).body, maya);
    expectNoIdentity((await request(app).get('/api/threads?q=failing')).body, maya);
    expect((await jonah.agent.get('/api/threads?author=poster_1')).body.threads).toEqual([]);

    // Only the anonymous OP may comment anonymously; the OP is anonymous by default.
    const jc = await comment(jonah, t.id, { text: 'Same here honestly' });
    expect((await comment(jonah, t.id, { anonymous: true })).status).toBe(400);
    const reply = await comment(maya, t.id, { replyTo: jc.body.comment.id, text: 'Glad it is not just me. @poster_2' });
    expect(reply.status).toBe(201);
    expect(reply.body.comment).toMatchObject({ author: { anonymous: true, name: 'Anonymous student' }, isOP: true, isMine: true, depth: 1 });
    expectNoIdentity(reply.body, maya);

    const tree = await jonah.agent.get(`/api/comments?parentType=thread&parentId=${t.id}`);
    expect(tree.body.count).toBe(2);
    expect(tree.body.comments[0].replies[0]).toMatchObject({ isOP: true, isMine: false, author: { anonymous: true } });
    expectNoIdentity(tree.body, maya);

    // A named comment from the OP in their anonymous thread doesn't get the OP label (it would unmask them).
    const named = await comment(maya, t.id, { anonymous: false, text: 'Posting as me' });
    expect(named.body.comment).toMatchObject({ isOP: false, author: { username: 'poster_1' } });

    // Notifications: mention in the thread, reply and mention in the comment.
    const pNotes = await notesOf(priya);
    expect(pNotes.map((x) => x.title)).toContain('Anonymous student mentioned you in a post'); // Discussion: threads are posts
    const jNotes = await notesOf(jonah);
    expect(jNotes.map((x) => x.title)).toEqual(['Anonymous student replied to your comment']); // one per comment, mention included
    expectNoIdentity(pNotes, maya);
    expectNoIdentity(jNotes, maya);
  });

  it('OP label on a named thread; anonymous comments rejected on named threads', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const t = (await newThread(maya)).body.thread;
    const mine = await comment(maya, t.id, { text: 'Update: Kresge was empty' });
    expect(mine.body.comment).toMatchObject({ isOP: true, author: { username: 'poster_1' } });
    expect((await comment(maya, t.id, { anonymous: true })).status).toBe(400);
    expect((await comment(jonah, t.id)).body.comment.isOP).toBe(false);
  });
});

describe('comments', () => {
  it('nests 3 levels and counts deeper replies for "Continue this thread"', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const t = (await newThread(maya)).body.thread;
    let parent = null;
    const ids = [];
    for (let i = 0; i < 5; i += 1) {
      const who = i % 2 ? jonah : maya;
      const res = await comment(who, t.id, { text: `Level ${i}`, replyTo: parent });
      expect(res.status).toBe(201);
      ids.push(res.body.comment.id);
      parent = res.body.comment.id;
    }
    const stored = await Comment.find().sort({ createdAt: 1 }).lean();
    // Discussion: stored depth is the real depth (paths); this legacy tree still shows 3 levels.
    expect(stored.map((c) => c.depth)).toEqual([0, 1, 2, 3, 4]);
    const { comments, count } = (await getComments(jonah, t.id)).body;
    expect(count).toBe(5);
    expect(comments).toHaveLength(1);
    const l2 = comments[0].replies[0].replies[0];
    expect(l2).toMatchObject({ text: 'Level 2', depth: 2, replies: [], moreReplies: 2 });
    const more = (await getComments(jonah, t.id, `&root=${ids[2]}`)).body.comments;
    expect(more[0]).toMatchObject({ id: ids[2], depth: 0, moreReplies: 0 });
    expect(more[0].replies[0].replies[0].text).toBe('Level 4');
    expect((await getComments(jonah, t.id, `&root=${new mongoose.Types.ObjectId()}`)).status).toBe(404);
    expect((await Thread.findById(t.id)).commentCount).toBe(5);

    // Sorts
    await comment(jonah, t.id, { text: 'Second top-level' });
    expect((await getComments(jonah, t.id, '&sort=new')).body.comments[0].text).toBe('Second top-level');
    expect((await getComments(jonah, t.id, '&sort=old')).body.comments[0].text).toBe('Level 0');
  });

  it('validates text, edits by the author only, and deletes softly when there are replies', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const t = (await newThread(maya)).body.thread;
    expect((await comment(jonah, t.id, { text: '   ' })).status).toBe(400);
    expect((await comment(jonah, t.id, { text: 'x'.repeat(1001) })).status).toBe(400);
    expect((await comment(jonah, t.id, { parentId: new mongoose.Types.ObjectId().toString() })).status).toBe(404);

    const top = (await comment(jonah, t.id, { text: 'Doe North is open til 10' })).body.comment;
    expect((await maya.agent.patch(`/api/comments/${top.id}`).send({ text: 'mine now' })).status).toBe(403);
    const edited = await jonah.agent.patch(`/api/comments/${top.id}`).send({ text: 'Doe North is open until 10' });
    expect(edited.body.comment).toMatchObject({ text: 'Doe North is open until 10', edited: true });

    const reply = (await comment(maya, t.id, { text: 'Thanks', replyTo: top.id })).body.comment;
    expect((await jonah.agent.delete(`/api/comments/${top.id}`)).body).toEqual({ ok: true, deleted: 'soft' });
    let tree = (await getComments(maya, t.id)).body;
    expect(tree.comments[0]).toMatchObject({ id: top.id, deleted: true, text: '', author: null, placeholder: 'Comment deleted' });
    expect(tree.comments[0].replies[0].id).toBe(reply.id);
    expect(tree.count).toBe(1);
    expect((await comment(maya, t.id, { replyTo: top.id })).status).toBe(400);
    expect((await Thread.findById(t.id)).commentCount).toBe(1);

    // Deleting the last reply removes it and the deleted parent left with nothing under it.
    expect((await maya.agent.delete(`/api/comments/${reply.id}`)).body).toEqual({ ok: true, deleted: 'removed' });
    tree = (await getComments(maya, t.id)).body;
    expect(tree.comments).toEqual([]);
    expect(await Comment.countDocuments()).toBe(0);
    expect((await Thread.findById(t.id)).commentCount).toBe(0);
  });

  it('comments on spots notify the poster; mentions notify', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const priya = await student(3);
    const s = await spot('Moffitt Library');
    await Spot.updateOne({ _id: s._id }, { $set: { createdBy: maya.user._id, source: 'student' } });
    const res = await jonah.agent.post('/api/comments').send({ parentType: 'spot', parentId: String(s._id), text: 'Outlets by the windows. cc @poster_3 and @nobody_here' });
    expect(res.status).toBe(201);
    expect(res.body.comment.mentions).toEqual([{ username: 'poster_3' }]);
    expect((await notesOf(maya))[0]).toMatchObject({ type: 'spot_comment', title: 'Jonah Park commented on Moffitt Library' });
    expect((await notesOf(priya))[0]).toMatchObject({ type: 'mentioned', title: 'Jonah Park mentioned you in a comment' });
    expect((await jonah.agent.post('/api/comments').send({ parentType: 'spot', parentId: String(s._id), text: 'anon?', anonymous: true })).status).toBe(400);
    const list = await request(app).get(`/api/comments?parentType=spot&parentId=${s._id}`);
    expect(list.body.comments).toHaveLength(1);

    // thread_comment for the thread's poster, comment_reply for the person replied to.
    const t = (await newThread(maya)).body.thread;
    const c = (await comment(jonah, t.id)).body.comment;
    await comment(priya, t.id, { replyTo: c.id, text: 'Agreed' });
    const mayaTypes = (await notesOf(maya)).map((x) => x.type);
    expect(mayaTypes.filter((x) => x === 'post_reply')).toHaveLength(2); // Discussion: thread_comment → post_reply (plan 2.10)
    expect((await notesOf(jonah)).map((x) => x.title)).toContain('Priya Raman replied to your comment');
    // Mentions are turned off in privacy settings: no notification.
    await maya.agent.patch('/api/me/settings/privacy').send({ mentions: 'no_one' });
    await comment(priya, t.id, { text: 'hey @poster_1' });
    expect((await notesOf(maya)).filter((x) => x.type === 'mentioned')).toHaveLength(0);
  });
});

describe('votes', () => {
  it('one vote per person, changeable and clearable; comments take downvotes too; own votes never count', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const priya = await student(3);
    const t = (await newThread(maya)).body.thread;
    const vote = (who, value, targetType = 'thread', targetId = t.id) => who.agent.post('/api/votes').send({ targetType, targetId, value });
    expect((await vote(jonah, 1)).body).toEqual({ score: 1, myVote: 1 });
    expect((await vote(jonah, 1)).body).toEqual({ score: 1, myVote: 1 });
    expect((await vote(priya, -1)).body).toEqual({ score: 0, myVote: -1 });
    expect((await vote(jonah, -1)).body).toEqual({ score: -2, myVote: -1 });
    expect((await vote(jonah, 0)).body).toEqual({ score: -1, myVote: 0 });
    expect(await Vote.countDocuments()).toBe(1);
    const doc = await Thread.findById(t.id);
    expect([doc.score, doc.upvotes, doc.downvotes]).toEqual([-1, 0, 1]);
    expect((await priya.agent.get(`/api/threads/${t.id}`)).body.thread.myVote).toBe(-1);
    expect((await vote(jonah, 2)).status).toBe(400);

    const c = (await comment(maya, t.id)).body.comment;
    expect((await vote(jonah, 1, 'comment', c.id)).body).toEqual({ score: 1, myVote: 1 });
    // Discussion (plan 1.4): comment downvotes are allowed now (was 400 no_downvotes).
    expect((await vote(jonah, -1, 'comment', c.id)).body).toEqual({ score: -1, myVote: -1 });
    expect((await getComments(jonah, t.id)).body.comments[0]).toMatchObject({ score: -1, myVote: -1 });
    // Votes on your own post or comment are kept (myVote) but never change the score.
    expect((await vote(maya, 1, 'comment', c.id)).body).toEqual({ score: -1, myVote: 1 });
    expect((await vote(maya, 1)).body).toEqual({ score: -1, myVote: 1 });
    expect((await Thread.findById(t.id)).upvotes).toBe(0);
    expect((await vote(jonah, 1, 'comment', new mongoose.Types.ObjectId().toString())).status).toBe(404);
    expect((await request(app).post('/api/votes').send({ targetType: 'thread', targetId: t.id, value: 1 })).status).toBe(401);
  });
});

describe('reports and moderation', () => {
  it('hides content at 3 different reporters; admins restore or remove', async () => {
    const [maya, jonah, priya, diego, wen] = await Promise.all([1, 2, 3, 4, 5].map((n) => student(n)));
    const t = (await newThread(maya)).body.thread;
    const report = (who, targetType = 'thread', targetId = t.id) => who.agent.post('/api/reports').send({ targetType, targetId, reason: 'spam', note: 'Selling notes' });
    expect((await report(maya)).status).toBe(400); // own post
    expect((await report(jonah)).status).toBe(201);
    expect((await report(jonah)).body).toEqual({ ok: true, already: true });
    expect((await jonah.agent.post('/api/reports').send({ targetType: 'thread', targetId: t.id, reason: 'boring' })).status).toBe(400);
    await report(priya);
    expect((await Thread.findById(t.id)).status).toBe('active');
    await report(diego);
    expect((await Thread.findById(t.id)).toObject()).toMatchObject({ status: 'hidden', reportCount: 3 });
    expect((await wen.agent.get(`/api/threads/${t.id}`)).status).toBe(404);
    expect((await wen.agent.get('/api/threads')).body.threads).toEqual([]);
    expect((await maya.agent.get(`/api/threads/${t.id}`)).body.thread.status).toBe('hidden'); // the author still sees it
    expect((await comment(wen, t.id)).status).toBe(404);

    // Admin API
    expect((await wen.agent.get('/api/admin/reports')).status).toBe(403);
    await User.updateOne({ _id: wen.user._id }, { $set: { role: 'admin' } });
    expect((await wen.agent.get('/api/auth/me')).body.user.role).toBe('admin');
    expect((await jonah.agent.get('/api/auth/me')).body.user.role).toBe('user');
    const queue = (await wen.agent.get('/api/admin/reports')).body.items;
    expect(queue).toHaveLength(1);
    expect(queue[0]).toMatchObject({ targetType: 'thread', targetId: t.id, reportCount: 3, reasons: { spam: 3 }, target: { title: t.title, status: 'hidden', author: { username: 'poster_1' } } });
    expect((await jonah.agent.post(`/api/admin/reports/${queue[0].id}/resolve`).send({ action: 'restore' })).status).toBe(403);
    expect((await wen.agent.post(`/api/admin/reports/${queue[0].id}/resolve`).send({ action: 'restore' })).body).toEqual({ ok: true, targetStatus: 'active' });
    expect((await jonah.agent.get(`/api/threads/${t.id}`)).status).toBe(200);
    expect((await wen.agent.get('/api/admin/reports')).body.items).toEqual([]);
    expect((await wen.agent.get('/api/admin/reports?status=resolved')).body.items[0]).toMatchObject({ action: 'restore' });

    // A comment: hide, then remove.
    const c = (await comment(maya, t.id, { text: 'Buy my notes' })).body.comment;
    await Promise.all([jonah, priya, diego].map((w) => report(w, 'comment', c.id)));
    expect((await Comment.findById(c.id)).status).toBe('hidden');
    expect((await getComments(jonah, t.id)).body.comments).toEqual([]);
    const item = (await wen.agent.get('/api/admin/reports')).body.items[0];
    expect(item.targetType).toBe('comment');
    expect((await wen.agent.post(`/api/admin/reports/${item.id}/resolve`).send({ action: 'remove' })).body.targetStatus).toBe('removed');
    expect((await maya.agent.get(`/api/comments?parentType=thread&parentId=${t.id}`)).body.comments).toEqual([]);
  });

  it('anonymous content stays anonymous in the admin queue', async () => {
    const [maya, jonah, priya, diego, wen] = await Promise.all([1, 2, 3, 4, 5].map((n) => student(n)));
    await User.updateOne({ _id: wen.user._id }, { $set: { role: 'admin' } });
    const t = (await newThread(maya, { anonymous: true })).body.thread;
    for (const w of [jonah, priya, diego]) await w.agent.post('/api/reports').send({ targetType: 'thread', targetId: t.id, reason: 'harassment' });
    const queue = (await wen.agent.get('/api/admin/reports')).body;
    expect(queue.items[0].target.author).toEqual({ anonymous: true, name: 'Anonymous student' });
    expectNoIdentity(queue, maya);
    // Admins see the hidden thread itself, still anonymous.
    const seen = await wen.agent.get(`/api/threads/${t.id}`);
    expect(seen.body.thread.status).toBe('hidden');
    expectNoIdentity(seen.body, maya);
  });
});

describe('daily caps (counted, not skipped in tests)', () => {
  it('20 threads a day, 100 comments a day, 300 votes an hour, 30 reports a day, 60 uploads an hour', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const me = maya.user._id;
    await Thread.insertMany(Array.from({ length: 20 }, (_, i) => ({ title: `T${i}`, topic: 'general', author: me })));
    const capped = await newThread(maya);
    expect(capped.status).toBe(429);
    expect(capped.body.code).toBe('rate_limited');
    const t = (await newThread(jonah)).body.thread;

    await Comment.insertMany(Array.from({ length: 100 }, () => ({ parentType: 'thread', parentId: t.id, author: me, text: 'x' })));
    expect((await comment(maya, t.id)).status).toBe(429);

    await Vote.insertMany(Array.from({ length: 300 }, () => ({ user: me, targetType: 'thread', targetId: new mongoose.Types.ObjectId(), value: 1 })));
    expect((await maya.agent.post('/api/votes').send({ targetType: 'thread', targetId: t.id, value: 1 })).status).toBe(429);

    await Report.insertMany(Array.from({ length: 30 }, () => ({ reporter: me, targetType: 'thread', targetId: new mongoose.Types.ObjectId(), reason: 'spam' })));
    expect((await maya.agent.post('/api/reports').send({ targetType: 'thread', targetId: t.id, reason: 'spam' })).status).toBe(429);

    await PostMedia.insertMany(Array.from({ length: 60 }, () => ({ owner: me, kind: 'thread', contentType: 'image/jpeg', data: Buffer.from([1]) })));
    expect((await upload(maya)).status).toBe(429);
    // Older than the window: counts no more.
    await PostMedia.collection.updateMany({}, { $set: { createdAt: new Date(Date.now() - 2 * 3600 * 1000) } });
    expect((await upload(maya)).status).toBe(201);
  });
});

describe('sanitizing', () => {
  it('strips HTML and control characters and keeps only http(s) links', async () => {
    expect(cleanLine('<b>Late</b>\u0007 night\n\tspots‮')).toBe('Late night spots');
    expect(cleanText('a < b > c')).toBe('a < b > c');
    expect(cleanText('[click](javascript:alert(1)) [docs](https://example.com/x) [local](/admin) <script>alert(1)</script>ok')).toBe('click [docs](https://example.com/x) local alert(1)ok');
    expect(cleanText('one\n\n\n\n\ntwo  \r\nthree')).toBe('one\n\ntwo\nthree');
    expect(normalizeClassTag(' econ  101a ')).toEqual({ classTag: 'ECON 101A', classTagKey: 'econ101a' });
    expect(mentionNames('hi @maya.okafor, @Jo_P. and email a@b.com @x')).toEqual(['maya.okafor', 'jo_p']);

    const maya = await student(1);
    const res = await newThread(maya, { title: '<img src=x onerror=alert(1)>Quiet <i>spots</i>', body: '**Bold** [x](data:text/html,hi) <iframe src="https://evil"></iframe>' });
    expect(res.status).toBe(201);
    expect(res.body.thread.title).toBe('Quiet spots');
    expect(res.body.thread.body).toBe('**Bold** x');
    expect((await newThread(maya, { title: '<b></b><i>  </i>' })).status).toBe(400); // nothing left after cleaning
    const c = await comment(maya, res.body.thread.id, { text: '<script>x</script>[a](vbscript:y)' });
    expect(c.body.comment.text).toBe('xa');
  });
});

describe('uploads', () => {
  it('checks the bytes, strips EXIF and serves post photos publicly', async () => {
    const maya = await student(1);
    const res = await upload(maya);
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ id: expect.any(String), url: `/api/media/${res.body.id}`, width: 6, height: 4 });
    const served = await request(app).get(res.body.url).buffer(true).parse((r, cb) => { const chunks = []; r.on('data', (d) => chunks.push(d)); r.on('end', () => cb(null, Buffer.concat(chunks))); });
    expect(served.status).toBe(200);
    expect(served.headers['content-type']).toBe('image/jpeg');
    expect(served.body.includes(Buffer.from('Exif'))).toBe(false);
    expect(served.body.includes(Buffer.from('SERIAL-XYZ'))).toBe(false);
    expect(served.body.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));

    // Not an image: rejected by its bytes even when it claims to be one.
    expect((await upload(maya, 'thread', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), 'image/jpeg')).status).toBe(415);
    expect((await upload(maya, 'thread', Buffer.from('%PDF-1.7 hello'), 'application/pdf')).status).toBe(415);
    expect((await upload(maya, 'avatar')).status).toBe(400);
    expect((await request(app).post('/api/uploads?kind=thread').set('Content-Type', 'image/jpeg').send(jpegWithExif())).status).toBe(401);

    // Chat files are never served by the public route.
    const chat = await ChatFile.create({ owner: maya.user._id, group: new mongoose.Types.ObjectId(), kind: 'photo', contentType: 'image/jpeg', data: jpegWithExif() });
    expect((await request(app).get(`/api/media/${chat._id}`)).status).toBe(404);

    // Photos attach to threads (own uploads of the right kind only).
    const t = await newThread(maya, { photos: [res.body.url] });
    expect(t.body.thread.photos).toEqual([{ url: res.body.url, width: 6, height: 4 }]);
    const jonah = await student(2);
    expect((await newThread(jonah, { photos: [res.body.url] })).status).toBe(400);
    const forComment = (await upload(maya, 'comment')).body;
    expect((await newThread(maya, { photos: [forComment.url] })).status).toBe(400);
    const withPhoto = await comment(maya, t.body.thread.id, { text: '', photo: forComment.url });
    expect(withPhoto.body.comment.photo).toEqual({ url: forComment.url, width: 6, height: 4 });
    expect((await newThread(maya, { photos: Array(5).fill(res.body.url) })).status).toBe(400);
  });
});

describe('blocked people', () => {
  it('hides threads and comments both ways, with a placeholder when a blocked comment has replies', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const priya = await student(3);
    const t = (await newThread(priya)).body.thread;
    const mt = (await newThread(maya, { title: 'Maya thread here' })).body.thread;
    const jc = (await comment(jonah, t.id, { text: 'Jonah top-level' })).body.comment;
    await comment(priya, t.id, { text: 'Reply under it', replyTo: jc.id });
    await comment(jonah, t.id, { text: 'Jonah leaf' });
    await comment(maya, t.id, { text: 'Maya says hi' });

    await blockUser(await User.findById(maya.user._id), await User.findById(jonah.user._id)); // Maya blocks Jonah

    for (const viewer of [maya, jonah]) {
      const other = viewer === maya ? jonah : maya;
      const { comments } = (await getComments(viewer, t.id)).body;
      const texts = JSON.stringify(comments);
      for (const bit of identityOf(other)) expect(texts).not.toContain(bit);
      expect(texts).not.toContain(viewer === maya ? 'Jonah leaf' : 'Maya says hi');
    }
    const mayaView = (await getComments(maya, t.id)).body.comments;
    const ph = mayaView.find((c) => c.id === jc.id);
    expect(ph).toMatchObject({ placeholder: 'Comment from a blocked user', text: '', author: null, status: 'blocked' });
    expect(ph.replies[0].text).toBe('Reply under it');

    // Threads: list and detail.
    expect((await jonah.agent.get('/api/threads')).body.threads.map((x) => x.id)).not.toContain(mt.id);
    expect((await jonah.agent.get(`/api/threads/${mt.id}`)).status).toBe(404);
    expect((await jonah.agent.post('/api/comments').send({ parentType: 'thread', parentId: mt.id, text: 'hi' })).status).toBe(404);
    expect((await jonah.agent.post('/api/votes').send({ targetType: 'thread', targetId: mt.id, value: 1 })).status).toBe(404);
    // A reply to a blocked person's comment is refused; mentions of them don't notify.
    expect((await comment(maya, t.id, { replyTo: jc.id })).status).toBe(404);
    await comment(maya, t.id, { text: 'hey @poster_2' });
    expect((await notesOf(jonah)).filter((x) => x.type === 'mentioned')).toHaveLength(0);
    // Priya sees everyone.
    expect((await getComments(priya, t.id)).body.count).toBe(5);
  });
});

describe('account deletion', () => {
  it('deletePostsOf removes the user’s threads and comments, keeping replies by others', async () => {
    const maya = await student(1);
    const jonah = await student(2);
    const own = (await newThread(maya)).body.thread;
    const t = (await newThread(jonah)).body.thread;
    const withReply = (await comment(maya, t.id, { text: 'Has a reply' })).body.comment;
    await comment(jonah, t.id, { text: 'Reply to it', replyTo: withReply.id });
    await comment(maya, t.id, { text: 'Leaf' });
    await jonah.agent.post(`/api/threads/${own.id}/save`);
    await deletePostsOf(maya.user._id, { keepContent: false });
    expect(await Thread.exists({ _id: own.id })).toBeNull();
    // Jonah's save of the deleted thread stays; the Saved page shows it as a 'deleted' placeholder.
    expect(await Save.countDocuments({ targetType: 'post', user: jonah.user._id })).toBe(1);
    const tree = (await getComments(jonah, t.id)).body;
    expect(tree.comments).toHaveLength(1);
    expect(tree.comments[0]).toMatchObject({ placeholder: 'Comment deleted', replies: [{ text: 'Reply to it' }] });
    expect((await Thread.findById(t.id)).commentCount).toBe(1);
  });
});
