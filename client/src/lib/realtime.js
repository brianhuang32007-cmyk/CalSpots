import { useEffect, useSyncExternalStore } from 'react';
import { io } from 'socket.io-client';
import { api, ApiError } from './api.js';

/**
 * One realtime connection for the whole app.
 *
 *   useRealtime(enabled = true)  starts the connection while any component with enabled=true is mounted and
 *                                returns { status, connected, polling, userId, lastEventAt }.
 *                                status: 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'polling' | 'signed_out'
 *   subscribe(event, fn)         fn(payload, meta) for server events (message:new, message:update, typing, read,
 *                                presence, group:update, member:update, unread, invite) and local ones:
 *                                'resync' (missed too much: reload open views from REST), 'outbox' (an unsent
 *                                message changed: { clientId, groupId, status, message?, error? }).
 *                                meta = { id, at, room, replay? }. Returns an unsubscribe function.
 *   emit(event, payload)         sends to the server if connected (typing, presence); returns whether it was sent.
 *   sendTyping(groupId)          throttled typing signal; sendTyping(groupId, { stopped: true }) when the draft clears.
 *   sendMessage(groupId, body)   POSTs a message through the outbox (kept in localStorage until the server has it).
 *   outbox                       { list(groupId?), retry(clientId), discard(clientId), flush() }
 *   startRealtime()              same as useRealtime outside React; returns a release function.
 *   stopRealtime()               disconnect and forget state (call on sign-out).
 *
 * The socket is a speed-up, never the source of truth: every action is a REST call. After any reconnect the client
 * asks GET /api/chat/sync?since=<last event time> and replays what it missed (handlers must be idempotent; events
 * are de-duplicated by meta.id). If the socket fails 3 times in a row, the client polls the same endpoint every
 * 4 s until the socket comes back. On Vercel a socket lives at most one function duration (~5 min), so quiet
 * reconnects are normal.
 */

const SOCKET_PATH = '/api/socket'; // matches the Vercel function route exactly (see server/src/realtime/server.js)
const POLL_MS = 4000;
const HIDDEN_POLL_MS = 30000;
const FAILS_BEFORE_POLLING = 3;
const HEARTBEAT_MS = 25000;
const TYPING_GAP_MS = 2500;
const SYNC_OVERLAP_MS = 2000; // ask a little earlier than the last event; duplicates are dropped by id
const OUTBOX_KEY = 'cs_outbox_v1';
const OUTBOX_MAX_AGE_MS = 24 * 60 * 60 * 1000;

let state = { status: 'idle', connected: false, polling: false, userId: null, lastEventAt: null };
const stateListeners = new Set();
const setState = (patch) => {
  state = { ...state, ...patch };
  state.connected = state.status === 'connected';
  state.polling = state.status === 'polling';
  stateListeners.forEach((l) => l());
};

const handlers = new Map(); // event -> Set<fn>
let socket = null;
let users = 0;
let startedAt = 0;
let failures = 0;
let pollTimer = null;
let heartbeat = null;
let manualRetry = null;
let manualDelay = 1000;
let syncing = null;
const typingSent = new Map();

// ---- events -------------------------------------------------------------------------------------------------

const seen = new Set();
function remember(key) {
  seen.add(key);
  if (seen.size > 2000) seen.delete(seen.values().next().value);
}

function deliver(event, payload, meta) {
  const set = handlers.get(event);
  if (!set) return;
  for (const fn of [...set]) {
    try {
      fn(payload, meta);
    } catch (err) {
      console.error(`[realtime] ${event} handler failed`, err);
    }
  }
}

function dispatch(event, payload, meta = {}) {
  const key = meta.id || (meta.at ? `${event}|${meta.room}|${meta.at}` : null);
  if (key) {
    if (seen.has(key)) return;
    remember(key);
  }
  if (meta.at && (!state.lastEventAt || meta.at > state.lastEventAt)) setState({ lastEventAt: meta.at });
  deliver(event, payload, meta);
}

export function subscribe(event, fn) {
  if (!handlers.has(event)) handlers.set(event, new Set());
  handlers.get(event).add(fn);
  return () => handlers.get(event)?.delete(fn);
}

export function emit(event, payload) {
  if (!socket?.connected) return false;
  socket.emit(event, payload);
  return true;
}

export function sendTyping(groupId, { stopped = false } = {}) {
  const now = Date.now();
  if (!stopped && now - (typingSent.get(groupId) || 0) < TYPING_GAP_MS) return false;
  typingSent.set(groupId, stopped ? 0 : now);
  return emit('typing', { groupId, stopped });
}

// ---- catch-up and polling ------------------------------------------------------------------------------------

