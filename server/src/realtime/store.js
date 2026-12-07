import mongoose from 'mongoose';

const { Schema } = mongoose;
const model = (name, schema, collection) => mongoose.models[name] || mongoose.model(name, schema, collection);

/** How long published events stay available to GET /api/chat/sync. Older gaps mean "reload from REST". */
export const EVENT_RETENTION_HOURS = 72;
/** A user counts as online while one of their sockets has checked in within this window. */
export const ONLINE_WINDOW_MS = 60 * 1000;

/**
 * Every publish() is also written here so a client that was offline (or polling) can catch up with
 * GET /api/chat/sync?since=… . Typing and presence are never written: they're only useful live.
 */
const realtimeEventSchema = new Schema(
  {
    room: { type: String, required: true },
    event: { type: String, required: true },
    payload: { type: Schema.Types.Mixed, default: null },
    at: { type: Date, required: true },
  },
  { versionKey: false, minimize: false }
);
realtimeEventSchema.index({ room: 1, at: 1 });
realtimeEventSchema.index({ at: 1 }, { expireAfterSeconds: EVENT_RETENTION_HOURS * 3600 });
export const RealtimeEvent = model('RealtimeEvent', realtimeEventSchema, 'realtime_events');

/**
 * One document per connected socket, touched every ~25 s by the instance that holds it. Shared by every
 * instance, so presence works across Vercel Function instances. Mongo's TTL monitor removes sockets whose
 * instance died without saying goodbye; reads also filter on `at` because the monitor only runs once a minute.
 */
const presenceSchema = new Schema(
  {
    _id: { type: String }, // socket id
    user: { type: Schema.Types.ObjectId, required: true, index: true },
    at: { type: Date, required: true },
  },
  { versionKey: false }
);
presenceSchema.index({ at: 1 }, { expireAfterSeconds: 120 });
export const Presence = model('RealtimePresence', presenceSchema, 'realtime_presence');

const toId = (id) => (id instanceof mongoose.Types.ObjectId ? id : new mongoose.Types.ObjectId(String(id)));
const fresh = () => new Date(Date.now() - ONLINE_WINDOW_MS);

export async function presenceUp(socketId, userId) {
  await Presence.updateOne({ _id: socketId }, { $set: { user: toId(userId), at: new Date() } }, { upsert: true });
}

export async function presenceTouch(socketIds) {
  if (!socketIds.length) return;
  await Presence.updateMany({ _id: { $in: socketIds } }, { $set: { at: new Date() } });
}

export async function presenceDown(socketId) {
  await Presence.deleteOne({ _id: socketId });
}

/** Number of live sockets the user has across all instances, optionally ignoring one. */
export async function liveSocketCount(userId, { except } = {}) {
  const filter = { user: toId(userId), at: { $gt: fresh() } };
  if (except) filter._id = { $ne: except };
  return Presence.countDocuments(filter);
}

/** Set of user id strings (from `userIds`) with a socket connected in the last 60 s. */
export async function onlineUserIds(userIds) {
  const ids = [...new Set((userIds || []).map(String))].filter((id) => mongoose.isValidObjectId(id));
  if (!ids.length) return new Set();
  const online = await Presence.distinct('user', { user: { $in: ids.map(toId) }, at: { $gt: fresh() } });
  return new Set(online.map(String));
}

export async function logEvents(rooms, event, payload, at) {
  const docs = rooms.map((room) => ({ room, event, payload: payload ?? null, at }));
  const saved = await RealtimeEvent.insertMany(docs, { ordered: false });
  return saved.map((d) => String(d._id));
}

/**
 * Events published to any of `rooms` at or after `since` (inclusive, so a client resending its last timestamp may
 * see that event again; de-dupe on id). Returns { events: [{ id, event, room, payload, at }], truncated }.
 * `truncated` is true when more than `limit` events matched or `since` is older than the retention window:
 * the client should then reload its open views from REST instead of replaying.
 */
export async function eventsSince(rooms, since, { limit = 500 } = {}) {
  const sinceDate = since instanceof Date ? since : new Date(since);
  const list = [...new Set((rooms || []).map(String))];
  if (Number.isNaN(sinceDate.getTime()) || !list.length) return { events: [], truncated: Number.isNaN(sinceDate.getTime()) };
  const tooOld = sinceDate.getTime() < Date.now() - EVENT_RETENTION_HOURS * 3600 * 1000;
  const rows = await RealtimeEvent.find({ room: { $in: list }, at: { $gte: sinceDate } })
    .sort({ at: 1, _id: 1 })
    .limit(limit + 1)
    .lean();
  const truncated = tooOld || rows.length > limit;
  return {
    events: rows.slice(0, limit).map((r) => ({ id: String(r._id), event: r.event, room: r.room, payload: r.payload, at: r.at })),
    truncated,
  };
}
