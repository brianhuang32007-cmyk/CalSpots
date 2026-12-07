import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { User, foldText } from '../src/models/User.js';
import { Spot } from '../src/models/Spot.js';
import { Friendship } from '../src/models/Discover.js';
import { Group, GroupMember, JoinRequest } from '../src/models/Group.js';
import { editDistance, closeSpelling, parseQuery, rankUser, ensureNameSearch, resetNameSearchBackfill } from '../src/lib/userSearch.js';

/** A group with members (first one owns it), like the old StudyGroup.create. */
async function makeGroup({ members = [], ...fields }) {
  const g = await Group.create({ privacy: 'public', ...fields, memberCount: members.length });
  await GroupMember.insertMany(members.map((user, i) => ({ group: g._id, user, role: i === 0 ? 'owner' : 'member' })));
  return g;
}

let mongo;
let app;
let n = 0;

const YEAR = new Date().getUTCFullYear() + 2;

/** Signs up the viewer through the API and returns { agent, user }. */
async function viewer(over = {}) {
  n += 1;
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/signup').send({
    email: `viewer${n}@berkeley.edu`, username: `viewer_${n}`, password: `quiet-carrel-${n}0x`,
    firstName: 'Vera', lastName: 'Quill', birthday: '2005-04-02', gradYear: YEAR, major: 'Economics', acceptTerms: true, ...over,
  });
  expect(res.status).toBe(201);
  return { agent, user: await User.findOne({ usernameLower: `viewer_${n}` }) };
}

/** A student made straight in the database (can't sign in; fine as a search target). */
function person(username, firstName, lastName, over = {}) {
  n += 1;
  return User.create({
    username, usernameLower: username.toLowerCase(), firstName, lastName, email: `p${n}_${username.toLowerCase()}@berkeley.edu`,
    passwordHash: 'x', birthday: new Date('2005-01-01'), acceptedTermsAt: new Date(), ...over,
  });
}
const privacy = (p) => ({ settings: { privacy: p } });
const befriend = (a, b) => Friendship.create({ requester: a._id, recipient: b._id, status: 'accepted', respondedAt: new Date() });
const search = (agent, q, cursor) => agent.get('/api/users/search').query(cursor ? { q, cursor } : { q });
const usernames = (res) => res.body.results.map((r) => r.username);

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('calspots-users-search-test'));
  app = createApp();
});
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await mongoose.connection.dropDatabase();
  await Promise.all([User.syncIndexes(), Friendship.syncIndexes()]);
  resetNameSearchBackfill();
});

describe('ranking helpers', () => {
  it('measures close spellings, swaps included', () => {
    expect(editDistance('jonh', 'john')).toBe(1);
    expect(editDistance('kitten', 'sitting')).toBe(3);
    expect(closeSpelling('jonh', 'john')).toBe(true);
    expect(closeSpelling('jo', 'jon')).toBe(false); // too short to guess
    expect(closeSpelling('micheal', 'michael')).toBe(true);
    expect(closeSpelling('bran', 'brandon')).toBe(true); // still typing
    expect(closeSpelling('xyzw', 'john')).toBe(false);
  });

  it('folds case and accents and reads "@" as usernames only', () => {
    expect(foldText('  José  ÑÚÑEZ ')).toBe('jose nunez');
    expect(parseQuery('@Bri')).toMatchObject({ usernameOnly: true, handle: 'bri', tooShort: false });
    expect(parseQuery('b').tooShort).toBe(true);
    expect(parseQuery('@b').tooShort).toBe(false);
    expect(parseQuery('Huang  Brian').tokens).toEqual(['huang', 'brian']);
  });

  it('ranks plain objects 1 to 6', () => {
    const u = (username, firstName, lastName, displayName = '') => ({ username, usernameLower: username.toLowerCase(), firstName, lastName, displayName });
    const rank = (user, q) => rankUser(user, parseQuery(q));
    expect(rank(u('brian', 'Zed', 'Alpha'), 'brian')).toBe(1);
    expect(rank(u('brianna_k', 'Kay', 'Moss'), 'brian')).toBe(2);
    expect(rank(u('bh_32', 'Brian', 'Huang'), 'huang brian')).toBe(3);
    expect(rank(u('bh_32', 'Brian', 'Huang'), 'brian huang')).toBe(3);
    expect(rank(u('bh_32', 'Brian', 'Huang'), 'hua bri')).toBe(4);
    expect(rank(u('bh_32', 'Brian', 'Huang'), 'brian')).toBe(4);
    expect(rank(u('xobrianx', 'Lee', 'Tam'), 'brian')).toBe(5);
    expect(rank(u('js', 'John', 'Smith'), 'jonh')).toBe(6);
    expect(rank(u('jr', 'José', 'Ruiz'), 'JOSE')).toBe(4);
    expect(rank(u('bh_32', 'Brian', 'Huang'), '@brian')).toBeNull();
    expect(rank(u('zz', 'Kay', 'Moss', 'Bri'), 'bri')).toBe(3); // display name exact
    // Real name hidden: only display name and username are searchable.
    expect(rankUser({ ...u('quiet_one', 'Brian', 'Huang'), settings: { privacy: { showRealName: false } } }, parseQuery('brian'))).toBeNull();
  });
});

