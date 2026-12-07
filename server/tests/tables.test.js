import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Session, LoginEvent, Notification } from '../src/models/Activity.js';
import { Friendship } from '../src/models/Discover.js';
import { Event } from '../src/models/Discover.js';
import { Table, TableMember, ModAction } from '../src/models/Table.js';
import { Post, Comment, Report, PostMedia } from '../src/models/Post.js';
import {
  canView, canPost, canComment, canVote, isMod, membershipOf, tableWithMembership, visibleTableIds, hiddenTableIds, tableByHandle, isBanActive,
  createHandleProblem, tableCard, refreshWeeklyGrowth,
} from '../src/lib/tables.js';

let mongo;
let app;

const NAMES = [['Maya', 'Okafor'], ['Jonah', 'Park'], ['Priya', 'Raman'], ['Diego', 'Alvarez'], ['Wen', 'Li'], ['Sofia', 'Marchetti']];
const account = (n) => ({
  email: `tabler${n}@berkeley.edu`, username: `tabler_${n}`, password: `quiet-carrel-${n}0x`,
  firstName: NAMES[(n - 1) % NAMES.length][0], lastName: NAMES[(n - 1) % NAMES.length][1],
  birthday: '2005-04-02', gradYear: new Date().getUTCFullYear() + 2, major: 'Economics', acceptTerms: true,
});

async function student(n) {
  const agent = request.agent(app);
  agent.set('User-Agent', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15');
  const res = await agent.post('/api/auth/signup').send(account(n));
  expect(res.status).toBe(201);
  return { agent, user: await User.findOne({ usernameLower: `tabler_${n}` }), n };
}
const reload = async (s) => { s.user = await User.findById(s.user._id); return s; };

const create = (who, extra = {}) => who.agent.post('/api/tables').send({ handle: 'Econ101A', displayName: 'Econ 101A', description: 'Problem sets and midterm prep.', category: 'class', ...extra });
const join = (who, handle) => who.agent.post(`/api/tables/${handle}/membership`);
const act = (who, handle, body) => who.agent.post(`/api/tables/${handle}/mod/actions`).send(body);
const notesOf = async (who) => (await who.agent.get('/api/me/notifications')).body.notifications;
const postIn = (table, author, extra = {}) => Post.create({ title: 'Best spot for problem sets?', body: 'Moffitt 3 or Kresge?', tables: [table._id], author: author.user._id, ...extra });

/** A tiny valid JPEG (6×4). */
function jpeg() {
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]);
  const sof = Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x04, 0x00, 0x06, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01]);
  const sos = Buffer.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x12, 0x34, 0x56, 0xff, 0xd9]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof, sos]);
}

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('calspots-tables-test'));
  app = createApp();
});
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await Promise.all([User, Session, LoginEvent, Notification, Friendship, Event, Table, TableMember, ModAction, Post, Comment, Report, PostMedia].map((m) => m.deleteMany({})));
  await Promise.all([User.syncIndexes(), Table.syncIndexes(), TableMember.syncIndexes(), Report.syncIndexes()]);
});

// ------------------------------------------------------------------ create

describe('creating a Table', () => {
  it('checks handle rules, reserved names and availability, and makes the creator the owner', async () => {
    const maya = await student(1);
    expect((await create(maya, { handle: 'ab' })).body.fields.handle).toMatch(/at least 3/);
    expect((await create(maya, { handle: 'x'.repeat(22) })).body.fields.handle).toMatch(/21/);
    expect((await create(maya, { handle: 'econ-101' })).body.fields.handle).toMatch(/letters, numbers and underscores/);
    for (const h of ['admin', 'CalSpots', 'general', 'mine', 'check']) {
      expect((await create(maya, { handle: h })).body.fields.handle).toBe('That name is reserved.');
    }
    expect(createHandleProblem('Trending')).toBe('That name is reserved.');

    expect((await maya.agent.get('/api/tables/check?handle=econ101a')).body).toEqual({ handle: 'econ101a', available: true, reason: null });
    expect((await maya.agent.get('/api/tables/check?handle=admin')).body).toMatchObject({ available: false, reason: 'That name is reserved.' });

    const res = await create(maya, { rules: [{ title: 'Be kind' }], labels: [{ name: 'Problem sets' }, { name: 'Midterm prep!' }] });
    expect(res.status).toBe(201);
    const t = res.body.table;
    expect(t).toMatchObject({
      handle: 'Econ101A', displayName: 'Econ 101A', type: 'public', category: 'class', memberCount: 1,
      membership: { role: 'owner', status: 'active', canPost: true }, owner: { username: 'tabler_1' },
      labels: [{ key: 'problem_sets', name: 'Problem sets' }, { key: 'midterm_prep', name: 'Midterm prep!' }],
      permissions: { canPost: true, canModerate: true, canEdit: true, isOwner: true },
    });
    expect(t.icon).toMatchObject({ color: 'blue', initials: 'E1' });
    expect(t.moderators.map((m) => m.username)).toEqual(['tabler_1']);

    // Handles are unique ignoring case and can't be changed later.
    expect((await maya.agent.get('/api/tables/check?handle=ECON101a')).body).toMatchObject({ available: false, reason: 'That name is taken.' });
    expect((await create(maya, { handle: 'econ101A' })).status).toBe(409);
    expect((await maya.agent.patch('/api/tables/econ101a').send({ handle: 'Econ101B' })).status).toBe(400);
    const edit = await maya.agent.patch('/api/tables/econ101a').send({ displayName: 'Econ 101A Fall', description: 'Fall section.' });
    expect(edit.status).toBe(200);
    expect(edit.body.table).toMatchObject({ handle: 'Econ101A', displayName: 'Econ 101A Fall', description: 'Fall section.' });
    expect(await ModAction.countDocuments({ action: 'edit_table' })).toBe(1);
  });

  it('caps Tables per person per day', async () => {
    const maya = await student(1);
    for (let i = 0; i < 5; i += 1) expect((await create(maya, { handle: `table_${i}` })).status).toBe(201);
    const sixth = await create(maya, { handle: 'table_6' });
    expect(sixth.status).toBe(429);
    expect(sixth.body.error).toMatch(/5 Tables a day/);
  });

  it('attaches uploaded icons and banners (own uploads only)', async () => {
    const [maya, jonah] = [await student(1), await student(2)];
    await create(maya);
    const up = await maya.agent.post('/api/uploads?kind=table_icon').set('Content-Type', 'image/jpeg').send(jpeg());
    expect(up.status).toBe(201);
    const set = await maya.agent.post('/api/tables/econ101a/icon').send({ url: up.body.url, color: 'teal' });
    expect(set.status).toBe(200);
    expect(set.body.table.icon).toMatchObject({ url: up.body.url, color: 'teal' });
    expect((await request(app).get(up.body.url)).status).toBe(200);
    const theirs = await jonah.agent.post('/api/uploads?kind=table_banner').set('Content-Type', 'image/jpeg').send(jpeg());
    expect((await maya.agent.post('/api/tables/econ101a/banner').send({ imageId: theirs.body.id })).status).toBe(400);
    expect((await jonah.agent.post('/api/tables/econ101a/icon').send({ color: 'gold' })).status).toBe(403);
    const cleared = await maya.agent.delete('/api/tables/econ101a/icon');
    expect(cleared.body.table.icon.url).toBeNull();
  });
});

