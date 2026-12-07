/**
 * Chat state for every open group, shared across remounts (switching groups and back shows the last
 * copy at once). REST is the source of truth; realtime events (lib/realtime.js) patch the same state.
 *
 * Sends are optimistic: a message shows straight away as "sending" with a clientId and goes through the
 * realtime outbox (localStorage), which resends it after a reconnect (same clientId, so the server
 * de-dupes). Photos and files live in memory only.
 */
import { useSyncExternalStore } from 'react';
import { api, ApiError } from './api.js';
import * as rt from './realtime.js';

const PAGE = 40;
const groups = new Map();
const listeners = new Map(); // groupId -> Set
let me = null; // { id, username, name, avatar }

const blank = () => ({
  status: 'idle',
  error: '',
  detail: null,
  members: [],
  messages: [],
  hasMoreBefore: false,
  hasMoreAfter: false,
  loadingOlder: false,
  loadingNewer: false,
  firstUnreadId: null,
  readers: {},
  typing: {},
  online: {},
  newSinceScroll: 0,
  slowUntil: 0,
  jumpTarget: null,
  version: 0,
});

function get(gid) {
  // One stable object per group, so useSyncExternalStore sees the same snapshot until something changes.
  if (!groups.has(gid)) groups.set(gid, blank());
  return groups.get(gid);
}

function set(gid, patch) {
  const prev = get(gid);
  const next = { ...prev, ...(typeof patch === 'function' ? patch(prev) : patch) };
  next.version = prev.version + 1;
  groups.set(gid, next);
  listeners.get(gid)?.forEach((fn) => fn());
}

function subscribe(gid, fn) {
  if (!listeners.has(gid)) listeners.set(gid, new Set());
  listeners.get(gid).add(fn);
  return () => listeners.get(gid)?.delete(fn);
}

export function useChat(groupId) {
  return useSyncExternalStore(
    (fn) => subscribe(groupId, fn),
    () => get(groupId)
  );
}

export const chatState = (gid) => get(gid);

/** The signed-in student, as a PersonCard-like object (used for optimistic messages). */
export function setChatUser(user) {
  if (!user) { me = null; return; }
  const name = user.displayName || [user.firstName, user.lastName].filter(Boolean).join(' ') || user.username;
  me = { id: user.id, username: user.username, name, avatar: user.avatar ? { ...user.avatar, initials: user.avatar.initials || initialsOf(name) } : { color: 'blue', initials: initialsOf(name) } };
}
const initialsOf = (name = '') => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
export const chatUser = () => me;

// ---- ordering --------------------------------------------------------------------------------------
const time = (m) => new Date(m.createdAt).getTime() || 0;
const keyOf = (m) => m.id || `c:${m.clientId}`;
function sortMessages(list) {
  return [...list].sort((a, b) => time(a) - time(b) || String(a.id || '~').localeCompare(String(b.id || '~')));
}
/** Merge server messages into a list: replace by id, or by clientId for our own pending copies. */
function merge(list, incoming) {
  const byId = new Map();
  const byClient = new Map();
  list.forEach((m, i) => {
    if (m.id) byId.set(m.id, i);
    if (m.clientId) byClient.set(m.clientId, i);
  });
  const out = [...list];
  const add = [];
  for (const m of incoming) {
    const i = byId.get(m.id) ?? (m.clientId ? byClient.get(m.clientId) : undefined);
    if (i !== undefined) out[i] = m;
    else add.push(m);
  }
  return sortMessages([...out, ...add]);
}
export const lastServerId = (list) => [...list].reverse().find((m) => m.id)?.id || null;
const firstServerId = (list) => list.find((m) => m.id)?.id || null;
/** Mongo ids grow with time, so comparing hex strings of equal length orders them. */
export const idGte = (a, b) => !!a && !!b && (a.length === b.length ? a >= b : a.localeCompare(b) >= 0);

