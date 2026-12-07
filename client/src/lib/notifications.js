import { useEffect, useSyncExternalStore } from 'react';
import { api } from './api.js';

/**
 * One copy of the student's notifications for the whole app, so the bell badge doesn't reset or
 * flash when a page change remounts the shell. The unread count refreshes every minute and when
 * the tab comes back into view; the list loads when the panel opens.
 */
let state = { unread: 0, items: [], status: 'idle', error: '' };
const listeners = new Set();
const set = (patch) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};

export async function refreshUnread() {
  try {
    const d = await api('/me/notifications/unread');
    if (d.unread !== state.unread) set({ unread: d.unread });
  } catch { /* signed out or offline: keep the last count */ }
}

export async function loadNotifications() {
  set({ status: state.items.length ? 'refreshing' : 'loading', error: '' });
  try {
    const d = await api('/me/notifications');
    set({ items: d.notifications, unread: d.unread, status: 'ready' });
  } catch (err) {
    set({ status: state.items.length ? 'ready' : 'error', error: err.message || 'Notifications didn’t load.' });
  }
}

export async function markRead(id) {
  const now = new Date().toISOString();
  const was = state.items.find((n) => n.id === id);
  if (!was || was.readAt) return;
  set({ items: state.items.map((n) => (n.id === id ? { ...n, readAt: now } : n)), unread: Math.max(0, state.unread - 1) });
  try {
    const d = await api(`/me/notifications/${id}/read`, { method: 'POST' });
    set({ unread: d.unread });
  } catch { /* it'll be corrected on the next refresh */ }
}

export async function markAllRead() {
  const now = new Date().toISOString();
  const before = state;
  set({ items: state.items.map((n) => (n.readAt ? n : { ...n, readAt: now })), unread: 0 });
  try {
    await api('/me/notifications/read', { method: 'POST' });
  } catch {
    set({ items: before.items, unread: before.unread });
  }
}

export function resetNotifications() {
  set({ unread: 0, items: [], status: 'idle', error: '' });
}

let timer = null;
const onVisible = () => { if (document.visibilityState === 'visible') refreshUnread(); };
function subscribe(listener) {
  listeners.add(listener);
  if (listeners.size === 1) {
    refreshUnread();
    timer = setInterval(refreshUnread, 60_000);
    document.addEventListener('visibilitychange', onVisible);
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    }
  };
}

export function useNotifications(enabled = true) {
  const snap = useSyncExternalStore(enabled ? subscribe : () => () => {}, () => state);
  useEffect(() => { if (!enabled) resetNotifications(); }, [enabled]);
  return snap;
}

/** "Just now", "5m", "3h", "2d", then a date. Short, for the panel. */
export function shortAgo(value) {
  const min = Math.floor((Date.now() - new Date(value).getTime()) / 60000);
  if (min < 1) return 'Just now';
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d`;
  return new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