// ------------------------------------------------------------------ types

describe('Table types', () => {
  it('public: joining is instant, leaving works, the owner cannot leave', async () => {
    const [maya, jonah] = [await student(1), await student(2)];
    await create(maya);
    const j = await join(jonah, 'econ101a');
    expect(j.status).toBe(201);
    expect(j.body.membership).toMatchObject({ role: 'member', status: 'active', canPost: true });
    expect(j.body.table.memberCount).toBe(2);
    expect(await Event.countDocuments({ type: 'table_join' })).toBe(2);
    expect((await join(jonah, 'econ101a')).status).toBe(200); // idempotent
    expect((await jonah.agent.get('/api/tables/mine')).body.tables.map((t) => t.handle)).toEqual(['Econ101A']);
    expect((await jonah.agent.patch('/api/tables/econ101a/membership').send({ notifyLevel: 'all' })).body.membership.notifyLevel).toBe('all');
    expect((await jonah.agent.delete('/api/tables/econ101a/membership')).body).toEqual({ membership: null });
    expect((await Table.findOne({ handleLower: 'econ101a' })).memberCount).toBe(1);
    expect((await maya.agent.delete('/api/tables/econ101a/membership')).status).toBe(400);
  });

  it('restricted: anyone joins and reads, only approved posters (and mods) post', async () => {
    const [maya, jonah] = [await student(1), await student(2)];
    await create(maya, { handle: 'moffitt', displayName: 'Moffitt', type: 'restricted' });
    const j = await join(jonah, 'moffitt');
    expect(j.body.membership.canPost).toBe(false);
    const table = await tableByHandle('moffitt');
    let m = await membershipOf(table._id, jonah.user._id);
    expect(canView(table, jonah.user, m)).toBe(true);
    expect(canPost(table, jonah.user, m)).toBe(false);
    expect(canComment(table, jonah.user, m)).toBe(true);
    expect(canPost(table, maya.user, await membershipOf(table._id, maya.user._id))).toBe(true);
    expect((await jonah.agent.get('/api/tables/moffitt')).body.table.permissions).toMatchObject({ canPost: false, canComment: true, canModerate: false });

    const ok = await maya.agent.post(`/api/tables/moffitt/posters/${jonah.user._id}`);
    expect(ok.body.membership.canPost).toBe(true);
    m = await membershipOf(table._id, jonah.user._id);
    expect(canPost(table, jonah.user, m)).toBe(true);
    await maya.agent.delete(`/api/tables/moffitt/posters/${jonah.user._id}`);
    expect(canPost(table, jonah.user, await membershipOf(table._id, jonah.user._id))).toBe(false);
    expect((await ModAction.find({ targetType: 'user' }).lean()).map((a) => a.action).sort()).toEqual(['approve_poster', 'revoke_poster']);
    // Same action through the mod actions endpoint, and posters only exist in restricted Tables.
    expect((await act(maya, 'moffitt', { action: 'approve_poster', targetType: 'user', targetId: String(jonah.user._id) })).body.target.membership.canPost).toBe(true);
    await create(maya, { handle: 'open_table', displayName: 'Open' });
    expect((await maya.agent.post(`/api/tables/open_table/posters/${jonah.user._id}`)).status).toBe(400);
  });

  it('private: invisible to non-members everywhere, the same 404 as a missing Table', async () => {
    const [maya, jonah, priya] = [await student(1), await student(2), await student(3)];
    await create(maya, { handle: 'latenight', displayName: 'Late night crew', type: 'private' });
    const table = await tableByHandle('latenight');
    const missing = await jonah.agent.get('/api/tables/nothere');
    const hidden = await jonah.agent.get('/api/tables/latenight');
    expect(hidden.status).toBe(404);
    expect(hidden.body).toEqual(missing.body);
    expect((await request(app).get('/api/tables/latenight')).status).toBe(404);
    for (const path of ['posts', 'members']) expect((await jonah.agent.get(`/api/tables/latenight/${path}`)).status).toBe(404);
    expect((await jonah.agent.get('/api/tables/latenight/mod/queue')).status).toBe(404);
    const lists = [await jonah.agent.get('/api/tables'), await jonah.agent.get('/api/tables?sort=new'), await jonah.agent.get('/api/tables/trending'), await jonah.agent.get('/api/tables/suggested')];
    for (const l of lists) expect(JSON.stringify(l.body)).not.toContain('latenight');
    expect(canView(table, jonah.user, null)).toBe(false);
    expect(canPost(table, jonah.user, null)).toBe(false);
    expect((await visibleTableIds(jonah.user)).map(String)).not.toContain(String(table._id));
    expect((await hiddenTableIds(jonah.user)).map(String)).toContain(String(table._id));
    expect((await visibleTableIds(maya.user)).map(String)).toContain(String(table._id));
    expect((await hiddenTableIds(maya.user)).map(String)).not.toContain(String(table._id));
    // Reporting a private Table you can't see: gone.
    expect((await jonah.agent.post('/api/reports').send({ targetType: 'table', targetId: String(table._id), reason: 'spam' })).status).toBe(404);

    // Requests answer the same for a private and a missing Table.
    const r1 = await join(jonah, 'latenight');
    const r2 = await join(jonah, 'nothere');
    expect(r1.status).toBe(202);
    expect(r1.body).toEqual(r2.body);
    expect((await jonah.agent.get('/api/tables/latenight')).status).toBe(404); // still pending
    const reqs = await maya.agent.get('/api/tables/latenight/requests');
    expect(reqs.body.requests.map((r) => r.user.username)).toEqual(['tabler_2']);
    const ok = await maya.agent.post(`/api/tables/latenight/requests/${jonah.user._id}/approve`);
    expect(ok.body.membership).toMatchObject({ status: 'active', role: 'member' });
    expect((await notesOf(jonah)).map((n) => n.type)).toContain('table_request_approved');
    const seen = await jonah.agent.get('/api/tables/latenight');
    expect(seen.status).toBe(200);
    expect(seen.body.table.memberCount).toBe(2);
    expect((await visibleTableIds(jonah.user)).map(String)).toContain(String(table._id));

    // Invite → notification → accept.
    const inv = await maya.agent.post('/api/tables/latenight/invites').send({ usernames: ['@tabler_3', 'tabler_2', 'nobody_here'] });
    expect(inv.body.invited).toEqual(['tabler_3']);
    expect(inv.body.skipped.map((s) => s.reason).sort()).toEqual(['member', 'not_found']);
    const note = (await notesOf(priya)).find((n) => n.type === 'table_mod_invite');
    expect(note.title).toMatch(/invited you to t\/latenight/);
    const mine = await priya.agent.get('/api/tables/invites');
    expect(mine.body.invites).toHaveLength(1);
    expect(mine.body.invites[0]).toMatchObject({ table: { handle: 'latenight', membership: { status: 'invited' } }, invitedBy: { username: 'tabler_1' } });
    const acc = await priya.agent.post(`/api/tables/invites/${mine.body.invites[0].id}/accept`);
    expect(acc.body.membership.status).toBe('active');
    expect(acc.body.table.memberCount).toBe(3);
    expect((await priya.agent.get('/api/tables/latenight/members')).body.members).toHaveLength(3);
    expect(await ModAction.countDocuments({ action: { $in: ['approve_member', 'invite'] } })).toBe(2);
  });

  it('declining a request and an invite', async () => {
    const [maya, jonah, priya] = [await student(1), await student(2), await student(3)];
    await create(maya, { handle: 'latenight', displayName: 'Late night crew', type: 'private' });
    await join(jonah, 'latenight');
    expect((await maya.agent.post(`/api/tables/latenight/requests/${jonah.user._id}/decline`)).body.ok).toBe(true);
    expect((await maya.agent.get('/api/tables/latenight/requests')).body.requests).toEqual([]);
    await maya.agent.post('/api/tables/latenight/invites').send({ usernames: ['tabler_3'] });
    const id = (await priya.agent.get('/api/tables/invites')).body.invites[0].id;
    expect((await priya.agent.post(`/api/tables/invites/${id}/decline`)).body.ok).toBe(true);
    expect((await priya.agent.post(`/api/tables/invites/${id}/accept`)).status).toBe(404);
    expect((await jonah.agent.post('/api/tables/latenight/invites').send({ usernames: ['tabler_3'] })).status).toBe(404);
  });
});

