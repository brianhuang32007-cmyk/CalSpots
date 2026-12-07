import mongoose from 'mongoose';
import { Server } from 'socket.io';
import { createAdapter } from '@socket.io/mongo-adapter';
import cookieParser from 'cookie-parser';
import { config, isProd } from '../config.js';
import { loadUser } from '../middleware/requireAuth.js';
import { Session } from '../models/Activity.js';
import { User } from '../models/User.js';
import { busCollection } from './bus.js';
import { presenceUp, presenceDown, presenceTouch, liveSocketCount } from './store.js';

// Exactly the Vercel function's own route (api/socket.js), with no trailing slash: Vercel serves /api/socket
// straight to that function, while any other /api/* path is rewritten to the Express function.
export const SOCKET_PATH = '/api/socket';
export const REFRESH_EVENT = 'cs:refresh-rooms'; // server-to-server: re-check one user's group rooms

const TOUCH_EVERY_MS = 25 * 1000;
const REVALIDATE_EVERY_MS = 2 * 60 * 1000;
const TYPING_GAP_MS = 1000;
const MEMBER_CACHE_MS = 20 * 1000;
const REFRESH_GAP_MS = 3000;

export const userRoom = (userId) => `user:${userId}`;
export const groupRoom = (groupId) => `group:${groupId}`;
const isObjectId = (v) => typeof v === 'string' && mongoose.isValidObjectId(v) && /^[a-f0-9]{24}$/i.test(v);

// Group models and lib/groups.js are written by another part of the app; import them lazily so this module
// loads (and denies every group join) even before they exist.
let groupsLib;
async function groupsApi() {
  if (groupsLib === undefined) {
    groupsLib = await Promise.all([
      import('../lib/groups.js').catch(() => null),
      import('../models/Group.js').catch(() => null),
    ]).then(([lib, models]) => ({ membershipOf: lib?.membershipOf || null, GroupMember: models?.GroupMember || null }));
  }
  return groupsLib;
}

async function isMember(groupId, userId) {
  const { membershipOf } = await groupsApi();
  if (!membershipOf) return false;
  try {
    return Boolean(await membershipOf(groupId, userId));
  } catch {
    return false;
  }
}

/** Ids of every group the user belongs to (DMs included), straight from GroupMember. */
async function memberGroupIds(userId) {
  const { GroupMember } = await groupsApi();
  if (!GroupMember) return [];
  const rows = await GroupMember.find({ user: userId }).select('group').lean();
  return rows.map((r) => String(r.group));
}

/** Browsers always send Origin on a WebSocket handshake: it must be our own site. Scripts without Origin pass. */
function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const allowed = new Set([config.clientOrigin, `https://${host}`].filter(Boolean));
  if (!isProd) allowed.add(`http://${host}`);
  return allowed.has(origin);
}

/** Same checks as the REST API (session cookie, live session id, tokenVersion), by running the same middleware. */
async function authenticate(socket) {
  const req = { headers: socket.request.headers }; // no preset cookies: cookie-parser skips requests that have them
  cookieParser()(req, {}, () => {});
  const res = { clearCookie() {}, cookie() {} };
  await new Promise((resolve, reject) => {
    Promise.resolve(loadUser(req, res, resolve)).catch(reject);
  });
  return req.user ? { user: req.user, session: req.session } : null;
}

