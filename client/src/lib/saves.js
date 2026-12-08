import { createElement as h, useEffect, useSyncExternalStore } from 'react';
import { api } from './api.js';
import { isOn } from './features.js';
import { pushToast } from '../components/Toast.jsx';

/**
 * One copy of "is this saved?" for the whole app (docs/saved-plan.md 3.1), keyed `${type}:${id}`
 * with type spot | post | comment. Every SaveButton reads it through useSaved(), so saving from a card,
 * the details page or a menu updates every other place at once. Changes are optimistic, put back
 * with a toast when the server says no, and sent one at a time per item so quick taps can't cross.
 *
 * Exports: seedSaves, seedOne, useSaved, getSaved, saveItem, unsaveItem, toggleSave, patchSave,
 * ensureStatus, loadDetail, openSaveSheet; onAuthChange / afterAuthChange / registerHost for SavesHost.
 */

const EMPTY = Object.freeze([]);
const PENDING_KEY = 'calspots:pendingSave';
const keyOf = (type, id) => `${type}:${id}`;

/** key -> { saved, note, collectionIds, detail, touched }. Entries are replaced, never mutated. */
const entries = new Map();
const busy = new Map(); // key -> operations still running
const chains = new Map(); // key -> promise of the last operation (one at a time per item)
const listeners = new Set();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l); };

let userId = null;
const host = { navigate: null, openSheet: null };

const norm = (v = {}) => ({
  saved: !!v.saved,
  note: typeof v.note === 'string' ? v.note : '',
  collectionIds: Array.isArray(v.collectionIds) ? v.collectionIds.map(String) : EMPTY,
  detail: !!v.detail,
  touched: !!v.touched,
});
const sameEntry = (a, b) => a && a.saved === b.saved && a.note === b.note && a.detail === b.detail
  && a.collectionIds.length === b.collectionIds.length && a.collectionIds.every((x, i) => x === b.collectionIds[i]);

function put(key, next) {
  const e = norm(next);
  if (sameEntry(entries.get(key), e) && entries.get(key).touched === e.touched) return;
  entries.set(key, e);
  emit();
}

export const getSaved = (type, id) => entries.get(keyOf(type, id)) || null;

/** Fill the store from data a page already has. Never overrides an item the student just changed. */
export function seedOne(type, id, value) {
  if (!id) return;
  const key = keyOf(type, id);
  const cur = entries.get(key);
  if (cur && (cur.touched || busy.get(key))) return;
  if (cur && cur.detail && !value.detail && cur.saved === !!value.saved) return;
  put(key, { ...value, detail: !!value.detail });
}

/** seedSaves('spot', cards.map(c => c.spot)) — reads isSaved (or the old `saved`), note, collectionIds, mySave. */
export function seedSaves(type, items) {
  for (const it of items || []) {
    if (!it || !it.id) continue;
    const flag = it.isSaved ?? it.saved;
    if (typeof flag !== 'boolean') continue;
    const mine = it.mySave;
    seedOne(type, it.id, { saved: flag, note: mine?.note ?? it.note, collectionIds: mine?.collectionIds ?? it.collectionIds, detail: !!(mine || it.collectionIds) });
  }
}

// ---- status: one GET for every button that doesn't know yet
const wanted = new Map(); // type -> Set(id)
let flushTimer = null;
export function ensureStatus(type, id, { force = false } = {}) {
  if (!userId || !id) return;
  const key = keyOf(type, id);
  const cur = entries.get(key);
  if (!force && cur) return;
  if (!wanted.has(type)) wanted.set(type, new Set());
  wanted.get(type).add(String(id));
  clearTimeout(flushTimer);
  flushTimer = setTimeout(flushStatus, 30);
}
async function flushStatus() {
  const batch = [...wanted]; wanted.clear();
  for (const [type, set] of batch) {
    const ids = [...set];
    for (let i = 0; i < ids.length; i += 100) {
      const part = ids.slice(i, i + 100);
      try {
        const d = await api(`/saves/status?type=${type}&ids=${part.join(',')}`);
        for (const id of part) {
          const key = keyOf(type, id);
          if (busy.get(key)) continue;
          const s = d.saved?.[id];
          put(key, { saved: !!s, note: s?.note, collectionIds: s?.collectionIds, detail: true, touched: false });
        }
      } catch { /* leave the buttons as the page drew them */ }
    }
  }
}