// ------------------------------------------------------------------ roles

describe('moderators', () => {
  it('the owner adds and removes moderators; mods cannot change the team or remove the owner', async () => {
    const [maya, jonah, priya] = [await student(1), await student(2), await student(3)];
    await create(maya);
    await join(jonah, 'econ101a');
    const add = await maya.agent.put('/api/tables/econ101a/moderators').send({ add: ['tabler_2', 'tabler_3'] });
    expect(add.status).toBe(200);
    expect(add.body.added).toEqual(['tabler_2', 'tabler_3']);
    expect(add.body.moderators.map((m) => m.username)).toEqual(['tabler_1', 'tabler_2', 'tabler_3']);
    expect((await Table.findOne({ handleLower: 'econ101a' })).memberCount).toBe(3);
    expect((await notesOf(jonah)).find((n) => n.type === 'table_mod_invite').title).toMatch(/moderator of t\/Econ101A/);
    const table = await tableByHandle('econ101a');
    expect(isMod(await membershipOf(table._id, jonah.user._id))).toBe(true);

    expect((await jonah.agent.put('/api/tables/econ101a/moderators').send({ remove: ['tabler_1'] })).status).toBe(403);
    expect((await maya.agent.put('/api/tables/econ101a/moderators').send({ remove: ['tabler_1'] })).status).toBe(400);
    // A mod can't ban the owner or another mod.
    expect((await act(jonah, 'econ101a', { action: 'ban', targetType: 'user', targetId: String(maya.user._id) })).status).toBe(403);
    expect((await act(jonah, 'econ101a', { action: 'ban', targetType: 'user', targetId: String(priya.user._id) })).status).toBe(403);

    const rm = await maya.agent.put('/api/tables/econ101a/moderators').send({ remove: ['tabler_3'] });
    expect(rm.body.removed).toEqual(['tabler_3']);
    expect(rm.body.moderators.map((m) => m.username)).toEqual(['tabler_1', 'tabler_2']);
    expect((await ModAction.find({ action: { $in: ['add_moderator', 'remove_moderator'] } })).length).toBe(3);
    expect((await priya.agent.get('/api/tables/econ101a/members?role=moderator')).body.members.map((m) => m.username)).toEqual(['tabler_2']);
  });
});

