import { useEffect, useSyncExternalStore } from 'react';
import { api } from '../../lib/api.js';

/**
 * How many friend requests are waiting, for the sidebar badge and the Requests tab. One copy for the
 * whole app (like lib/notifications.js): refreshes every minute and when the tab comes back into
 * view, and the Friends page corrects it straight away after accepting or declining.
 */
let count = 0;
const listeners = new Set();
const emit = () => listeners.forEach((l) => l());

export function setRequestCount(n) {
  const next = Math.max(0, n | 0);
  if (next === count) return;
  count = next;
  emit();
}
export const adjustRequestCount = (delta) => setRequestCount(count + delta);

export async function refreshRequestCount() {
  try {
    const d = await api('/friends/requests/count');
    setRequestCount(d.received);
  } catch { /* signed out, offline or not deployed yet: keep the last count */ }
}

let timer = null;
const onVisible = () => { if (document.visibilityState === 'visible') refreshRequestCount(); };
function subscribe(listener) {
  listeners.add(listener);
  if (listeners.size === 1) {
    refreshRequestCount();
    timer = setInterval(refreshRequestCount, 60_000);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', refreshRequestCount);
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', refreshRequestCount);
    }
  };
}
const noop = () => () => {};

export function useRequestCount(enabled = true) {
  const n = useSyncExternalStore(enabled ? subscribe : noop, () => count);
  useEffect(() => { if (!enabled) setRequestCount(0); }, [enabled]);
  return enabled ? n : 0;
}