describe('nameSearch', () => {
  it('is kept in sync on create, profile edits and insertMany, and backfilled when missing', async () => {
    const { agent, user } = await viewer({ firstName: 'Zoë', lastName: 'Núñez' });
    expect(user.nameSearch).toBe('zoe nunez');
    await agent.patch('/api/me/profile').send({ displayName: 'Zo', lastName: 'Ortiz' });
    expect((await User.findById(user._id)).nameSearch).toBe('zoe ortiz zo');

    await User.insertMany([{ username: 'demo_x', usernameLower: 'demo_x', firstName: 'Élodie', lastName: 'Marchand', email: 'demo_x@berkeley.edu', passwordHash: 'x', birthday: new Date('2005-01-01'), acceptedTermsAt: new Date(), isDemo: true }]);
    expect((await User.findOne({ usernameLower: 'demo_x' })).nameSearch).toBe('elodie marchand');

    const old = await person('old_one', 'Ana', 'Lima');
    await User.collection.updateOne({ _id: old._id }, { $unset: { nameSearch: 1 } });
    resetNameSearchBackfill();
    expect(await ensureNameSearch()).toBe(1);
    expect((await User.findById(old._id).lean()).nameSearch).toBe('ana lima');
    expect(await ensureNameSearch()).toBe(1); // memoized: runs once per process
  });
});