const displayName = (u) => u.displayName || [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username;

/**
 * Creates a Socket.IO server. `httpServer` may be omitted (tests attach later with io.attach()).
 * `ready()` resolves once the database is reachable; connections wait for it. When the database can do change
 * streams, the Mongo adapter is attached first, so rooms are never reset under live sockets.
 */
export function createSocketServer(httpServer, { ready = async () => {}, adapter = true } = {}) {
  const io = new Server({
    path: SOCKET_PATH,
    addTrailingSlash: false,
    serveClient: false,
    transports: ['websocket'], // Vercel Functions can't do HTTP long-polling across instances
    maxHttpBufferSize: 16 * 1024, // clients only send tiny events; messages go through REST
    pingInterval: 25000,
    pingTimeout: 20000,
    allowRequest: (req, cb) => cb(originAllowed(req) ? null : 'origin not allowed', originAllowed(req)),
  });

  let setup = null;
  io.whenReady = () => {
    if (!setup) {
      setup = (async () => {
        await ready();
        if (adapter) {
          const col = await busCollection();
          if (col) {
            io.adapter(createAdapter(col, { heartbeatInterval: 30000, heartbeatTimeout: 65000 }));
            io.usesBus = true;
          }
        }
      })();
      setup.catch(() => { setup = null; });
    }
    return setup;
  };

  io.use(async (socket, next) => {
    try {
      await io.whenReady();
    } catch (err) {
      console.error('[realtime] not ready:', err.message);
      return next(new Error('unavailable'));
    }
    try {
      const auth = await authenticate(socket);
      if (!auth) return next(new Error('unauthorized'));
      socket.data.userId = String(auth.user._id);
      socket.data.sid = auth.session.sid;
      socket.data.tokenVersion = auth.user.tokenVersion;
      socket.data.name = displayName(auth.user);
      socket.data.memberOk = new Map(); // groupId -> checkedAt
      socket.data.typingAt = new Map(); // groupId -> last forwarded
      next();
    } catch (err) {
      console.error('[realtime] auth failed:', err.message);
      next(new Error('unavailable'));
    }
  });

  /** Puts the socket in exactly the group rooms the user belongs to right now. */
  async function syncRooms(socket) {
    const want = new Set((await memberGroupIds(socket.data.userId)).map(groupRoom));
    for (const room of socket.rooms) {
      if (room.startsWith('group:') && !want.has(room)) socket.leave(room);
    }
    const joined = [...want].filter((r) => !socket.rooms.has(r));
    if (joined.length) socket.join(joined);
    socket.data.memberOk.clear();
    return { joined, rooms: [...want] };
  }

  const groupRoomsOf = (socket) => [...socket.rooms].filter((r) => r.startsWith('group:'));
  const localSocketsOf = (userId) => [...io.of('/').sockets.values()].filter((s) => s.data.userId === String(userId));

  io.refreshLocal = async (userId) => {
    await Promise.all(localSocketsOf(userId).map((s) => syncRooms(s).catch(() => {})));
  };
  // Another instance (or the REST function) asked every server to re-check one user's rooms.
  io.on(REFRESH_EVENT, (userId) => { io.refreshLocal(userId); });

  io.on('connection', async (socket) => {
    const { userId } = socket.data;

    // Listeners first, so nothing the client sends during setup is lost. The client waits for 'ready' anyway.
    socket.on('typing', async (data) => {
      const groupId = data?.groupId;
      if (!isObjectId(groupId)) return;
      const room = groupRoom(groupId);
      if (!socket.rooms.has(room)) return;
      const now = Date.now();
      if (now - (socket.data.typingAt.get(groupId) || 0) < TYPING_GAP_MS) return;
      socket.data.typingAt.set(groupId, now);
      // Re-check membership at most every 20 s, so someone removed a moment ago stops reaching the room.
      if (now - (socket.data.memberOk.get(groupId) || 0) > MEMBER_CACHE_MS) {
        if (!(await isMember(groupId, userId))) {
          socket.leave(room);
          return;
        }
        socket.data.memberOk.set(groupId, now);
      }
      socket.to(room).emit('typing', { groupId, userId, name: socket.data.name, stopped: data?.stopped === true });
    });

    socket.on('presence', async (_data, ack) => {
      try { await presenceTouch([socket.id]); } catch { /* next touch will catch up */ }
      if (typeof ack === 'function') ack({ at: new Date().toISOString() });
    });

    let lastRefresh = 0;
    socket.on('rooms:refresh', async (_data, ack) => {
      const now = Date.now();
      if (now - lastRefresh < REFRESH_GAP_MS) return typeof ack === 'function' && ack({ ok: false });
      lastRefresh = now;
      try {
        const { rooms: list } = await syncRooms(socket);
        if (typeof ack === 'function') ack({ ok: true, rooms: list.map((r) => r.slice(6)) });
      } catch {
        if (typeof ack === 'function') ack({ ok: false });
      }
    });

    socket.on('disconnecting', async () => {
      const rooms = groupRoomsOf(socket);
      try {
        await presenceDown(socket.id);
        if (rooms.length && (await liveSocketCount(userId)) === 0) {
          io.to(rooms).emit('presence', { userId, online: false });
        }
      } catch { /* the TTL index cleans up */ }
    });

    socket.join(userRoom(userId));
    let rooms = [];
    try {
      const firstSocket = (await liveSocketCount(userId, { except: socket.id })) === 0;
      await presenceUp(socket.id, userId);
      ({ rooms } = await syncRooms(socket));
      if (firstSocket && rooms.length) socket.to(rooms).emit('presence', { userId, online: true });
    } catch (err) {
      console.error('[realtime] connect setup failed:', err.message);
    }
    if (!socket.connected) {
      presenceDown(socket.id).catch(() => {}); // it left while we were setting up
      return;
    }
    socket.emit('ready', { userId, at: new Date().toISOString(), rooms: rooms.map((r) => r.slice(6)) });
  });

  // Keep presence fresh and drop sockets whose session was signed out or whose password changed.
  let lastRevalidate = Date.now();
  const timer = setInterval(async () => {
    const sockets = [...io.of('/').sockets.values()];
    if (!sockets.length || mongoose.connection.readyState !== 1) return;
    try {
      await presenceTouch(sockets.map((s) => s.id));
      if (Date.now() - lastRevalidate < REVALIDATE_EVERY_MS) return;
      lastRevalidate = Date.now();
      await revalidate(sockets);
    } catch (err) {
      console.error('[realtime] heartbeat failed:', err.message);
    }
  }, TOUCH_EVERY_MS);
  timer.unref?.();
  io.revalidate = () => revalidate([...io.of('/').sockets.values()]);

  async function revalidate(sockets) {
    const sids = [...new Set(sockets.map((s) => s.data.sid))];
    const userIds = [...new Set(sockets.map((s) => s.data.userId))];
    const [live, users] = await Promise.all([
      Session.find({ sid: { $in: sids }, revokedAt: null }).select('sid').lean(),
      User.find({ _id: { $in: userIds } }).select('tokenVersion').lean(),
    ]);
    const liveSids = new Set(live.map((s) => s.sid));
    const versions = new Map(users.map((u) => [String(u._id), u.tokenVersion]));
    for (const s of sockets) {
      if (!liveSids.has(s.data.sid) || versions.get(s.data.userId) !== s.data.tokenVersion) s.disconnect(true);
    }
  }

  const close = io.close.bind(io);
  io.close = (fn) => {
    clearInterval(timer);
    return close(fn);
  };

  if (httpServer) io.attach(httpServer);
  return io;
}