/** Read the student's note and collections for a saved item (the sheet needs them). */
export async function loadDetail(type, id) {
  const key = keyOf(type, id);
  if (entries.get(key)?.detail) return entries.get(key);
  const d = await api(`/saves/status?type=${type}&ids=${id}`);
  const s = d.saved?.[id];
  if (!busy.get(key)) put(key, { saved: !!s, note: s?.note, collectionIds: s?.collectionIds, detail: true, touched: entries.get(key)?.touched });
  return entries.get(key);
}

// ---- hook
export function useSaved(type, id, initial, { lazy = false } = {}) {
  const key = keyOf(type, id);
  const entry = useSyncExternalStore(subscribe, () => entries.get(key), () => undefined);
  useEffect(() => {
    if (!id) return;
    if (typeof initial === 'boolean') seedOne(type, id, { saved: initial });
    else if (!lazy && !entries.has(key)) ensureStatus(type, id);
  }, [type, id, key, initial, lazy]);
  const saved = entry ? entry.saved : !!initial;
  return {
    saved,
    note: entry?.note || '',
    collectionIds: entry?.collectionIds || EMPTY,
    detail: !!entry?.detail,
    busy: !!busy.get(key),
  };
}

// ---- serialised writes
function run(key, task) {
  busy.set(key, (busy.get(key) || 0) + 1);
  emit();
  const prev = chains.get(key) || Promise.resolve();
  const p = prev.catch(() => {}).then(task).finally(() => {
    const n = (busy.get(key) || 1) - 1;
    if (n) busy.set(key, n); else { busy.delete(key); chains.delete(key); }
    emit();
  });
  chains.set(key, p);
  return p;
}

const failMessage = (err) => (err?.status === 429 ? 'You’re saving very fast. Wait a few minutes and try again.' : err?.message || 'That didn’t save. Try again.');

const toastWith = (text, label, onClick) => pushToast(
  h('span', { className: 'toast__body' }, text, ' ', h('button', { type: 'button', className: 'toast__link', onClick }, label))
);

/** Opens the "Save to" sheet (spots). The host component renders it. */
export function openSaveSheet(type, id, name) { host.openSheet?.({ type, id, name }); }

function offerAfterSave(type, id, name) {
  const text = name ? `Saved ${name}` : 'Saved';
  if (type === 'spot') toastWith(text, 'Add to collection', () => openSaveSheet(type, id, name));
  else if (isOn('saved')) toastWith(text, 'View saved', () => host.navigate?.('/saved'));
}

/** Save (or update) an item. Resolves to true when it is saved, false when it failed. */
export function saveItem(type, id, { name = '', collectionIds, note, quiet = false } = {}) {
  if (!userId) { requestSignIn(type, id, name); return Promise.resolve(false); }
  const key = keyOf(type, id);
  const before = entries.get(key);
  put(key, {
    saved: true,
    note: note ?? before?.note,
    collectionIds: collectionIds ?? before?.collectionIds,
    detail: before?.detail || collectionIds !== undefined,
    touched: true,
  });
  return run(key, async () => {
    try {
      const body = { targetType: type, targetId: id };
      if (type === 'spot') {
        if (collectionIds !== undefined) body.collectionIds = collectionIds;
        if (note !== undefined) body.note = note;
      }
      const d = await api('/saves', { method: 'POST', body });
      const s = d.save || {};
      put(key, { saved: true, note: s.note, collectionIds: s.collectionIds, detail: true, touched: true });
      if (!quiet) offerAfterSave(type, id, name);
      return true;
    } catch (err) {
      if (before) put(key, before); else entries.delete(key), emit();
      pushToast(failMessage(err));
      return false;
    }
  });
}