describe('GET /api/users/search', () => {
  it('needs a signed-in student and a long enough query', async () => {
    expect((await request(app).get('/api/users/search?q=brian')).status).toBe(401);
    const { agent } = await viewer();
    expect((await search(agent, 'b')).body).toEqual({ results: [], nextCursor: null });
    expect((await search(agent, '@')).body.results).toEqual([]);
  });

  it('ranks exact username, username prefix, name, then contains', async () => {
    const { agent } = await viewer();
    await person('xobrianx', 'Lee', 'Tam');
    await person('bh_32', 'Brian', 'Huang');
    await person('brianna_k', 'Kay', 'Moss');
    await person('brian', 'Zed', 'Alpha');
    await person('unrelated', 'Maya', 'Chen');
    const res = await search(agent, 'Brian');
    expect(res.status).toBe(200);
    expect(usernames(res)).toEqual(['brian', 'brianna_k', 'bh_32', 'xobrianx']);
    const card = res.body.results[0];
    expect(Object.keys(card).sort()).toEqual(['avatar', 'gradYear', 'id', 'major', 'mutualCount', 'name', 'relationship', 'username']);
    expect(card).toMatchObject({ name: 'Zed Alpha', relationship: { status: 'none', requestId: null }, mutualCount: 0 });
    expect(JSON.stringify(res.body)).not.toMatch(/@berkeley\.edu|birthday|passwordHash/);
  });

  it('finds typos, accents and names in either order; "@" only matches usernames', async () => {
    const { agent } = await viewer();
    await person('jsmith', 'John', 'Smith');
    await person('jr_88', 'José', 'Ruiz');
    await person('bh_32', 'Brian', 'Huang');
    await person('brian', 'Zed', 'Alpha');
    await person('hb_x', 'Huang', 'Li');
    expect(usernames(await search(agent, 'jonh'))).toEqual(['jsmith']);
    expect(usernames(await search(agent, 'jose'))).toEqual(['jr_88']);
    expect(usernames(await search(agent, 'JOSÉ RUIZ'))).toEqual(['jr_88']);
    expect(usernames(await search(agent, 'huang brian'))[0]).toBe('bh_32');
    expect(usernames(await search(agent, '@brian'))).toEqual(['brian']);
    expect(usernames(await search(agent, '@bh'))).toEqual(['bh_32']);
  });

  it('breaks ties by mutual friends, then shared groups, then name', async () => {
    const { agent, user: me } = await viewer();
    const chen = await person('m_chen', 'Maya', 'Chen');
    const park = await person('m_park', 'Maya', 'Park');
    const ito = await person('m_ito', 'Maya', 'Ito');
    const friend = await person('pal', 'Pal', 'Friend');
    await befriend(me, friend);
    await befriend(friend, park);
    const spot = await Spot.create({ name: 'Test Spot', category: 'library', location: { type: 'Point', coordinates: [-122.26, 37.87] } });
    await makeGroup({ name: 'Stats crew', topic: 'STAT 20', homeSpot: spot._id, members: [me._id, ito._id] });
    const res = await search(agent, 'maya');
    expect(usernames(res)).toEqual(['m_park', 'm_ito', 'm_chen']);
    expect(res.body.results[0].mutualCount).toBe(1);
    expect(chen).toBeTruthy();
  });

  it('shows the viewer as "self" and friends as friends', async () => {
    const { agent, user: me } = await viewer();
    const f = await person('vera_friend', 'Vera', 'Stone');
    await befriend(me, f);
    const res = await search(agent, 'vera');
    const byName = Object.fromEntries(res.body.results.map((r) => [r.username, r.relationship.status]));
    expect(byName).toEqual({ [me.username]: 'self', vera_friend: 'friends' });
  });

  it('never returns blocked, deactivated or unsearchable students, or real names someone hid', async () => {
    const { agent, user: me } = await viewer();
    const iBlocked = await person('riley_a', 'Riley', 'Adams');
    const blocksMe = await person('riley_b', 'Riley', 'Brooks', { blocked: [me._id] });
    await person('riley_c', 'Riley', 'Cole', { deactivatedAt: new Date() });
    await person('riley_d', 'Riley', 'Dunn', privacy({ searchable: 'no_one' }));
    const fof = await person('riley_e', 'Riley', 'Evans', privacy({ searchable: 'friends_of_friends' }));
    await person('riley_f', 'Riley', 'Ford', privacy({ searchable: 'friends_of_friends' }));
    await person('riley_g', 'Riley', 'Gray');
    await person('quiet_one', 'Riley', 'Hunt', privacy({ showRealName: false }));
    await User.updateOne({ _id: me._id }, { $addToSet: { blocked: iBlocked._id } });
    const pal = await person('pal', 'Pal', 'Friend');
    await befriend(me, pal);
    await befriend(pal, fof);

    expect(usernames(await search(agent, 'riley')).sort()).toEqual(['riley_e', 'riley_g']);
    expect(usernames(await search(agent, 'riley_b'))).not.toContain('riley_b'); // close spellings still show riley_e / riley_g
    expect(usernames(await search(agent, '@riley_a'))).not.toContain('riley_a');
    expect(usernames(await search(agent, '@riley_d'))).not.toContain('riley_d');
    expect(usernames(await search(agent, '@quiet'))).toEqual(['quiet_one']);
    expect((await search(agent, '@quiet')).body.results[0].name).toBe('quiet_one'); // real name never shown
    expect(blocksMe).toBeTruthy();
  });

  it('pages 20 at a time with an opaque cursor', async () => {
    const { agent } = await viewer();
    await User.insertMany(Array.from({ length: 45 }, (_, i) => ({
      username: `pat_${i}`, usernameLower: `pat_${i}`, firstName: 'Pat', lastName: `Lastname${String(i).padStart(2, '0')}`,
      email: `pat${i}@berkeley.edu`, passwordHash: 'x', birthday: new Date('2005-01-01'), acceptedTermsAt: new Date(),
    })));
    const p1 = await search(agent, 'pat');
    expect(p1.body.results).toHaveLength(20);
    expect(typeof p1.body.nextCursor).toBe('string');
    const p2 = await search(agent, 'pat', p1.body.nextCursor);
    const p3 = await search(agent, 'pat', p2.body.nextCursor);
    expect(p2.body.results).toHaveLength(20);
    expect(p3.body.results).toHaveLength(5);
    expect(p3.body.nextCursor).toBeNull();
    const all = [...usernames(p1), ...usernames(p2), ...usernames(p3)];
    expect(new Set(all).size).toBe(45);
    // A cursor from another query, or garbage, starts over instead of failing.
    expect(usernames(await search(agent, 'pat_1', p1.body.nextCursor))[0]).toBe('pat_1');
    expect((await search(agent, 'pat', 'not-a-cursor')).body.results).toHaveLength(20);
  });
});

