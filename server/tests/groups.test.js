import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Spot } from '../src/models/Spot.js';
import { insertSaves } from '../src/lib/saves.js';
import { Group, GroupMember, GroupBan, Invite, JoinRequest, Message, MUTED_FOREVER } from '../src/models/Group.js';
import { migrateStudyGroups, LEGACY_STUDY_GROUPS } from '../src/lib/migrations.js';
import { can, visibleGroupFilter, GROUP_NOT_FOUND } from '../src/lib/groups.js';
import { INVITES_PER_DAY } from '../src/routes/groups.js';

let mongo;
let app;
let n = 0;

const NAMES = [['Maya', 'Okafor'], ['Jonah', 'Park'], ['Priya', 'Raman'], ['Diego', 'Alvarez'], ['Wen', 'Li'], ['Sofia', 'Marchetti']];

/** Signs up a new student; returns { agent, user, username }. */
async function student(extra = {}) {
  n += 1;
  const username = `grp_${n}`;
  const agent = request.agent(app);
  const [firstName, lastName] = NAMES[n % NAMES.length];
  const res = await agent.post('/api/auth/signup').send({
    email: `grp${n}@berkeley.edu`, username, password: `quiet-carrel-${n}0x`, firstName, lastName,
    birthday: '2005-04-02', gradYear: new Date().getUTCFullYear() + 2, major: extra.major || 'Statistics', acceptTerms: true,
  });
  expect(res.status).toBe(201);
  const user = await User.findOne({ usernameLower: username });
  return { agent, user, username };
}

async function befriend(a, b) {
  const sent = await a.agent.post('/api/friends/requests').send({ username: b.username });
  expect(sent.status).toBe(201);
  expect((await b.agent.post(`/api/friends/requests/${sent.body.requestId}/accept`)).status).toBe(200);
}

const setPrivacy = (s, privacy) => User.updateOne({ _id: s.user._id }, { $set: Object.fromEntries(Object.entries(privacy).map(([k, v]) => [`settings.privacy.${k}`, v])) });

async function createGroup(owner, body = {}) {
  const res = await owner.agent.post('/api/groups').send({ name: 'Stats 20 study table', topic: 'STAT 20', ...body });
  expect(res.status).toBe(201);
  return res.body.group;
}

let spot;
beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('calspots-groups-test'));
  app = createApp();
});
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await mongoose.connection.dropDatabase();
  await Promise.all([User, Group, GroupMember, GroupBan, Invite, JoinRequest, Message].map((m) => m.syncIndexes()));
  spot = await Spot.create({ name: 'Gardner Main Stacks, level C', category: 'library', location: { type: 'Point', coordinates: [-122.2595, 37.8728] }, photos: [{ url: 'https://example.org/stacks.jpg', width: 800, height: 600 }] });
});

