import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { cached } from '../../lib/api.js';
import { groupsApi } from './groupsApi.js';
import { subscribeLive } from './live.js';

/**
 * One copy of the student's groups for the whole app: the list on /groups, the sidebar badge and the
 * info panel all read it, so a change in one place (mute, pin, leave, a new message) shows everywhere
 * without a reload. Realtime events patch it; REST stays the source of truth.
 */

const at = (g) => new Date(g.lastMessage?.at || 0).getTime();
export const sortGroups = (list) => [...list].sort((a, b) => (Number(!!b.pinned) - Number(!!a.pinned)) || (at(b) - at(a)));

let state = {
  mine: cached('/groups/mine') ? { status: 'ready', groups: sortGroups(cached('/groups/mine').groups), error: '' } : { status: 'idle', groups: [], error: '' },
  invites: { status: 'idle', received: [], requests: [], error: '' },
  unread: { total: 0, groups: {} },
  details: {}, // id → { status: 'loading' | 'ready' | 'missing' | 'error', group, error }
};
const listeners = new Set();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l); };
const set = (fn) => { state = fn(state); emit(); };
const getState = () => state;

// ---------------------------------------------------------------- My groups

export async function loadMine({ quiet = false } = {}) {
  if (!quiet && state.mine.status !== 'ready') set((s) => ({ ...s, mine: { ...s.mine, status: 'loading', error: '' } }));
  try {
    const d = await groupsApi.mine();
    set((s) => ({ ...s, mine: { status: 'ready', groups: sortGroups(d.groups), error: '' } }));
    scheduleUnreadRefresh();
  } catch (err) {
    set((s) => ({ ...s, mine: s.mine.status === 'ready' ? s.mine : { status: 'error', groups: [], error: err.message } }));
  }
}

/** Patch one group card (in the list and in any loaded detail). */
export function patchGroup(id, patch) {
  set((s) => {
    const apply = (g) => ({ ...g, ...(typeof patch === 'function' ? patch(g) : patch) });
    const groups = s.mine.groups.some((g) => g.id === id) ? sortGroups(s.mine.groups.map((g) => (g.id === id ? apply(g) : g))) : s.mine.groups;
    const d = s.details[id];
    const details = d?.group ? { ...s.details, [id]: { ...d, group: apply(d.group) } } : s.details;
    return { ...s, mine: { ...s.mine, groups }, details };
  });
}

export function upsertGroup(card) {
  set((s) => ({ ...s, mine: { ...s.mine, status: 'ready', groups: sortGroups([card, ...s.mine.groups.filter((g) => g.id !== card.id)]) } }));
}

export function removeGroup(id) {
  set((s) => {
    const { [id]: gone, ...rest } = s.unread.groups;
    const total = Math.max(0, s.unread.total - (gone || 0));
    return { ...s, mine: { ...s.mine, groups: s.mine.groups.filter((g) => g.id !== id) }, unread: { total, groups: rest } };
  });
}

/** Read the list; loads it on first use. */
export function useMyGroups() {
  const s = useSyncExternalStore(subscribe, getState);
  useEffect(() => { if (state.mine.status === 'idle') loadMine(); else loadMine({ quiet: true }); }, []);
  useLiveWiring();
  return s.mine;
}

// ---------------------------------------------------------------- Invites

export async function loadInvites({ quiet = false } = {}) {
  if (!quiet && state.invites.status !== 'ready') set((s) => ({ ...s, invites: { ...s.invites, status: 'loading', error: '' } }));
  try {
    const d = await groupsApi.invites();
    set((s) => ({ ...s, invites: { status: 'ready', received: d.received || [], requests: d.requests || [], error: '' } }));
  } catch (err) {
    set((s) => ({ ...s, invites: s.invites.status === 'ready' ? s.invites : { status: 'error', received: [], requests: [], error: err.message } }));
  }
}

export function setInvites(fn) {
  set((s) => ({ ...s, invites: { ...s.invites, ...fn(s.invites) } }));
}

export function useInvites() {
  const s = useSyncExternalStore(subscribe, getState);
  useEffect(() => { loadInvites({ quiet: state.invites.status === 'ready' }); }, []);
  return s.invites;
}

