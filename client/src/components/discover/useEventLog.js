import { useCallback, useEffect, useRef } from 'react';

/**
 * Discover tracking: impressions, opens and dwell time, sent to POST /api/events in batches.
 * Save, unsave, hide and unhide are logged by the server when those endpoints run, so the
 * pages don't send them again (they would count twice).
 *
 * Impressions: a spot card counts once per page view, after it has been at least half on screen
 * for a full second. The queue goes out every few seconds, and with navigator.sendBeacon when the
 * page is hidden or closed so the last batch isn't lost.
 */
const FLUSH_MS = 4000;
const SEEN_MS = 1000;
const MAX_BATCH = 50;

function send(events, beacon) {
  for (let i = 0; i < events.length; i += MAX_BATCH) {
    const body = JSON.stringify({ events: events.slice(i, i + MAX_BATCH) });
    if (beacon && navigator.sendBeacon?.('/api/events', new Blob([body], { type: 'application/json' }))) continue;
    fetch('/api/events', { method: 'POST', credentials: 'include', keepalive: true, headers: { 'Content-Type': 'application/json' }, body }).catch(() => {});
  }
}

// Opens logged by a Discover click, so the details page doesn't log the same open again.
const openedFromFeed = new Map();
export function markOpened(spotId) { openedFromFeed.set(spotId, Date.now()); }
export function consumeOpened(spotId) {
  const at = openedFromFeed.get(spotId);
  openedFromFeed.delete(spotId);
  return at != null && Date.now() - at < 15000;
}

export function useEventLog(surface = 'discover') {
  const queue = useRef([]);
  const timer = useRef(0);

  const flush = useCallback((beacon = false) => {
    clearTimeout(timer.current);
    timer.current = 0;
    if (!queue.current.length) return;
    const events = queue.current;
    queue.current = [];
    send(events, beacon);
  }, []);

  const log = useCallback((type, spotId, extra = {}) => {
    if (!spotId) return;
    queue.current.push({ type, spotId, surface, ...extra });
    if (!timer.current) timer.current = setTimeout(() => flush(false), FLUSH_MS);
  }, [flush, surface]);

  useEffect(() => {
    const onHide = () => { if (document.visibilityState === 'hidden') flush(true); };
    const onPageHide = () => flush(true);
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onPageHide);
      flush(true);
    };
  }, [flush]);

  return { log, flush };
}

/**
 * One IntersectionObserver for every card on the page. observe(el, spotId) starts watching a card
 * and returns a cleanup. A card logs one impression per page view (per mount of the hook).
 */
export function useImpressions(log) {
  const seen = useRef(new Set());
  const ids = useRef(new Map()); // element -> spotId
  const timers = useRef(new Map()); // element -> timeout
  const io = useRef(null);

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return undefined;
    const t = timers.current;
    io.current = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const id = ids.current.get(e.target);
        if (!id || seen.current.has(id)) continue;
        if (e.intersectionRatio >= 0.5 && document.visibilityState === 'visible') {
          if (!t.has(e.target)) {
            t.set(e.target, setTimeout(() => {
              t.delete(e.target);
              if (seen.current.has(id)) return;
              seen.current.add(id);
              log('impression', id);
              io.current?.unobserve(e.target);
            }, SEEN_MS));
          }
        } else if (t.has(e.target)) {
          clearTimeout(t.get(e.target));
          t.delete(e.target);
        }
      }
    }, { threshold: [0, 0.5, 1] });
    for (const el of ids.current.keys()) io.current.observe(el);
    return () => {
      io.current.disconnect();
      io.current = null;
      t.forEach(clearTimeout);
      t.clear();
    };
  }, [log]);

  return useCallback((el, spotId) => {
    if (!el || !spotId || seen.current.has(spotId)) return () => {};
    ids.current.set(el, spotId);
    io.current?.observe(el);
    return () => {
      ids.current.delete(el);
      io.current?.unobserve(el);
      clearTimeout(timers.current.get(el));
      timers.current.delete(el);
    };
  }, []);
}