describe('creating and reading a group', () => {
  it('makes the creator owner, adds friends, invites everyone else, and returns GroupDetail', async () => {
    const owner = await student();
    const friend = await student();
    const stranger = await student();
    await befriend(owner, friend);
    const res = await owner.agent.post('/api/groups').send({
      name: 'Econ 101A Midterm Grind', description: 'Tuesdays at level C', topic: 'ECON 101A', homeSpot: String(spot._id),
      privacy: 'public', color: 'gold', memberUsernames: [friend.username, `@${stranger.username}`, 'nobody_here'],
    });
    expect(res.status).toBe(201);
    const g = res.body.group;
    expect(g).toMatchObject({
      name: 'Econ 101A Midterm Grind', topic: 'ECON 101A', privacy: 'public', memberCount: 2, isDirect: false, role: 'owner',
      photo: { url: null, color: 'gold', initials: 'EM' }, homeSpot: { id: String(spot._id), name: spot.name, photo: 'https://example.org/stacks.jpg' },
      permissions: { send: 'everyone', addMembers: 'everyone', editInfo: 'admins', pin: 'admins', createSessions: 'everyone' },
      allowInviteLinks: true, slowModeSec: 0, maxSize: 200, canJoin: false, canRequest: false, requested: false,
      myMember: { role: 'owner', notify: 'all', pinned: false, sessionReminders: true }, pinnedMessages: [], upcomingSessions: [],
      createdBy: { username: owner.username },
    });
    expect(g.lastMessage).toMatchObject({ senderName: null, preview: expect.stringContaining('added') });
    expect(res.body.added.map((p) => p.username)).toEqual([friend.username]);
    expect(res.body.invited.map((p) => p.username)).toEqual([stranger.username]);
    expect(res.body.skipped).toEqual([{ username: 'nobody_here', reason: 'not_found' }]);
    const sys = await Message.find({ group: g.id, type: 'system' }).sort({ createdAt: 1 }).lean();
    expect(sys.map((m) => m.system.kind)).toEqual(['created', 'added']);

    // Validation
    const bad = await owner.agent.post('/api/groups').send({ name: '', privacy: 'secret' });
    expect(bad.status).toBe(400);
    expect(Object.keys(bad.body.fields).sort()).toEqual(['name', 'privacy']);
  });

  it('lists my groups pinned first, then by latest activity, with unread counts and mentions', async () => {
    const me = await student();
    const other = await student();
    const a = await createGroup(me, { name: 'Alpha' });
    const b = await createGroup(me, { name: 'Bravo' });
    await other.agent.post(`/api/groups/${a.id}/join`);
    await Message.create({ group: a.id, sender: other.user._id, type: 'text', text: 'hey @grp', mentions: [me.user._id], createdAt: new Date(Date.now() + 1000) });
    await Message.create({ group: a.id, sender: other.user._id, type: 'text', text: 'anyone?', createdAt: new Date(Date.now() + 2000) });
    await Group.updateOne({ _id: a.id }, { $set: { lastMessageAt: new Date(Date.now() + 2000) } });
    let mine = (await me.agent.get('/api/groups/mine')).body.groups;
    expect(mine.map((g) => g.name)).toEqual(['Alpha', 'Bravo']);
    expect(mine[0]).toMatchObject({ unread: 2, mentioned: true, role: 'owner' });
    expect(mine[1]).toMatchObject({ unread: 0, mentioned: false });
    expect((await me.agent.patch(`/api/groups/${b.id}/me`).send({ pinned: true })).body.me.pinned).toBe(true);
    mine = (await me.agent.get('/api/groups/mine')).body.groups;
    expect(mine.map((g) => g.name)).toEqual(['Bravo', 'Alpha']);
    const muted = await me.agent.patch(`/api/groups/${a.id}/me`).send({ mutedUntil: 'forever', notify: 'mentions' });
    expect(new Date(muted.body.me.mutedUntil).getTime()).toBe(MUTED_FOREVER.getTime());
    expect((await me.agent.get('/api/groups/mine')).body.groups.find((g) => g.name === 'Alpha')).toMatchObject({ muted: true });
    expect((await me.agent.patch(`/api/groups/${a.id}/me`).send({ notify: 'loud' })).status).toBe(400);
  });
});