// ---- loading ---------------------------------------------------------------------------------------
const inflight = new Map();

export async function openGroup(gid, { force = false } = {}) {
  const s = get(gid);
  if (inflight.has(gid)) return inflight.get(gid);
  if (s.status === 'ready' && !force) {
    // Shown at once from memory; refresh quietly.
    refreshLatest(gid);
    loadDetail(gid);
    return undefined;
  }
  set(gid, { status: s.messages.length ? 'refreshing' : 'loading', error: '' });
  ensureRealtime();
  const p = (async () => {
    try {
      // Messages decide success; the header detail retries on its own if only it fails.
      const detailP = loadDetail(gid).catch((err) => { if (err.status !== 404 && err.status !== 403) refreshDetail(gid); });
      loadMembers(gid);
      const msgs = await api(`/groups/${gid}/messages?limit=${PAGE}`);
      await detailP;
      set(gid, (prev) => ({
        status: 'ready',
        messages: withOutbox(gid, merge(prev.messages.filter((m) => !m.id), msgs.messages || [])),
        hasMoreBefore: !!msgs.hasMore,
        hasMoreAfter: false,
        firstUnreadId: prev.firstUnreadId ?? msgs.firstUnreadId ?? null,
        readers: msgs.readers || {},
      }));
    } catch (err) {
      set(gid, { status: get(gid).messages.length ? 'ready' : 'error', error: err.message, errorStatus: err.status || 0 });
    } finally {
      inflight.delete(gid);
    }
  })();
  inflight.set(gid, p);
  return p;
}

/** Detail refresh after a realtime event; retries a couple of times if the API is briefly unavailable. */
function refreshDetail(gid, tries = 3) {
  loadDetail(gid).catch(() => { if (tries > 1) setTimeout(() => refreshDetail(gid, tries - 1), 2500); });
}

export async function loadDetail(gid) {
  try {
    const d = await api(`/groups/${gid}`);
    set(gid, { detail: d.group, detailError: '', detailStatus: 0 });
    return d.group;
  } catch (err) {
    set(gid, { detailError: err.message, detailStatus: err.status || 0 });
    throw err;
  }
}

export async function loadMembers(gid) {
  try {
    const d = await api(`/groups/${gid}/members`);
    const online = {};
    (d.members || []).forEach((m) => { if (m.online) online[m.id] = true; });
    set(gid, { members: d.members || [], online });
  } catch { /* mentions and names fall back to what messages carry */ }
}

async function refreshLatest(gid) {
  const s = get(gid);
  if (s.hasMoreAfter) return;
  try {
    const d = await api(`/groups/${gid}/messages?limit=${PAGE}`);
    set(gid, (prev) => ({ messages: merge(prev.messages, d.messages || []), readers: { ...prev.readers, ...(d.readers || {}) } }));
  } catch { /* keep what we have */ }
}

export async function loadOlder(gid) {
  const s = get(gid);
  const before = firstServerId(s.messages);
  if (!s.hasMoreBefore || s.loadingOlder || !before) return;
  set(gid, { loadingOlder: true });
  try {
    const d = await api(`/groups/${gid}/messages?before=${before}&limit=${PAGE}`);
    set(gid, (prev) => ({ messages: merge(prev.messages, d.messages || []), hasMoreBefore: !!d.hasMore && (d.messages || []).length > 0, loadingOlder: false }));
  } catch {
    set(gid, { loadingOlder: false });
  }
}

export async function loadNewer(gid) {
  const s = get(gid);
  const after = lastServerId(s.messages);
  if (!s.hasMoreAfter || s.loadingNewer || !after) return;
  set(gid, { loadingNewer: true });
  try {
    const d = await api(`/groups/${gid}/messages?after=${after}&limit=${PAGE}`);
    set(gid, (prev) => {
      const more = !!(d.hasMoreNewer ?? d.hasMore) && (d.messages || []).length > 0;
      return { messages: withOutbox(gid, merge(prev.messages, d.messages || []), !more), hasMoreAfter: more, loadingNewer: false };
    });
  } catch {
    set(gid, { loadingNewer: false });
  }
}

