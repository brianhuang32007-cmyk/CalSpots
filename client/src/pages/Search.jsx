import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Search as SearchIcon, SlidersHorizontal, X } from 'lucide-react';
import AppShell from '../components/AppShell.jsx';
import { EmptyState, ErrorState, SkeletonRows } from '../components/States.jsx';
import { SpotName } from '../components/spots/SpotBadge.jsx';
import QuickChips from '../components/map/QuickChips.jsx';
import ActiveFilters from '../components/map/ActiveFilters.jsx';
import SortMenu from '../components/map/SortMenu.jsx';
import SourceFilter from '../components/map/SourceFilter.jsx';
import FiltersPopover from '../components/map/FiltersPopover.jsx';
import { FILTER_KEYS } from '../components/map/useMapFilters.js';
import { useIsMobile } from '../components/map/usePanelState.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { api } from '../lib/api.js';
import { seedSaves } from '../lib/saves.js';
import { formatDistance } from '../lib/format.js';
import { CATEGORIES, DOE_LIBRARY, categoryLabel, featureSentence, pickFeatures, spotOpenState } from '../lib/spots.js';
import { CategoryIcon } from '../lib/categoryIcons.jsx';
import '../styles/map.css';
import '../styles/search.css';

const SORT_PARAM = { distance: 'closest', rating: 'rating', reviews: 'reviews', newest: 'newest', name: 'name' };
const SOURCES = ['all', 'official', 'community'];
const TYPE_DELAY_MS = 250;
// The kinds of place people search for most get their own pill; the rest are in Filters.
const KIND_PILLS = ['library', 'cafe', 'boba', 'lounge', 'outdoor', 'office'];

/**
 * Search every spot by name, building, address, kind of place and feature. The search box, filters and sort
 * live in the URL (?q=&kind=&f=&source=&sort=) so a search can be shared and the back button works.
 * Results come from GET /api/spots (the same matching as the map) with distances from Doe Library.
 */
