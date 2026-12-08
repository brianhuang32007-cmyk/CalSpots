import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Notification, Review } from '../src/models/Activity.js';
import { insertSaves } from '../src/lib/saves.js';
import { Spot } from '../src/models/Spot.js';
import { Table, TableMember } from '../src/models/Table.js';
import { Post, Comment, Vote } from '../src/models/Post.js';
import { Friendship, Event } from '../src/models/Discover.js';
import { Follow } from '../src/models/Social.js';
import { blockUser } from '../src/lib/friends.js';
import { canFollow, removeAllFollowsOf } from '../src/lib/follows.js';

/*
 * Discussion profiles: follows (counts, whoCanFollow, blocks, notification, event), follower / following lists,
 * canMessage on the profile, and the activity tabs with their privacy rules (docs/discussion-plan.md 2.8).
 */
let mongo;
let app;
let n = 0;
const YEAR = new Date().getUTCFullYear() + 2;

/** Signs up a student through the API; returns { agent, user }. */
async function student(username, over = {}) {
  n += 1;
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/signup').send({
    email: `pa${n}@berkeley.edu`, username, password: `quiet-carrel-${n}0x`,
    firstName: over.firstName || 'Ana', lastName: over.lastName || 'Reyes', birthday: '2005-04-02', gradYear: YEAR, major: 'Economics', acceptTerms: true,
  });
  expect(res.status).toBe(201);
  if (over.privacy) await User.updateOne({ usernameLower: username.toLowerCase() }, { $set: { 'settings.privacy': over.privacy } });
  return { agent, user: await User.findOne({ usernameLower: username.toLowerCase() }) };
}
const fresh = (s) => User.findById(s.user._id);
const befriend = (a, b) => Friendship.create({ requester: a.user._id, recipient: b.user._id, status: 'accepted', respondedAt: new Date() });
const setPrivacy = (s, p) => User.updateOne({ _id: s.user._id }, { $set: Object.fromEntries(Object.entries(p).map(([k, v]) => [`settings.privacy.${k}`, v])) });

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('calspots-profiles-activity-test'));
  app = createApp();
});
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await mongoose.connection.dropDatabase();
  await Promise.all([User.syncIndexes(), Friendship.syncIndexes(), Follow.syncIndexes()]);
});

// ------------------------------------------------------------------ follows

