import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api.js';
import { seedSaves } from './saves.js';

const DEBOUNCE_MS = 300;
const STALE_SHIFT = 0.25; // "Search this area" shows after the view moves by more than a quarter of its size
const round = (n, d = 5) => Number(n.toFixed(d));

/**
 * Loads spots for the Map page from GET /api/spots (docs/map-plan.md 2.2 and 5.1).
 *
 *   const q = useMapQuery({ params, origin, extra, override })
 *
 * - params: the filter query built by useMapFilters (`source`, `category`, `features`, `open`, `q`, `sort`).
 * - origin: { lat, lng } distances are measured from (the Near origin).
 * - extra: more query keys, e.g. { radius: 800 } for the walk-time circle.
 * - wholeArea: no bounding box at all: every active spot loads once, panning never needs a reload (no "Search this area").
 * - override: { lat, lng, radius? } lists spots around a point (closest first) instead of the visible area.
 *
 * The map calls `onViewport({ bbox, zoom, center }, { user })` after every move. Moves the program made (flyTo, list click,
 * the panel resizing) load straight away; moves the person made only show the "Search this area" button (`stale`),
 * so the list does not jump while panning. Filter changes reload with the last searched area. Requests are
 * debounced 300 ms and abortable; the previous list stays (dimmed, `refreshing`) until the new one arrives.
 */
export function useMapQuery({ params, origin, extra = null, override = null, enabled = true, wholeArea = false }) {
  const [view, setView] = useState(null);
  const [committed, setCommitted] = useState(null);
  const committedRef = useRef(null);
  const [data, setData] = useState(null); // { spots, counts, truncated }
  const [status, setStatus] = useState('loading'); // loading (nothing yet) | ready | error
  const [refreshing, setRefreshing] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const commit = useCallback((v) => { committedRef.current = v; setCommitted(v); }, []);
  const onViewport = useCallback((v, { user = false } = {}) => {
    setView(v);
    if (!committedRef.current || !user) commit(v);
  }, [commit]);
  const searchArea = useCallback(() => setView((v) => { if (v) commit(v); return v; }), [commit]);

  const stale = useMemo(() => {
    if (wholeArea || override || !view || !committed || view === committed) return false;
    if (view.zoom !== committed.zoom) return true;
    const [w, s, e, n] = committed.bbox;
    return Math.abs(view.center.lng - committed.center.lng) / (e - w) > STALE_SHIFT || Math.abs(view.center.lat - committed.center.lat) / (n - s) > STALE_SHIFT;
  }, [view, committed, override, wholeArea]);

  const qs = useMemo(() => {
    const p = new URLSearchParams();
    Object.entries({ ...params, ...extra }).forEach(([k, v]) => { if (v !== '' && v != null) p.set(k, String(v)); });
    if (override) {
      p.set('lat', round(override.lat)); p.set('lng', round(override.lng)); p.set('radius', String(override.radius || 600)); p.set('sort', 'closest');
    } else {
      if (origin) { p.set('lat', round(origin.lat)); p.set('lng', round(origin.lng)); }
      if (committed && !wholeArea) p.set('bbox', committed.bbox.map((n) => round(n, 6)).join(','));
    }
    return p.toString();
  }, [params, extra, origin, override, committed, wholeArea]);

  const ready = enabled && (!!override || !!committed || wholeArea);
  useEffect(() => {
    if (!ready) return undefined;
    const ctrl = new AbortController();
    const first = !data;
    const t = setTimeout(() => {
      setRefreshing(true);
      api(`/spots?${qs}`, { signal: ctrl.signal })
        .then((d) => {
          seedSaves('spot', d.spots);
          setData({ spots: d.spots, counts: d.counts, truncated: !!d.truncated });
          setStatus('ready');
          setRefreshing(false);
        })
        .catch((err) => {
          if (err.name === 'AbortError') return;
          setRefreshing(false);
          if (!data) setStatus('error'); else setStatus('error-stale');
        });
    }, first ? 0 : DEBOUNCE_MS);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [qs, ready, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    spots: data?.spots || EMPTY, counts: data?.counts || null, truncated: !!data?.truncated,
    status: status === 'error-stale' ? 'ready' : status, error: status === 'error' || status === 'error-stale', refreshing,
    stale, searchArea, onViewport, retry: () => { setStatus((s) => (s === 'ready' ? s : 'loading')); setAttempt((n) => n + 1); },
    committed, view,
  };
}
const EMPTY = [];