/** Makes sure a message is loaded (fetching the page around it if needed) and asks the list to scroll there. */
export async function jumpTo(gid, messageId) {
  const s = get(gid);
  if (!s.messages.some((m) => m.id === messageId)) {
    const d = await api(`/groups/${gid}/messages?around=${messageId}&limit=${PAGE}`);
    const list = d.messages || [];
    if (!list.some((m) => m.id === messageId)) throw new ApiError(404, { error: 'That message isn’t available anymore.' });
    // Only the page around the target is loaded now; both directions can load more.
    set(gid, { messages: sortMessages(list), hasMoreBefore: !!d.hasMore, hasMoreAfter: !!d.hasMoreNewer, readers: { ...s.readers, ...(d.readers || {}) } });
  }
  set(gid, { jumpTarget: { id: messageId, at: Date.now() } });
}

export async function jumpToLatest(gid) {
  const s = get(gid);
  if (s.hasMoreAfter) {
    const d = await api(`/groups/${gid}/messages?limit=${PAGE}`);
    set(gid, { messages: withOutbox(gid, sortMessages(d.messages || [])), hasMoreBefore: !!d.hasMore, hasMoreAfter: false });
  }
  set(gid, { jumpTarget: { id: 'latest', at: Date.now() }, newSinceScroll: 0 });
}

export const clearJump = (gid) => set(gid, { jumpTarget: null });
export const clearNewCount = (gid) => { if (get(gid).newSinceScroll) set(gid, { newSinceScroll: 0 }); };
export const clearUnreadMarker = (gid) => set(gid, { firstUnreadId: null });

// ---- outbox (lib/realtime.js keeps it in localStorage and resends on reconnect) ---------------------
/** Messages still in the realtime outbox for this group, shown as pending/failed copies. */
function withOutbox(gid, list, atLatest = true) {
  if (!atLatest || !me) return list;
  const pending = rt.outbox.list(gid).filter((o) => !list.some((m) => m.clientId === o.clientId));
  if (!pending.length) return list;
  return sortMessages([...list, ...pending.map((o) => optimistic(gid, o.clientId, o.body || {}, {
    reply: o.body?.replyTo ? replyPreview(list.find((m) => m.id === o.body.replyTo)) : null,
    createdAt: new Date(o.createdAt).toISOString(),
    status: o.status === 'failed' ? 'failed' : 'queued',
    error: o.error || '',
  }))]);
}

function optimistic(gid, clientId, body, { reply = null, createdAt = new Date().toISOString(), status = 'sending', error = '', attachments = [] } = {}) {
  return {
    id: null,
    clientId,
    groupId: gid,
    type: body.type || 'text',
    sender: me,
    text: body.text || '',
    attachments,
    link: body.link || null,
    spot: body.spotPreview || null,
    location: body.location || null,
    replyTo: reply,
    mentions: body.mentions || [],
    mentionsEveryone: /(^|[^\w@])@everyone\b/i.test(body.text || ''),
    reactions: [],
    pinned: false,
    edited: false,
    deleted: false,
    blocked: false,
    createdAt,
    status,
    error,
  };
}

const newClientId = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);

const replyPreview = (m) => m && {
  id: m.id,
  senderName: m.sender?.name || m.sender?.username || '',
  preview: (m.text || summaryOf(m)).slice(0, 120),
  type: m.type,
  deleted: !!m.deleted,
};