// ------------------------------------------------------------------ bans

describe('bans', () => {
  it('time-limited and permanent bans stop posting, commenting and voting; expired bans lift', async () => {
    const [maya, jonah, priya] = [await student(1), await student(2), await student(3)];
    await create(maya);
    await join(jonah, 'econ101a');
    const table = await tableByHandle('econ101a');

    const ban = await act(maya, 'econ101a', { action: 'ban', targetType: 'user', targetId: String(jonah.user._id), reason: 'Spam links', banDays: 7 });
    expect(ban.status).toBe(200);
    expect(ban.body.target.membership.status).toBe('banned');
    const until = new Date(ban.body.target.membership.banUntil).getTime();
    expect(until).toBeGreaterThan(Date.now() + 6.9 * 864e5);
    let m = await membershipOf(table._id, jonah.user._id);
    expect(isBanActive(m)).toBe(true);
    expect(canPost(table, jonah.user, m)).toBe(false);
    expect(canComment(table, jonah.user, m)).toBe(false);
    expect(canVote(table, jonah.user, m)).toBe(false);
    expect(canView(table, jonah.user, m)).toBe(true); // public Tables stay readable
    expect((await Table.findById(table._id)).memberCount).toBe(1);
    expect((await visibleTableIds(jonah.user)).map(String)).not.toContain(String(table._id));
    const again = await join(jonah, 'econ101a');
    expect(again.status).toBe(403);
    expect(again.body.code).toBe('banned');
    const bans = await maya.agent.get('/api/tables/econ101a/members?status=banned');
    expect(bans.body.members[0]).toMatchObject({ username: 'tabler_2', banReason: 'Spam links' });
    expect((await priya.agent.get('/api/tables/econ101a/members?status=banned')).status).toBe(403);

    // Expired: lifted on read, they may join again.
    await TableMember.updateOne({ table: table._id, user: jonah.user._id }, { $set: { banUntil: new Date(Date.now() - 1000) } });
    expect(await membershipOf(table._id, jonah.user._id)).toBeNull();
    expect((await join(jonah, 'econ101a')).status).toBe(201);

    // Forever (no banDays), then unban.
    const forever = await act(maya, 'econ101a', { action: 'ban', targetType: 'user', targetId: String(priya.user._id) });
    expect(forever.body.target.membership).toMatchObject({ status: 'banned', banUntil: null });
    m = await membershipOf(table._id, priya.user._id);
    expect(isBanActive(m, new Date('2100-01-01'))).toBe(true);
    expect(canPost(table, priya.user, m)).toBe(false);
    expect((await act(maya, 'econ101a', { action: 'unban', targetType: 'user', targetId: String(priya.user._id) })).status).toBe(200);
    expect(await membershipOf(table._id, priya.user._id)).toBeNull();
    expect((await act(maya, 'econ101a', { action: 'unban', targetType: 'user', targetId: String(priya.user._id) })).status).toBe(400);
    expect((await ModAction.find({ table: table._id, action: { $in: ['ban', 'unban'] } })).length).toBe(3);
  });

  it('banned from a private Table: can no longer see it', async () => {
    const [maya, jonah] = [await student(1), await student(2)];
    await create(maya, { handle: 'latenight', displayName: 'Late night', type: 'private' });
    await maya.agent.post('/api/tables/latenight/invites').send({ usernames: ['tabler_2'] });
    const id = (await jonah.agent.get('/api/tables/invites')).body.invites[0].id;
    await jonah.agent.post(`/api/tables/invites/${id}/accept`);
    await act(maya, 'latenight', { action: 'ban', targetType: 'user', targetId: String(jonah.user._id), banDays: 1 });
    expect((await jonah.agent.get('/api/tables/latenight')).status).toBe(404);
  });
});

