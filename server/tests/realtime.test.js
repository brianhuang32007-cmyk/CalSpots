import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import http from 'node:http';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { io as connectClient } from 'socket.io-client';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Session } from '../src/models/Activity.js';
import { Group, GroupMember } from '../src/models/Group.js';
import {
  publish, initRealtime, closeRealtime, onlineUsers, refreshMembership, eventsSince, SOCKET_PATH,
} from '../src/realtime/index.js';
import { createSocketServer } from '../src/realtime/server.js';
import { busEmit, resetBus } from '../src/realtime/bus.js';
import { RealtimeEvent, Presence } from '../src/realtime/store.js';

// Two Socket.IO servers share one replica-set database, like two Vercel Function instances. Server A is this
// process's own server (initRealtime, what publish() uses); server B is a second, independent instance.
let mongo;
let app;
let serverA;
let serverB;
let ioB;
let portA;
let portB;
const clients = [];

const NAMES = [['Maya', 'Okafor'], ['Jonah', 'Park'], ['Priya', 'Raman'], ['Diego', 'Alvarez']];
const account = (n) => ({
  email: `rt${n}@berkeley.edu`, username: `rt_${n}`, password: `quiet-carrel-${n}0x`,
  firstName: NAMES[(n - 1) % NAMES.length][0], lastName: NAMES[(n - 1) % NAMES.length][1],
  birthday: '2005-04-02', gradYear: new Date().getUTCFullYear() + 2, major: 'Statistics', acceptTerms: true,
});

/** Signs up student n; returns { user, cookie } where cookie is the "cs_session=…" pair. */
async function student(n) {
  const res = await request(app).post('/api/auth/signup').send(account(n));
  expect(res.status).toBe(201);
  const cookie = res.headers['set-cookie'].find((c) => c.startsWith('cs_session=')).split(';')[0];
  return { user: await User.findOne({ usernameLower: `rt_${n}` }), cookie, id: String((await User.findOne({ usernameLower: `rt_${n}` }))._id) };
}

async function groupWith(...members) {
  const g = await Group.create({ name: 'CS 61B Night Owls', privacy: 'public', memberCount: members.length });
  await GroupMember.insertMany(members.map((m, i) => ({ group: g._id, user: m.user._id, role: i ? 'member' : 'owner' })));
  return String(g._id);
}

/** Connects a socket.io client; resolves with { socket, ready } once the server says 'ready', or rejects with the error. */
function connect(port, cookie, { origin } = {}) {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  if (origin) headers.origin = origin;
  const socket = connectClient(`http://localhost:${port}`, {
    path: SOCKET_PATH, addTrailingSlash: false, transports: ['websocket'], reconnection: false, forceNew: true, extraHeaders: headers,
  });
  clients.push(socket);
  return new Promise((resolve, reject) => {
    socket.once('ready', (ready) => resolve({ socket, ready }));
    socket.once('connect_error', (err) => reject(err));
  });
}

/** Collects every `event` the socket receives. */
function collect(socket, event) {
  const got = [];
  socket.on(event, (payload, meta) => got.push({ payload, meta }));
  return got;
}

async function waitFor(fn, { timeout = 5000, step = 25 } = {}) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, step));
  }
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  await mongoose.connect(mongo.getUri(), { dbName: 'calspots-realtime-test' });
  resetBus();
  app = createApp();
  serverA = http.createServer(app);
  initRealtime(serverA);
  serverB = http.createServer();
  ioB = createSocketServer(serverB);
  await Promise.all([
    new Promise((r) => serverA.listen(0, r)),
    new Promise((r) => serverB.listen(0, r)),
  ]);
  portA = serverA.address().port;
  portB = serverB.address().port;
  await Promise.all([User.syncIndexes(), GroupMember.syncIndexes(), RealtimeEvent.syncIndexes(), Presence.syncIndexes()]);
});

afterAll(async () => {
  await closeRealtime(); // also closes serverA
  await new Promise((r) => ioB.close(() => r()));
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  await Promise.all([User, Session, Group, GroupMember, RealtimeEvent, Presence].map((m) => m.deleteMany({})));
});

afterEach(async () => {
  clients.splice(0).forEach((s) => s.disconnect());
  await pause(50);
});