/** A short line for messages without text (quotes, search results, fallbacks). */
export function summaryOf(m) {
  if (!m) return '';
  if (m.deleted) return 'Deleted message';
  if (m.blocked) return 'Message from a blocked user';
  switch (m.type) {
    case 'photo': return m.attachments?.length > 1 ? `${m.attachments.length} photos` : 'Photo';
    case 'file': return m.attachments?.[0]?.name || 'File';
    case 'link': return m.link?.title || m.link?.url || 'Link';
    case 'spot': return m.spot?.name ? `Spot: ${m.spot.name}` : 'Shared a spot';
    case 'location': return m.location?.label ? `Location: ${m.location.label}` : 'Shared a location';
    case 'live_location': return m.live?.active ? 'Sharing live location' : 'Live location ended';
    case 'session': return m.session ? `Study session at ${m.session.spot?.name || 'a spot'}` : 'Study session';
    case 'poll': return m.poll ? `Poll: ${m.poll.question}` : 'Poll';
    default: return m.text || '';
  }
}

export class SlowModeError extends Error {
  constructor(retryAfter, message) {
    super(message || `Slow mode is on. You can send again in ${retryAfter} s.`);
    this.retryAfter = retryAfter;
  }
}

function patchMessage(gid, match, patch) {
  set(gid, (prev) => ({ messages: prev.messages.map((m) => (match(m) ? { ...m, ...(typeof patch === 'function' ? patch(m) : patch) } : m)) }));
}
const pendingCopy = (clientId) => (m) => m.clientId === clientId && !m.id;
const stripLocal = ({ spotPreview, link, ...rest }) => rest; // display-only; the server fetches link previews itself

function slowFrom(gid, err) {
  const retryAfter = Math.max(1, Math.ceil(Number(err.body?.retryAfter) || get(gid).detail?.slowModeSec || 10));
  set(gid, { slowUntil: Date.now() + retryAfter * 1000 });
  return retryAfter;
}

/**
 * Sends a message. body = { type, text, replyTo (id), mentions, spotId, location, link (display only) }.
 * Resolves with the saved MessageView. Throws SlowModeError on 429 (the optimistic copy is removed so the
 * composer can put the text back). Offline: the copy stays as "waiting" and goes out on reconnect.
 */
export async function sendMessage(gid, body, { reply = null } = {}) {
  const clientId = newClientId();
  const copy = optimistic(gid, clientId, body, { reply: replyPreview(reply) });
  set(gid, (prev) => ({ messages: prev.hasMoreAfter ? prev.messages : sortMessages([...prev.messages, copy]) }));
  if (get(gid).hasMoreAfter) jumpToLatest(gid).catch(() => {});
  noteSent(gid); // start the slow-mode countdown now, so a second send can't race the first
  try {
    const msg = await rt.sendMessage(gid, { ...stripLocal(body), clientId });
    if (msg) set(gid, (prev) => ({ messages: merge(prev.messages, [msg]) }));
    return msg;
  } catch (err) {
    if (err.status === 429) {
      // Slow mode or the rate limit (e.g. sent from another device a moment ago). The outbox keeps it; send
      // it again once the wait is over instead of dropping what was typed.
      const wait = slowFrom(gid, err);
      patchMessage(gid, pendingCopy(clientId), { status: 'queued', error: `Slow mode: sends in ${wait} s` });
      setTimeout(() => { patchMessage(gid, pendingCopy(clientId), { status: 'sending', error: '' }); rt.outbox.retry(clientId); }, wait * 1000 + 300);
      throw new SlowModeError(wait, err.message);
    }
    patchMessage(gid, pendingCopy(clientId), err.queued
      ? { status: 'queued', error: '' }
      : { status: 'failed', error: err.message });
    throw err;
  }
}

function noteSent(gid) {
  const sec = get(gid).detail?.slowModeSec || 0;
  const role = get(gid).detail?.role || get(gid).detail?.myMember?.role;
  if (sec && role !== 'admin' && role !== 'owner') set(gid, { slowUntil: Date.now() + sec * 1000 });
}

