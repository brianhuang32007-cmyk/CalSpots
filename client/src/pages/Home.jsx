import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Bookmark, BookmarkCheck, Check, LoaderCircle, Navigation, Search } from 'lucide-react';
import { metersBetween, startLive, stopLive, useLiveLocation } from '../lib/liveLocation.js';
import AppShell from '../components/AppShell.jsx';
import SpotMap from '../components/SpotMap.jsx';
import SpotRow from '../components/SpotRow.jsx';
import { EmptyState, ErrorState, SkeletonRows } from '../components/States.jsx';
import { useToast } from '../components/Toast.jsx';
import { useAuth } from '../auth/AuthContext.jsx';
import { api, cached } from '../lib/api.js';
import { useSlidingIndicator } from '../lib/useSlidingIndicator.js';
import { formatDistance } from '../lib/format.js';
import { CATEGORY_LABELS, DOE_LIBRARY, FEATURE_LABELS, featureSentence, milesBetween, useSpots } from '../lib/spots.js';

const SORTS = [
  { id: 'nearby', label: 'Nearby' },
  { id: 'late', label: 'Open late' },
];
const FILTERS = ['outlets', 'quiet', 'wifi', 'group', 'late'];
const MEMORIAL_GLADE = { lat: 37.87316, lng: -122.25939 };