// ------------------------------------------------------------------ mod actions + log

describe('mod actions', () => {
  it('remove / restore / pin / lock / approve posts and comments, all in the mod log', async () => {
    const [maya, jonah, priya] = [await student(1), await student(2), await student(3)];
    await create(maya);
    await join(jonah, 'econ101a');
    const table = await tableByHandle('econ101a');
    const p1 = await postIn(table, jonah);
    const p2 = await postIn(table, jonah, { title: 'Office hours moved' });
    const p3 = await postIn(table, priya, { title: 'Midterm curve?' });
    const c1 = await Comment.create({ parentType: 'thread', parentId: p3._id, author: jonah.user._id, text: 'Buy my notes at spam.example' });
    await Post.updateOne({ _id: p3._id }, { $set: { commentCount: 1 } });

    // Only moderators.
    expect((await act(jonah, 'econ101a', { action: 'remove', targetType: 'post', targetId: String(p1._id) })).status).toBe(403);

    const rm = await act(maya, 'econ101a', { action: 'remove', targetType: 'post', targetId: String(p1._id), reason: 'Off topic' });
    expect(rm.body.target).toMatchObject({ status: 'removed', removed: { reason: 'Off topic' } });
    const note = (await notesOf(jonah)).find((n) => n.type === 'post_removed');
    expect(note.body).toMatch(/Off topic/);
    expect((await act(maya, 'econ101a', { action: 'restore', targetType: 'thread', targetId: String(p1._id) })).body.target.status).toBe('active');

    expect((await act(maya, 'econ101a', { action: 'pin', targetType: 'post', targetId: String(p1._id) })).body.target.pinned).toBe(true);
    await act(maya, 'econ101a', { action: 'pin', targetType: 'post', targetId: String(p2._id) });
    const third = await act(maya, 'econ101a', { action: 'pin', targetType: 'post', targetId: String(p3._id) });
    expect(third.status).toBe(400);
    expect(third.body.error).toMatch(/up to 2/);
    const page = await priya.agent.get('/api/tables/econ101a/posts?sort=new');
    expect(page.body.items.slice(0, 2).map((p) => p.pinned)).toEqual([true, true]);
    expect(page.body.items).toHaveLength(3);
    expect(page.body.items[2]).toMatchObject({ kind: 'post', title: 'Midterm curve?', url: `/t/Econ101A/posts/${p3._id}` });
    await act(maya, 'econ101a', { action: 'unpin', targetType: 'post', targetId: String(p2._id) });
    expect((await Post.findById(p2._id)).pinnedIn).toHaveLength(0);

    expect((await act(maya, 'econ101a', { action: 'lock', targetType: 'post', targetId: String(p3._id) })).body.target.locked).toBe(true);
    expect((await Post.findById(p3._id)).lockedBy.toString()).toBe(String(maya.user._id));
    expect((await act(maya, 'econ101a', { action: 'unlock', targetType: 'post', targetId: String(p3._id) })).body.target.locked).toBe(false);
    expect((await act(maya, 'econ101a', { action: 'lock', targetType: 'comment', targetId: String(c1._id) })).status).toBe(400);

    // Comments: reported → in the queue → removed (comment count follows) → approved back.
    await jonah.agent.post('/api/reports').send({ targetType: 'post', targetId: String(p3._id), reason: 'spam' });
    await priya.agent.post('/api/reports').send({ targetType: 'comment', targetId: String(c1._id), reason: 'spam', note: 'Selling notes' });
    const queue = await maya.agent.get('/api/tables/econ101a/mod/queue');
    expect(queue.body.items.map((i) => i.kind).sort()).toEqual(['comment', 'post']);
    const qc = queue.body.items.find((i) => i.kind === 'comment');
    expect(qc).toMatchObject({ reportCount: 1, reasons: { spam: 1 }, post: { title: 'Midterm curve?' } });
    expect(qc.notes[0].note).toBe('Selling notes');
    const rc = await act(maya, 'econ101a', { action: 'remove', targetType: 'comment', targetId: String(c1._id), reason: 'Spam' });
    expect(rc.body.target.status).toBe('removed');
    expect((await Post.findById(p3._id)).commentCount).toBe(0);
    expect(await Report.countDocuments({ targetType: 'comment', status: 'resolved', action: 'remove' })).toBe(1);
    await act(maya, 'econ101a', { action: 'approve', targetType: 'comment', targetId: String(c1._id) });
    expect((await Comment.findById(c1._id)).status).toBe('active');
    expect((await Post.findById(p3._id)).commentCount).toBe(1);
    await act(maya, 'econ101a', { action: 'approve', targetType: 'post', targetId: String(p3._id) });
    expect((await maya.agent.get('/api/tables/econ101a/mod/queue')).body.items).toEqual([]);

    // A post from another Table can't be moderated here.
    await create(priya, { handle: 'other_table', displayName: 'Other' });
    const elsewhere = await postIn(await tableByHandle('other_table'), priya);
    expect((await act(maya, 'econ101a', { action: 'remove', targetType: 'post', targetId: String(elsewhere._id) })).status).toBe(404);

    const log = await maya.agent.get('/api/tables/econ101a/mod/log');
    const actions = log.body.actions.map((a) => a.action);
    for (const a of ['remove', 'restore', 'pin', 'unpin', 'lock', 'unlock', 'approve']) expect(actions).toContain(a);
    expect(log.body.actions[0].moderator.username).toBe('tabler_1');
    expect(log.body.actions.find((a) => a.reason === 'Off topic').target.label).toBe('Best spot for problem sets?');
    expect((await jonah.agent.get('/api/tables/econ101a/mod/log')).status).toBe(403);
    // Removals restored since are marked undone (so Restore doesn't come back after a reload); other rows have no flag
    expect(log.body.actions.find((a) => a.reason === 'Off topic').undone).toBe(true);
    expect(log.body.actions.find((a) => a.action === 'remove' && a.targetType === 'comment').undone).toBe(true);
    expect(log.body.actions.find((a) => a.action === 'pin')).not.toHaveProperty('undone');
    await act(maya, 'econ101a', { action: 'remove', targetType: 'post', targetId: String(p2._id), reason: 'Duplicate' });
    const again = (await maya.agent.get('/api/tables/econ101a/mod/log')).body.actions;
    expect(again.find((a) => a.reason === 'Duplicate').undone).toBe(false);
    // Brought back outside the mod tools (e.g. a site admin): undone too
    await Post.updateOne({ _id: p2._id }, { $set: { status: 'active', removed: null } });
    expect((await maya.agent.get('/api/tables/econ101a/mod/log')).body.actions.find((a) => a.reason === 'Duplicate').undone).toBe(true);
  });

  it('moderators never see who wrote anonymous content', async () => {
    const [maya, jonah] = [await student(1), await student(2)];
    await create(maya);
    const table = await tableByHandle('econ101a');
    const p = await postIn(table, jonah, { isAnonymous: true, reportCount: 1 });
    const q = await maya.agent.get('/api/tables/econ101a/mod/queue');
    expect(q.body.items[0].id).toBe(String(p._id));
    expect(q.body.items[0].author).toEqual({ anonymous: true, name: 'Anonymous student' });
    expect(JSON.stringify(q.body)).not.toContain('tabler_2');
  });
});

