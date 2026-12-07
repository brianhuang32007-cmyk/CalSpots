import { useCallback, useEffect, useRef, useState } from 'react';
import { api, cached } from '../../../lib/api.js';

const withCursor = (path, cursor) => `${path}${path.includes('?') ? '&' : '?'}cursor=${encodeURIComponent(cursor)}`;

/**
 * A cursor-paged list for one GET path (search results, profile activity). Shows the cached first page at once;
 * when the path changes the old list stays (status 'switching', dimmed) until the new one arrives. pick(d) reads the
 * list from a response (default d.items). Infinite scroll: put `sentinelRef` on an element after the list.
 * Returns { status: loading|switching|ready|error, items, next, error, more: {busy, error}, loadMore, retry,
 * setItems, sentinelRef, data (the first page's whole response) }.
 */
export default function usePaged(path, { pick = (d) => d?.items || [], enabled = true } = {}) {
  const first = path && cached(path);
  const [state, setState] = useState(() => (first ? { status: 'ready', items: pick(first), next: first.nextCursor || null, data: first } : { status: 'loading', items: [], next: null, data: null }));
  const [more, setMore] = useState({ busy: false, error: '' });
  const [attempt, setAttempt] = useState(0);
  const sentinelRef = useRef(null);
  const pickRef = useRef(pick);
  pickRef.current = pick;

  useEffect(() => {
    if (!path || !enabled) return undefined;
    const ctrl = new AbortController();
    const hit = cached(path);
    setState((s) => (hit ? { status: 'ready', items: pickRef.current(hit), next: hit.nextCursor || null, data: hit } : { ...s, status: s.items.length ? 'switching' : 'loading', error: '' }));
    setMore({ busy: false, error: '' });
    api(path, { signal: ctrl.signal })
      .then((d) => setState({ status: 'ready', items: pickRef.current(d), next: d.nextCursor || null, data: d }))
      .catch((err) => { if (err.name !== 'AbortError') setState({ status: 'error', items: [], next: null, data: null, error: err.message, code: err.status, body: err.body }); });
    return () => ctrl.abort();
  }, [path, attempt, enabled]);

  const loadMore = useCallback(async () => {
    if (more.busy || !state.next || state.status !== 'ready') return;
    setMore({ busy: true, error: '' });
    try {
      const d = await api(withCursor(path, state.next));
      setState((s) => {
        const seen = new Set(s.items.map((x) => x.id));
        return { ...s, items: [...s.items, ...pickRef.current(d).filter((x) => !seen.has(x.id))], next: d.nextCursor || null };
      });
      setMore({ busy: false, error: '' });
    } catch (err) {
      setMore({ busy: false, error: err.message });
    }
  }, [more.busy, state.next, state.status, path]);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !state.next || more.error) return undefined;
    const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) loadMore(); }, { rootMargin: '500px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [loadMore, state.next, more.error]);

  const setItems = useCallback((fn) => setState((s) => ({ ...s, items: typeof fn === 'function' ? fn(s.items) : fn })), []);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...state, more, loadMore, retry, setItems, sentinelRef };
}
