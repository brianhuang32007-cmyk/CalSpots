import { useSyncExternalStore } from 'react';
import { metersBetween } from '../../../lib/liveLocation.js';
import { studyApi } from './studyApi.js';
import { getPosition, rememberFix } from './geo.js';

/**
 * Live location sharing to a group. Lives in this module (not a component) so it keeps going while
 * the student moves around the chat, and so every banner and card sees the same state.
 *
 * Only ever started by the student pressing "Start sharing". Stops when they press Stop, when the
 * time they picked runs out, or when the server says the share has ended. One share at a time.
 *
 * share: null | { messageId, groupId, groupName, expiresAt (ms), sentAt (ms), lastSent: { lat, lng } }
 */
const MIN_GAP_MS = 10000; // send at most every ~10 s…
const MOVE_M = 20; // …or sooner after moving 20 m
const MOVE_GAP_MS = 3000;
const ENDED_STATUSES = [400, 401, 403, 404, 409, 410]; // 401: signed out, so stop too

let state = { share: null, starting: false };
const listeners = new Set();
const emit = (patch) => { state = { ...state, ...patch }; listeners.forEach((l) => l()); };
const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l); };
export const useLiveShare = () => useSyncExternalStore(subscribe, () => state, () => state);
export const getLiveShare = () => state.share;

let watchId = null;
let expiryTimer = 0;
let inFlight = false;
let precise = true;

function clearRunning() {
  if (watchId != null && 'geolocation' in navigator) navigator.geolocation.clearWatch(watchId);
  watchId = null;
  clearTimeout(expiryTimer);
  expiryTimer = 0;
  clearTimeout(trailTimer);
  pendingFix = null;
}

let pendingFix = null; // newest fix that arrived too soon after the last send
let trailTimer = 0;

async function sendFix(fix) {
  const share = state.share;
  if (!share) return;
  if (inFlight) { pendingFix = fix; return; }
  const now = Date.now();
  if (now >= share.expiresAt) { stopLiveShare({ reason: 'expired' }); return; }
  const gap = now - share.sentAt;
  const moved = share.lastSent ? metersBetween(share.lastSent, fix) : Infinity;
  if (moved < 3 && gap < MIN_GAP_MS) return; // standing still: nothing new to say yet
  if (gap < MIN_GAP_MS && !(moved >= MOVE_M && gap >= MOVE_GAP_MS)) {
    // Too soon: keep the newest fix and send it once the gap allows, so the last move isn't lost.
    pendingFix = fix;
    clearTimeout(trailTimer);
    const wait = (moved >= MOVE_M ? MOVE_GAP_MS : MIN_GAP_MS) - gap;
    trailTimer = setTimeout(() => { const f = pendingFix; pendingFix = null; if (f) sendFix(f); }, Math.max(0, wait));
    return;
  }
  pendingFix = null;
  clearTimeout(trailTimer);
  inFlight = true;
  try {
    await studyApi.updateLive(share.messageId, { lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy });
    if (state.share?.messageId === share.messageId) emit({ share: { ...state.share, sentAt: Date.now(), lastSent: { lat: fix.lat, lng: fix.lng } } });
  } catch (err) {
    // Ended on the server (time ran out, stopped on another device, removed from the group): stop here too.
    if (ENDED_STATUSES.includes(err.status) && state.share?.messageId === share.messageId) {
      clearRunning();
      emit({ share: null });
    }
    // Network blips: keep watching; the next fix tries again.
  } finally {
    inFlight = false;
    if (pendingFix && state.share) { const f = pendingFix; pendingFix = null; sendFix(f); }
  }
}

function watch() {
  if (watchId != null || !('geolocation' in navigator)) return;
  watchId = navigator.geolocation.watchPosition(
    (p) => {
      const fix = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy || 0) };
      rememberFix(fix);
      sendFix(fix);
    },
    (err) => {
      // Permission taken away mid-share: stop rather than leave the group looking at a stale dot.
      if (err.code === err.PERMISSION_DENIED) stopLiveShare({ reason: 'denied' });
    },
    { enableHighAccuracy: precise, maximumAge: 5000, timeout: 30000 }
  );
}

function run(share) {
  clearRunning();
  emit({ share, starting: false });
  watch();
  expiryTimer = setTimeout(() => stopLiveShare({ reason: 'expired' }), Math.max(0, share.expiresAt - Date.now()));
}

const expiresOf = (message, fallbackMs) => {
  const t = new Date(message?.live?.expiresAt || 0).getTime();
  return Number.isFinite(t) && t > Date.now() ? t : Date.now() + fallbackMs;
};
const FALLBACK = { '15m': 15 * 60000, '1h': 60 * 60000, until_stopped: 8 * 60 * 60000 };

/**
 * Starts sharing: one GPS reading first (the browser asks for permission here), then the live
 * message is created with it. Resolves with the new MessageView. Stops any other share first.
 */
export async function startLiveShare({ groupId, groupName, duration, precise: wantPrecise = true }) {
  if (state.share) await stopLiveShare({ reason: 'replaced' });
  precise = wantPrecise;
  emit({ starting: true });
  try {
    const fix = await getPosition({ precise });
    const res = await studyApi.startLive(groupId, { duration, lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy });
    const message = res.message || res;
    run({ messageId: message.id, groupId, groupName: groupName || '', expiresAt: expiresOf(message, FALLBACK[duration]), sentAt: Date.now(), lastSent: { lat: fix.lat, lng: fix.lng } });
    return message;
  } catch (err) {
    emit({ starting: false });
    throw err;
  }
}

/** After a reload the page forgets an active share; the sender's card offers to pick it up again. */
export async function resumeLiveShare(message, { groupName = '', precise: wantPrecise = true } = {}) {
  precise = wantPrecise;
  const fix = await getPosition({ precise });
  if (state.share && state.share.messageId !== message.id) await stopLiveShare({ reason: 'replaced' });
  run({ messageId: message.id, groupId: message.groupId, groupName, expiresAt: expiresOf(message, 0), sentAt: 0, lastSent: null });
  await sendFix(fix);
}

/** Stops the watch and tells the server. Safe to call more than once. */
export async function stopLiveShare({ messageId, reason = 'stopped' } = {}) {
  const share = state.share;
  const id = messageId || share?.messageId;
  if (share && (!messageId || share.messageId === messageId)) {
    clearRunning();
    emit({ share: null });
  }
  if (!id) return;
  try {
    await studyApi.stopLive(id);
  } catch (err) {
    // Already ended on the server is fine. Anything else after an explicit Stop is worth reporting.
    if (reason === 'stopped' && !ENDED_STATUSES.includes(err.status)) throw err;
  }
}