describe('GET /api/users/suggestions', () => {
  it('explains each suggestion and skips friends, requests, blocks, unsearchable and self', async () => {
    const { agent, user: me } = await viewer();
    const pal = await person('pal', 'Pal', 'Friend', { major: 'Physics', gradYear: 2020 });
    const pal2 = await person('pal2', 'Pam', 'Friend', { major: 'Physics', gradYear: 2020 });
    await befriend(me, pal);
    await befriend(me, pal2);
    const twoMutual = await person('two_mutual', 'Tess', 'Two');
    await befriend(pal, twoMutual);
    await befriend(pal2, twoMutual);
    const groupMate = await person('group_mate', 'Gus', 'Group');
    const spot = await Spot.create({ name: 'Test Spot', category: 'library', location: { type: 'Point', coordinates: [-122.26, 37.87] } });
    await makeGroup({ name: 'Econ crew', topic: 'ECON 101A', homeSpot: spot._id, members: [me._id, groupMate._id] });
    await person('same_major', 'Mia', 'Major', { major: 'Economics', gradYear: 2020 });
    await person('same_year', 'Yan', 'Year', { major: 'History', gradYear: YEAR });
    await person('hidden_major', 'Hal', 'Hidden', { major: 'Economics', gradYear: YEAR, ...privacy({ showMajorYear: false }) });
    await person('nobody', 'Ned', 'Nobody', { major: 'Economics', ...privacy({ searchable: 'no_one' }) });
    const blocker = await person('blocker', 'Bea', 'Block', { major: 'Economics', blocked: [me._id] });
    const asked = await person('asked', 'Ash', 'Asked', { major: 'Economics' });
    await Friendship.create({ requester: me._id, recipient: asked._id, status: 'pending' });
    const asker = await person('asker', 'Ari', 'Asker', { major: 'Economics' });
    await Friendship.create({ requester: asker._id, recipient: me._id, status: 'pending' });

    const res = await agent.get('/api/users/suggestions');
    expect(res.status).toBe(200);
    const why = Object.fromEntries(res.body.people.map((p) => [p.username, p.why]));
    expect(why).toEqual({
      two_mutual: '2 mutual friends',
      group_mate: 'In ECON 101A group with you',
      same_major: 'Also Economics',
      same_year: `Class of ${YEAR}`,
    });
    expect(res.body.people[0]).toMatchObject({ username: 'two_mutual', mutualCount: 2, relationship: { status: 'none' } });
    expect(blocker).toBeTruthy();
  });
});