describe('follow / unfollow', () => {
  it('follows, updates both stored counts, notifies once, logs an event, and unfollows', async () => {
    const ana = await student('ana_r');
    const ben = await student('ben_k', { firstName: 'Ben', lastName: 'Kato' });

    const res = await ana.agent.post('/api/users/@Ben_K/follow');
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ isFollowing: true, followerCount: 1, followingCount: 0 });
    expect((await fresh(ana)).followingCount).toBe(1);
    expect((await fresh(ben)).followerCount).toBe(1);

    // Again: no change, no second notification.
    const again = await ana.agent.post('/api/users/ben_k/follow');
    expect(again.status).toBe(200);
    expect(again.body.followerCount).toBe(1);
    const notes = await Notification.find({ user: ben.user._id, type: 'new_follower' });
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ title: 'Ana Reyes started following you', link: '/u/ana_r' });
    expect(await Event.countDocuments({ user: ana.user._id, type: 'user_follow', targetUser: ben.user._id })).toBe(1);

    const profile = (await ana.agent.get('/api/users/ben_k')).body.profile;
    expect(profile).toMatchObject({ followerCount: 1, followingCount: 0, isFollowing: true, canFollow: true });
    expect((await ben.agent.get('/api/users/ben_k')).body.profile).toMatchObject({ isFollowing: false, canFollow: false, canMessage: false });

    const un = await ana.agent.delete('/api/users/ben_k/follow');
    expect(un.status).toBe(200);
    expect(un.body).toEqual({ isFollowing: false, followerCount: 0, followingCount: 0 });
    expect((await fresh(ana)).followingCount).toBe(0);
    // Unfollowing twice is fine and never goes below zero.
    expect((await ana.agent.delete('/api/users/ben_k/follow')).body.followerCount).toBe(0);
  });

  it('needs sign-in, refuses yourself and unknown people', async () => {
    const ana = await student('ana_r');
    expect((await request(app).post('/api/users/ana_r/follow')).status).toBe(401);
    expect((await ana.agent.post('/api/users/ana_r/follow')).status).toBe(400);
    expect((await ana.agent.post('/api/users/nobody_here/follow')).status).toBe(404);
  });

  it('respects whoCanFollow: everyone, friends, no_one', async () => {
    const ana = await student('ana_r');
    const cy = await student('cy_m', { privacy: { whoCanFollow: 'friends' } });
    const dee = await student('dee_o', { privacy: { whoCanFollow: 'no_one' } });

    const r1 = await ana.agent.post('/api/users/cy_m/follow');
    expect(r1.status).toBe(403);
    expect(r1.body.code).toBe('privacy');
    expect((await ana.agent.get('/api/users/cy_m')).body.profile.canFollow).toBe(false);
    await befriend(ana, cy);
    expect((await ana.agent.get('/api/users/cy_m')).body.profile.canFollow).toBe(true);
    expect((await ana.agent.post('/api/users/cy_m/follow')).status).toBe(201);

    expect((await ana.agent.post('/api/users/dee_o/follow')).status).toBe(403);
    expect(await Follow.countDocuments({ following: dee.user._id })).toBe(0);
    expect((await canFollow(ana.user, dee.user)).code).toBe('privacy');
  });

  it('blocking either way removes follows both ways, fixes counts, and stops new follows', async () => {
    const ana = await student('ana_r');
    const ben = await student('ben_k');
    await ana.agent.post('/api/users/ben_k/follow');
    await ben.agent.post('/api/users/ana_r/follow');
    expect((await fresh(ana)).followerCount).toBe(1);

    expect((await ben.agent.post('/api/users/ana_r/block')).status).toBe(200);
    expect(await Follow.countDocuments()).toBe(0);
    for (const s of [ana, ben]) {
      const u = await fresh(s);
      expect([u.followerCount, u.followingCount]).toEqual([0, 0]);
    }
    // Blocked by them: reads as not found. Blocking them: told to unblock first.
    expect((await ana.agent.post('/api/users/ben_k/follow')).status).toBe(404);
    const mine = await ben.agent.post('/api/users/ana_r/follow');
    expect(mine.status).toBe(403);
    expect(mine.body.code).toBe('blocked');
  });

  it('blocking through /api/me/blocked (lib blockUser) also removes follows; deleting an account cleans up', async () => {
    const ana = await student('ana_r');
    const ben = await student('ben_k');
    const cy = await student('cy_m');
    await ana.agent.post('/api/users/ben_k/follow');
    await blockUser(await fresh(ana), await fresh(ben));
    expect(await Follow.countDocuments()).toBe(0);

    await cy.agent.post('/api/users/ana_r/follow');
    await ana.agent.post('/api/users/cy_m/follow');
    await removeAllFollowsOf(ana.user._id);
    const c = await fresh(cy);
    expect([c.followerCount, c.followingCount]).toEqual([0, 0]);
  });
});

