import { useCallback, useMemo, useState } from 'react';
import { migrateFilter } from '@shared/taxonomy.js';
import { isOn } from '../../lib/features.js';
import { COMPUTED_LABELS, FEATURES, FEATURE_LABELS, categoryLabel, pickFeatures } from '../../lib/spots.js';

export const FILTER_KEYS = ['open_now', 'open_late', ...FEATURES.map((f) => f.key)];
export const filterLabel = (f) => FEATURE_LABELS[f] || COMPUTED_LABELS[f] || (f === 'open_now' ? 'Open now' : f === 'open_late' ? 'Open late' : f);

export const SORTS = [
  { id: 'distance', label: 'Closest first', short: 'Closest' },
  { id: 'rating', label: 'Highest rated', short: 'Highest rated' },
  { id: 'reviews', label: 'Most reviewed', short: 'Most reviewed' },
  { id: 'newest', label: 'Newest', short: 'Newest' },
  { id: 'name', label: 'Name A to Z', short: 'Name A to Z' },
];

export const SOURCES = [
  { id: 'all', label: 'All' },
  { id: 'official', label: 'Featured only' },
  { id: 'community', label: 'Community only' },
];

/** Featured (built in; isOfficial in the API) or community (posted by a student). Reads isOfficial when the API sends it, else source. */
export const isOfficialSpot = (s) => (typeof s.isOfficial === 'boolean' ? s.isOfficial : s.source === 'official' || s.source === 'seed' || (s.source == null && s.createdBy == null));

const startFilters = (list = []) => [...new Set(list.map(migrateFilter))].filter((f) => FILTER_KEYS.includes(f));
const sourceKey = (userId) => `calspots.map.source.${userId || 'anon'}`;
const startSource = (userId, pref) => {
  try { const v = localStorage.getItem(sourceKey(userId)); if (v === 'all' || v === 'official' || v === 'community') return v; } catch { /* private mode */ }
  return pref === 'seed' || pref === 'official' ? 'official' : pref === 'student' || pref === 'community' ? 'community' : 'all';
};

const SORT_PARAM = { distance: 'closest', rating: 'rating', reviews: 'reviews', newest: 'newest', name: 'name' };

/**
 * Filter, search and sort state of the Map page. The list itself comes from the server (lib/useMapQuery.js):
 * `params` is this state as /api/spots query keys, `summarize(n)` words the list header for n results.
 * Silent and Talking allowed turn each other off.
 */
export function useMapFilters({ prefs, userId }) {
  // While FEATURES.filters is off, saved filters / source / sort (preferences, localStorage) are ignored: nothing narrows the list.
  const filtersOn = isOn('filters');
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState(() => (filtersOn ? startFilters(prefs.defaultFilters) : []));
  const [category, setCategory] = useState('');
  const [kinds, setKinds] = useState([]); // Map kind chips (FEATURES.mapKindFilter): 'library' | 'cafe'; none = all
  const toggleKind = useCallback((k) => setKinds((ks) => (ks.includes(k) ? ks.filter((x) => x !== k) : [...ks, k])), []);
  const [source, setSourceState] = useState(() => (filtersOn ? startSource(userId, prefs.sources) : 'all'));
  const [sort, setSort] = useState(() => (filtersOn && ['distance', 'rating', 'reviews', 'newest'].includes(prefs.sortBy) ? prefs.sortBy : 'distance'));

  const setSource = useCallback((v) => {
    if (!filtersOn) return;
    setSourceState(v);
    try { localStorage.setItem(sourceKey(userId), v); } catch { /* private mode */ }
  }, [userId, filtersOn]);
  const toggle = useCallback((f) => setFilters((fs) => (fs.includes(f) ? fs.filter((x) => x !== f) : pickFeatures(fs, [...fs, f]))), []);
  const clearFilters = useCallback(() => { setFilters([]); setCategory(''); setSource('all'); setKinds([]); }, [setSource]);
  const clearAll = useCallback(() => { clearFilters(); setQuery(''); }, [clearFilters]);

  const params = useMemo(() => {
    const p = { sort: filtersOn ? SORT_PARAM[sort] || 'closest' : 'closest' };
    if (!filtersOn) {
      if (query.trim() && isOn('mapSearchExtras')) p.q = query.trim(); // plain mode: the name match is done in the page
      return p;
    }
    if (source !== 'all') p.source = source;
    if (category) p.category = category;
    const features = filters.filter((f) => f !== 'open_now' && f !== 'open_late');
    if (features.length) p.features = features.join(',');
    if (filters.includes('open_late')) p.open = 'late';
    else if (filters.includes('open_now')) p.open = 'now';
    if (query.trim()) p.q = query.trim();
    return p;
  }, [filtersOn, filters, category, source, sort, query]);

  const activeCount = filtersOn ? filters.length + (category ? 1 : 0) + (source !== 'all' ? 1 : 0) : 0;

  const summarize = useCallback((n) => {
    const noun = n === 1 ? 'spot' : 'spots';
    if (!filtersOn) return `${n} ${noun}`;
    if (filters.length === 1 && !category && source === 'all') {
      const f = filters[0];
      return f === 'open_now' ? `${n} ${noun} open now` : f === 'open_late' ? `${n} ${noun} open late` : `${n} ${noun} with ${filterLabel(f).replace(/^(?!Wi-Fi|Cal ID)./, (c) => c.toLowerCase())}`;
    }
    if (activeCount > 1) return `${n} ${noun} match ${activeCount} filters`;
    if (category) return `${n} ${categoryLabel(category).toLowerCase()} ${noun}`;
    return `${n} ${noun}`;
  }, [filtersOn, filters, category, source, activeCount]);

  return { kinds, toggleKind, query, setQuery, filters, toggle, category, setCategory, source, setSource, sort, setSort, params, activeCount, summarize, clearFilters, clearAll };
}