export default function Search() {
  const { user } = useAuth();
  const units = user?.settings?.map?.units || 'mi';
  const mobile = useIsMobile();
  const [params, setParams] = useSearchParams();

  const q = params.get('q') || '';
  const category = CATEGORIES.some((c) => c.key === params.get('kind')) ? params.get('kind') : '';
  const filters = useMemo(() => (params.get('f') || '').split(',').filter((f) => FILTER_KEYS.includes(f)), [params]);
  const source = SOURCES.includes(params.get('source')) ? params.get('source') : 'all';
  const sort = SORT_PARAM[params.get('sort')] ? params.get('sort') : (q ? 'name' : 'distance');

  const update = useCallback((changes, { push = false } = {}) => {
    setParams((cur) => {
      const next = new URLSearchParams(cur);
      for (const [k, v] of Object.entries(changes)) {
        if (v === '' || v == null || (Array.isArray(v) && !v.length) || (k === 'source' && v === 'all')) next.delete(k);
        else next.set(k, Array.isArray(v) ? v.join(',') : String(v));
      }
      return next;
    }, { replace: !push });
  }, [setParams]);

  // The box updates the URL a moment after typing stops, so every keystroke isn't a request or a history entry.
  const [text, setText] = useState(q);
  useEffect(() => { setText(q); }, [q]);
  useEffect(() => {
    if (text.trim() === q) return undefined;
    const t = setTimeout(() => update({ q: text.trim() }), TYPE_DELAY_MS);
    return () => clearTimeout(t);
  }, [text]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (f) => update({ f: filters.includes(f) ? filters.filter((x) => x !== f) : pickFeatures(filters, [...filters, f]) });
  const setCategory = (c) => update({ kind: c });
  const setSource = (s) => update({ source: s });
  const setSort = (s) => update({ sort: s });
  const clearFilters = () => update({ f: [], kind: '', source: 'all' });
  const clearAll = () => { setText(''); update({ f: [], kind: '', source: 'all', q: '' }); };
  const activeCount = filters.length + (category ? 1 : 0) + (source !== 'all' ? 1 : 0);

  const qs = useMemo(() => {
    const p = new URLSearchParams({ sort: SORT_PARAM[sort], lat: String(DOE_LIBRARY.lat), lng: String(DOE_LIBRARY.lng) });
    if (q) p.set('q', q);
    if (category) p.set('category', category);
    if (source !== 'all') p.set('source', source);
    const features = filters.filter((f) => f !== 'open_now' && f !== 'open_late');
    if (features.length) p.set('features', features.join(','));
    if (filters.includes('open_late')) p.set('open', 'late');
    else if (filters.includes('open_now')) p.set('open', 'now');
    return p.toString();
  }, [q, category, source, filters, sort]);

  const [data, setData] = useState(null);
  const [status, setStatus] = useState('loading'); // loading | ready | error
  const [refreshing, setRefreshing] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    setRefreshing(true);
    api(`/spots?${qs}`, { signal: ctrl.signal })
      .then((d) => { seedSaves('spot', d.spots); setData(d); setStatus('ready'); setRefreshing(false); })
      .catch((err) => { if (err.name !== 'AbortError') { setRefreshing(false); setStatus((s) => (data ? s : 'error')); } });
    return () => ctrl.abort();
  }, [qs, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { document.title = q ? `${q} · Search · CalSpots` : 'Search · CalSpots'; }, [q]);

  const [filtersAnchor, setFiltersAnchor] = useState(null);
  const input = useRef(null);
  const spots = data?.spots || [];
  const narrowed = activeCount > 0 || !!q;
  const noun = spots.length === 1 ? 'spot' : 'spots';
  const summary = q ? `${spots.length} ${noun} for “${q}”` : `${spots.length} ${noun}`;

  return (
    <AppShell>
      <div className="container srch">
        <header className="srch-head">
          <h1 className="display-28">Search</h1>
          <form className="srch-box search" role="search" onSubmit={(e) => { e.preventDefault(); update({ q: text.trim() }, { push: true }); input.current?.blur(); }}>
            <SearchIcon aria-hidden="true" />
            <label htmlFor="srch-q" className="visually-hidden">Search spots</label>
            <input
              ref={input} id="srch-q" className="input" type="search" value={text} onChange={(e) => setText(e.target.value)}
              placeholder="Name, building, street, or what you need (outlets, silent)" autoComplete="off" enterKeyHint="search"
              autoFocus={!q && !mobile} // eslint-disable-line jsx-a11y/no-autofocus
            />
            {text && (
              <button type="button" className="srch-clear" onClick={() => { setText(''); update({ q: '' }); input.current?.focus(); }} aria-label="Clear search">
                <X aria-hidden="true" />
              </button>
            )}
          </form>
        </header>

        <div className="srch-controls">
          <div className="srch-bar">
            <SourceFilter source={source} onSource={setSource} counts={data?.counts} />
            <button type="button" className="map-filters-btn" onClick={(e) => setFiltersAnchor((cur) => (cur ? null : e.currentTarget))} aria-haspopup="dialog" aria-expanded={!!filtersAnchor} aria-label={activeCount ? `Filters, ${activeCount} on` : 'Filters'}>
              <SlidersHorizontal aria-hidden="true" />
              <span className="map-filters-btn__label">Filters</span>
              {activeCount > 0 && <span className="map-count" aria-hidden="true">{activeCount}</span>}
            </button>
          </div>
          <div className="map-quick srch-kinds" role="group" aria-label="Kind of place">
            <button type="button" className="pill" aria-pressed={!category} onClick={() => setCategory('')}>Any kind</button>
            {KIND_PILLS.map((k) => (
              <button key={k} type="button" className="pill" aria-pressed={category === k} onClick={() => setCategory(category === k ? '' : k)}>{categoryLabel(k)}</button>
            ))}
          </div>
          <QuickChips filters={filters} onToggle={toggle} />
          <ActiveFilters filters={filters} category={category} source={source} onToggle={toggle} onCategory={setCategory} onSource={setSource} onClear={clearFilters} />
        </div>

        {status === 'ready' && (
          <div className="map-listhead srch-listhead">
            <p className="label-13" aria-live="polite">{summary}<span className="secondary"> · distances from Doe Library</span></p>
            <SortMenu sort={sort} onSort={setSort} />
          </div>
        )}

        <div className={`srch-results${refreshing && status === 'ready' ? ' is-refreshing' : ''}`} aria-busy={refreshing || undefined}>
          {status === 'loading' && <SkeletonRows count={6} />}
          {status === 'error' && <ErrorState title="Couldn’t load spots" onRetry={() => { setStatus('loading'); setAttempt((n) => n + 1); }}>Check your connection, then try again.</ErrorState>}
          {status === 'ready' && (spots.length ? (
            <ul className="srch-list">
              {spots.map((s) => <li key={s.id}><ResultRow spot={s} units={units} /></li>)}
            </ul>
          ) : (
            <EmptyState
              title={narrowed ? (q ? `No spots match “${q}”` : 'No spots match those filters') : 'No spots yet'}
              action={narrowed
                ? <div className="srch-empty-actions"><button type="button" className="btn btn--secondary" onClick={clearAll}>Clear search and filters</button><Link to="/post/spot" className="btn btn--primary">Add a spot</Link></div>
                : <Link to="/post/spot" className="btn btn--primary">Add a spot</Link>}
            >
              {narrowed ? 'Check the spelling, try a street or building name, or turn a filter off.' : 'Know a good place to study? Add it so others can find it.'}
            </EmptyState>
          ))}
        </div>
      </div>

      {filtersAnchor && (
        <FiltersPopover
          anchor={filtersAnchor} sheet={mobile} onClose={() => setFiltersAnchor(null)}
          filters={filters} onToggle={toggle} category={category} onCategory={setCategory}
          source={source} onSource={setSource} counts={data?.counts} resultCount={spots.length}
          activeCount={activeCount} onClear={clearFilters}
        />
      )}
    </AppShell>
  );
}

/** One result: photo, name with the Featured tag, kind of place, distance, hours now, address and features. */
function ResultRow({ spot, units }) {
  const line2 = [categoryLabel(spot.category, spot.categoryOther), spot.distanceMi != null ? formatDistance(spot.distanceMi, units) : null, spotOpenState(spot).label].filter(Boolean).join(' · ');
  const where = spot.building ? [spot.building, spot.floorOrRoom].filter(Boolean).join(', ') : spot.address;
  return (
    <Link to={`/spots/${spot.id}`} className="srch-row">
      <span className="srch-row__photo" aria-hidden="true">
        {spot.photo?.url ? <img src={spot.photo.url} alt="" loading="lazy" decoding="async" /> : <span className="srch-row__nophoto"><CategoryIcon category={spot.category} size={20} /></span>}
      </span>
      <span className="srch-row__text">
        <SpotName className="srch-row__name" name={spot.name} isOfficial={spot.isOfficial} showTip={false} />
        <span className="srch-row__meta truncate">{line2}</span>
        {where && <span className="srch-row__where truncate">{where}</span>}
        {spot.features?.length > 0 && <span className="srch-row__features">{featureSentence(spot.features)}</span>}
      </span>
    </Link>
  );
}
