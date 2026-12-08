import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useToast } from '../Toast.jsx';
import { EmptyState, ErrorState } from '../States.jsx';
import { useAuth } from '../../auth/AuthContext.jsx';
import { getViewerPosition, knownPosition, locationAllowed } from '../discover/position.js';
import CollectionsStrip from './CollectionsStrip.jsx';
import MoreSentinel from './MoreSentinel.jsx';
import SavedEntry from './SavedEntry.jsx';
import SavedSpot from './SavedSpot.jsx';
import SpotFilters from './SpotFilters.jsx';
import { FilterToggle, SearchBox, SortSelect, ViewToggle } from './Toolbar.jsx';
import { useSavedList } from './useSavedList.js';
import { useApiList } from './useApiList.js';

const SORTS = [
  { value: 'recent', label: 'Recently saved' },
  { value: 'closest', label: 'Closest' },
  { value: 'rating', label: 'Highest rated' },
  { value: 'name', label: 'Name A to Z' },
  { value: 'open_first', label: 'Open now first' },
];
const NONE = { categories: [], features: [], open: '', maxMi: '', collection: '' };
const VIEW_KEY = 'calspots.saved.view';
const readView = () => { try { return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid'; } catch { return 'grid'; } };

export default function SpotsTab({ total, onCount }) {
  const { user } = useAuth();
  const toast = useToast();
  const units = user.settings?.map?.units || 'mi';
  const appearance = user.settings?.appearance;
  const [q, setQ] = useState('');
  const [filters, setFilters] = useState(NONE);
  const [sort, setSort] = useState('recent');
  const [view, setViewState] = useState(readView);
  const [showFilters, setShowFilters] = useState(false);
  const [pos, setPos] = useState(knownPosition);
  const collections = useApiList('/collections', 'collections');

  useEffect(() => {
    if (pos) return;
    let live = true;
    locationAllowed().then((ok) => ok && getViewerPosition().then((p) => live && setPos(p)).catch(() => {}));
    return () => { live = false; };
  }, [pos]);

  const setView = (v) => { setViewState(v); try { localStorage.setItem(VIEW_KEY, v); } catch { /* private mode */ } };
  const ask = useCallback(async () => {
    try { const p = await getViewerPosition({ prompt: true }); setPos(p); return p; } catch (err) { toast(err.message); return null; }
  }, [toast]);
  const onSort = async (v) => { if (v === 'closest' && !pos && !(await ask())) return; setSort(v); };
  const onFilters = async (next) => {
    if (next.maxMi && !pos && !(await ask())) return;
    setFilters(next);
  };

  const params = useMemo(() => ({
    type: 'spot', q: q.trim(), category: filters.categories, features: filters.features, open: filters.open,
    collection: filters.collection, sort: sort === 'closest' && !pos ? 'recent' : sort,
    lat: pos?.lat?.toFixed(5), lng: pos?.lng?.toFixed(5), maxMi: pos ? filters.maxMi : '',
  }), [q, filters, sort, pos]);
  const list = useSavedList(params);

  const activeCount = filters.categories.length + filters.features.length + (filters.open ? 1 : 0) + (filters.maxMi ? 1 : 0) + (filters.collection ? 1 : 0);
  const searching = !!q.trim() || activeCount > 0;
  const collMap = useMemo(() => new Map(collections.items.map((c) => [c.id, c])), [collections.items]);
  const clearAll = () => { setFilters(NONE); setQ(''); };
  const activeColl = filters.collection ? collMap.get(filters.collection) : null;

  let body;
  if (list.status === 'loading') {
    body = <SpotsSkeleton view={view} />;
  } else if (list.status === 'error') {
    body = <ErrorState title="Your saved spots didn’t load" onRetry={list.retry}>{list.error}</ErrorState>;
  } else if (!list.items.length) {
    body = searching ? (
      <EmptyState title={activeColl && !q.trim() && activeCount === 1 ? `${activeColl.name} has no spots yet` : 'No saved spot matches that'}
        action={<button type="button" className="btn btn--secondary" onClick={clearAll}>Clear search and filters</button>}>
        {activeColl && activeCount === 1 && !q.trim() ? 'Save a spot, then add it to this collection from its Save menu.' : 'Try fewer filters, or a different word. Only spots you saved are searched.'}
      </EmptyState>
    ) : (
      <EmptyState title="No saved spots yet"
        action={<div className="sav-empty-actions"><Link to="/discover" className="btn btn--primary">Find spots on Discover</Link><Link to="/map" className="btn btn--secondary">Browse the map</Link></div>}>
        Tap Save on a spot you want to come back to. It lands here, with room for a note and a collection.
      </EmptyState>
    );
  } else {
    body = (
      <>
        <ul className={`sav-spots sav-spots--${view} ${list.status === 'refreshing' ? 'is-refreshing' : ''}`} aria-busy={list.status === 'refreshing' || undefined}>
          {list.items.map((it) => (
            <li key={`${it.kind}:${it.id}`}>
              <SavedEntry item={it} onGone={list.remove} onCount={onCount}>
                {(live) => <SavedSpot item={it} note={live.note} collectionIds={live.collectionIds} view={view} units={units} collections={collMap} appearance={appearance} />}
              </SavedEntry>
            </li>
          ))}
        </ul>
        <MoreSentinel next={list.next} more={list.more} onMore={list.loadMore} />
      </>
    );
  }

  return (
    <div className="sav-tab">
      <CollectionsStrip collections={collections.items} status={collections.status} activeId={filters.collection} onAll={() => setFilters((f) => ({ ...f, collection: '' }))} />
      {(total > 0 || searching) && (
        <div className="sav-toolbar">
          <SearchBox value={q} onChange={setQ} label="Search saved spots" placeholder="Search name, building or category" />
          <div className="sav-toolbar__row">
            <FilterToggle open={showFilters} count={activeCount} onClick={() => setShowFilters((v) => !v)} controls="sav-spot-filters" />
            <SortSelect value={sort} options={SORTS} onChange={onSort} />
            <ViewToggle value={view} onChange={setView} />
          </div>
          {showFilters && <SpotFilters id="sav-spot-filters" value={filters} onChange={onFilters} collections={collections.items} onClear={() => setFilters(NONE)} active={activeCount} />}
        </div>
      )}
      {body}
    </div>
  );
}

function SpotsSkeleton({ view }) {
  return (
    <ul className={`sav-spots sav-spots--${view}`} aria-busy="true" aria-label="Loading saved spots">
      {Array.from({ length: view === 'grid' ? 6 : 4 }, (_, i) => (
        <li key={i} className={`sav-spot sav-spot--${view} sav-spot--skel`}>
          <span className="skeleton sav-skel-photo" />
          <div className="sav-spot__body"><span className="skeleton skeleton--title" /><span className="skeleton skeleton--line" /><span className="skeleton skeleton--short" /></div>
        </li>
      ))}
    </ul>
  );
}