// ------------------------------------------------------------------ lists + suggestions

describe('browse and suggestions', () => {
  it('lists by popular / new / trending and category; suggests friends’ Tables with a reason', async () => {
    const [maya, jonah, priya] = [await student(1), await student(2), await student(3)];
    await create(maya, { handle: 'moffitt', displayName: 'Moffitt', category: 'study_spot' });
    await create(maya, { handle: 'cs61a', displayName: 'CS 61A', category: 'class' });
    await create(jonah, { handle: 'housing', displayName: 'Housing', category: 'housing' });
    await join(priya, 'moffitt');
    await join(jonah, 'moffitt');
    const popular = await priya.agent.get('/api/tables?sort=popular');
    expect(popular.body.tables[0]).toMatchObject({ handle: 'moffitt', memberCount: 3, membership: { status: 'active' } });
    expect((await priya.agent.get('/api/tables?category=class')).body.tables.map((t) => t.handle)).toEqual(['cs61a']);
    expect((await priya.agent.get('/api/tables?sort=new')).body.tables[0].handle).toBe('housing');
    expect((await priya.agent.get('/api/tables?category=nope')).status).toBe(400);
    await refreshWeeklyGrowth();
    expect((await Table.findOne({ handleLower: 'moffitt' })).weeklyGrowth).toBeGreaterThan(0);
    expect((await priya.agent.get('/api/tables/trending')).body.tables[0].handle).toBe('moffitt');

    // Wen is friends with Priya and a member of cs61a.
    const wen = await student(5);
    await Friendship.create({ requester: priya.user._id, recipient: wen.user._id, status: 'accepted' });
    await join(wen, 'cs61a');
    const s = await priya.agent.get('/api/tables/suggested');
    const handles = s.body.tables.map((t) => t.handle);
    expect(handles).not.toContain('moffitt'); // already joined
    expect(s.body.tables[0]).toMatchObject({ handle: 'cs61a', reason: '1 friend is a member' });
    expect((await request(app).get('/api/tables/suggested')).body.tables.length).toBeGreaterThan(0);
    // Signed-out cards carry no membership.
    expect((await request(app).get('/api/tables')).body.tables[0].membership).toBeNull();
    expect(tableCard({ _id: new mongoose.Types.ObjectId(), handle: 'x_y', displayName: 'X', type: 'public' }, null)).toMatchObject({ memberCount: 0, onlineCount: 0, membership: null });
  });
});

// ------------------------------------------------------------------ reports + site admin