// ---------------------------------------------------------------- One group (GroupDetail)

export async function loadDetail(id, { quiet = false } = {}) {
  if (!quiet || !state.details[id]?.group) set((s) => ({ ...s, details: { ...s.details, [id]: { status: s.details[id]?.group ? 'ready' : 'loading', group: s.details[id]?.group || null, error: '' } } }));
  try {
    const d = await groupsApi.get(id);
    set((s) => ({ ...s, details: { ...s.details, [id]: { status: 'ready', group: d.group, error: '' } } }));
    if (d.group.myMember) {
      // Keep the list card in step (name, photo, mute, pin) with what the detail says.
      const { permissions, allowInviteLinks, slowModeSec, maxSize, createdAt, createdBy, myMember, canJoin, canRequest, requested, invited, pinnedMessages, upcomingSessions, onlineCount, ...card } = d.group;
      if (state.mine.groups.some((g) => g.id === id)) patchGroup(id, card);
    }
    return d.group;
  } catch (err) {
    const status = err.status === 404 || err.status === 400 ? 'missing' : 'error';
    set((s) => ({ ...s, details: { ...s.details, [id]: s.details[id]?.group && quiet && status === 'error' ? s.details[id] : { status, group: null, error: err.message } } }));
    return null;
  }
}

/** Replace the detail with fn(group) (optimistic edits); returns the previous group for rollback. */
export function setDetail(id, fn) {
  const before = state.details[id]?.group || null;
  if (!before) return null;
  set((s) => ({ ...s, details: { ...s.details, [id]: { ...s.details[id], group: fn(s.details[id].group) } } }));
  return before;
}

export function useGroupDetail(id) {
  const s = useSyncExternalStore(subscribe, getState);
  useEffect(() => { if (id) loadDetail(id, { quiet: !!state.details[id]?.group }); }, [id]);
  useLiveWiring();
  const reload = useCallback(() => loadDetail(id), [id]);
  return { ...(s.details[id] || { status: 'loading', group: null, error: '' }), reload };
}

// ---------------------------------------------------------------- Unread (sidebar badge)

function setUnread(next) {
  if (next.total === state.unread.total && JSON.stringify(next.groups) === JSON.stringify(state.unread.groups)) return;
  set((s) => ({ ...s, unread: next }));
}

export async function refreshUnread() {
  try {
    const d = await groupsApi.unread();
    setUnread({ total: d.total || 0, groups: d.groups || {} });
    // A group whose count changed: correct its card too. (The total skips muted chats; the cards don't.)
    const groups = d.groups || {};
    const mentioned = d.mentioned || {};
    state.mine.groups.forEach((g) => {
      const n = groups[g.id] || 0;
      if (n !== g.unread || !!mentioned[g.id] !== !!g.mentioned) patchGroup(g.id, { unread: n, mentioned: !!mentioned[g.id] });
    });
  } catch { /* signed out, offline, or the API isn't there yet: keep the last count */ }
}

/** Asks /api/chat/unread again shortly; several events in a burst make one request. */
let refreshTimer = null;
export function scheduleUnreadRefresh(delay = 700) {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(refreshUnread, delay);
}

/** Marks a group read locally (the chat calls POST /read itself); the total is corrected from the server. */
export function markGroupRead(id) {
  patchGroup(id, { unread: 0, mentioned: false });
  scheduleUnreadRefresh(1500);
}

let pollUsers = 0;
let pollTimer = null;
const onVisible = () => { if (document.visibilityState === 'visible') refreshUnread(); };

let owner = null;

/**
 * Total unread across groups, for the Groups nav item. Polls every minute and listens for 'unread'.
 * ownerId: the signed-in user's id; a different account starts from an empty store.
 */
