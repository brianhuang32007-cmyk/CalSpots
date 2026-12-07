import { useEffect, useState } from 'react';
import { api } from '../../lib/api.js';

/**
 * Possible duplicates of the spot being posted (GET /api/spots/nearby): any spot within ~30 m, or one with a very
 * similar name within 300 m. Re-checks when the pin settles or the name changes (after a short pause), and only
 * when `enabled`. retry() runs it again after an error.
 * → { status: 'idle' | 'loading' | 'ready' | 'error', matches: [{ spot, distanceM, nameSimilarity }], error, retry }
 */
export function useNearby(pos, name, { enabled = true, delay = 700 } = {}) {
  const [state, setState] = useState({ status: 'idle', matches: [], key: '' });
  const [attempt, setAttempt] = useState(0);
  const lat = pos?.lat;
  const lng = pos?.lng;
  const q = (name || '').trim();
  const key = lat == null ? '' : `${lat.toFixed(5)},${lng.toFixed(5)},${q.toLowerCase()}`;

  useEffect(() => {
    if (!enabled || !key) return undefined;
    const ctrl = new AbortController();
    setState((s) => (s.key === key && s.status === 'ready' ? s : { ...s, status: 'loading' }));
    const t = setTimeout(() => {
      const params = new URLSearchParams({ lat: lat.toFixed(6), lng: lng.toFixed(6) });
      if (q) params.set('name', q);
      api(`/spots/nearby?${params}`, { signal: ctrl.signal })
        .then((d) => setState({ status: 'ready', matches: d.matches || [], key }))
        .catch((err) => { if (err.name !== 'AbortError') setState({ status: 'error', matches: [], key, error: err.message }); });
    }, delay);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [key, enabled, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  return { ...state, retry: () => setAttempt((n) => n + 1) };
}
