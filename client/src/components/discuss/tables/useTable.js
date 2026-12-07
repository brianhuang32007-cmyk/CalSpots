import { useCallback, useEffect, useRef, useState } from 'react';
import { cached } from '../../../lib/api.js';
import { tablesApi } from './tablesApi.js';

/**
 * One Table (TableDetail) for a page. status: loading | ready | missing | error. Shows the cached copy at once and
 * refreshes it. setTable applies local changes (join, edits); a refresh that started before a local change never
 * overwrites it.
 */
export default function useTable(handle) {
  const path = tablesApi.path(handle);
  const [state, setState] = useState(() => (cached(path) ? { status: 'ready', table: cached(path).table } : { status: 'loading', table: null }));
  const version = useRef(0);

  const load = useCallback((quiet = false, signal) => {
    const mine = ++version.current;
    if (!quiet) setState(cached(path) ? { status: 'ready', table: cached(path).table } : { status: 'loading', table: null });
    return tablesApi.get(handle, { signal })
      .then((d) => { if (mine === version.current) setState({ status: 'ready', table: d.table }); })
      .catch((err) => {
        if (err.name === 'AbortError' || mine !== version.current || quiet) return;
        setState({ status: err.status === 404 ? 'missing' : 'error', table: null, error: err.message });
      });
  }, [handle, path]);

  useEffect(() => {
    const ctrl = new AbortController();
    load(false, ctrl.signal);
    return () => ctrl.abort();
  }, [load]);

  const setTable = useCallback((next) => {
    version.current += 1;
    setState((s) => (s.table ? { ...s, table: typeof next === 'function' ? next(s.table) : { ...s.table, ...next } } : s));
  }, []);

  return { ...state, setTable, reload: load };
}