describe('socket auth', () => {
  it('rejects a handshake without a valid session cookie', async () => {
    await expect(connect(portA)).rejects.toThrow('unauthorized');
    await expect(connect(portA, 'cs_session=not-a-token')).rejects.toThrow('unauthorized');
  });

  it('accepts the cs_session cookie and rejects it after the session is revoked or the password changes', async () => {
    const maya = await student(1);
    const { ready } = await connect(portA, maya.cookie);
    expect(ready.userId).toBe(maya.id);

    await Session.updateMany({ user: maya.user._id }, { revokedAt: new Date() });
    await expect(connect(portA, maya.cookie)).rejects.toThrow('unauthorized');

    const jonah = await student(2);
    await User.updateOne({ _id: jonah.user._id }, { $inc: { tokenVersion: 1 } });
    await expect(connect(portB, jonah.cookie)).rejects.toThrow('unauthorized');
  });

  it('disconnects live sockets once their session is signed out', async () => {
    const maya = await student(1);
    const { socket } = await connect(portA, maya.cookie);
    const gone = new Promise((r) => socket.once('disconnect', r));
    await Session.updateMany({ user: maya.user._id }, { revokedAt: new Date() });
    // The server re-checks every couple of minutes; run the check now.
    await initRealtime().revalidate(); // returns this process's existing server
    expect(await gone).toBe('io server disconnect');
  });

  it('rejects a browser handshake from another site', async () => {
    const maya = await student(1);
    await expect(connect(portA, maya.cookie, { origin: 'https://evil.example' })).rejects.toThrow();
    const ok = await connect(portA, maya.cookie, { origin: 'http://localhost:5173' });
    expect(ok.ready.userId).toBe(maya.id);
  });
});

describe('rooms and publish', () => {
  it('joins only the groups the user is a member of, and publish() reaches only members', async () => {
    const [maya, jonah, priya] = [await student(1), await student(2), await student(3)];
    const groupId = await groupWith(maya, jonah);
    const a = await connect(portA, maya.cookie);
    const b = await connect(portA, jonah.cookie);
    const c = await connect(portA, priya.cookie);
    expect(a.ready.rooms).toEqual([groupId]);
    expect(c.ready.rooms).toEqual([]);

    const gotA = collect(a.socket, 'message:new');
    const gotB = collect(b.socket, 'message:new');
    const gotC = collect(c.socket, 'message:new');
    const ids = await publish(`group:${groupId}`, 'message:new', { id: 'm1', text: 'Third floor is open', at: new Date(0) });
    await waitFor(() => gotA.length && gotB.length);
    await pause(150);
    expect(gotC).toEqual([]);
    expect(gotA[0].payload).toEqual({ id: 'm1', text: 'Third floor is open', at: '1970-01-01T00:00:00.000Z' });
    expect(gotA[0].meta).toMatchObject({ id: ids[0], room: `group:${groupId}`, at: expect.any(String) });
  });

  it('publish() on one instance reaches a client connected to a second Socket.IO server sharing the adapter', async () => {
    const [maya, jonah] = [await student(1), await student(2)];
    const groupId = await groupWith(maya, jonah);
    const onB = await connect(portB, jonah.cookie);
    expect(onB.ready.rooms).toEqual([groupId]);
    const got = collect(onB.socket, 'message:new');
    const personal = collect(onB.socket, 'unread');
    await publish(`group:${groupId}`, 'message:new', { id: 'm2' });
    await publish(`user:${jonah.id}`, 'unread', { total: 3 });
    await waitFor(() => got.length && personal.length);
    expect(got[0].payload).toEqual({ id: 'm2' });
    expect(personal[0].payload).toEqual({ total: 3 });
  });

  it('a process without a socket server (the REST function) publishes through the Mongo emitter to every instance', async () => {
    const [maya, jonah] = [await student(1), await student(2)];
    const groupId = await groupWith(maya, jonah);
    const onA = await connect(portA, maya.cookie);
    const onB = await connect(portB, jonah.cookie);
    const gotA = collect(onA.socket, 'group:update');
    const gotB = collect(onB.socket, 'group:update');
    expect(await busEmit(`group:${groupId}`, 'group:update', { name: 'Renamed' }, { id: null })).toBe(true);
    await waitFor(() => gotA.length && gotB.length);
    expect(gotB[0].payload).toEqual({ name: 'Renamed' });
  });

  it('refreshMembership() moves sockets in and out of group rooms on every instance', async () => {
    const [maya, priya] = [await student(1), await student(3)];
    const groupId = await groupWith(maya);
    const onB = await connect(portB, priya.cookie);
    expect(onB.ready.rooms).toEqual([]);
    const got = collect(onB.socket, 'message:new');

    await GroupMember.create({ group: groupId, user: priya.user._id });
    await refreshMembership(priya.id);
    await waitFor(async () => {
      await publish(`group:${groupId}`, 'message:new', { id: 'probe' });
      await pause(100);
      return got.length;
    });

    // Removal: member:update with the user's id re-checks rooms automatically.
    await GroupMember.deleteOne({ group: groupId, user: priya.user._id });
    await publish(`group:${groupId}`, 'member:update', { userId: priya.id, removed: true });
    await pause(400);
    got.length = 0;
    await publish(`group:${groupId}`, 'message:new', { id: 'after-removal' });
    await pause(400);
    expect(got).toEqual([]);
  });

  it('logs published events for catch-up through eventsSince()', async () => {
    const before = new Date(Date.now() - 1000);
    await publish(['group:aaaaaaaaaaaaaaaaaaaaaaaa', 'user:bbbbbbbbbbbbbbbbbbbbbbbb'], 'invite', { id: 'inv1' });
    await publish('group:cccccccccccccccccccccccc', 'message:new', { id: 'other' });
    const { events, truncated } = await eventsSince(['user:bbbbbbbbbbbbbbbbbbbbbbbb'], before.toISOString());
    expect(truncated).toBe(false);
    expect(events).toEqual([{ id: expect.any(String), event: 'invite', room: 'user:bbbbbbbbbbbbbbbbbbbbbbbb', payload: { id: 'inv1' }, at: expect.any(Date) }]);
    expect((await eventsSince(['user:bbbbbbbbbbbbbbbbbbbbbbbb'], new Date(Date.now() + 1000))).events).toEqual([]);
    expect((await eventsSince(['user:bbbbbbbbbbbbbbbbbbbbbbbb'], new Date(Date.now() - 80 * 3600 * 1000))).truncated).toBe(true);
  });
});