describe('reports on Tables and people', () => {
  it('queues reported Tables and users for the admin page; admins can remove a Table', async () => {
    const [maya, jonah, priya, admin] = [await student(1), await student(2), await student(3), await student(4)];
    await User.updateOne({ _id: admin.user._id }, { $set: { role: 'admin' } });
    await create(maya, { handle: 'shady', displayName: 'Shady deals' });
    const table = await tableByHandle('shady');
    expect((await maya.agent.post('/api/reports').send({ targetType: 'table', targetId: String(table._id), reason: 'spam' })).status).toBe(400);
    expect((await jonah.agent.post('/api/reports').send({ targetType: 'table', targetId: String(table._id), reason: 'spam' })).status).toBe(201);
    expect((await priya.agent.post('/api/reports').send({ targetType: 'table', targetId: String(table._id), reason: 'harassment' })).status).toBe(201);
    expect((await Table.findById(table._id)).reportCount).toBe(2);
    expect((await jonah.agent.post('/api/reports').send({ targetType: 'user', targetId: String(maya.user._id), reason: 'harassment', note: 'DMs' })).status).toBe(201);
    expect((await jonah.agent.post('/api/reports').send({ targetType: 'user', targetId: String(jonah.user._id), reason: 'spam' })).status).toBe(400);
    await reload(maya);

    expect((await jonah.agent.get('/api/admin/reports')).status).toBe(403);
    const all = await admin.agent.get('/api/admin/reports');
    const t = all.body.items.find((i) => i.targetType === 'table');
    expect(t).toMatchObject({ reportCount: 2, reasons: { spam: 1, harassment: 1 }, target: { title: 't/shady', link: '/t/shady', memberCount: 1, author: { username: 'tabler_1' } } });
    const u = all.body.items.find((i) => i.targetType === 'user');
    expect(u).toMatchObject({ reportCount: 1, target: { username: 'tabler_1', link: '/u/tabler_1' } });
    expect((await admin.agent.get('/api/admin/reports?targetType=user')).body.items.map((i) => i.targetType)).toEqual(['user']);

    const res = await admin.agent.post(`/api/admin/reports/${t.id}/resolve`).send({ action: 'remove' });
    expect(res.body).toEqual({ ok: true, targetStatus: 'removed' });
    expect((await maya.agent.get('/api/tables/shady')).status).toBe(404);
    expect(await ModAction.countDocuments({ table: table._id, action: 'remove', targetType: 'table' })).toBe(1);
    expect((await admin.agent.post(`/api/admin/reports/${u.id}/resolve`).send({ action: 'restore' })).body.ok).toBe(true);
    expect((await admin.agent.get('/api/admin/reports')).body.items).toEqual([]);
  });
});