describe('privacy', () => {
  it('never shows a private group in discover, search, suggestions, topics, profiles or counts', async () => {
    const owner = await student({ major: 'Statistics' });
    const viewer = await student({ major: 'Statistics' });
    await befriend(owner, viewer);
    await insertSaves([{ user: viewer.user._id, targetType: 'spot', target: spot._id }]);
    const pub = await createGroup(owner, { name: 'Open stats table', topic: 'STAT 20', homeSpot: String(spot._id) });
    const inv = await createGroup(owner, { name: 'Invite stats table', topic: 'STAT 20', privacy: 'invite_only', homeSpot: String(spot._id) });
    const priv = await createGroup(owner, { name: 'Secret stats table', topic: 'STAT 20', privacy: 'private', homeSpot: String(spot._id) });

    const discover = (await viewer.agent.get('/api/groups/discover')).body;
    expect(discover.groups.map((g) => g.name).sort()).toEqual(['Invite stats table', 'Open stats table']);
    expect(discover.nextCursor).toBeNull();
    for (const q of ['secret', 'stats', 'STAT 20']) {
      const names = (await viewer.agent.get('/api/groups/discover').query({ q })).body.groups.map((g) => g.name);
      expect(names).not.toContain('Secret stats table');
    }
    expect((await viewer.agent.get('/api/groups/discover').query({ topic: 'stat20' })).body.groups).toHaveLength(2);
    expect((await viewer.agent.get('/api/groups/discover').query({ spot: String(spot._id), size: 'small' })).body.groups).toHaveLength(2);
    expect((await viewer.agent.get('/api/groups/discover').query({ size: 'large' })).body.groups).toHaveLength(0);

    const suggested = (await viewer.agent.get('/api/groups/suggested')).body.groups;
    expect(suggested.map((g) => g.name).sort()).toEqual(['Invite stats table', 'Open stats table']);
    expect(suggested[0].why).toBe('1 friend is in it');

    expect((await viewer.agent.get('/api/groups/topics')).body.topics).toEqual([{ key: 'stat20', label: 'STAT 20', count: 2 }]);

    const profile = (await viewer.agent.get(`/api/users/${owner.username}`)).body.profile;
    expect(profile.groups.map((g) => g.name).sort()).toEqual(['Invite stats table', 'Open stats table']);
    const own = (await owner.agent.get(`/api/users/${owner.username}`)).body.profile;
    expect(own.groups.map((g) => g.name)).not.toContain('Secret stats table');

    // The owner still sees it in their own list.
    expect((await owner.agent.get('/api/groups/mine')).body.groups.map((g) => g.name)).toContain('Secret stats table');
    expect(pub && inv).toBeTruthy();

    // Opening a private group without access looks exactly like a missing group.
    const hidden = await viewer.agent.get(`/api/groups/${priv.id}`);
    const missing = await viewer.agent.get(`/api/groups/${new mongoose.Types.ObjectId()}`);
    expect(hidden.status).toBe(404);
    expect(hidden.body).toEqual(missing.body);
    expect(hidden.body.error).toBe(GROUP_NOT_FOUND);
    for (const path of ['members', 'me', 'links', 'requests']) expect((await viewer.agent.get(`/api/groups/${priv.id}/${path}`)).status).toBe(404);
    expect((await viewer.agent.post(`/api/groups/${priv.id}/join`)).status).toBe(404);
    expect((await viewer.agent.post(`/api/groups/${priv.id}/report`).send({ reason: 'spam' })).status).toBe(404);
  });

  it('shows an invite-only group as a card with canRequest, but not its content', async () => {
    const owner = await student();
    const viewer = await student();
    const inv = await createGroup(owner, { name: 'MCB 102 problem sets', privacy: 'invite_only' });
    await Message.create({ group: inv.id, sender: owner.user._id, type: 'text', text: 'secret plans', pinnedAt: new Date() });
    const res = await viewer.agent.get(`/api/groups/${inv.id}`);
    expect(res.status).toBe(200);
    expect(res.body.group).toMatchObject({ name: 'MCB 102 problem sets', canJoin: false, canRequest: true, requested: false, myMember: null, role: null, pinnedMessages: [], upcomingSessions: [] });
    expect(JSON.stringify(res.body)).not.toContain('secret plans');
    expect((await viewer.agent.get(`/api/groups/${inv.id}/members`)).status).toBe(403);
    expect((await viewer.agent.patch(`/api/groups/${inv.id}/me`).send({ pinned: true })).status).toBe(403);
  });

  it('only exposes public and invite-only groups through visibleGroupFilter', async () => {
    const owner = await student();
    const banned = await student();
    const g = await createGroup(owner);
    await GroupBan.create({ group: g.id, user: banned.user._id });
    const f = await visibleGroupFilter(banned.user._id);
    expect(f.privacy).toEqual({ $in: ['public', 'invite_only'] });
    expect(await Group.countDocuments(f)).toBe(0);
  });
});