export default function Home() {
  const { user } = useAuth();
  const { status, spots, retry } = useSpots();
  const toast = useToast();
  const prefs = user.settings.map;
  const privacy = user.settings.privacy;
  const appearance = user.settings.appearance;
  const accessibility = user.settings.accessibility;

  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('nearby');
  const sortRef = useRef(null);
  useSlidingIndicator(sortRef, 'input:checked + label', [sort]);
  const [filters, setFilters] = useState(() => prefs.defaultFilters);
  const [params] = useSearchParams();
  const [selectedId, setSelectedId] = useState(() => params.get('spot')); // /map?spot=… opens that spot (from Saved)
  const [userPos, setUserPos] = useState(null);
  const [locating, setLocating] = useState(false);
  const [saved, setSaved] = useState(() => new Set(cached('/me/saved')?.spots.map((s) => s.id)));

  // Where the map opens (Settings › Map and Study Preferences).
  const [start] = useState(() => {
    if (prefs.center === 'last' && user.lastMapPosition) return { center: user.lastMapPosition, zoom: user.lastMapPosition.zoom };
    return { center: MEMORIAL_GLADE, zoom: prefs.zoom };
  });

  useEffect(() => { document.title = 'Map · CalSpots'; }, []);
  useEffect(() => { api('/me/saved').then((d) => setSaved(new Set(d.spots.map((s) => s.id)))).catch(() => {}); }, []);

  const locate = useCallback((quiet = false) => {
    if (!navigator.geolocation) return quiet || toast('Your browser can’t share location. Showing spots near Doe Library.');
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => { setUserPos({ lat: p.coords.latitude, lng: p.coords.longitude }); setLocating(false); },
      () => { setLocating(false); if (!quiet) toast('Location is off, so distances are from Doe Library.'); },
      { enableHighAccuracy: privacy.preciseLocation, timeout: 10000, maximumAge: 60000 }
    );
  }, [privacy.preciseLocation, toast]);

  useEffect(() => { if (prefs.center === 'location') locate(true); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Share live location: the dot follows you. The map moves to you once when it starts (and when
  // you press the locate button), not on every step, so you can still look around.
  const live = useLiveLocation();
  const liveOn = live.status === 'starting' || live.status === 'on' || live.status === 'unavailable';
  const [flyTarget, setFlyTarget] = useState(null);
  const flownThisTime = useRef(false);
  useEffect(() => {
    if (!live.fix) return;
    const here = { lat: live.fix.lat, lng: live.fix.lng };
    if (!flownThisTime.current) { flownThisTime.current = true; setFlyTarget(here); }
    // Re-sort distances only after you've actually moved, so the list doesn't jitter.
    setUserPos((p) => (!p || metersBetween(p, here) > 40 ? here : p));
  }, [live.fix]);
  useEffect(() => {
    if (live.status === 'denied') { toast('Location is blocked for CalSpots. Click the icon at the left of the address bar, allow Location, then try again.'); stopLive(); }
    if (live.status === 'unsupported') { toast('This browser can’t share your location.'); stopLive(); }
    if (live.status === 'off' || live.status === 'denied') { flownThisTime.current = false; setFlyTarget(null); }
  }, [live.status, toast]);
  const toggleLive = () => (liveOn ? stopLive() : startLive());
  const onLocateButton = () => {
    if (liveOn && live.fix) setFlyTarget({ lat: live.fix.lat, lng: live.fix.lng });
    else locate(false);
  };

  // Distances come from you only if you allow it; otherwise from Doe Library.
  const origin = userPos && privacy.sortByDistance ? userPos : DOE_LIBRARY;

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = spots.map((s) => ({ ...s, distance: milesBetween(origin, s) }));
    if (prefs.sources !== 'all') list = list.filter((s) => (s.source || 'seed') === prefs.sources);
    if (accessibility.accessibleOnly) list = list.filter((s) => s.accessible !== false); // unknown stays visible
    if (q) {
      list = list.filter((s) => [s.name, CATEGORY_LABELS[s.category], ...s.features.map((f) => FEATURE_LABELS[f])].join(' ').toLowerCase().includes(q));
    }
    if (filters.length) list = list.filter((s) => filters.every((f) => s.features.includes(f)));
    if (sort === 'late') list = list.filter((s) => s.features.includes('late'));
    if (prefs.sortBy === 'newest') list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    else list.sort((a, b) => a.distance - b.distance); // rating sorts fall back to distance until spots have ratings
    return list;
  }, [spots, query, filters, sort, origin, prefs.sources, prefs.sortBy, accessibility.accessibleOnly]);

  const toggle = (f) => setFilters((fs) => (fs.includes(f) ? fs.filter((x) => x !== f) : [...fs, f]));
  const clearAll = () => { setFilters([]); setQuery(''); setSort('nearby'); };

  // History: searches (after a pause) and opened spots, so they can be cleared in Privacy and Location.
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return undefined;
    const t = setTimeout(() => api('/me/history/search', { method: 'POST', body: { q } }).catch(() => {}), 1500);
    return () => clearTimeout(t);
  }, [query]);
  const select = (id) => {
    setSelectedId(id);
    if (id) api('/me/history/spot', { method: 'POST', body: { spotId: id } }).catch(() => {});
  };

  const moveTimer = useRef(0);
  const onMoveEnd = useCallback((pos) => {
    if (!privacy.rememberMapPosition) return;
    clearTimeout(moveTimer.current);
    moveTimer.current = setTimeout(() => api('/me/map-position', { method: 'PUT', body: pos }).catch(() => {}), 1200);
  }, [privacy.rememberMapPosition]);

  const toggleSave = async (s) => {
    const isSaved = saved.has(s.id);
    setSaved((set) => { const n = new Set(set); if (isSaved) n.delete(s.id); else n.add(s.id); return n; });
    try {
      await api(`/me/saved/${s.id}`, { method: isSaved ? 'DELETE' : 'PUT' });
      toast(isSaved ? `Removed ${s.name} from saved` : `Saved ${s.name}`);
    } catch (err) {
      setSaved((set) => { const n = new Set(set); if (isSaved) n.add(s.id); else n.delete(s.id); return n; });
      toast(err.message);
    }
  };

  const summary = (() => {
    const n = results.length;
    const noun = n === 1 ? 'spot' : 'spots';
    if (filters.length === 1) return `${n} ${noun} with ${FEATURE_LABELS[filters[0]].toLowerCase()}`;
    if (filters.length > 1) return `${n} ${noun} match ${filters.length} filters`;
    return `${n} ${noun}`;
  })();

  const preview = (s) => (
    <div className="spot-preview">
      <span className="label-12 secondary">{[CATEGORY_LABELS[s.category], formatDistance(milesBetween(origin, s), prefs.units), s.hours].filter(Boolean).join(' · ')}</span>
      <p className="display-20">{s.name}</p>
      {s.features.length > 0 && <span className="body-14 secondary">{featureSentence(s.features)}</span>}
      {s.note && <span className="body-14 secondary">{s.note}</span>}
      <div className="row wrap">
        <Link to={`/spots/${s.id}`} className="btn btn--primary btn--sm">View spot</Link>
        <button type="button" className="btn btn--secondary btn--sm" aria-pressed={saved.has(s.id)} onClick={() => toggleSave(s)}>
          {saved.has(s.id) ? <BookmarkCheck aria-hidden="true" /> : <Bookmark aria-hidden="true" />}
          {saved.has(s.id) ? 'Saved' : 'Save'}
        </button>
      </div>
    </div>
  );

  const distanceNote = userPos && privacy.sortByDistance ? 'Distances from where you are' : 'Distances from Doe Library';

  return (
    <AppShell flush>
      <div className="explore">
        <section className="explore__list" aria-labelledby="spots-heading">
          <div className="stack-1">
            <h1 id="spots-heading" className="display-28">Study spots</h1>
            <p className="body-14 secondary">{distanceNote}</p>
          </div>

          <div className="search">
            <Search aria-hidden="true" />
            <label htmlFor="spot-search" className="visually-hidden">Search spots</label>
            <input id="spot-search" className="input" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name or try “quiet”" autoComplete="off" />
          </div>

          <div className="segmented slide-ind slide-ind--pill" role="radiogroup" aria-label="Show" ref={sortRef}>
            {SORTS.map((s) => (
              <span key={s.id}>
                <input type="radio" id={`sort-${s.id}`} name="sort" value={s.id} checked={sort === s.id} onChange={() => setSort(s.id)} />
                <label htmlFor={`sort-${s.id}`}>{s.label}</label>
              </span>
            ))}
          </div>

          <div className="pill-group" aria-label="Filters">
            {FILTERS.filter((f) => f !== 'late').map((f) => (
              <button key={f} type="button" className="pill" aria-pressed={filters.includes(f)} onClick={() => toggle(f)}>
                <Check className="pill__check" aria-hidden="true" />
                {FEATURE_LABELS[f]}
              </button>
            ))}
          </div>

          {accessibility.accessibleOnly && (
            <p className="form-alert">“Show only accessible spots” is on, but no spots have accessibility info yet, so all are shown.</p>
          )}

          {status === 'loading' && <SkeletonRows />}
          {status === 'error' && <ErrorState title="Couldn’t load spots" onRetry={retry}>Check your connection, then try again.</ErrorState>}
          {status === 'ready' && (
            <>
              <div className="row row--between">
                <p className="label-13" aria-live="polite">{summary}</p>
                <p className="label-12 secondary">{prefs.sortBy === 'newest' ? 'Newest first' : 'Closest first'}</p>
              </div>
              {results.length ? (
                <div className="spot-list">
                  {results.map((s) => (
                    <SpotRow key={s.id} spot={s} distance={s.distance} units={prefs.units} selected={s.id === selectedId} onClick={() => select(s.id)} />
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
            onSelect={select}
            userPos={userPos}
            livePos={liveOn ? live.fix : null}
            flyTarget={liveOn ? flyTarget : null}
            onLocate={onLocateButton}
            locating={locating}
            renderPreview={preview}
            center={start.center}
            zoom={start.zoom}
            mapStyle={appearance.mapStyle}
            onMoveEnd={onMoveEnd}
          />
          <div className="live-share">
            <button type="button" className={`live-share__button ${liveOn ? 'is-on' : ''}`} aria-pressed={liveOn} onClick={toggleLive}>
              {live.status === 'starting' ? <LoaderCircle className="spin" aria-hidden="true" /> : liveOn ? <span className="live-share__dot" aria-hidden="true" /> : <Navigation aria-hidden="true" />}
              <span>{live.status === 'starting' ? 'Finding you…' : liveOn ? 'Sharing live location' : 'Share live location'}</span>
              {liveOn && <span className="live-share__stop">Stop</span>}
            </button>
            {liveOn && live.fix && <p className="live-share__note" role="status">Only you can see your dot{live.fix.accuracy > 50 ? ` · accurate to about ${live.fix.accuracy} m` : ''}</p>}
          </div>
        </section>
      </div>
    </AppShell>
  );
}
