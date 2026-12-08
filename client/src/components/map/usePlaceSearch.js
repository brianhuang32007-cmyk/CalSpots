import { useEffect, useState } from 'react';
import { api } from '../../lib/api.js';

/**
 * GET /api/places/search while a student types: spots first, then Berkeley places (docs/map-plan.md 2.3).
 * Waits `delay` ms after the last keystroke and cancels the request that is no longer wanted.
 * Returns [{ status: 'idle'|'loading'|'ready'|'error', results, q }, retry].
 */
export function usePlaceSearch(query, { enabled = true, near = null, delay = 250 } = {}) {
  const [state, setState] = useState({ status: 'idle', results: [], q: '' });
  const [attempt, setAttempt] = useState(0);
  const q = query.trim();
  const lat = near?.lat;
  const lng = near?.lng;

  useEffect(() => {
    if (!enabled || q.length < 2) { setState((s) => (s.status === 'idle' && !s.results.length ? s : { status: 'idle', results: [], q })); return undefined; }
    const ctrl = new AbortController();
    setState((s) => ({ ...s, status: 'loading', q }));
    const t = setTimeout(() => {
      const geo = Number.isFinite(lat) && Number.isFinite(lng) ? `&lat=${lat.toFixed(5)}&lng=${lng.toFixed(5)}` : '';
      api(`/places/search?q=${encodeURIComponent(q)}${geo}`, { signal: ctrl.signal })
        .then((d) => setState({ status: 'ready', results: d.results || [], q }))
        .catch((err) => { if (err.name !== 'AbortError') setState({ status: 'error', results: [], q, error: err.message }); });
    }, delay);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [q, enabled, lat, lng, delay, attempt]);

  return [state, () => setAttempt((n) => n + 1)];
}