describe('permissions and roles', () => {
  it('members can’t do admin things; admins can; the owner controls admins', async () => {
    const owner = await student();
    const admin = await student();
    const member = await student();
    const g = await createGroup(owner);
    await admin.agent.post(`/api/groups/${g.id}/join`);
    await member.agent.post(`/api/groups/${g.id}/join`);

    expect((await member.agent.patch(`/api/groups/${g.id}`).send({ name: 'Hijacked' })).status).toBe(403);
    expect((await member.agent.patch(`/api/groups/${g.id}`).send({ privacy: 'private' })).status).toBe(403);
    expect((await member.agent.patch(`/api/groups/${g.id}/members/${admin.user._id}`).send({ role: 'admin' })).status).toBe(403);
    expect((await member.agent.delete(`/api/groups/${g.id}/members/${admin.user._id}`)).status).toBe(403);
    expect((await member.agent.post(`/api/groups/${g.id}/members/${admin.user._id}/ban`)).status).toBe(403);
    expect((await member.agent.get(`/api/groups/${g.id}/requests`)).status).toBe(403);
    expect((await member.agent.delete(`/api/groups/${g.id}`).send({ confirmName: g.name })).status).toBe(403);

    expect((await owner.agent.patch(`/api/groups/${g.id}/members/${admin.user._id}`).send({ role: 'admin' })).status).toBe(200);
    expect((await admin.agent.patch(`/api/groups/${g.id}`).send({ name: 'Stats 20 night table', slowModeSec: 30, permissions: { addMembers: 'admins' } })).status).toBe(200);
    const detail = (await member.agent.get(`/api/groups/${g.id}`)).body.group;
    expect(detail).toMatchObject({ name: 'Stats 20 night table', slowModeSec: 30, permissions: { addMembers: 'admins' } });
    expect((await Message.findOne({ group: g.id, 'system.kind': 'renamed' })).system.detail).toBe('Stats 20 night table');

    // addMembers is now admins-only: the member can't make links or invite.
    expect((await member.agent.post(`/api/groups/${g.id}/links`).send({})).status).toBe(403);
    expect((await member.agent.post(`/api/groups/${g.id}/invites`).send({ usernames: [owner.username] })).status).toBe(403);
    expect((await member.agent.patch(`/api/groups/${g.id}`).send({ maxSize: 2 })).status).toBe(403);
    expect((await admin.agent.patch(`/api/groups/${g.id}`).send({ maxSize: 2 })).status).toBe(400); // 3 members already

    // An admin can't remove another admin or the owner; the owner can remove an admin.
    const admin2 = await student();
    await admin2.agent.post(`/api/groups/${g.id}/join`);
    await owner.agent.patch(`/api/groups/${g.id}/members/${admin2.user._id}`).send({ role: 'admin' });
    expect((await admin.agent.delete(`/api/groups/${g.id}/members/${admin2.user._id}`)).status).toBe(403);
    expect((await admin.agent.delete(`/api/groups/${g.id}/members/${owner.user._id}`)).status).toBe(403);
    expect((await admin.agent.patch(`/api/groups/${g.id}/members/${admin2.user._id}`).send({ role: 'member' })).status).toBe(403);
    expect((await owner.agent.delete(`/api/groups/${g.id}/members/${admin2.user._id}`)).status).toBe(200);
    expect((await admin.agent.delete(`/api/groups/${g.id}/members/${member.user._id}`)).status).toBe(200);
    expect(await GroupMember.countDocuments({ group: g.id })).toBe(2);
    expect((await Group.findById(g.id)).memberCount).toBe(2);

    // Deleting needs the owner and the exact name.
    expect((await owner.agent.delete(`/api/groups/${g.id}`).send({ confirmName: 'wrong' })).status).toBe(400);
    expect((await owner.agent.delete(`/api/groups/${g.id}`).send({ confirmName: 'stats 20 NIGHT table' })).status).toBe(200);
    expect(await Group.exists({ _id: g.id })).toBeNull();
    expect(await GroupMember.countDocuments({ group: g.id })).toBe(0);
    expect(await Message.countDocuments({ group: g.id })).toBe(0);
  });

  it('can() follows group permissions, roles and DM rules', () => {
    const group = { permissions: { send: 'everyone', addMembers: 'admins', editInfo: 'admins', pin: 'admins', createSessions: 'everyone' } };
    const member = { role: 'member' };
    const admin = { role: 'admin' };
    const owner = { role: 'owner' };
    expect(can(group, member, 'send')).toBe(true);
    expect(can(group, member, 'addMembers')).toBe(false);
    expect(can(group, admin, 'addMembers')).toBe(true);
    expect(can(group, admin, 'manageMembers')).toBe(true);
    expect(can(group, member, 'manageMembers')).toBe(false);
    expect(can(group, admin, 'delete')).toBe(false);
    expect(can(group, owner, 'delete')).toBe(true);
    expect(can(group, null, 'send')).toBe(false);
    const dm = { isDirect: true, permissions: group.permissions };
    expect(can(dm, member, 'send')).toBe(true);
    expect(can(dm, member, 'pin')).toBe(true);
    expect(can(dm, member, 'editInfo')).toBe(false);
  });

  it('banned people can’t rejoin by joining, link, request or invite', async () => {
    const owner = await student();
    const troll = await student();
    const pub = await createGroup(owner);
    const inv = await createGroup(owner, { name: 'Invite only table', privacy: 'invite_only' });
    await troll.agent.post(`/api/groups/${pub.id}/join`);
    const link = (await owner.agent.post(`/api/groups/${pub.id}/links`).send({ expiresIn: 'never' })).body.link;
    const invLink = (await owner.agent.post(`/api/groups/${inv.id}/links`).send({})).body.link;

    expect((await owner.agent.post(`/api/groups/${pub.id}/members/${troll.user._id}/ban`)).status).toBe(200);
    expect((await owner.agent.post(`/api/groups/${inv.id}/members/${troll.user._id}/ban`)).status).toBe(200); // ban before they ever join
    expect(await GroupMember.exists({ group: pub.id, user: troll.user._id })).toBeNull();
    expect((await Message.findOne({ group: pub.id, 'system.kind': 'removed' }))).toBeTruthy();

    expect((await troll.agent.post(`/api/groups/${pub.id}/join`)).status).toBe(403);
    expect((await troll.agent.get(`/api/groups/join/${link.code}`)).status).toBe(403);
    expect((await troll.agent.post(`/api/groups/join/${link.code}`)).status).toBe(403);
    expect((await troll.agent.post(`/api/groups/${inv.id}/join`)).status).toBe(403);
    expect((await troll.agent.post(`/api/groups/join/${invLink.code}`)).status).toBe(403);
    expect(await JoinRequest.countDocuments({ user: troll.user._id })).toBe(0);
    // An invite sent anyway is skipped, and can't be accepted.
    const sent = await owner.agent.post(`/api/groups/${inv.id}/invites`).send({ usernames: [troll.username] });
    expect(sent.body.skipped).toEqual([{ username: troll.username, reason: 'banned' }]);
    // Not in discover either.
    expect((await troll.agent.get('/api/groups/discover')).body.groups).toHaveLength(0);

    const bans = (await owner.agent.get(`/api/groups/${pub.id}/bans`)).body.bans;
    expect(bans.map((b) => b.user.username)).toEqual([troll.username]);
    expect((await owner.agent.delete(`/api/groups/${pub.id}/bans/${troll.user._id}`)).status).toBe(200);
    expect((await troll.agent.post(`/api/groups/${pub.id}/join`)).body.status).toBe('member');
  });
});

