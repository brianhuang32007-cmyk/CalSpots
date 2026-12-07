/**
 * Realtime entry point. Everything else in the server talks to realtime only through this file, so Socket.IO could
 * be swapped for a hosted service (Ably, Pusher) by rewriting this file and api/socket.js, with no route changes.
 *
 *   publish(room, event, payload)   fan an event out to a room on every instance, and log it for /api/chat/sync
 *   initRealtime(httpServer, opts)  attach the Socket.IO server (dev server, api/socket.js on Vercel)
 *   onlineUsers(userIds)            Set of the given user ids with a socket connected in the last 60 s
 *   refreshMembership(userId)       re-check which group rooms a user's sockets are in (after join/leave/remove/ban)
 *   closeGroupRoom(groupId)         remove every socket from a group's room (group deleted)
 *   eventsSince(rooms, since)       logged events for catch-up (used by GET /api/chat/sync)
 *   onConnection(fn)                run fn(socket) for each authenticated socket (extra listeners)
 *
 * Rooms: `user:<id>` (personal) and `group:<id>`. Events: message:new, message:update, typing, read, presence,
 * group:update, member:update, unread, invite. Clients receive (payload, meta) where meta = { id, at, room }.
 */
import mongoose from 'mongoose';
import { busEmit, busServerEmit, busSocketsLeave } from './bus.js';
import { createSocketServer, REFRESH_EVENT, SOCKET_PATH, userRoom, groupRoom } from './server.js';
import { logEvents, onlineUserIds, eventsSince as storedEventsSince } from './store.js';

export { SOCKET_PATH, userRoom, groupRoom };
export const EVENTS = ['message:new', 'message:update', 'typing', 'read', 'presence', 'group:update', 'member:update', 'unread', 'invite'];

let io = null; // the Socket.IO server in this process, if any (never in the REST function on Vercel)
const connectionHooks = [];

/** Keeps a background promise alive after the response on Vercel (same hook @vercel/functions' waitUntil uses). */
function keepAlive(promise) {
  try {
    globalThis[Symbol.for('@vercel/request-context')]?.get?.()?.waitUntil?.(promise);
  } catch { /* not on Vercel */ }
  return promise;
}

const plain = (payload) => (payload === undefined ? null : JSON.parse(JSON.stringify(payload)));

/**
 * Sends `event` to everyone in `room` (a string or an array of rooms) on every instance and records it for catch-up.
 * Await it in route handlers when you can; it never rejects (a dropped event is caught up by /api/chat/sync).
 * Payloads are JSON-normalized (ObjectIds and Dates become strings) so live and replayed copies match.
 * Resolves to the logged event ids.
 *
 * Side effects kept here so callers can't forget them:
 *   member:update with payload.userId  -> that user's sockets re-check their group rooms
 *   group:update with payload.deleted  -> every socket leaves the group's room (after this event is delivered)
 */
export function publish(room, event, payload) {
  return keepAlive((async () => {
    const rooms = [...new Set([].concat(room).filter(Boolean).map(String))];
    if (!rooms.length || !event) return [];
    const data = plain(payload);
    const at = new Date();
    let ids = [];
    try {
      if (mongoose.connection.readyState === 1) ids = await logEvents(rooms, event, data, at);
    } catch (err) {
      console.error('[realtime] event not logged:', err.message);
    }
    try {
      // One emit per room so each client gets the room (and log id) the event was published to.
      await Promise.all(rooms.map((r, i) => {
        const meta = { id: ids[i] || null, at: at.toISOString(), room: r };
        if (io) return io.to(r).emit(event, data, meta); // local sockets + other instances through the adapter
        return busEmit(r, event, data, meta);
      }));
      if (event === 'member:update' && data?.userId) await refreshMembership(data.userId);
      if (event === 'group:update' && data?.deleted) {
        await Promise.all(rooms.filter((r) => r.startsWith('group:')).map((r) => closeRoom(r)));
      }
    } catch (err) {
      console.error('[realtime] publish failed:', err.message);
    }
    return ids;
  })());
}

/** Re-checks membership for every socket of this user, on every instance. Never rejects. */
export function refreshMembership(userId) {
  if (!userId) return Promise.resolve();
  const id = String(userId);
  return keepAlive((async () => {
    try {
      if (io) {
        if (io.usesBus) io.serverSideEmit(REFRESH_EVENT, id); // other instances
        await io.refreshLocal(id);
      } else {
        await busServerEmit(REFRESH_EVENT, id);
      }
    } catch (err) {
      console.error('[realtime] refresh failed:', err.message);
    }
  })());
}

async function closeRoom(room) {
  if (io) io.in(room).socketsLeave(room);
  else await busSocketsLeave(room, room);
}

/** Removes every socket from a group's room on every instance (group deleted). Never rejects. */
export function closeGroupRoom(groupId) {
  return keepAlive(closeRoom(groupRoom(groupId)).catch((err) => console.error('[realtime] close failed:', err.message)));
}

/** Set of user id strings (out of `userIds`) that have a socket connected in the last 60 s, on any instance. */
export async function onlineUsers(userIds) {
  try {
    return await onlineUserIds(userIds);
  } catch (err) {
    console.error('[realtime] presence lookup failed:', err.message);
    return new Set();
  }
}

/**
 * Logged events for `rooms` since `since` (Date or ISO string), oldest first:
 * { events: [{ id, event, room, payload, at }], truncated }. When truncated, reload from REST instead of replaying.
 */
export const eventsSince = (rooms, since, opts) => storedEventsSince(rooms, since, opts);

/** Extra per-socket listeners, e.g. onConnection((socket) => socket.on('x', …)). socket.data.userId is set. */
export function onConnection(fn) {
  connectionHooks.push(fn);
  if (io) io.on('connection', fn);
}

/**
 * Attaches Socket.IO at /api/socket.io to an http.Server and makes this process's publish() use it.
 * `connect` resolves once the database is reachable (default: wait for the current mongoose connection).
 */
export function initRealtime(httpServer, { connect } = {}) {
  if (io) return io;
  const ready = connect || (() => (mongoose.connection.readyState === 1 ? Promise.resolve() : mongoose.connection.asPromise()));
  io = createSocketServer(httpServer, { ready });
  for (const fn of connectionHooks) io.on('connection', fn);
  io.whenReady().catch((err) => console.error('[realtime] setup failed, will retry on the next connection:', err.message));
  return io;
}

/** Stops the socket server in this process (shutdown, tests). */
export async function closeRealtime() {
  if (!io) return;
  const server = io;
  io = null;
  await new Promise((resolve) => server.close(() => resolve()));
}
