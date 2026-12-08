import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../lib/api.js';

const qs = (params) => {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) continue;
    u.set(k, Array.isArray(v) ? v.join(',') : String(v));
  }
  const s = u.toString();
  return s ? `?${s}` : '';
};

/**
 * One filtered, sorted page list of GET /api/saves with a cursor. A change of query keeps the old list on screen
 * (status "refreshing") until the new first page arrives. remove / restore edit the list in place (Undo puts an item
 * back where it was).
 */
export function useSavedList(params, { path = '/saves', enabled = true } = {}) {
  const key = qs(params);
  const [state, setState] = useState({ status: 'loading', items: [], next: null, error: '', key: null });
  const [more, setMore] = useState('idle'); // idle | loading | error
  const [attempt, setAttempt] = useState(0);
  const gen = useRef(0);

  useEffect(() => {
    if (!enabled) return undefined;
    const ctrl = new AbortController();
    const mine = ++gen.current;
    setMore('idle');
    setState((s) => (s.items.length ? { ...s, status: 'refreshing' } : { ...s, status: 'loading', error: '' }));
    api(`${path}${key}`, { signal: ctrl.signal })
      .then((d) => { if (gen.current === mine) setState({ status: 'ready', items: d.items || [], next: d.nextCursor || null, error: '', key }); })
      .catch((err) => {
        if (err.name === 'AbortError' || gen.current !== mine) return;
        setState({ status: 'error', items: [], next: null, error: err.message, key });
      });
    return () => ctrl.abort();
  }, [key, path, enabled, attempt]);

  const loadMore = useCallback(() => {
    if (!state.next || more === 'loading' || state.status !== 'ready') return;
    const mine = gen.current;
    setMore('loading');
    const sep = key ? '&' : '?';
    api(`${path}${key}${sep}cursor=${encodeURIComponent(state.next)}`)
      .then((d) => {
        if (gen.current !== mine) return;
        setState((s) => {
          const seen = new Set(s.items.map((i) => `${i.kind}:${i.id}`));
          return { ...s, items: [...s.items, ...(d.items || []).filter((i) => !seen.has(`${i.kind}:${i.id}`))], next: d.nextCursor || null };
        });
        setMore('idle');
      })
      .catch(() => { if (gen.current === mine) setMore('error'); });
  }, [state.next, state.status, more, key, path]);

  const remove = useCallback((item) => {
    let index = -1;
    setState((s) => {
      index = s.items.findIndex((i) => i.kind === item.kind && i.id === item.id);
      return index < 0 ? s : { ...s, items: s.items.filter((_, n) => n !== index) };
    });
    return index;
  }, []);
  const restore = useCallback((item, index) => {
    setState((s) => {
      if (s.items.some((i) => i.kind === item.kind && i.id === item.id)) return s;
      const items = s.items.slice();
      items.splice(Math.min(Math.max(index, 0), items.length), 0, item);
      return { ...s, items };
    });
  }, []);
  const patch = useCallback((item, change) => {
    setState((s) => ({ ...s, items: s.items.map((i) => (i.kind === item.kind && i.id === item.id ? { ...i, ...change } : i)) }));
  }, []);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  return useMemo(() => ({ ...state, more, loadMore, remove, restore, patch, retry }), [state, more, loadMore, remove, restore, patch, retry]);
}