/** Remove a save with an Undo toast that puts back the same collections and note. Resolves true when removed. */
export function unsaveItem(type, id, { name = '', quiet = false } = {}) {
  if (!userId) { requestSignIn(type, id, name); return Promise.resolve(false); }
  const key = keyOf(type, id);
  const before = entries.get(key);
  put(key, { saved: false, note: '', collectionIds: EMPTY, detail: true, touched: true });
  return run(key, async () => {
    try {
      const d = await api(`/saves/${type}/${id}`, { method: 'DELETE' });
      put(key, { saved: false, detail: true, touched: true });
      if (!quiet) {
        toastWith(name ? `Removed ${name} from saved` : 'Removed from saved', 'Undo', () => {
          saveItem(type, id, { name, collectionIds: d.collectionIds, note: d.note, quiet: true })
            .then((ok) => { if (ok) pushToast(name ? `${name} is back in saved` : 'Back in saved'); });
        });
      }
      return true;
    } catch (err) {
      if (before) put(key, before); else entries.delete(key), emit();
      pushToast(failMessage(err));
      return false;
    }
  });
}

/** Toggle from whatever the store currently shows. Resolves to the new saved state (or the old one on failure). */
export async function toggleSave(type, id, opts = {}) {
  const was = !!entries.get(keyOf(type, id))?.saved;
  const ok = await (was ? unsaveItem(type, id, opts) : saveItem(type, id, opts));
  return ok ? !was : was;
}

/** Change the note and/or collections of an already saved spot. */
export function patchSave(type, id, { note, collectionIds }) {
  const key = keyOf(type, id);
  const before = entries.get(key);
  put(key, { ...before, saved: true, note: note ?? before?.note, collectionIds: collectionIds ?? before?.collectionIds, detail: true, touched: true });
  return run(key, async () => {
    try {
      const body = {};
      if (note !== undefined) body.note = note;
      if (collectionIds !== undefined) body.collectionIds = collectionIds;
      const d = await api(`/saves/${type}/${id}`, { method: 'PATCH', body });
      put(key, { saved: true, note: d.save?.note, collectionIds: d.save?.collectionIds, detail: true, touched: true });
      return true;
    } catch (err) {
      if (before) put(key, before);
      pushToast(failMessage(err));
      return false;
    }
  });
}

// ---- signed out: remember the tap, replay it after sign-in
function requestSignIn(type, id, name) {
  try { sessionStorage.setItem(PENDING_KEY, JSON.stringify({ type, id, name, at: Date.now() })); } catch { /* private mode */ }
  pushToast('Sign in to save this. It will be saved when you’re back.');
  host.navigate?.('/signin', { state: { from: window.location.pathname + window.location.search } });
}

function replayPending() {
  let p = null;
  try { p = JSON.parse(sessionStorage.getItem(PENDING_KEY) || 'null'); sessionStorage.removeItem(PENDING_KEY); } catch { /* ignore */ }
  if (!p || Date.now() - p.at > 30 * 60 * 1000) return;
  saveItem(p.type, p.id, { name: p.name });
}

/** Called by SavesHost while rendering, so buttons that mount below it already know who is signed in. */
export function onAuthChange(id) {
  const next = id || null;
  if (next === userId) return false;
  userId = next;
  entries.clear(); busy.clear(); chains.clear(); wanted.clear();
  return true;
}

/** Called by SavesHost in an effect after onAuthChange returned true. */
export function afterAuthChange() {
  emit();
  if (userId) replayPending();
}

export function registerHost(fns) {
  host.navigate = fns.navigate || null;
  host.openSheet = fns.openSheet || null;
}