describe('invites', () => {
  it('invites people, lists them, accepts and declines', async () => {
    const owner = await student();
    const a = await student();
    const b = await student();
    const g = await createGroup(owner, { name: 'Math 1A Problem Sets', privacy: 'invite_only' });
    const sent = await owner.agent.post(`/api/groups/${g.id}/invites`).send({ usernames: [a.username, b.username, owner.username, 'nobody_here'] });
    expect(sent.status).toBe(200);
    expect(sent.body.invited.map((p) => p.username).sort()).toEqual([a.username, b.username].sort());
    expect(sent.body.skipped).toEqual([{ username: owner.username, reason: 'self' }, { username: 'nobody_here', reason: 'not_found' }]);
    const again = await owner.agent.post(`/api/groups/${g.id}/invites`).send({ usernames: [a.username] });
    expect(again.body.skipped).toEqual([{ username: a.username, reason: 'already_invited' }]);

    const list = (await a.agent.get('/api/groups/invites')).body;
    expect(list.received).toHaveLength(1);
    expect(list.received[0]).toMatchObject({ group: { id: g.id, name: 'Math 1A Problem Sets', privacy: 'invite_only' }, from: { username: owner.username } });
    expect(list.requests).toEqual([]);
    // A pending invite shows on the group page too.
    expect((await a.agent.get(`/api/groups/${g.id}`)).body.group.invited).toBe(list.received[0].id);

    const ok = await a.agent.post(`/api/groups/invites/${list.received[0].id}/accept`);
    expect(ok.status).toBe(200);
    expect(ok.body.group).toMatchObject({ role: 'member', memberCount: 2 });
    expect((await a.agent.get('/api/groups/invites')).body.received).toHaveLength(0);
    // Someone else can't answer b's invite.
    const bInvite = (await b.agent.get('/api/groups/invites')).body.received[0];
    expect((await a.agent.post(`/api/groups/invites/${bInvite.id}/accept`)).status).toBe(404);
    expect((await b.agent.post(`/api/groups/invites/${bInvite.id}/decline`)).status).toBe(200);
    expect(await GroupMember.exists({ group: g.id, user: b.user._id })).toBeNull();
    expect((await Invite.findById(bInvite.id)).status).toBe('declined');
  });

  it('adds friends directly, invites others unless their privacy allows, and caps invites per day', async () => {
    const owner = await student();
    const friend = await student();
    const open = await student();
    const g = await createGroup(owner);
    await befriend(owner, friend);
    await setPrivacy(open, { messages: 'everyone' });
    const res = await owner.agent.post(`/api/groups/${g.id}/members`).send({ usernames: [friend.username, open.username] });
    expect(res.body.added.map((p) => p.username).sort()).toEqual([friend.username, open.username].sort());
    const members = (await owner.agent.get(`/api/groups/${g.id}/members`)).body.members;
    expect(members.map((m) => m.role)).toEqual(['owner', 'member', 'member']);
    expect(members[0]).toMatchObject({ username: owner.username, online: true, joinedAt: expect.any(String) });

    await Invite.insertMany(Array.from({ length: INVITES_PER_DAY }, () => ({ group: g.id, invitedBy: owner.user._id, invitedUser: new mongoose.Types.ObjectId(), status: 'declined' })));
    const stranger = await student();
    const capped = await owner.agent.post(`/api/groups/${g.id}/invites`).send({ usernames: [stranger.username] });
    expect(capped.status).toBe(429);
  });
});