export function useUnreadTotal(ownerId) {
  const enabled = !!ownerId;
  if (ownerId && owner && owner !== ownerId) resetGroups({ silent: true }); // during render: no emit
  if (ownerId) owner = ownerId;
  const s = useSyncExternalStore(subscribe, getState);
  useEffect(() => {
    if (!enabled) return undefined;
    pollUsers += 1;
    if (pollUsers === 1) {
      refreshUnread();
      pollTimer = setInterval(refreshUnread, 60000);
      document.addEventListener('visibilitychange', onVisible);
    }
    const off = wireLive();
    return () => {
      off();
      pollUsers -= 1;
      if (pollUsers === 0) {
        clearInterval(pollTimer);
        document.removeEventListener('visibilitychange', onVisible);
      }
    };
  }, [enabled, ownerId]);
  return enabled ? s.unread.total : 0;
}

// ---------------------------------------------------------------- Realtime

const TYPE_PREVIEW = { photo: 'Photo', file: 'File', link: 'Link', spot: 'Shared a spot', location: 'Shared a location', live_location: 'Sharing live location', session: 'Planned a study session', poll: 'Started a poll' };
const firstWord = (s) => (s || '').trim().split(/\s+/)[0] || null;

let liveUsers = 0;
let liveOff = null;
function wireLive() {
  liveUsers += 1;
  if (liveUsers === 1) {
    const offs = [
      subscribeLive('unread', (p) => {
        if (p && typeof p.total === 'number' && p.groups) setUnread({ total: p.total, groups: p.groups });
        if (p?.groupId && typeof p.unread === 'number') {
          patchGroup(p.groupId, { unread: p.unread, ...(p.mentioned != null ? { mentioned: p.mentioned } : {}) });
          scheduleUnreadRefresh(); // the total skips muted chats, which only the server knows for sure
        }
      }),
      subscribeLive('message:new', (p) => {
        const m = p?.message;
        if (!p?.groupId || !m) return;
        if (!state.mine.groups.some((g) => g.id === p.groupId)) { loadMine({ quiet: true }); return; }
        const self = m.sender?.relationship?.status === 'self';
        const preview = m.blocked ? 'Message from a blocked user' : m.type === 'system' ? m.text || '' : (m.text || TYPE_PREVIEW[m.type] || '').slice(0, 120);
        patchGroup(p.groupId, { lastMessage: { preview, senderName: m.type === 'system' ? null : self ? 'You' : firstWord(m.sender?.name || m.sender?.username), at: m.createdAt || new Date().toISOString() } });
        if (!self) scheduleUnreadRefresh();
      }),
      subscribeLive('group:update', (p) => {
        if (!p?.groupId) return;
        if (p.deleted) { removeGroup(p.groupId); if (state.details[p.groupId]) set((s) => ({ ...s, details: { ...s.details, [p.groupId]: { status: 'missing', group: null, error: '' } } })); return; }
        const { homeSpot, ...fields } = p.fields || {};
        patchGroup(p.groupId, fields);
        if (homeSpot !== undefined && state.details[p.groupId]) loadDetail(p.groupId, { quiet: true });
      }),
      subscribeLive('member:update', (p) => {
        if (!p?.groupId) return;
        // My own per-group settings (mute, pin…) changed, maybe on another device: patch, don't refetch.
        if (p.action === 'settings' && p.me) {
          const muted = !!p.me.mutedUntil && new Date(p.me.mutedUntil) > new Date();
          patchGroup(p.groupId, { pinned: !!p.me.pinned, muted });
          if (state.details[p.groupId]?.group) setDetail(p.groupId, (g) => ({ ...g, myMember: g.myMember ? { ...g.myMember, ...p.me } : g.myMember }));
          scheduleUnreadRefresh();
          return;
        }
        loadMine({ quiet: true });
        if (state.details[p.groupId]) loadDetail(p.groupId, { quiet: true });
      }),
      subscribeLive('invite', () => loadInvites({ quiet: true })),
    ];
    liveOff = () => offs.forEach((off) => off());
  }
  return () => {
    liveUsers -= 1;
    if (liveUsers === 0 && liveOff) { liveOff(); liveOff = null; }
  };
}

function useLiveWiring() {
  useEffect(() => wireLive(), []);
}

/** Forget everything (sign-out). */
export function resetGroups({ silent = false } = {}) {
  state = { mine: { status: 'idle', groups: [], error: '' }, invites: { status: 'idle', received: [], requests: [], error: '' }, unread: { total: 0, groups: {} }, details: {} };
  if (!silent) emit();
}