describe('followers / following lists', () => {
  it('lists people newest first with isFollowing, pages, and hides blocked people', async () => {
    const ana = await student('ana_r');
    const others = [];
    for (const name of ['p_one', 'p_two', 'p_three']) {
      const s = await student(name);
      await s.agent.post('/api/users/ana_r/follow');
      others.push(s);
    }
    await ana.agent.post('/api/users/p_two/follow');

    const viewer = await student('viewer_v');
    const list = await viewer.agent.get('/api/users/ana_r/followers');
    expect(list.status).toBe(200);
    expect(list.body.count).toBe(3);
    expect(list.body.people.map((p) => p.username)).toEqual(['p_three', 'p_two', 'p_one']);
    expect(list.body.people[0]).toMatchObject({ isFollowing: false, relationship: { status: 'none' } });

    await viewer.agent.post('/api/users/p_one/follow');
    const again = await viewer.agent.get('/api/users/ana_r/followers');
    expect(again.body.people.find((p) => p.username === 'p_one').isFollowing).toBe(true);

    const following = await viewer.agent.get('/api/users/ana_r/following');
    expect(following.body.people.map((p) => p.username)).toEqual(['p_two']);

    // A follower who blocked the viewer is left out of the viewer's list, and out of its count (the list's title)
    await others[2].agent.post('/api/users/viewer_v/block');
    const blockedView = (await viewer.agent.get('/api/users/ana_r/followers')).body;
    expect(blockedView.people.map((p) => p.username)).toEqual(['p_two', 'p_one']);
    expect(blockedView.count).toBe(2);
    expect((await fresh(ana)).followerCount).toBe(3); // the stored public count is unchanged
    expect((await ana.agent.get('/api/users/ana_r/followers')).body.count).toBe(3);
    // Deactivated accounts aren't counted either
    await User.updateOne({ _id: others[0].user._id }, { $set: { deactivatedAt: new Date() } });
    const afterDeactivate = (await ana.agent.get('/api/users/ana_r/followers')).body;
    expect(afterDeactivate.people).toHaveLength(2);
    expect(afterDeactivate.count).toBe(2);
  });

  it('pages with a cursor', async () => {
    await student('ana_r');
    const docs = [];
    const anaId = (await User.findOne({ usernameLower: 'ana_r' }))._id;
    for (let i = 0; i < 35; i += 1) {
      const u = await User.create({ username: `f_${i}`, usernameLower: `f_${i}`, firstName: 'F', lastName: `N${i}`, email: `f${i}@berkeley.edu`, passwordHash: 'x', birthday: new Date('2005-01-01'), acceptedTermsAt: new Date() });
      docs.push({ follower: u._id, following: anaId, createdAt: new Date(Date.now() - i * 1000) });
    }
    await Follow.insertMany(docs);
    const viewer = await student('viewer_v');
    const first = await viewer.agent.get('/api/users/ana_r/followers');
    expect(first.body.people).toHaveLength(30);
    expect(first.body.nextCursor).toBeTruthy();
    const second = await viewer.agent.get('/api/users/ana_r/followers').query({ cursor: first.body.nextCursor });
    expect(second.body.people.map((p) => p.username)).toEqual(['f_30', 'f_31', 'f_32', 'f_33', 'f_34']);
    expect(second.body.nextCursor).toBeNull();
  });

  it('private profiles hide their lists from non-friends; blocked either way is 404', async () => {
    const ana = await student('ana_r', { privacy: { profileVisibility: 'only_me' } });
    const ben = await student('ben_k');
    const cy = await student('cy_m');
    expect((await ben.agent.get('/api/users/ana_r/followers')).status).toBe(403);
    await befriend(ana, ben);
    expect((await ben.agent.get('/api/users/ana_r/following')).status).toBe(200);
    await ana.agent.post('/api/users/cy_m/block');
    expect((await cy.agent.get('/api/users/ana_r/followers')).status).toBe(404);
    expect((await ana.agent.get('/api/users/cy_m/followers')).status).toBe(404);
    expect((await request(app).get('/api/users/ana_r/followers')).status).toBe(401);
  });
});

describe('profile response', () => {
  it('adds follow counts, joinedAt, stats and canMessage (friends, or privacy.messages everyone)', async () => {
    const ana = await student('ana_r');
    const ben = await student('ben_k');
    const p = (await ben.agent.get('/api/users/ana_r')).body.profile;
    expect(p).toMatchObject({ followerCount: 0, followingCount: 0, isFollowing: false, canFollow: true, canMessage: false });
    expect(p.joinedAt).toBeTruthy();
    expect(p.memberSince).toBeTruthy(); // older field kept
    expect(p.stats).toMatchObject({ spotsPosted: 0, posts: 0, comments: 0, spots: 0, score: 0 });

    await setPrivacy(ana, { messages: 'everyone' });
    expect((await ben.agent.get('/api/users/ana_r')).body.profile.canMessage).toBe(true);
    await setPrivacy(ana, { messages: 'friends' });
    await befriend(ana, ben);
    expect((await ben.agent.get('/api/users/ana_r')).body.profile.canMessage).toBe(true);
    // Signed out and self: never.
    expect((await request(app).get('/api/users/ana_r')).body.profile.canMessage).toBe(false);
    expect((await ana.agent.get('/api/users/ana_r')).body.profile.canMessage).toBe(false);
    // Blocking them: the basics-only profile, no message button.
    await ben.agent.post('/api/users/ana_r/block');
    const blocked = (await ben.agent.get('/api/users/ana_r')).body.profile;
    expect(blocked.viewerBlocked).toBe(true);
    expect(blocked.canMessage).toBeUndefined();
  });

  it('stats hidden by showStats stay null', async () => {
    await student('ana_r', { privacy: { showStats: false } });
    const ben = await student('ben_k');
    expect((await ben.agent.get('/api/users/ana_r')).body.profile.stats).toBeNull();
  });
});