describe('join requests', () => {
  it('requests, shows to admins, approves, declines and cancels', async () => {
    const owner = await student();
    const a = await student();
    const b = await student();
    const c = await student();
    const g = await createGroup(owner, { privacy: 'invite_only' });
    expect((await a.agent.post(`/api/groups/${g.id}/join`)).body).toEqual({ status: 'requested' });
    expect((await a.agent.post(`/api/groups/${g.id}/join`)).body).toEqual({ status: 'requested' }); // no duplicate
    await b.agent.post(`/api/groups/${g.id}/join`);
    await c.agent.post(`/api/groups/${g.id}/join`);
    expect((await a.agent.get(`/api/groups/${g.id}`)).body.group).toMatchObject({ requested: true, canRequest: false });

    const reqs = (await owner.agent.get(`/api/groups/${g.id}/requests`)).body.requests;
    expect(reqs.map((r) => r.user.username)).toEqual([a.username, b.username, c.username]);
    expect(reqs[0].user).toHaveProperty('mutualCount');

    expect((await owner.agent.post(`/api/groups/${g.id}/requests/${reqs[0].id}/approve`)).status).toBe(200);
    expect((await a.agent.get(`/api/groups/${g.id}`)).body.group.role).toBe('member');
    expect((await owner.agent.post(`/api/groups/${g.id}/requests/${reqs[1].id}/decline`)).status).toBe(200);
    expect(await GroupMember.exists({ group: g.id, user: b.user._id })).toBeNull();
    // Answered requests can't be answered again.
    expect((await owner.agent.post(`/api/groups/${g.id}/requests/${reqs[0].id}/approve`)).status).toBe(404);

    const mine = (await c.agent.get('/api/groups/invites')).body.requests;
    expect(mine.map((r) => r.group.id)).toEqual([g.id]);
    expect((await a.agent.delete(`/api/groups/requests/${mine[0].id}`)).status).toBe(404); // not a's
    expect((await c.agent.delete(`/api/groups/requests/${mine[0].id}`)).status).toBe(200);
    expect((await owner.agent.get(`/api/groups/${g.id}/requests`)).body.requests).toEqual([]);
  });
});

