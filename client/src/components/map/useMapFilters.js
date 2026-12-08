import { useCallback, useMemo, useState } from 'react';
import { migrateFilter } from '@shared/taxonomy.js';
import { COMPUTED_LABELS, FEATURES, FEATURE_LABELS, categoryLabel, matchesFilters, milesBetween, pickFeatures, spotOpenState, spotSearchText } from '../../lib/spots.js';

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
  { id: 'official', label: 'Official only' },
  { id: 'community', label: 'Community only' },
];

/** Official (built in) or community (posted by a student). Reads isOfficial when the API sends it, else source. */
export const isOfficialSpot = (s) => (typeof s.isOfficial === 'boolean' ? s.isOfficial : s.source === 'official' || s.source === 'seed' || (s.source == null && s.createdBy == null));

const startFilters = (list = []) => [...new Set(list.map(migrateFilter))].filter((f) => FILTER_KEYS.includes(f));
const sourceKey = (userId) => `calspots.map.source.${userId || 'anon'}`;
const startSource = (userId, pref) => {
  try { const v = localStorage.getItem(sourceKey(userId)); if (v === 'all' || v === 'official' || v === 'community') return v; } catch { /* private mode */ }
  return pref === 'seed' || pref === 'official' ? 'official' : pref === 'student' || pref === 'community' ? 'community' : 'all';
};

/**
 * Filter, search and sort state of the Map page plus the list it produces. Today it works on the full spot
 * list in the browser; the map-browsing work replaces `results` with the area query (same return shape).
 * Silent and Talking allowed turn each other off.
 */
export function useMapFilters({ spots, origin, prefs, accessibleOnly, userId }) {
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState(() => startFilters(prefs.defaultFilters));
  const [category, setCategory] = useState('');
  const [source, setSourceState] = useState(() => startSource(userId, prefs.sources));
  const [sort, setSort] = useState(() => (['distance', 'rating', 'reviews', 'newest'].includes(prefs.sortBy) ? prefs.sortBy : 'distance'));

  const setSource = useCallback((v) => {
    setSourceState(v);
    try { localStorage.setItem(sourceKey(userId), v); } catch { /* private mode */ }
  }, [userId]);
  const toggle = useCallback((f) => setFilters((fs) => (fs.includes(f) ? fs.filter((x) => x !== f) : pickFeatures(fs, [...fs, f]))), []);
  const clearFilters = useCallback(() => { setFilters([]); setCategory(''); setSource('all'); }, [setSource]);
  const clearAll = useCallback(() => { clearFilters(); setQuery(''); }, [clearFilters]);

  const counts = useMemo(() => {
    const official = spots.filter(isOfficialSpot).length;
    return { all: spots.length, official, community: spots.length - official };
  }, [spots]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const now = new Date();
    let list = spots.map((s) => ({ ...s, distance: milesBetween(origin, s), openState: spotOpenState(s, now) }));
    if (source === 'official') list = list.filter(isOfficialSpot);
    else if (source === 'community') list = list.filter((s) => !isOfficialSpot(s));
    if (accessibleOnly) list = list.filter((s) => s.accessible !== false); // unknown stays visible
    if (q) list = list.filter((s) => spotSearchText(s).toLowerCase().includes(q));
    if (category) list = list.filter((s) => s.category === category);
    if (filters.length) list = list.filter((s) => matchesFilters(s, filters, { state: s.openState }));
    if (prefs.hideClosed) list = list.filter((s) => s.openState.status !== 'closed'); // spots without hours stay
    const byDistance = (a, b) => a.distance - b.distance;
    const num = (v) => (Number.isFinite(v) ? v : 0);
    if (sort === 'newest') list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    else if (sort === 'name') list.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    else if (sort === 'rating') list.sort((a, b) => num(b.avgRating) - num(a.avgRating) || num(b.ratingCount) - num(a.ratingCount) || byDistance(a, b));
    else if (sort === 'reviews') list.sort((a, b) => num(b.ratingCount) - num(a.ratingCount) || byDistance(a, b));
    else list.sort(byDistance);
    return list;
  }, [spots, query, filters, category, source, sort, origin, prefs.hideClosed, accessibleOnly]);

  const activeCount = filters.length + (category ? 1 : 0) + (source !== 'all' ? 1 : 0);

  const summary = useMemo(() => {
    const n = results.length;
    const noun = n === 1 ? 'spot' : 'spots';
    if (filters.length === 1 && !category && source === 'all') {
      const f = filters[0];
      return f === 'open_now' ? `${n} ${noun} open now` : f === 'open_late' ? `${n} ${noun} open late` : `${n} ${noun} with ${filterLabel(f).replace(/^(?!Wi-Fi|Cal ID)./, (c) => c.toLowerCase())}`;
    }
    if (activeCount > 1) return `${n} ${noun} match ${activeCount} filters`;
    if (category) return `${n} ${categoryLabel(category).toLowerCase()} ${noun}`;
    return `${n} ${noun}`;
  }, [results.length, filters, category, source, activeCount]);

  return { query, setQuery, filters, toggle, category, setCategory, source, setSource, sort, setSort, results, counts, activeCount, summary, clearFilters, clearAll };
}