// ------------------------------------------------------------------ activity

describe('activity', () => {
  /** A Table made straight in the database (+ the given active members). */
  async function table(handle, type, members = []) {
    const t = await Table.create({ handle, displayName: handle, type, owner: members[0]?.user._id || null, memberCount: members.length });
    for (const m of members) await TableMember.create({ table: t._id, user: m.user._id, role: m === members[0] ? 'owner' : 'member' });
    return t;
  }
  const post = (author, t, over = {}) => Post.create({ title: over.title || 'A post', body: 'Body text', author: author.user._id, tables: [t._id], ...over });
  const comment = (author, p, over = {}) => Comment.create({ parentType: 'thread', parentId: p._id, author: author.user._id, text: over.text || 'A comment', ...over });
  const activity = (agent, username, type, extra = {}) => agent.get(`/api/users/${username}/activity`).query({ type, ...extra });
  const titles = (res) => res.body.items.map((i) => (i.kind === 'spot' ? i.spot.name : i.post?.title ?? i.comment?.text ?? i.table?.handle ?? i.review?.text));

  async function world() {
    const ana = await student('ana_r');
    const ben = await student('ben_k', { firstName: 'Ben', lastName: 'Kato' });
    const general = await table('campus', 'public');
    const secret = await table('secret_club', 'private', [ana]);
    const restricted = await table('mods_only', 'restricted', [ana]);
    const t0 = Date.now() - 60 * 60 * 1000;
    const at = (min) => new Date(t0 + min * 60 * 1000);
    const pub = await post(ana, general, { title: 'Public post', createdAt: at(1), upvotes: 3, score: 3 });
    const anon = await post(ana, general, { title: 'Anonymous post', isAnonymous: true, createdAt: at(2), upvotes: 7, score: 7 });
    const priv = await post(ana, secret, { title: 'Private post', createdAt: at(3), upvotes: 5, score: 5 });
    const removed = await post(ana, general, { title: 'Removed post', status: 'removed', removed: { by: ben.user._id, reason: 'Off topic', at: at(5) }, createdAt: at(4) });
    await post(ana, general, { title: 'Deleted post', status: 'deleted', createdAt: at(5) });
    const benPost = await post(ben, general, { title: 'Ben post', createdAt: at(6) });
    const c1 = await comment(ana, benPost, { text: 'Public comment', createdAt: at(7), upvotes: 2, score: 2 });
    await comment(ana, priv, { text: 'Private comment', createdAt: at(8) });
    await comment(ana, anon, { text: 'Anonymous comment', isAnonymous: true, createdAt: at(9) });
    await comment(ana, benPost, { text: 'Removed comment', status: 'removed', removed: { by: ben.user._id, reason: 'Rude', at: at(10) }, createdAt: at(10) });
    const spot = await Spot.create({ name: 'Ana spot', category: 'cafe', location: { type: 'Point', coordinates: [-122.26, 37.87] }, createdBy: ana.user._id, createdAt: at(11) });
    await Post.create({ type: 'new_spot', spot: spot._id, title: 'New spot: Ana spot', author: ana.user._id, tables: [general._id], createdAt: at(11) });
    return { ana, ben, general, secret, restricted, pub, anon, priv, removed, benPost, c1, spot };
  }

  it('posts: anonymous never shown, private-Table posts only for members, removed only for the author', async () => {
    const w = await world();
    const asBen = await activity(w.ben.agent, 'ana_r', 'posts');
    expect(asBen.status).toBe(200);
    expect(titles(asBen)).toEqual(['New spot: Ana spot', 'Public post']); // the Posts tab lists new_spot posts as posts
    expect(asBen.body.items[1]).toMatchObject({ kind: 'post', id: String(w.pub._id), post: { kind: 'post', isMine: false, status: 'active' } });
    expect((await activity(request(app), 'ana_r', 'posts')).body.items).toHaveLength(2); // signed out: same

    await TableMember.create({ table: w.secret._id, user: w.ben.user._id });
    expect(titles(await activity(w.ben.agent, 'ana_r', 'posts'))).toEqual(['New spot: Ana spot', 'Private post', 'Public post']);

    const asAna = await activity(w.ana.agent, 'ana_r', 'posts');
    expect(titles(asAna)).toEqual(['New spot: Ana spot', 'Removed post', 'Private post', 'Public post']);
    expect(asAna.body.items[1].post).toMatchObject({ status: 'removed', isMine: true });

    const top = await activity(w.ana.agent, 'ana_r', 'posts', { sort: 'top' });
    expect(top.body.sort).toBe('top');
    expect(titles(top)[0]).toBe('Private post');
  });

  it('anonymous: only the author, under "Posted anonymously", still without their name', async () => {
    const w = await world();
    const denied = await activity(w.ben.agent, 'ana_r', 'anonymous');
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('self_only');
    const mine = await activity(w.ana.agent, 'ana_r', 'anonymous');
    expect(mine.status).toBe(200);
    expect(titles(mine)).toEqual(['Anonymous comment', 'Anonymous post']);
    expect(mine.body.items.every((i) => i.postedAnonymously)).toBe(true);
    expect(mine.body.items[1].post).toMatchObject({ isAnonymous: true, isMine: true, author: { anonymous: true } });
    expect(JSON.stringify(mine.body.items[1].post.author)).not.toContain('ana_r');
    // Never anywhere else, not even for the author.
    for (const type of ['overview', 'posts', 'comments']) {
      const res = await activity(w.ana.agent, 'ana_r', type);
      expect(JSON.stringify(res.body)).not.toMatch(/Anonymous (post|comment)|"isAnonymous":true|postedAnonymously/);
    }
  });

  it('comments: link to the comment permalink, hide private-Table posts, removed only for the author', async () => {
    const w = await world();
    const asBen = await activity(w.ben.agent, 'ana_r', 'comments');
    expect(titles(asBen)).toEqual(['Public comment']);
    expect(asBen.body.items[0]).toMatchObject({
      kind: 'comment',
      id: String(w.c1._id),
      comment: {
        replies: [],
        url: `/t/campus/posts/${w.benPost._id}/comment/${w.c1._id}`,
        post: { id: String(w.benPost._id), url: `/t/campus/posts/${w.benPost._id}`, title: 'Ben post', table: { handle: 'campus' } },
      },
    });
    const asAna = await activity(w.ana.agent, 'ana_r', 'comments');
    expect(titles(asAna)).toEqual(['Removed comment', 'Private comment', 'Public comment']);
    expect(asAna.body.items[0].comment.status).toBe('removed');
  });

  it('overview: posts, comments and spots newest first, nothing anonymous, no duplicate new_spot post', async () => {
    const w = await world();
    const res = await activity(w.ben.agent, 'ana_r', 'overview');
    expect(res.body.items.map((i) => `${i.kind}:${titles({ body: { items: [i] } })[0]}`)).toEqual([
      'spot:Ana spot', 'comment:Public comment', 'post:Public post',
    ]);
    expect(res.body.items[0].post).toMatchObject({ type: 'new_spot' });
    expect(res.body.items[0].spot).toMatchObject({ id: String(w.spot._id), name: 'Ana spot', category: 'cafe' });
  });

  it('saved is self only; upvoted is self only unless privacy.showUpvoted', async () => {
    const w = await world();
    await insertSaves([{ user: w.ana.user._id, targetType: 'post', target: w.benPost._id }]);
    await insertSaves([{ user: w.ana.user._id, targetType: 'spot', target: w.spot._id }]);
    expect((await activity(w.ben.agent, 'ana_r', 'saved')).status).toBe(403);
    const saved = await activity(w.ana.agent, 'ana_r', 'saved');
    expect(saved.body.items.map((i) => i.kind).sort()).toEqual(['post', 'spot']);

    await Vote.create({ user: w.ana.user._id, targetType: 'thread', targetId: w.benPost._id, value: 1 });
    await Vote.create({ user: w.ana.user._id, targetType: 'thread', targetId: w.anon._id, value: 1 }); // her own anonymous post
    await Vote.create({ user: w.ana.user._id, targetType: 'thread', targetId: w.priv._id, value: 1 });
    await Vote.create({ user: w.ana.user._id, targetType: 'comment', targetId: w.c1._id, value: -1 }); // downvotes never listed
    expect((await activity(w.ben.agent, 'ana_r', 'upvoted')).status).toBe(403);
    expect(titles(await activity(w.ana.agent, 'ana_r', 'upvoted'))).toEqual(['Private post', 'Anonymous post', 'Ben post']);
    await setPrivacy(w.ana, { showUpvoted: true });
    // Ben: not in the private Table, and Ana's own anonymous post is never shown to others in her upvotes.
    expect(titles(await activity(w.ben.agent, 'ana_r', 'upvoted'))).toEqual(['Ben post']);
    expect((await w.ben.agent.get('/api/users/ana_r')).body.profile.activityTabs).toMatchObject({ upvoted: true, saved: false, anonymous: false });
  });

  it('tables: public and restricted only, and only when privacy.showTables (always for yourself)', async () => {
    const w = await world();
    await TableMember.create({ table: w.general._id, user: w.ana.user._id });
    const asBen = await activity(w.ben.agent, 'ana_r', 'tables');
    expect(titles(asBen).sort()).toEqual(['campus', 'mods_only']);
    expect(asBen.body.items.find((i) => i.table.handle === 'mods_only')).toMatchObject({ kind: 'table', role: 'owner', table: { type: 'restricted' } });
    expect(titles(await activity(w.ana.agent, 'ana_r', 'tables')).sort()).toEqual(['campus', 'mods_only']);
    await setPrivacy(w.ana, { showTables: false });
    expect((await activity(w.ben.agent, 'ana_r', 'tables')).status).toBe(403);
    expect((await activity(w.ana.agent, 'ana_r', 'tables')).status).toBe(200);
  });

  it('spots and reviews: reviews follow showReviews, anonymous reviews only in the author\'s anonymous list', async () => {
    const w = await world();
    await Review.create({ spot: w.spot._id, user: w.ana.user._id, rating: 4, text: 'Named review' });
    const other = await Spot.create({ name: 'Other spot', category: 'library', location: { type: 'Point', coordinates: [-122.26, 37.87] } });
    await Review.create({ spot: other._id, user: w.ana.user._id, rating: 2, text: 'Secret review', anonymous: true });
    expect(titles(await activity(w.ben.agent, 'ana_r', 'spots'))).toEqual(['Ana spot']);
    const reviews = await activity(w.ben.agent, 'ana_r', 'reviews');
    expect(reviews.body.items).toEqual([expect.objectContaining({ kind: 'review', review: expect.objectContaining({ rating: 4, text: 'Named review', spot: expect.objectContaining({ name: 'Ana spot' }) }) })]);
    expect(titles(await activity(w.ana.agent, 'ana_r', 'anonymous'))).toContain('Secret review');
    await setPrivacy(w.ana, { showReviews: false });
    expect((await activity(w.ben.agent, 'ana_r', 'reviews')).status).toBe(403);
  });

  it('blocked either way is 404; a private profile is 403 for non-friends', async () => {
    const w = await world();
    await w.ana.agent.post('/api/users/ben_k/block');
    expect((await activity(w.ben.agent, 'ana_r', 'posts')).status).toBe(404);
    expect((await activity(w.ana.agent, 'ben_k', 'posts')).status).toBe(404);
    const cy = await student('cy_m', { privacy: { profileVisibility: 'only_me' } });
    expect((await activity(w.ana.agent, 'cy_m', 'posts')).status).toBe(403);
    await befriend(cy, w.ana);
    expect((await activity(w.ana.agent, 'cy_m', 'posts')).status).toBe(200);
  });

  it('blocked authors\' posts leave the viewer\'s view of someone else\'s saved / upvoted lists', async () => {
    const w = await world();
    const cy = await student('cy_m');
    const cyPost = await post(cy, w.general, { title: 'Cy post' });
    await Vote.create({ user: w.ana.user._id, targetType: 'thread', targetId: cyPost._id, value: 1 });
    await setPrivacy(w.ana, { showUpvoted: true });
    expect(titles(await activity(w.ben.agent, 'ana_r', 'upvoted'))).toEqual(['Cy post']);
    await cy.agent.post('/api/users/ben_k/block');
    expect(titles(await activity(w.ben.agent, 'ana_r', 'upvoted'))).toEqual([]);
  });

  it('pages with a cursor (20 per page, no repeats)', async () => {
    const ana = await student('ana_r');
    const t = await table('campus', 'public');
    const now = Date.now();
    for (let i = 0; i < 27; i += 1) await post(ana, t, { title: `Post ${i}`, createdAt: new Date(now - i * 1000) });
    const first = await activity(request(app), 'ana_r', 'posts');
    expect(first.body.items).toHaveLength(20);
    expect(first.body.nextCursor).toBeTruthy();
    const second = await activity(request(app), 'ana_r', 'posts', { cursor: first.body.nextCursor });
    expect(titles(second)).toEqual(Array.from({ length: 7 }, (_, i) => `Post ${i + 20}`));
    expect(second.body.nextCursor).toBeNull();
    // A cursor from another tab is ignored (starts over).
    expect((await activity(request(app), 'ana_r', 'comments', { cursor: first.body.nextCursor })).body.items).toEqual([]);
  });

  it('a page costs a fixed number of queries, however many posts its comments are spread over', async () => {
    const ana = await student('ana_r');
    const ben = await student('ben_k', { firstName: 'Ben', lastName: 'Kato' });
    const tables = [await table('campus', 'public'), await table('moffitt', 'public', [ben])];
    const now = Date.now();
    /** Mongo commands sent while loading ana's comments as ben. */
    const queriesFor = async () => {
      let n = 0;
      const count = () => { n += 1; };
      mongoose.set('debug', count);
      try {
        const res = await activity(ben.agent, 'ana_r', 'comments');
        expect(res.status).toBe(200);
        return { n, items: res.body.items.length };
      } finally {
        mongoose.set('debug', false);
      }
    };
    const addComments = async (from, to) => {
      for (let i = from; i < to; i += 1) {
        const p = await post(ben, tables[i % 2], { title: `Ben post ${i}`, createdAt: new Date(now - 60000 - i * 1000) });
        await comment(ana, p, { text: `Comment ${i}`, createdAt: new Date(now - i * 1000) });
      }
    };
    await addComments(0, 2);
    const few = await queriesFor();
    await addComments(2, 18);
    const many = await queriesFor();
    expect(few.items).toBe(2);
    expect(many.items).toBe(18);
    expect(many.n).toBe(few.n); // no query per post (it was ~5 more per post before batching)
  });

  it('profile stats count only what the viewer may see', async () => {
    const w = await world();
    const stats = (await w.ben.agent.get('/api/users/ana_r')).body.profile.stats;
    // posts: Public post + the New spot post, the same set the Posts tab lists. comments: Public comment. score: 3 + 2.
    expect(stats).toMatchObject({ posts: 2, comments: 1, spots: 1, score: 5 });
    expect((await activity(w.ben.agent, 'ana_r', 'posts')).body.items).toHaveLength(stats.posts);
    await TableMember.create({ table: w.secret._id, user: w.ben.user._id });
    const member = (await w.ben.agent.get('/api/users/ana_r')).body.profile.stats;
    expect(member).toMatchObject({ posts: 3, comments: 2, score: 10 });
    expect((await activity(w.ben.agent, 'ana_r', 'posts')).body.items).toHaveLength(member.posts);
  });
});