describe('invite links', () => {
  it('previews and joins by link, honoring max uses, expiry and revoking', async () => {
    const owner = await student();
    const a = await student();
    const b = await student();
    const g = await createGroup(owner, { name: 'Moffitt crew', privacy: 'private' });
    const made = await owner.agent.post(`/api/groups/${g.id}/links`).send({ expiresIn: '1d', maxUses: 1 });
    expect(made.status).toBe(201);
    const { link } = made.body;
    expect(link).toMatchObject({ code: expect.stringMatching(/^[A-Za-z0-9]{10}$/), maxUses: 1, uses: 0, url: expect.stringContaining(`/groups/join/${link.code}`) });
    expect(new Date(link.expiresAt).getTime()).toBeGreaterThan(Date.now() + 23 * 3600e3);

    // A private group can be previewed through its link (the link is the access).
    const preview = await a.agent.get(`/api/groups/join/${link.code}`);
    expect(preview.status).toBe(200);
    expect(preview.body).toMatchObject({ group: { id: g.id, name: 'Moffitt crew', privacy: 'private' }, member: false });
    const joined = await a.agent.post(`/api/groups/join/${link.code}`);
    expect(joined.body).toMatchObject({ status: 'member', group: { role: 'member' } });
    // Used up.
    expect((await b.agent.get(`/api/groups/join/${link.code}`)).status).toBe(404);
    expect((await b.agent.post(`/api/groups/join/${link.code}`)).status).toBe(404);

    // Expired.
    const later = (await owner.agent.post(`/api/groups/${g.id}/links`).send({ expiresIn: '7d' })).body.link;
    await Invite.updateOne({ code: later.code }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    const expired = await b.agent.post(`/api/groups/join/${later.code}`);
    expect(expired.status).toBe(404);
    expect(expired.body.code).toBe('link_invalid');

    // Revoked, and turned off group-wide.
    const third = (await owner.agent.post(`/api/groups/${g.id}/links`).send({ expiresIn: 'never' })).body.link;
    expect(third.expiresAt).toBeNull();
    expect((await owner.agent.get(`/api/groups/${g.id}/links`)).body.links.map((l) => l.code)).toEqual([third.code]);
    expect((await owner.agent.delete(`/api/groups/${g.id}/links/${third.code}`)).status).toBe(200);
    expect((await b.agent.post(`/api/groups/join/${third.code}`)).status).toBe(404);
    const fourth = (await owner.agent.post(`/api/groups/${g.id}/links`).send({})).body.link;
    await owner.agent.patch(`/api/groups/${g.id}`).send({ allowInviteLinks: false });
    expect((await b.agent.post(`/api/groups/join/${fourth.code}`)).status).toBe(404);
    expect((await a.agent.post(`/api/groups/${g.id}/links`).send({})).status).toBe(403);
    expect(await GroupMember.exists({ group: g.id, user: b.user._id })).toBeNull();
    expect((await b.agent.get('/api/groups/join/not-a-code!')).status).toBe(404);
  });
});

describe('leaving and ownership', () => {
  it('passes ownership to the longest-serving admin, else member, and deletes an empty group', async () => {
    const owner = await student();
    const early = await student();
    const late = await student();
    const g = await createGroup(owner);
    await early.agent.post(`/api/groups/${g.id}/join`);
    await late.agent.post(`/api/groups/${g.id}/join`);
    await owner.agent.patch(`/api/groups/${g.id}/members/${late.user._id}`).send({ role: 'admin' });

    const left = await owner.agent.post(`/api/groups/${g.id}/leave`);
    expect(left.body).toMatchObject({ ok: true, deleted: false, newOwnerId: String(late.user._id) });
    expect((await GroupMember.findOne({ group: g.id, user: late.user._id })).role).toBe('owner');
    expect(await Message.exists({ group: g.id, 'system.kind': 'left' })).toBeTruthy();

    const left2 = await late.agent.post(`/api/groups/${g.id}/leave`);
    expect(left2.body.newOwnerId).toBe(String(early.user._id)); // no admins left: longest-serving member
    const left3 = await early.agent.post(`/api/groups/${g.id}/leave`);
    expect(left3.body).toMatchObject({ deleted: true });
    expect(await Group.exists({ _id: g.id })).toBeNull();
    expect(await Message.countDocuments({ group: g.id })).toBe(0);
  });

  it('transfers ownership on request and when the owner deletes their account', async () => {
    const owner = await student();
    const m = await student();
    const g = await createGroup(owner);
    await m.agent.post(`/api/groups/${g.id}/join`);
    expect((await owner.agent.post(`/api/groups/${g.id}/transfer`).send({ userId: String(new mongoose.Types.ObjectId()) })).status).toBe(404);
    expect((await owner.agent.post(`/api/groups/${g.id}/transfer`).send({ userId: String(m.user._id) })).status).toBe(200);
    expect((await m.agent.get(`/api/groups/${g.id}`)).body.group.role).toBe('owner');
    expect((await owner.agent.get(`/api/groups/${g.id}`)).body.group.role).toBe('admin');
    expect((await owner.agent.post(`/api/groups/${g.id}/transfer`).send({ userId: String(owner.user._id) })).status).toBe(403);

    // Account deletion: the new owner deletes their account, ownership passes back.
    await Message.create({ group: g.id, sender: m.user._id, type: 'text', text: 'bye all' });
    const del = await m.agent.post('/api/me/delete').send({ username: m.username, password: `quiet-carrel-${m.username.split('_')[1]}0x`, keepContent: false });
    expect(del.status).toBe(200);
    expect((await GroupMember.findOne({ group: g.id, user: owner.user._id })).role).toBe('owner');
    expect((await Group.findById(g.id)).memberCount).toBe(1);
    expect(await GroupMember.exists({ user: m.user._id })).toBeNull();
    expect((await Message.findOne({ sender: m.user._id })).text).toBe(''); // keepContent false blanks their messages
  });
});

describe('direct messages', () => {
  it('opens one DM per pair between friends and lists it with the other person', async () => {
    const a = await student();
    const b = await student();
    const c = await student();
    await befriend(a, b);
    const first = await a.agent.post('/api/dm').send({ username: b.username });
    expect(first.status).toBe(201);
    expect(first.body.group).toMatchObject({ isDirect: true, privacy: 'private', memberCount: 2, name: expect.any(String), other: { username: b.username }, role: 'member' });
    const again = await b.agent.post('/api/dm').send({ username: `@${a.username}` });
    expect(again.status).toBe(200);
    expect(again.body.group.id).toBe(first.body.group.id);
    expect(again.body.group.other.username).toBe(a.username);
    expect((await a.agent.get('/api/groups/mine')).body.groups.map((g) => g.id)).toContain(first.body.group.id);

    // Nobody else can see it, and it's never in discover.
    expect((await c.agent.get(`/api/groups/${first.body.group.id}`)).status).toBe(404);
    expect((await c.agent.post(`/api/groups/${first.body.group.id}/join`)).status).toBe(404);
    expect((await c.agent.get('/api/groups/discover')).body.groups).toHaveLength(0);
    // DMs have no group settings.
    expect((await a.agent.patch(`/api/groups/${first.body.group.id}`).send({ name: 'x' })).status).toBe(400);
    expect((await a.agent.post(`/api/groups/${first.body.group.id}/members`).send({ usernames: [c.username] })).status).toBe(400);
  });

  it('needs friendship unless the other person allows everyone, and respects blocks', async () => {
    const a = await student();
    const b = await student();
    expect((await a.agent.post('/api/dm').send({ username: b.username })).status).toBe(403);
    expect((await a.agent.post('/api/dm').send({ username: a.username })).status).toBe(400);
    expect((await a.agent.post('/api/dm').send({ username: 'nobody_here' })).status).toBe(404);
    await setPrivacy(b, { messages: 'everyone' });
    expect((await a.agent.post('/api/dm').send({ username: b.username })).status).toBe(201);

    const c = await student();
    await setPrivacy(c, { messages: 'everyone' });
    await c.agent.post('/api/users/' + a.username + '/block').catch(() => {});
    await User.updateOne({ _id: c.user._id }, { $addToSet: { blocked: a.user._id } });
    const blockedMe = await a.agent.post('/api/dm').send({ username: c.username });
    expect(blockedMe.status).toBe(404); // reads like no such person
    await User.updateOne({ _id: a.user._id }, { $addToSet: { blocked: b.user._id } });
    expect((await a.agent.post('/api/dm').send({ username: b.username })).status).toBe(403);
  });

  it('has the privacy.messages setting with a friends default', async () => {
    const a = await student();
    const me = (await a.agent.get('/api/me')).body;
    expect((me.user || me).settings.privacy.messages).toBe('friends');
    expect((await a.agent.patch('/api/me/settings/privacy').send({ messages: 'strangers' })).status).toBe(400);
    const ok = await a.agent.patch('/api/me/settings/privacy').send({ messages: 'everyone' });
    expect(ok.status).toBe(200);
    expect(ok.body.settings.privacy.messages).toBe('everyone');
  });
});

describe('migration from study groups', () => {
  it('copies old study groups into groups once', async () => {
    const owner = await student();
    const member = await student();
    const asker = await student();
    const legacy = mongoose.connection.db.collection(LEGACY_STUDY_GROUPS);
    const oldId = new mongoose.Types.ObjectId();
    await legacy.insertMany([
      { _id: oldId, name: 'ECON 101A study group', course: 'ECON 101A', spot: spot._id, members: [owner.user._id, member.user._id], meets: [{ day: 2, time: '19:00', minutes: 120 }], visibility: 'private', joinRequests: [asker.user._id], isDemo: false, createdAt: new Date('2026-11-01') },
      { _id: new mongoose.Types.ObjectId(), name: 'Demo one', spot: spot._id, members: [], isDemo: true },
    ]);
    expect(await migrateStudyGroups()).toEqual({ migrated: 1, skipped: 0 });
    expect(await migrateStudyGroups()).toEqual({ migrated: 0, skipped: 1 });
    const groups = await Group.find({}).lean();
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ name: 'ECON 101A study group', topic: 'ECON 101A', topicKey: 'econ101a', privacy: 'invite_only', memberCount: 2, meets: [{ day: 2, time: '19:00', minutes: 120 }] });
    expect(String(groups[0].homeSpot)).toBe(String(spot._id));
    const roles = Object.fromEntries((await GroupMember.find({ group: groups[0]._id }).lean()).map((m) => [String(m.user), m.role]));
    expect(roles).toEqual({ [String(owner.user._id)]: 'owner', [String(member.user._id)]: 'member' });
    expect(await JoinRequest.countDocuments({ group: groups[0]._id, user: asker.user._id, status: 'pending' })).toBe(1);
    // It shows on the member's profile and in their list.
    expect((await member.agent.get('/api/groups/mine')).body.groups.map((g) => g.name)).toEqual(['ECON 101A study group']);
  });
});
