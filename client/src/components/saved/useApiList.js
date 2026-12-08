import { useEffect, useState } from 'react';
import { api } from '../../lib/api.js';

/** A small GET that returns one array under `field` (collections, counts). Failure leaves an empty list. */
export function useApiList(path, field) {
  const [state, setState] = useState({ status: 'loading', items: [] });
  useEffect(() => {
    const ctrl = new AbortController();
    api(path, { signal: ctrl.signal })
      .then((d) => setState({ status: 'ready', items: d[field] || [] }))
      .catch((err) => { if (err.name !== 'AbortError') setState({ status: 'error', items: [] }); });
    return () => ctrl.abort();
  }, [path, field]);
  return state;
}