/** Retry a failed or waiting message (text, or photos/files kept in memory). */
export function retryMessage(gid, message) {
  if (message._upload) return deliverUpload(gid, message._upload).catch(() => {});
  patchMessage(gid, pendingCopy(message.clientId), { status: 'sending', error: '' });
  return rt.outbox.retry(message.clientId);
}

/** Throw away a message that never sent. */
export function discardMessage(gid, message) {
  if (!message._upload) rt.outbox.discard(message.clientId);
  message.attachments?.forEach((a) => a._local && a.url && URL.revokeObjectURL(a.url));
  set(gid, (prev) => ({ messages: prev.messages.filter((m) => !pendingCopy(message.clientId)(m)) }));
}

// ---- photos and files ------------------------------------------------------------------------------
/**
 * files: [{ blob, name, kind: 'photo'|'file', width, height, previewUrl }] (already compressed).
 * Uploads each, then sends one message. Kept in memory for Retry.
 */
export function sendAttachments(gid, files, { text = '', reply = null, mentions = [], mentionsEveryone = false } = {}) {
  const clientId = newClientId();
  const kind = files[0]?.kind === 'file' ? 'file' : 'photo';
  const attachments = files.map((f) => ({ kind: f.kind, url: f.previewUrl || null, name: f.name, size: f.blob.size, contentType: f.blob.type, width: f.width, height: f.height, _local: true }));
  const upload = { gid, clientId, kind, files, done: [], text, reply: replyPreview(reply), replyId: reply?.id || null, mentions, mentionsEveryone };
  const msg = optimistic(gid, clientId, { type: kind, text, mentions }, { reply: upload.reply, attachments });
  msg._upload = upload;
  set(gid, (prev) => ({ messages: prev.hasMoreAfter ? prev.messages : sortMessages([...prev.messages, msg]) }));
  noteSent(gid);
  return deliverUpload(gid, upload);
}

async function deliverUpload(gid, upload) {
  patchMessage(gid, (m) => m.clientId === upload.clientId && !m.id, { status: 'sending', error: '' });
  try {
    for (let i = upload.done.length; i < upload.files.length; i += 1) {
      const d = await uploadFile(gid, upload.files[i]);
      upload.done.push(d.attachment);
    }
    const d = await api(`/groups/${gid}/messages`, {
      method: 'POST',
      body: { clientId: upload.clientId, type: upload.kind, text: upload.text, attachments: upload.done, replyTo: upload.replyId, mentions: upload.mentions, mentionsEveryone: upload.mentionsEveryone },
    });
    set(gid, (prev) => ({ messages: merge(prev.messages, [d.message]) }));
    upload.files.forEach((f) => f.previewUrl && setTimeout(() => URL.revokeObjectURL(f.previewUrl), 30_000));
    return d.message;
  } catch (err) {
    if (err.status === 429 && !upload.done.length) {
      const retryAfter = Math.max(1, Math.ceil(Number(err.body?.retryAfter) || 10));
      set(gid, { slowUntil: Date.now() + retryAfter * 1000 });
    }
    const error = err.status === 0 ? 'Not sent. Check your connection.' : err.message;
    patchMessage(gid, (m) => m.clientId === upload.clientId && !m.id, { status: 'failed', error });
    throw err;
  }
}

/** Raw-body upload: the bytes with their Content-Type, the file name in the query string. */
export async function uploadFile(gid, file) {
  const name = encodeURIComponent(file.name || (file.kind === 'photo' ? 'photo.jpg' : 'file'));
  const dims = file.width ? `&width=${file.width}&height=${file.height}` : '';
  let res;
  try {
    res = await fetch(`/api/groups/${gid}/uploads?kind=${file.kind}&name=${name}${dims}`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': file.blob.type || 'application/octet-stream', 'X-File-Name': name },
      body: file.blob,
    });
  } catch {
    throw new ApiError(0, { error: 'Can’t reach CalSpots right now. Check your connection and try again.' });
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data || { error: res.status === 413 ? 'That file is too big.' : 'Upload failed. Try again.' });
  return data;
}