async function getJson(path) {
  // Not api(): that keeps every GET in its page cache, and each poll has a new URL.
  let res;
  try {
    res = await fetch(`/api${path}`, { credentials: 'include' });
  } catch {
    throw new ApiError(0, { error: 'offline' });
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

/** Replays events missed since the last one seen. Safe to call often; concurrent calls share one request. */
export function catchUp() {
  if (syncing) return syncing;
  const since = state.lastEventAt
    ? new Date(new Date(state.lastEventAt).getTime() - SYNC_OVERLAP_MS)
    : new Date(startedAt - SYNC_OVERLAP_MS);
  syncing = (async () => {
    try {
      const data = await getJson(`/chat/sync?since=${encodeURIComponent(since.toISOString())}`);
      const events = [...(data?.events || [])].sort((a, b) => String(a.at).localeCompare(String(b.at)));
      for (const e of events) {
        const at = typeof e.at === 'string' ? e.at : new Date(e.at).toISOString();
        dispatch(e.event, e.payload, { id: e.id || null, at, room: e.room, replay: true });
      }
      if (!state.lastEventAt && data?.now) setState({ lastEventAt: data.now });
      if (data?.truncated || data?.reset) deliver('resync', {}, {});
      return true;
    } catch (err) {
      if (err.status === 401) signedOut();
      return false;
    } finally {
      syncing = null;
    }
  })();
  return syncing;
}

function startPolling() {
  if (pollTimer) return;
  setState({ status: 'polling' });
  const tick = async () => {
    const ok = await catchUp();
    if (ok) flushOutbox();
    if (state.status !== 'polling') { pollTimer = null; return; }
    pollTimer = setTimeout(tick, document.visibilityState === 'hidden' ? HIDDEN_POLL_MS : POLL_MS);
  };
  pollTimer = setTimeout(tick, 0);
}

function stopPolling() {
  clearTimeout(pollTimer);
  pollTimer = null;
}

// ---- connection ----------------------------------------------------------------------------------------------

function signedOut() {
  stopPolling();
  clearInterval(heartbeat);
  clearTimeout(manualRetry);
  socket?.disconnect();
  setState({ status: 'signed_out' });
}

function onReady(info) {
  failures = 0;
  manualDelay = 1000;
  stopPolling();
  if (!state.lastEventAt && info?.at) {
    // First connection: replay anything published between page load and now, in server time.
    const serverStart = new Date(info.at).getTime() - (Date.now() - startedAt);
    startedAt = serverStart;
  }
  setState({ status: 'connected', userId: info?.userId || state.userId });
  clearInterval(heartbeat);
  heartbeat = setInterval(() => emit('presence'), HEARTBEAT_MS);
  catchUp().then((ok) => {
    if (ok && !state.lastEventAt && info?.at) setState({ lastEventAt: info.at });
    flushOutbox();
  });
}

function scheduleManualRetry() {
  // Socket.IO doesn't retry by itself after the server refuses the handshake (e.g. database briefly down).
  clearTimeout(manualRetry);
  manualRetry = setTimeout(() => socket?.connect(), manualDelay);
  manualDelay = Math.min(manualDelay * 2, 30000);
}

function onConnectError(err) {
  if (err?.message === 'unauthorized') return signedOut();
  failures += 1;
  if (failures >= FAILS_BEFORE_POLLING) startPolling();
  else if (state.status !== 'polling') setState({ status: state.userId ? 'reconnecting' : 'connecting' });
  if (socket && !socket.active) scheduleManualRetry();
}

function onDisconnect(reason) {
  clearInterval(heartbeat);
  if (reason === 'io client disconnect') return;
  setState({ status: 'reconnecting' });
  // 'io server disconnect' = the server dropped us (signed out elsewhere?); try once more, auth decides.
  if (reason === 'io server disconnect') scheduleManualRetry();
}

function wakeUp() {
  if (!socket || state.status === 'signed_out' || state.status === 'idle') return;
  if (!socket.connected) {
    clearTimeout(manualRetry);
    socket.connect();
  }
  if (document.visibilityState === 'visible') catchUp().then((ok) => ok && flushOutbox());
}
const onVisible = () => { if (document.visibilityState === 'visible') wakeUp(); };

function start() {
  if (socket) return;
  startedAt = Date.now();
  failures = 0;
  setState({ status: 'connecting' });
  socket = io({
    path: SOCKET_PATH,
    addTrailingSlash: false,
    transports: ['websocket'], // required on Vercel: no long-polling
    withCredentials: true,
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 30000,
    randomizationFactor: 0.5,
    timeout: 10000,
  });
  socket.on('ready', onReady);
  socket.on('connect_error', onConnectError);
  socket.on('disconnect', onDisconnect);
  socket.onAny((event, payload, meta) => {
    if (event === 'ready') return;
    dispatch(event, payload, meta || {});
  });
  window.addEventListener('online', wakeUp);
  document.addEventListener('visibilitychange', onVisible);
}

export function stopRealtime() {
  stopPolling();
  clearInterval(heartbeat);
  clearTimeout(manualRetry);
  window.removeEventListener('online', wakeUp);
  document.removeEventListener('visibilitychange', onVisible);
  if (socket) {
    socket.offAny();
    socket.removeAllListeners();
    socket.disconnect();
    socket = null;
  }
  seen.clear();
  typingSent.clear();
  setState({ status: 'idle', userId: null, lastEventAt: null });
}

function retain() {
  users += 1;
  // (Re)start when nothing is running, also after stopRealtime() or a sign-out while components stayed mounted.
  if (!socket || state.status === 'signed_out') {
    if (socket) stopRealtime();
    start();
  }
}
function release() {
  users = Math.max(0, users - 1);
  if (!users) stopRealtime();
}

const subscribeState = (l) => { stateListeners.add(l); return () => stateListeners.delete(l); };
const getState = () => state;

/** Starts (or shares) the connection outside React; returns a function that releases it. */
export function startRealtime() {
  retain();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    release();
  };
}

export function useRealtime(enabled = true) {
  useEffect(() => (enabled ? startRealtime() : undefined), [enabled]);
  return useSyncExternalStore(subscribeState, getState, getState);
}

// The server re-checks rooms itself when membership changes; this is a cheap second chance.
subscribe('member:update', (payload) => {
  if (payload?.userId && payload.userId === state.userId) emit('rooms:refresh');
});

// ---- outbox --------------------------------------------------------------------------------------------------

function readOutbox() {
  try {
    const items = JSON.parse(localStorage.getItem(OUTBOX_KEY) || '[]');
    const cutoff = Date.now() - OUTBOX_MAX_AGE_MS;
    return Array.isArray(items) ? items.filter((i) => i?.clientId && i.groupId && i.createdAt > cutoff) : [];
  } catch {
    return [];
  }
}
function writeOutbox(items) {
  try {
    localStorage.setItem(OUTBOX_KEY, JSON.stringify(items));
  } catch { /* storage full or blocked: the message still sends while the tab is open */ }
}
function updateItem(clientId, patch) {
  const items = readOutbox();
  const i = items.findIndex((x) => x.clientId === clientId);
  if (i === -1) return null;
  if (patch === null) items.splice(i, 1);
  else items[i] = { ...items[i], ...patch };
  writeOutbox(items);
  return items[i] || null;
}
const mine = (item) => !item.userId || !state.userId || item.userId === state.userId;

const newClientId = () =>
  (globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);

/** True for errors worth retrying later (offline, server down, rate limited) rather than showing "Failed". */
const retryable = (err) => !(err instanceof ApiError) || err.status === 0 || err.status === 408 || err.status === 429 || err.status >= 500;

async function post(item) {
  const data = await api(`/groups/${item.groupId}/messages`, { method: 'POST', body: item.body });
  updateItem(item.clientId, null);
  deliver('outbox', { clientId: item.clientId, groupId: item.groupId, status: 'sent', message: data?.message }, {});
  return data?.message;
}

/**
 * Sends a chat message (body = { type, text, replyTo, mentions, spotId, location, attachments }; clientId is added
 * if missing). Resolves with the saved MessageView. If the network or server is down, the message stays in the
 * outbox and is resent after reconnecting; the promise rejects with err.queued = true so the UI can show "Sending".
 * Other errors mark it failed (err.queued = false) until outbox.retry() or outbox.discard().
 */
export async function sendMessage(groupId, body) {
  const clientId = body?.clientId || newClientId();
  const item = { clientId, groupId: String(groupId), userId: state.userId, body: { ...body, clientId }, createdAt: Date.now(), status: 'pending' };
  writeOutbox([...readOutbox().filter((x) => x.clientId !== clientId), item]);
  deliver('outbox', { clientId, groupId: item.groupId, status: 'pending' }, {});
  try {
    return await post(item);
  } catch (err) {
    const queued = retryable(err);
    updateItem(clientId, queued ? { status: 'pending' } : { status: 'failed', error: err.message });
    deliver('outbox', { clientId, groupId: item.groupId, status: queued ? 'pending' : 'failed', error: err.message }, {});
    err.queued = queued;
    err.clientId = clientId;
    throw err;
  }
}

let flushing = null;
/** Resends pending messages, oldest first; stops at the first network error. */
export function flushOutbox() {
  if (flushing) return flushing;
  flushing = (async () => {
    for (const item of readOutbox().filter((x) => x.status === 'pending' && mine(x)).sort((a, b) => a.createdAt - b.createdAt)) {
      try {
        await post(item);
      } catch (err) {
        if (retryable(err)) break;
        updateItem(item.clientId, { status: 'failed', error: err.message });
        deliver('outbox', { clientId: item.clientId, groupId: item.groupId, status: 'failed', error: err.message }, {});
      }
    }
  })().finally(() => { flushing = null; });
  return flushing;
}

export const outbox = {
  list: (groupId) => readOutbox().filter((x) => mine(x) && (!groupId || x.groupId === String(groupId))),
  retry(clientId) {
    const item = updateItem(clientId, { status: 'pending', error: undefined });
    if (item) deliver('outbox', { clientId, groupId: item.groupId, status: 'pending' }, {});
    return flushOutbox();
  },
  discard(clientId) {
    const item = readOutbox().find((x) => x.clientId === clientId);
    updateItem(clientId, null);
    if (item) deliver('outbox', { clientId, groupId: item.groupId, status: 'discarded' }, {});
  },
  flush: flushOutbox,
};
