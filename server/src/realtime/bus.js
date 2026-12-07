import mongoose from 'mongoose';

/**
 * Cross-instance fan-out through MongoDB, so no paid pub/sub service is needed.
 *
 * Socket servers (the dev server, api/socket.js on Vercel) attach @socket.io/mongo-adapter to a capped collection.
 * Each one watches the collection with a change stream and delivers inserted broadcasts to its own sockets.
 *
 * Processes without a socket server (the REST function on Vercel, scripts) publish by inserting a document in the
 * same format @socket.io/mongo-emitter uses (uid "emitter"), so every socket server picks it up. That keeps the REST
 * function free of change streams and heartbeat timers.
 *
 * Change streams need a replica set (Atlas always is one). The in-memory database used when MONGODB_URI is unset is
 * a standalone server, so there the adapter is skipped and a single process delivers events locally.
 */
export const BUS_COLLECTION = 'socket_io_events';
const BUS_SIZE_BYTES = 8 * 1024 * 1024; // old documents roll off; only new inserts matter to change streams

// socket.io-adapter / mongo-adapter wire constants
const EMITTER_UID = 'emitter';
const PACKET_EVENT = 2;
const T_BROADCAST = 3;
const T_SOCKETS_JOIN = 4;
const T_SOCKETS_LEAVE = 5;
const T_DISCONNECT_SOCKETS = 6;
const T_SERVER_SIDE_EMIT = 9;

let busReady = null; // Promise<Collection|null>, one per process and connection

const db = () => mongoose.connection.db;

/** True when the connected deployment supports change streams (replica set or sharded cluster). */
async function supportsChangeStreams() {
  try {
    const hello = await db().admin().command({ hello: 1 });
    return Boolean(hello.setName || hello.msg === 'isdbgrid');
  } catch {
    return false;
  }
}

/** Creates the capped collection if it's missing. Safe to call from many instances at once. */
async function ensureCapped() {
  const exists = await db().listCollections({ name: BUS_COLLECTION }, { nameOnly: true }).hasNext();
  if (!exists) {
    try {
      await db().createCollection(BUS_COLLECTION, { capped: true, size: BUS_SIZE_BYTES });
    } catch (err) {
      if (err?.code !== 48) throw err; // 48 NamespaceExists: another instance won the race
    }
  }
  return db().collection(BUS_COLLECTION);
}

/**
 * The bus collection, or null when the database can't do change streams (local in-memory database) or isn't
 * connected. Cached per process; a failure is retried on the next call.
 */
export function busCollection() {
  if (mongoose.connection.readyState !== 1) return Promise.resolve(null);
  if (!busReady) {
    busReady = (async () => ((await supportsChangeStreams()) ? ensureCapped() : null))();
    busReady.catch(() => { busReady = null; });
  }
  return busReady.catch(() => null);
}

/** Forget the cached collection (tests reconnect to a different database). */
export function resetBus() {
  busReady = null;
}

const opts = (rooms) => ({ rooms: [].concat(rooms), except: [], flags: {} });

async function insert(doc) {
  const col = await busCollection();
  if (!col) return false;
  await col.insertOne({ uid: EMITTER_UID, nsp: '/', ...doc });
  return true;
}

/** Broadcast `event` to every socket in `rooms` on every instance. */
export const busEmit = (rooms, event, ...args) =>
  insert({ type: T_BROADCAST, data: { packet: { type: PACKET_EVENT, data: [event, ...args], nsp: '/' }, opts: opts(rooms) } });

/** Make the sockets in `rooms` join / leave `targetRooms` on every instance. */
export const busSocketsJoin = (rooms, targetRooms) =>
  insert({ type: T_SOCKETS_JOIN, data: { opts: opts(rooms), rooms: [].concat(targetRooms) } });
export const busSocketsLeave = (rooms, targetRooms) =>
  insert({ type: T_SOCKETS_LEAVE, data: { opts: opts(rooms), rooms: [].concat(targetRooms) } });
export const busDisconnect = (rooms) =>
  insert({ type: T_DISCONNECT_SOCKETS, data: { opts: opts(rooms), close: true } });

/** Server-to-server message (no client sees it); socket servers listen with io.on(event, fn). */
export const busServerEmit = (event, ...args) => insert({ type: T_SERVER_SIDE_EMIT, data: { packet: [event, ...args] } });