describe('typing', () => {
  it('forwards typing only to other members, and ignores typing from non-members', async () => {
    const [maya, jonah, priya] = [await student(1), await student(2), await student(3)];
    const groupId = await groupWith(maya, jonah);
    const a = await connect(portA, maya.cookie);
    const b = await connect(portB, jonah.cookie);
    const c = await connect(portA, priya.cookie);
    const gotA = collect(a.socket, 'typing');
    const gotB = collect(b.socket, 'typing');
    const gotC = collect(c.socket, 'typing');

    a.socket.emit('typing', { groupId });
    await waitFor(() => gotB.length);
    expect(gotB[0].payload).toEqual({ groupId, userId: maya.id, name: 'Maya Okafor', stopped: false });

    c.socket.emit('typing', { groupId }); // not a member: dropped
    c.socket.emit('typing', { groupId: 'not-an-id' });
    await pause(300);
    expect(gotC).toEqual([]);
    expect(gotA).toEqual([]); // never echoed to the sender
    expect(gotB).toHaveLength(1);
    expect(await RealtimeEvent.countDocuments({ event: 'typing' })).toBe(0); // never persisted
  });
});

describe('presence', () => {
  it('is shared across instances and announced to group members', async () => {
    const [maya, jonah, priya] = [await student(1), await student(2), await student(3)];
    const groupId = await groupWith(maya, jonah);
    const a = await connect(portA, maya.cookie);
    const seen = collect(a.socket, 'presence');
    expect(await onlineUsers([maya.id, jonah.id, priya.id])).toEqual(new Set([maya.id]));

    const b = await connect(portB, jonah.cookie); // the other instance
    expect(await onlineUsers([maya.id, jonah.id, priya.id])).toEqual(new Set([maya.id, jonah.id]));
    await waitFor(() => seen.some((e) => e.payload.userId === jonah.id && e.payload.online));

    // A second tab doesn't announce again; closing one of two tabs keeps the user online.
    const b2 = await connect(portA, jonah.cookie);
    b2.socket.disconnect();
    await pause(300);
    expect(await onlineUsers([jonah.id])).toEqual(new Set([jonah.id]));
    expect(seen.filter((e) => e.payload.userId === jonah.id)).toHaveLength(1);

    b.socket.disconnect();
    await waitFor(() => seen.some((e) => e.payload.userId === jonah.id && e.payload.online === false));
    expect(await onlineUsers([jonah.id])).toEqual(new Set());
    expect(groupId).toBeTruthy();
  });

  it('treats sockets that stopped checking in for 60 s as offline (instance died), and has a TTL index', async () => {
    const maya = await student(1);
    await connect(portA, maya.cookie);
    expect(await onlineUsers([maya.id])).toEqual(new Set([maya.id]));
    await Presence.updateMany({ user: maya.user._id }, { at: new Date(Date.now() - 61 * 1000) });
    expect(await onlineUsers([maya.id])).toEqual(new Set());
    const indexes = await Presence.collection.indexes();
    expect(indexes.some((i) => i.expireAfterSeconds > 0)).toBe(true);
  });
});