// ---- actions on messages ---------------------------------------------------------------------------
export async function editMessage(gid, mid, text) {
  const before = get(gid).messages.find((m) => m.id === mid);
  patchMessage(gid, (m) => m.id === mid, { text, edited: true });
  try {
    const d = await api(`/groups/${gid}/messages/${mid}`, { method: 'PATCH', body: { text } });
    if (d?.message) set(gid, (prev) => ({ messages: merge(prev.messages, [d.message]) }));
  } catch (err) {
    if (before) patchMessage(gid, (m) => m.id === mid, { text: before.text, edited: before.edited });
    throw err;
  }
}

export async function deleteMessage(gid, mid) {
  const before = get(gid).messages.find((m) => m.id === mid);
  patchMessage(gid, (m) => m.id === mid, { deleted: true, text: '', attachments: [], link: null });
  try {
    const d = await api(`/groups/${gid}/messages/${mid}`, { method: 'DELETE' });
    if (d?.message) set(gid, (prev) => ({ messages: merge(prev.messages, [d.message]) }));
    set(gid, (prev) => (prev.detail ? { detail: { ...prev.detail, pinnedMessages: (prev.detail.pinnedMessages || []).filter((p) => p.id !== mid) } } : {}));
  } catch (err) {
    if (before) patchMessage(gid, (m) => m.id === mid, before);
    throw err;
  }
}

export async function toggleReaction(gid, mid, emoji) {
  const flip = (m) => {
    const list = [...(m.reactions || [])];
    const i = list.findIndex((r) => r.emoji === emoji);
    if (i === -1) list.push({ emoji, count: 1, mine: true });
    else {
      const r = list[i];
      const count = r.count + (r.mine ? -1 : 1);
      if (count <= 0) list.splice(i, 1);
      else list[i] = { ...r, count, mine: !r.mine };
    }
    return { reactions: list };
  };
  patchMessage(gid, (m) => m.id === mid, flip);
  try {
    const d = await api(`/groups/${gid}/messages/${mid}/reactions`, { method: 'POST', body: { emoji } });
    if (d?.message) set(gid, (prev) => ({ messages: merge(prev.messages, [d.message]) }));
    else if (d?.reactions) patchMessage(gid, (m) => m.id === mid, { reactions: d.reactions });
  } catch (err) {
    patchMessage(gid, (m) => m.id === mid, flip);
    throw err;
  }
}

export async function setPinned(gid, message, pinned) {
  await api(`/groups/${gid}/messages/${message.id}/pin`, { method: pinned ? 'POST' : 'DELETE' });
  patchMessage(gid, (m) => m.id === message.id, { pinned });
  set(gid, (prev) => {
    if (!prev.detail) return {};
    const rest = (prev.detail.pinnedMessages || []).filter((p) => p.id !== message.id);
    return { detail: { ...prev.detail, pinnedMessages: pinned ? [{ ...message, pinned: true }, ...rest].slice(0, 5) : rest } };
  });
}

export const reactionsOf = (gid, mid) => api(`/groups/${gid}/messages/${mid}/reactions`);
export const seenBy = (gid, mid) => api(`/groups/${gid}/messages/${mid}/seen`);
export const forwardMessage = (gid, mid, toGroupIds) => api(`/groups/${gid}/messages/${mid}/forward`, { method: 'POST', body: { toGroupIds } });
export const reportMessage = (gid, mid, reason) => api(`/groups/${gid}/messages/${mid}/report`, { method: 'POST', body: { reason } });
export const linkPreview = (url, opts) => api(`/links/preview?url=${encodeURIComponent(url)}`, opts);
export function searchMessages(gid, { q = '', from = '', type = '', cursor = '' } = {}, opts) {
  const p = new URLSearchParams();
  if (q) p.set('q', q);
  if (from) p.set('from', from);
  if (type) p.set('type', type);
  if (cursor) p.set('cursor', cursor);
  return api(`/groups/${gid}/search?${p}`, opts);
}

