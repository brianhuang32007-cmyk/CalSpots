import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Search } from 'lucide-react';
import AppShell from '../components/AppShell.jsx';
import SpotMap from '../components/SpotMap.jsx';
import SpotRow, { Rating } from '../components/SpotRow.jsx';
import { EmptyState, ErrorState, SkeletonRows } from '../components/States.jsx';
import { useToast } from '../components/Toast.jsx';
import { CATEGORY_LABELS, DOE_LIBRARY, FEATURE_LABELS, featureSentence, formatMiles, milesBetween, useSpots } from '../lib/spots.js';

const SORTS = [
  { id: 'nearby', label: 'Nearby' },
  { id: 'top', label: 'Top rated' },
  { id: 'late', label: 'Open late' },
];
const FILTERS = ['outlets', 'quiet', 'wifi', 'group'];

export default function Home() {
  const { status, spots, retry } = useSpots();
  const toast = useToast();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('nearby');
  const [filters, setFilters] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [userPos, setUserPos] = useState(null);
  const [locating, setLocating] = useState(false);

  useEffect(() => { document.title = 'Map · CalCorners'; }, []);

  const origin = userPos || DOE_LIBRARY;

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = spots.map((s) => ({ ...s, distance: milesBetween(origin, s) }));
    if (q) {
      list = list.filter((s) =>
        [s.name, CATEGORY_LABELS[s.category], ...s.features.map((f) => FEATURE_LABELS[f])].join(' ').toLowerCase().includes(q)
      );
    }
    if (filters.length) list = list.filter((s) => filters.every((f) => s.features.includes(f)));
    if (sort === 'late') list = list.filter((s) => s.features.includes('late'));
    list.sort(sort === 'top' ? (a, b) => b.avgRating - a.avgRating || b.ratingCount - a.ratingCount : (a, b) => a.distance - b.distance);
    return list;
  }, [spots, query, filters, sort, origin]);

  const toggle = (f) => setFilters((fs) => (fs.includes(f) ? fs.filter((x) => x !== f) : [...fs, f]));
  const clearAll = () => { setFilters([]); setQuery(''); setSort('nearby'); };

  function locate() {
    if (!navigator.geolocation) return toast('Your browser can’t share location. Showing spots near Doe Library.');
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => { setUserPos({ lat: p.coords.latitude, lng: p.coords.longitude }); setLocating(false); },
      () => { setLocating(false); toast('Location is off, so distances are from Doe Library.'); },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  const summary = (() => {
    const n = results.length;
    const noun = n === 1 ? 'spot' : 'spots';
    if (filters.length === 1) return `${n} ${noun} with ${FEATURE_LABELS[filters[0]].toLowerCase()}`;
    if (filters.length > 1) return `${n} ${noun} match ${filters.length} filters`;
    return `${n} ${noun}`;
  })();

  const preview = (s) => (
    <div className="spot-preview">
      <span className="label-12 secondary">{[CATEGORY_LABELS[s.category], formatMiles(milesBetween(origin, s)), s.hours].filter(Boolean).join(' · ')}</span>
      <p className="display-20">{s.name}</p>
      <span className="row">
        <Rating value={s.avgRating} />
        <span className="body-14 secondary tabular">{s.ratingCount} ratings</span>
      </span>
      {s.features.length > 0 && <span className="body-14 secondary">{featureSentence(s.features)}</span>}
      {s.note && <span className="body-14 secondary">{s.note}</span>}
      <Link to={`/spots/${s.id}`} className="btn btn--primary btn--sm">View spot</Link>
    </div>
  );

  return (
    <AppShell flush>
      <div className="explore">
        <section className="explore__list" aria-labelledby="spots-heading">
          <div className="stack-1">
            <h1 id="spots-heading" className="display-28">Study spots</h1>
            <p className="body-14 secondary">{userPos ? 'Distances from where you are' : 'Distances from Doe Library'}</p>
          </div>

          <div className="search">
            <Search aria-hidden="true" />
            <label htmlFor="spot-search" className="visually-hidden">Search spots</label>
            <input id="spot-search" className="input" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name or try “quiet”" autoComplete="off" />
          </div>

          <div className="segmented" role="radiogroup" aria-label="Sort spots">
            {SORTS.map((s) => (
              <span key={s.id}>
                <input type="radio" id={`sort-${s.id}`} name="sort" value={s.id} checked={sort === s.id} onChange={() => setSort(s.id)} />
                <label htmlFor={`sort-${s.id}`}>{s.label}</label>
              </span>
            ))}
          </div>

          <div className="pill-group" aria-label="Filters">
            {FILTERS.map((f) => (
              <button key={f} type="button" className="pill" aria-pressed={filters.includes(f)} onClick={() => toggle(f)}>
                <Check className="pill__check" aria-hidden="true" />
                {FEATURE_LABELS[f]}
              </button>
            ))}
          </div>

          {status === 'loading' && <SkeletonRows />}
          {status === 'error' && <ErrorState title="Couldn’t load spots" onRetry={retry}>Check your connection, then try again.</ErrorState>}
          {status === 'ready' && (
            <>
              <div className="row row--between">
                <p className="label-13" aria-live="polite">{summary}</p>
                <p className="label-12 secondary">{sort === 'top' ? 'Highest rated first' : 'Closest first'}</p>
              </div>
              {results.length ? (
                <div className="spot-list">
                  {results.map((s) => (
                    <SpotRow key={s.id} spot={s} distance={s.distance} selected={s.id === selectedId} onClick={() => setSelectedId(s.id)} />
                  ))}
                </div>
              ) : (
                <EmptyState
                  title={spots.length ? 'No spots match those filters' : 'No spots yet'}
                  action={spots.length ? <button type="button" className="btn btn--secondary" onClick={clearAll}>Clear filters</button> : <Link to="/post" className="btn btn--primary">Post the first spot</Link>}
                >
                  {spots.length ? 'Try turning a filter off, or search for something broader.' : 'Know a good place to study? Add it so others can find it.'}
                </EmptyState>
              )}
            </>
          )}
        </section>

        <section className="explore__map" aria-label="Map of study spots">
          <SpotMap
            spots={status === 'ready' ? results : []}
            selectedId={selectedId}
            onSelect={setSelectedId}
            userPos={userPos}
            onLocate={locate}
            locating={locating}
            renderPreview={preview}
          />
        </section>
      </div>
    </AppShell>
  );
}
