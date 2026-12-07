import { api } from '../../../lib/api.js';

/** Search calls (docs/discussion-plan.md 2.7). */
const qs = (params) => {
  const s = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => { if (v != null && v !== '') s.set(k, v); });
  return s.toString();
};

export const SEARCH_TYPES = ['tables', 'posts', 'comments', 'people'];
export const SEARCH_SORTS = [
  { value: 'relevance', label: 'Relevance' },
  { value: 'new', label: 'New' },
  { value: 'top', label: 'Top' },
];
export const TIME_OPTIONS = [
  { value: 'all', label: 'All time' },
  { value: 'year', label: 'Past year' },
  { value: 'month', label: 'Past month' },
  { value: 'week', label: 'Past week' },
  { value: 'day', label: 'Today' },
];

/**
 * What a query means: "t/econ" searches only Tables, "@maya" only people. Returns { mode, term }.
 * mode: 'tables' | 'people' | 'all'.
 */
export function parseQuery(raw) {
  const q = String(raw || '').trimStart();
  if (/^t\//i.test(q)) return { mode: 'tables', term: q.slice(2).trim() };
  if (q.startsWith('@')) return { mode: 'people', term: q.slice(1).trim() };
  return { mode: 'all', term: q.trim() };
}

export const searchApi = {
  suggest: (q, { table } = {}, opts) => api(`/discuss/search/suggest?${qs({ q, table })}`, opts),
  path: ({ q, type, table, sort, time, cursor }) => `/discuss/search?${qs({ q, type, table, sort: sort === 'relevance' ? undefined : sort, time: sort === 'top' && time !== 'all' ? time : undefined, cursor })}`,
  search: (params, opts) => api(searchApi.path(params), opts),
  recent: (opts) => api('/discuss/search/recent', opts),
  clearRecent: () => api('/discuss/search/recent', { method: 'DELETE' }),
};

/** The list in a search response, whatever key the server uses for that type. */
export const itemsOf = (d, type) => d?.items || d?.results || d?.[type] || [];

/** /discuss/search?q=… for a query (keeps t/ and @ as typed, so the page opens the right tab). */
export function resultsUrl(q, { type, table } = {}) {
  const { mode } = parseQuery(q);
  const t = type || (mode === 'tables' ? 'tables' : mode === 'people' ? 'people' : undefined);
  return `/discuss/search?${qs({ q: q.trim(), type: t, table })}`;
}
