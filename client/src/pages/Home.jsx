import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Bookmark, BookmarkCheck, LoaderCircle, Navigation } from 'lucide-react';
import { metersBetween, startLive, stopLive, useLiveLocation } from '../lib/liveLocation.js';
import AppShell from '../components/AppShell.jsx';
import SpotMap from '../components/SpotMap.jsx';
import { usePublicSessionPins } from '../components/chat/study/mapSessions.jsx'; // study sessions of public groups
import ResizablePanel from '../components/map/ResizablePanel.jsx';
import MapPanel from '../components/map/MapPanel.jsx';
import PanelStrip from '../components/map/PanelStrip.jsx';
import FloatingSearchPill from '../components/map/FloatingSearchPill.jsx';
import FiltersPopover from '../components/map/FiltersPopover.jsx';
import { usePanelState, useIsMobile } from '../components/map/usePanelState.js';
import { useMapFilters } from '../components/map/useMapFilters.js';
import '../styles/map.css';
import { useToast } from '../components/Toast.jsx';
import { useAuth } from '../auth/AuthContext.jsx';
import { api, cached } from '../lib/api.js';
import { formatDistance } from '../lib/format.js';
import { DOE_LIBRARY, categoryLabel, featureSentence, milesBetween, spotOpenState, useSpots } from '../lib/spots.js';

const MEMORIAL_GLADE = { lat: 37.87316, lng: -122.25939 };

export default function Home() {
  const { user } = useAuth();
  const { status, spots, retry } = useSpots();
  const toast = useToast();
  const prefs = user.settings.map;
  const privacy = user.settings.privacy;
  const appearance = user.settings.appearance;
  const accessibility = user.settings.accessibility;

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

  // Upcoming study sessions of public groups, shown as small flags above their spots (additive; the map
  // behaves the same when there are none or the request fails).
  const sessionPins = usePublicSessionPins(appearance);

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

  const f = useMapFilters({ spots, origin, prefs, accessibleOnly: accessibility.accessibleOnly, userId: user.id });
  const { results, query } = f;

  // Left panel (desktop): open / collapsed / closed and its width, remembered per user. Phones use the sheet slot.
  const panel = usePanelState(user.id);
  const mobile = useIsMobile();
  const [filtersAnchor, setFiltersAnchor] = useState(null); // the button that opened the Filters popover
  const [hoverId, setHoverId] = useState(null); // list row under the pointer: its pin is highlighted
  const openFilters = (el) => setFiltersAnchor((cur) => (cur === el ? null : el));
  const closeFilters = useCallback((refocus) => setFiltersAnchor((cur) => { if (refocus && cur?.isConnected) cur.focus(); return null; }), []);
  useEffect(() => { setFiltersAnchor(null); }, [panel.mode, mobile]);

  // "[" shows or hides the list; "/" on a collapsed panel opens it and focuses search. Not while typing.
  const shortcuts = accessibility.shortcuts !== false;
  const focusSearchSoon = useRef(false);
  useEffect(() => {
    if (!shortcuts || mobile) return undefined;
    const onKey = (e) => {
      const t = e.target;
      if (e.metaKey || e.ctrlKey || e.altKey || t?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName) || document.body.classList.contains('modal-open')) return;
      if (e.key === '[') { e.preventDefault(); panel.toggle(); }
      else if (e.key === '/' && panel.mode === 'collapsed') { e.preventDefault(); focusSearchSoon.current = true; panel.open(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shortcuts, mobile, panel]);
  useEffect(() => {
    if (panel.mode === 'open' && focusSearchSoon.current) { focusSearchSoon.current = false; document.getElementById('spot-search')?.focus(); }
  }, [panel.mode]);
  const searchFromStrip = () => { focusSearchSoon.current = true; panel.open(); };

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

  const preview = (s) => (
    <div className="spot-preview">
      <span className="label-12 secondary">{[categoryLabel(s.category, s.categoryOther), formatDistance(milesBetween(origin, s), prefs.units), spotOpenState(s).label].filter(Boolean).join(' · ')}</span>
      <p className="display-20">{s.name}</p>
      {s.features.length > 0 && <span className="body-14 secondary">{featureSentence(s.features)}</span>}
      {(s.description || s.note) && <span className="body-14 secondary">{s.description || s.note}</span>}
      <div className="row wrap">
        <Link to={`/spots/${s.id}`} className="btn btn--primary btn--sm">View spot</Link>
        <button type="button" className="btn btn--secondary btn--sm" aria-pressed={saved.has(s.id)} onClick={() => toggleSave(s)}>
          {saved.has(s.id) ? <BookmarkCheck aria-hidden="true" /> : <Bookmark aria-hidden="true" />}
          {saved.has(s.id) ? 'Saved' : 'Save'}
        </button>
      </div>
    </div>
  );

  const distanceNote = userPos && privacy.sortByDistance ? 'Distances from where you are' : 'Distances from Doe Library'; // Near chip replaces this

  const panelProps = {
    panel, f, status, retry, spotCount: spots.length, units: prefs.units, selectedId, onSelect: select, onHover: setHoverId,
    onFilters: openFilters, filtersOpen: !!filtersAnchor,
    nearSlot: <p className="body-14 secondary map-near">{distanceNote}</p>, // Near chip slot (nearby-search work)
    accessibleNote: accessibility.accessibleOnly ? '“Show only accessible spots” is on, but no spots have accessibility info yet, so all are shown.' : null,
  };
  const pillShown = mobile || panel.mode === 'closed';

  return (
    <AppShell flush>
      <div className="explore" data-layout={mobile ? 'mobile' : 'desktop'}>
        {mobile ? (
          // Phones: the list sits under the map. `.map-sheet` is the slot for the bottom sheet (peek / half / full).
          <div className="map-sheet" data-sheet="half"><MapPanel {...panelProps} mobile /></div>
        ) : (
          <ResizablePanel
            panel={panel}
            strip={<PanelStrip onOpen={panel.open} onSearch={searchFromStrip} onFilters={openFilters} activeCount={f.activeCount} filtersOpen={!!filtersAnchor} count={results.length} />}
          >
            <MapPanel {...panelProps} />
          </ResizablePanel>
        )}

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
            sessionPins={sessionPins}
            highlightId={hoverId}
          />
          {pillShown && (
            <div className="map-overlay map-overlay--top-left">
              <FloatingSearchPill
                query={f.query} onQuery={f.setQuery} activeCount={f.activeCount} onFilters={openFilters} filtersOpen={!!filtersAnchor}
                onShowList={mobile ? null : panel.open} count={results.length}
              />
            </div>
          )}
          {/* Slots for the map-browsing work. Each is empty until it is given content; none overlaps another corner:
              top center (Search this area), card (selected spot or place, bottom left, above the attribution). */}
          <div className="map-overlay map-overlay--top-center" data-slot="top-center" />
          <div className="map-overlay map-overlay--card" data-slot="preview" />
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
      {filtersAnchor && (
        <FiltersPopover
          anchor={filtersAnchor} sheet={mobile} onClose={closeFilters}
          filters={f.filters} onToggle={f.toggle} category={f.category} onCategory={f.setCategory}
          source={f.source} onSource={f.setSource} counts={f.counts} resultCount={results.length}
          activeCount={f.activeCount} onClear={f.clearFilters}
        />
      )}
    </AppShell>
  );
}