describe('GET /api/users/:username', () => {
  it('shows only the basics of a private profile to non-friends, and everything to friends', async () => {
    const { agent: stranger } = await viewer();
    const { agent: friendAgent, user: friend } = await viewer();
    const owner = await person('private_p', 'Priya', 'Shah', { bio: 'Main Stacks regular', major: 'Economics', ...privacy({ profileVisibility: 'only_me' }) });
    await befriend(owner, friend);

    const basic = await stranger.get('/api/users/private_p');
    expect(basic.status).toBe(200);
    expect(Object.keys(basic.body.profile).sort()).toEqual(['avatar', 'banner', 'id', 'isPrivate', 'isSelf', 'name', 'relationship', 'username', 'viewerBlocked']);
    expect(basic.body.profile).toMatchObject({ id: String(owner._id), isPrivate: true, name: 'Priya Shah', relationship: { status: 'none' } });
    // The id is what the profile's Report action sends
    expect((await stranger.post('/api/reports').send({ targetType: 'user', targetId: basic.body.profile.id, reason: 'spam' })).status).toBe(201);
    expect((await stranger.get('/api/users/private_p/spots')).status).toBe(403);
    expect((await request(app).get('/api/users/private_p')).body.profile.isPrivate).toBe(true); // signed out

    const full = await friendAgent.get('/api/users/private_p');
    expect(full.body.profile).toMatchObject({ id: String(owner._id), isPrivate: false, bio: 'Main Stacks regular', major: 'Economics', relationship: { status: 'friends' }, friendsListVisible: true });
    expect((await friendAgent.get('/api/users/private_p/spots')).status).toBe(200);
  });

  it('hides people who blocked you and shows only basics for people you blocked', async () => {
    const { agent, user: me } = await viewer();
    await person('blocks_me', 'Bea', 'Block', { blocked: [me._id] });
    const blocked = await person('i_blocked', 'Ian', 'Block');
    await User.updateOne({ _id: me._id }, { $addToSet: { blocked: blocked._id } });
    expect((await agent.get('/api/users/blocks_me')).status).toBe(404);
    expect((await agent.get('/api/users/blocks_me/friends')).status).toBe(404);
    const res = await agent.get('/api/users/i_blocked');
    expect(res.body.profile).toMatchObject({ isPrivate: true, viewerBlocked: true, relationship: { status: 'blocked' } });
    expect(res.body.profile.bio).toBeUndefined();
  });

  it('adds relationship, mutual friends, groups, favorite spot and the friends list rules', async () => {
    const { agent, user: me } = await viewer();
    const spot = await Spot.create({ name: 'Moffitt', category: 'library', location: { type: 'Point', coordinates: [-122.26, 37.87] }, photos: [{ url: 'https://example.org/m.jpg', width: 800, height: 600, credit: 'Photo: A. Person' }] });
    const owner = await person('owner_o', 'Olive', 'Owens', { study: { favoriteSpot: spot._id } });
    const shared = await person('shared_s', 'Sam', 'Shared');
    const blockedFriend = await person('blocked_b', 'Bob', 'Blocked', { blocked: [me._id] });
    await befriend(me, shared);
    await befriend(owner, shared);
    await befriend(owner, blockedFriend);
    const pub = await makeGroup({ name: 'Open group', topic: 'CS 61A', homeSpot: spot._id, members: [owner._id, me._id] });
    const priv = await makeGroup({ name: 'Closed group', homeSpot: spot._id, members: [owner._id], privacy: 'invite_only' });
    await JoinRequest.create({ group: priv._id, user: me._id });
    await makeGroup({ name: 'Secret group', homeSpot: spot._id, members: [owner._id, me._id], privacy: 'private' });

    const { profile } = (await agent.get('/api/users/owner_o')).body;
    expect(profile.relationship).toEqual({ status: 'none', requestId: null });
    expect(profile.mutual.count).toBe(1);
    expect(profile.mutual.sample.map((p) => p.username)).toEqual(['shared_s']);
    expect(profile.favoriteSpot).toEqual({ id: spot._id.toString(), name: 'Moffitt', category: 'library', photo: { url: 'https://example.org/m.jpg', width: 800, height: 600, credit: 'Photo: A. Person', isPlaceholder: false } });
    expect(profile.study.favoriteSpot).toMatchObject({ name: 'Moffitt' }); // old shape kept
    const groups = Object.fromEntries(profile.groups.map((g) => [g.name, g]));
    expect(groups['Open group']).toEqual({ id: pub._id.toString(), name: 'Open group', course: 'CS 61A', spot: { id: spot._id.toString(), name: 'Moffitt' }, memberCount: 2, visibility: 'public', privacy: 'public', viewerStatus: 'member' });
    expect(groups['Closed group']).toMatchObject({ id: priv._id.toString(), visibility: 'private', privacy: 'invite_only', viewerStatus: 'requested', course: null });
    expect(groups['Secret group']).toBeUndefined(); // private groups never show on a profile
    expect(profile.friendsListVisible).toBe(false); // not friends
    expect(profile.stats).toMatchObject({ spotsPosted: 0, reviewsWritten: 0 });

    expect((await agent.get('/api/users/owner_o/friends')).status).toBe(403);
    expect((await agent.get('/api/users/owner_o/mutual')).body.people.map((p) => p.username)).toEqual(['shared_s']);

    await befriend(me, owner);
    const list = await agent.get('/api/users/owner_o/friends');
    expect(list.status).toBe(200);
    expect(list.body.people.map((p) => p.username).sort()).toEqual([me.username, 'shared_s'].sort()); // blocked_b never shown
    expect(list.body.people.find((p) => p.username === me.username).relationship.status).toBe('self');

    await User.updateOne({ _id: owner._id }, { $set: { 'settings.privacy.showFriends': 'only_me' } });
    expect((await agent.get('/api/users/owner_o')).body.profile.friendsListVisible).toBe(false);
    expect((await agent.get('/api/users/owner_o/friends')).status).toBe(403);
  });

  it('respects showStats', async () => {
    const { agent } = await viewer();
    await person('no_stats', 'Nia', 'Stats', privacy({ showStats: false }));
    expect((await agent.get('/api/users/no_stats')).body.profile.stats).toBeNull();
  });
});