describe('deleting a Table', () => {
  it('the owner deletes after typing the handle: Table gone, shared posts stay elsewhere, the rest removed, logged', async () => {
    const [maya, jonah, priya] = [await student(1), await student(2), await student(3)];
    await create(maya);
    await create(priya, { handle: 'moffitt_crew', displayName: 'Moffitt crew' });
    await join(jonah, 'econ101a');
    const econ = await tableByHandle('econ101a');
    const crew = await tableByHandle('moffitt_crew');
    const only = await postIn(econ, jonah, { title: 'Only in Econ', pinnedIn: [econ._id] });
    const both = await postIn(econ, jonah, { title: 'In both', tables: [econ._id, crew._id], pinnedIn: [econ._id] });
    const gone = await postIn(econ, jonah, { title: 'Deleted by author', status: 'deleted' });

    // Only the owner, only with the handle typed
    expect((await jonah.agent.delete('/api/tables/econ101a').send({ confirmHandle: 'econ101a' })).status).toBe(403);
    await maya.agent.put('/api/tables/econ101a/moderators').send({ add: ['tabler_2'] }).expect(200);
    expect((await jonah.agent.delete('/api/tables/econ101a').send({ confirmHandle: 'econ101a' })).status).toBe(403); // mods can't
    const wrong = await maya.agent.delete('/api/tables/econ101a').send({ confirmHandle: 'econ101' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.fields.confirmHandle).toBeTruthy();
    expect((await maya.agent.delete('/api/tables/econ101a').send({})).status).toBe(400);

    const res = await maya.agent.delete('/api/tables/econ101a').send({ confirmHandle: 't/Econ101A' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, postsRemoved: 1, postsKept: 1 });
    expect((await Table.findById(econ._id)).status).toBe('removed');
    expect((await maya.agent.get('/api/tables/econ101a')).status).toBe(404);
    expect((await maya.agent.delete('/api/tables/econ101a').send({ confirmHandle: 'econ101a' })).status).toBe(404);

    const o = await Post.findById(only._id).lean();
    expect(o).toMatchObject({ status: 'removed', removed: { reason: 'Table deleted' } });
    expect(String(o.removed.by)).toBe(String(maya.user._id));
    expect(o.pinnedIn).toEqual([]);
    const b = await Post.findById(both._id).lean();
    expect(b.status).toBe('active');
    expect(b.tables.map(String)).toEqual([String(crew._id)]);
    expect(b.pinnedIn).toEqual([]);
    expect((await Post.findById(gone._id).lean()).status).toBe('deleted');
    // The shared post still shows in the other Table, now with it as home
    const crewPage = await priya.agent.get('/api/tables/moffitt_crew/posts?sort=new');
    expect(crewPage.body.items.map((p) => p.title)).toEqual(['In both']);
    expect(crewPage.body.items[0].url).toBe(`/t/moffitt_crew/posts/${both._id}`);
    // Members' Table lists drop it
    expect((await jonah.agent.get('/api/tables/mine')).body.tables.map((t) => t.handle)).not.toContain('Econ101A');

    const log = await ModAction.findOne({ table: econ._id, action: 'delete_table' }).lean();
    expect(log).toMatchObject({ targetType: 'table', detail: { postsRemoved: 1, postsKept: 1 } });
    expect(String(log.moderator)).toBe(String(maya.user._id));
  });

  it('site admins can delete any Table; t/general can’t be deleted; private Tables are 404 to outsiders', async () => {
    const [maya, jonah, admin] = [await student(1), await student(2), await student(4)];
    await User.updateOne({ _id: admin.user._id }, { $set: { role: 'admin' } });
    await create(maya, { handle: 'secret_room', displayName: 'Secret', type: 'private' });
    expect((await jonah.agent.delete('/api/tables/secret_room').send({ confirmHandle: 'secret_room' })).status).toBe(404);
    const res = await admin.agent.delete('/api/tables/secret_room').send({ confirmHandle: 'secret_room' });
    expect(res.status).toBe(200);
    const t = await Table.findOne({ handleLower: 'secret_room' }).lean();
    expect(t.status).toBe('removed');
    expect(await ModAction.countDocuments({ table: t._id, action: 'delete_table', 'detail.siteAdmin': true })).toBe(1);

    const general = await Table.create({ handle: 'general', displayName: 'General', isSystem: true, type: 'public', owner: null });
    expect((await admin.agent.delete('/api/tables/general').send({ confirmHandle: 'general' })).status).toBe(403);
    expect((await Table.findById(general._id)).status).toBe('active');
  });
});

describe('account deletion', () => {
  const deleteAccount = (who) => who.agent.post('/api/me/delete').send({ username: `tabler_${who.n}`, password: `quiet-carrel-${who.n}0x`, keepContent: false });

  it('removes memberships (counts fixed) and hands owned Tables to the longest-serving mod, else member; empty ones are deleted', async () => {
    const [maya, jonah, priya, diego] = [await student(1), await student(2), await student(3), await student(4)];
    await create(maya); // econ101a: maya owner, jonah member, then priya made a moderator later
    await create(maya, { handle: 'quiet_hours', displayName: 'Quiet hours' }); // diego joins: member only
    await create(maya, { handle: 'solo_table', displayName: 'Solo' }); // nobody else
    await join(jonah, 'econ101a');
    await join(priya, 'econ101a');
    await maya.agent.put('/api/tables/econ101a/moderators').send({ add: ['tabler_3'] }).expect(200);
    await join(diego, 'quiet_hours');
    await join(maya, 'other_join'); // no such Table: ignored
    await create(jonah, { handle: 'jonah_t', displayName: 'Jonah’s' });
    await join(maya, 'jonah_t');
    const [econ, quiet, solo, jt] = await Promise.all(['econ101a', 'quiet_hours', 'solo_table', 'jonah_t'].map(tableByHandle));
    const soloOnly = await postIn(solo, maya, { title: 'Only in solo' });
    const soloShared = await postIn(solo, jonah, { title: 'Solo and Jonah’s', tables: [solo._id, jt._id] });
    expect((await Table.findById(jt._id)).memberCount).toBe(2);

    expect((await deleteAccount(maya)).status).toBe(200);
    expect(await TableMember.countDocuments({ user: maya.user._id })).toBe(0);

    // Moderator beats an earlier plain member
    const e = await Table.findById(econ._id).lean();
    expect(String(e.owner)).toBe(String(priya.user._id));
    expect(e.memberCount).toBe(2);
    expect((await membershipOf(econ._id, priya.user._id)).role).toBe('owner');
    expect((await membershipOf(econ._id, jonah.user._id)).role).toBe('member');
    // No moderator: the longest-serving member
    const q = await Table.findById(quiet._id).lean();
    expect(String(q.owner)).toBe(String(diego.user._id));
    expect(q.memberCount).toBe(1);
    expect((await diego.agent.get('/api/tables/quiet_hours')).body.table.permissions.isOwner).toBe(true);
    // Nobody left: deleted, its posts handled like a Table delete
    expect((await Table.findById(solo._id).lean()).status).toBe('removed');
    expect((await Post.findById(soloShared._id).lean()).tables.map(String)).toEqual([String(jt._id)]);
    expect(await Post.countDocuments({ _id: soloOnly._id, status: 'active' })).toBe(0); // gone with the account, or removed
    // A Table they only belonged to keeps its owner and loses one member
    const j = await Table.findById(jt._id).lean();
    expect(String(j.owner)).toBe(String(jonah.user._id));
    expect(j.memberCount).toBe(1);
    expect(await ModAction.countDocuments({ table: econ._id, action: 'add_moderator', 'detail.ownerFrom': 'deleted_account' })).toBe(1);
  });
});

describe('tableWithMembership (one round trip for pages)', () => {
  it('returns the Table with the user’s row; lifts an expired ban; null for unknown handles and signed out', async () => {
    const [maya, jonah] = [await student(1), await student(2)];
    await create(maya);
    const t = await tableByHandle('econ101a');
    const mine = await tableWithMembership('t/Econ101A', maya.user._id);
    expect(mine.table.handle).toBe('Econ101A');
    expect(mine.member).toMatchObject({ role: 'owner', status: 'active' });
    expect(mine.table).not.toHaveProperty('_member');
    expect((await tableWithMembership('econ101a', jonah.user._id)).member).toBeNull();
    expect((await tableWithMembership('econ101a', null)).table.handle).toBe('Econ101A');
    expect(await tableWithMembership('no such!', maya.user._id)).toEqual({ table: null, member: null });
    expect((await tableWithMembership('missing_t', maya.user._id)).table).toBeNull();
    await TableMember.create({ table: t._id, user: jonah.user._id, status: 'banned', banUntil: new Date(Date.now() - 1000) });
    expect((await tableWithMembership('econ101a', jonah.user._id)).member).toBeNull();
    expect(await TableMember.countDocuments({ table: t._id, user: jonah.user._id })).toBe(0);
  });
});