/** Lets a registered card patch its message after an RSVP, vote, etc. */
export function updateMessage(gid, mid, patch) {
  patchMessage(gid, (m) => m.id === mid, patch);
}

// ---- read receipts ---------------------------------------------------------------------------------
const lastReadSent = new Map();
export async function markRead(gid, messageId) {
  if (!messageId || (lastReadSent.has(gid) && idGte(lastReadSent.get(gid), messageId))) return;
  lastReadSent.set(gid, messageId);
  if (me) set(gid, (prev) => ({ readers: { ...prev.readers, [me.id]: messageId } }));
  try {
    await api(`/groups/${gid}/read`, { method: 'POST', body: { messageId } });
  } catch {
    lastReadSent.delete(gid);
  }
}

// ---- typing ----------------------------------------------------------------------------------------
export const emitTyping = (gid) => rt.sendTyping(gid);
export const emitTypingStopped = (gid) => rt.sendTyping(gid, { stopped: true });

// ---- realtime --------------------------------------------------------------------------------------
let wired = false;
const payloadMessage = (p) => p?.message || (p?.id && p?.groupId ? p : null);

/**
 * Room events are viewer-neutral (reaction.mine, poll option.mine, session.myRsvp come as false/null), so
 * keep what we already knew about the viewer from the REST copy.
 */
function keepViewerFields(prev, m) {
  if (!prev) return m;
  const out = { ...m };
  const mineBefore = new Set((prev.reactions || []).filter((r) => r.mine).map((r) => r.emoji));
  out.reactions = (m.reactions || []).map((r) => (r.mine || !mineBefore.has(r.emoji) ? r : { ...r, mine: true }));
  if (m.poll && prev.poll) {
    const was = new Map((prev.poll.options || []).map((o) => [o.id, o.mine]));
    out.poll = { ...m.poll, options: (m.poll.options || []).map((o) => (o.mine ? o : { ...o, mine: !!was.get(o.id) })) };
  }
  if (m.session && prev.session && !m.session.myRsvp && prev.session.myRsvp) out.session = { ...m.session, myRsvp: prev.session.myRsvp };
  return out;
}

function onMessage(p, isNew) {
  const raw = payloadMessage(p);
  if (!raw) return;
  const gid0 = raw.groupId || p.groupId;
  const m = keepViewerFields(groups.get(gid0)?.messages.find((x) => x.id === raw.id), raw);
  const gid = m.groupId || p.groupId;
  if (!groups.has(gid)) return;
  const s = get(gid);
  const known = s.messages.some((x) => x.id === m.id || (m.clientId && x.clientId === m.clientId && m.sender?.id === me?.id));
  if (!known && (!isNew || s.hasMoreAfter)) {
    if (isNew) set(gid, { newSinceScroll: s.newSinceScroll + 1 });
    return;
  }
  const mine = m.sender?.id && m.sender.id === me?.id;
  set(gid, (prev) => {
    const next = { messages: merge(prev.messages, [m]) };
    if (isNew && !known && !mine) next.newSinceScroll = prev.newSinceScroll + 1;
    // Whoever sent it has read up to it; and they're no longer typing.
    if (isNew && m.sender?.id) {
      next.readers = { ...prev.readers, [m.sender.id]: m.id };
      if (prev.typing[m.sender.id]) { const t = { ...prev.typing }; delete t[m.sender.id]; next.typing = t; }
    }
    // Keep the pinned bar in step.
    if (prev.detail && !isNew) {
      const pins = (prev.detail.pinnedMessages || []).filter((x) => x.id !== m.id);
      next.detail = { ...prev.detail, pinnedMessages: m.pinned && !m.deleted ? [m, ...pins].slice(0, 5) : pins };
    }
    return next;
  });
}