describe('POST /api/groups/:id/join', () => {
  it('joins public groups and requests invite-only ones', async () => {
    const { agent, user: me } = await viewer();
    const spot = await Spot.create({ name: 'Test Spot', category: 'library', location: { type: 'Point', coordinates: [-122.26, 37.87] } });
    const owner = await person('grp_owner', 'Gia', 'Owner');
    const pub = await makeGroup({ name: 'Open', homeSpot: spot._id, members: [owner._id] });
    const priv = await makeGroup({ name: 'Closed', homeSpot: spot._id, members: [owner._id], privacy: 'invite_only' });

    expect((await request(app).post(`/api/groups/${pub._id}/join`)).status).toBe(401);
    expect((await agent.post(`/api/groups/${pub._id}/join`)).body).toMatchObject({ status: 'member' });
    expect((await agent.post(`/api/groups/${pub._id}/join`)).body).toMatchObject({ status: 'member' });
    expect((await GroupMember.find({ group: pub._id })).map((m) => String(m.user)).sort()).toEqual([String(owner._id), me._id.toString()].sort());

    expect((await agent.post(`/api/groups/${priv._id}/join`)).body).toEqual({ status: 'requested' });
    await agent.post(`/api/groups/${priv._id}/join`);
    expect(await GroupMember.countDocuments({ group: priv._id })).toBe(1);
    expect((await JoinRequest.find({ group: priv._id, status: 'pending' })).map((r) => String(r.user))).toEqual([me._id.toString()]);

    expect((await agent.post('/api/groups/nope/join')).status).toBe(404);
    expect((await agent.post(`/api/groups/${new mongoose.Types.ObjectId()}/join`)).status).toBe(404);
  });
});