function ensureRealtime() {
  if (wired) return;
  wired = true;
  rt.subscribe('message:new', (p) => onMessage(p, true));
  rt.subscribe('message:update', (p) => onMessage(p, false));
  rt.subscribe('typing', (p) => {
    const gid = p?.groupId;
    const uid = p?.userId || p?.user?.id;
    if (!gid || !uid || uid === me?.id || !groups.has(gid)) return;
    if (p.stopped) {
      if (get(gid).typing[uid]) set(gid, (prev) => { const n = { ...prev.typing }; delete n[uid]; return { typing: n }; });
      return;
    }
    const name = p.name || p.user?.name || get(gid).members.find((m) => m.id === uid)?.name || 'Someone';
    set(gid, (prev) => ({ typing: { ...prev.typing, [uid]: { name, until: Date.now() + 5000 } } }));
    setTimeout(() => {
      const t = get(gid).typing[uid];
      if (t && t.until <= Date.now()) set(gid, (prev) => { const n = { ...prev.typing }; delete n[uid]; return { typing: n }; });
    }, 5100);
  });
  rt.subscribe('read', (p) => {
    const gid = p?.groupId;
    if (!gid || !groups.has(gid) || !p.userId || !p.messageId) return;
    set(gid, (prev) => (idGte(prev.readers[p.userId], p.messageId) ? {} : { readers: { ...prev.readers, [p.userId]: p.messageId } }));
  });
  rt.subscribe('presence', (p) => {
    if (!p?.userId) return;
    groups.forEach((s, gid) => {
      if (!s.members.some((m) => m.id === p.userId)) return;
      if (!!s.online[p.userId] === !!p.online) return;
      set(gid, (prev) => {
        const online = { ...prev.online };
        if (p.online) online[p.userId] = true; else delete online[p.userId];
        return { online };
      });
    });
  });
  rt.subscribe('group:update', (p) => {
    const gid = p?.groupId || p?.group?.id || p?.id;
    if (!gid || !groups.has(gid)) return;
    if (p.deleted) { set(gid, { status: 'error', error: 'This group was deleted.', errorStatus: 404 }); return; }
    // Patch what came with the event straight away, then refresh the whole detail.
    const fields = p.fields || p.group || null;
    if (fields && get(gid).detail) set(gid, (prev) => ({ detail: { ...prev.detail, ...fields } }));
    refreshDetail(gid);
  });
  rt.subscribe('member:update', (p) => {
    const gid = p?.groupId;
    if (!gid || !groups.has(gid)) return;
    // Member count, roles (permissions in the menu) and the mention list all change with membership.
    if (p.userId && p.userId === me?.id && (p.action === 'removed' || p.action === 'left' || p.action === 'banned')) {
      set(gid, { status: 'error', error: 'You’re no longer a member of this group.', errorStatus: 403 });
      return;
    }
    loadMembers(gid);
    refreshDetail(gid);
  });
  // The outbox resends after a reconnect and reports back here.
  rt.subscribe('outbox', (p) => {
    const gid = p?.groupId;
    if (!gid || !groups.has(gid)) return;
    if (p.status === 'sent' && p.message) set(gid, (prev) => ({ messages: merge(prev.messages, [p.message]) }));
    else if (p.status === 'failed') patchMessage(gid, pendingCopy(p.clientId), { status: 'failed', error: p.error || 'Not sent.' });
    else if (p.status === 'discarded') set(gid, (prev) => ({ messages: prev.messages.filter((m) => !pendingCopy(p.clientId)(m)) }));
  });
  // Missed too much while away: reload what's open from REST.
  rt.subscribe('resync', () => {
    groups.forEach((s, gid) => { if (s.status === 'ready') { refreshLatest(gid); refreshDetail(gid); } });
  });
}

/** Keeps the realtime connection open while a chat is on screen: { status, connected, polling }. */
export const useRealtime = rt.useRealtime;
