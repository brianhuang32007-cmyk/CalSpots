import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { LoaderCircle, Navigation } from 'lucide-react';
import { isOn } from '../lib/features.js';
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
import NearChip from '../components/map/NearChip.jsx';
import WalkFilter, { WalkRadius } from '../components/map/WalkFilter.jsx';
import PlaceSuggest from '../components/map/PlaceSuggest.jsx';
import DirectionsLayer from '../components/map/DirectionsLayer.jsx';
import DirectionsPanel, { useDirections } from '../components/map/DirectionsPanel.jsx';
import { useNear } from '../components/map/useNear.js';
import '../styles/map.css';
import '../styles/map-near.css';
import { useToast } from '../components/Toast.jsx';
import { useAuth } from '../auth/AuthContext.jsx';
import MapBottomSheet from '../components/map/MapBottomSheet.jsx';
import SpotPreviewCard from '../components/map/SpotPreviewCard.jsx';
import PlaceCard from '../components/map/PlaceCard.jsx';
import { useMapQuery } from '../lib/useMapQuery.js';
import { api } from '../lib/api.js';
import { DOE_LIBRARY } from '../lib/spots.js';

const MEMORIAL_GLADE = { lat: 37.87316, lng: -122.25939 };

export default function Home() {
  const { user } = useAuth();
  const toast = useToast();
  const prefs = user.settings.map;
  const privacy = user.settings.privacy;
  const appearance = user.settings.appearance;
  const accessibility = user.settings.accessibility;

  const [params] = useSearchParams();
  const [selectedId, setSelectedId] = useState(() => params.get('spot')); // /map?spot=… opens that spot (from Saved)
  const [userPos, setUserPos] = useState(null);
  const [locating, setLocating] = useState(false);
  const dir = useDirections(); // walking route to a spot (components/map/DirectionsPanel.jsx)
  const [focus, setFocus] = useState(null);

  // Where the map opens (Settings › Map and Study Preferences).
  const [start] = useState(() => {
    if (prefs.center === 'last' && user.lastMapPosition) return { center: user.lastMapPosition, zoom: user.lastMapPosition.zoom };
    return { center: MEMORIAL_GLADE, zoom: prefs.zoom };
  });

  useEffect(() => { document.title = 'Map · CalSpots'; }, []);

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
    nearApi.wantMe();
    if (liveOn && live.fix) setFlyTarget({ lat: live.fix.lat, lng: live.fix.lng });
    else locate(false);
  };

  // "Near": where distances are measured from (Doe Library, you, a place or a dropped pin) plus the walking-time
  // filter. Fresh on every visit. nearApi.query is { lat, lng, radius? }; the spots query gets it below.
  const extras = isOn('mapSearchExtras'); // place suggestions, Near chip, walk filter + circle, Search this area
  const nearApi = useNear({
    userPos, setUserPos, sortByDistance: privacy.sortByDistance, precise: privacy.preciseLocation, toast,
    onMove: useCallback((pt) => setFocus({ lat: pt.lat, lng: pt.lng, zoom: 16 }), []),
  });
  const { near, origin } = nearApi;

  // Filters live in the browser; the list is whatever the server returns for the visible area plus those filters.
  const f0 = useMapFilters({ prefs, userId: user.id });
  const { query } = f0;
  const [override, setOverride] = useState(null); // { lat, lng, label }: list the spots around a tapped point instead of the area
  const [pin, setPin] = useState(null); // the temporary pin of a tapped point
  // The walking-time circle lists everything inside it (around the Near origin), wherever the map is panned.
  const walkOverride = useMemo(() => (extras && nearApi.radiusM ? { lat: origin.lat, lng: origin.lng, radius: nearApi.radiusM } : null), [extras, nearApi.radiusM, origin]);
  const q = useMapQuery({ params: f0.params, origin, override: override || walkOverride, wholeArea: !extras });
  const results = useMemo(() => {
    let list = q.spots;
    if (!extras) { // plain search: name only, done here (the server is asked for everything)
      const needle = query.trim().toLowerCase();
      if (needle) list = list.filter((s) => (s.name || '').toLowerCase().includes(needle));
    }
    if (isOn('mapKindFilter') && f0.kinds.length) list = list.filter((s) => f0.kinds.includes(s.category));
    if (accessibility.accessibleOnly) list = list.filter((s) => s.accessible !== false); // unknown stays visible
    if (prefs.hideClosed) list = list.filter((s) => s.open?.status !== 'closed');
    return list;
  }, [q.spots, extras, query, f0.kinds, accessibility.accessibleOnly, prefs.hideClosed]);
  const status = q.status; // 'loading' | 'ready' | 'error'
  const f = useMemo(() => ({
    ...f0, results, counts: q.counts,
    summary: extras && nearApi.walk ? `${results.length} ${results.length === 1 ? 'spot' : 'spots'} within a ${nearApi.walk} min walk` : f0.summarize(results.length),
    clearAll: () => { f0.clearAll(); nearApi.setWalk(null); },
  }), [f0, results, q.counts, nearApi.walk, nearApi.setWalk]); // eslint-disable-line react-hooks/exhaustive-deps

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
      if (e.key === '[' && isOn('panelHide')) { e.preventDefault(); panel.toggle(); }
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
  const [picked, setPicked] = useState(null); // a spot chosen from a place card or ?spot=, kept even when it is outside the list
  const [place, setPlace] = useState(null); // { lat, lng, key, status, name, address, inside, near, spotsStatus }
  const [snap, setSnap] = useState('half'); // phone sheet: peek | half | full
  const [sheetH, setSheetH] = useState(0);
  const select = useCallback((id, spot = null) => {
    if (id) dir.clear(); // one card at a time: opening a spot ends the route card
    setSelectedId(id);
    setPicked(spot);
    if (id) {
      setPlace(null);
      setSnap((s) => (s === 'peek' ? 'half' : s));
      api('/me/history/spot', { method: 'POST', body: { spotId: id } }).catch(() => {});
    }
  }, [dir.clear]);

  // /map?spot=<id> (from Saved) may name a spot outside the first area: fetch it and fly there.
  const urlSpot = useRef(params.get('spot'));
  useEffect(() => {
    const id = urlSpot.current;
    if (!id) return;
    urlSpot.current = null;
    api(`/spots/${id}`).then((d) => {
      const sp = d.spot || d;
      if (sp?.lat == null) return;
      setPicked(sp);
      setFocus({ lat: sp.lat, lng: sp.lng, zoom: 17 });
    }).catch(() => {});
  }, []);
  const selectedSpot = useMemo(() => {
    if (!selectedId) return null;
    return results.find((s) => s.id === selectedId) || (picked?.id === selectedId ? picked : null);
  }, [selectedId, results, picked]);
  const mapSpots = useMemo(() => (selectedSpot && !results.some((s) => s.id === selectedSpot.id) ? [...results, selectedSpot] : results), [results, selectedSpot]);

  // Tapping empty map, right-click or long press: look the point up (place name, spots inside, spots near).
  const placeCtrl = useRef(null);
  const openPlace = useCallback(({ lat, lng }) => {
    placeCtrl.current?.abort();
    const ctrl = new AbortController();
    placeCtrl.current = ctrl;
    const key = `place:${lat.toFixed(5)},${lng.toFixed(5)}:${Date.now()}`;
    dir.clear();
    setSelectedId(null);
    setPicked(null);
    setPin({ lat, lng });
    setSnap((s) => (s === 'peek' ? 'half' : s));
    setPlace({ lat, lng, key, status: 'loading', spotsStatus: 'loading', name: '', address: '', inside: [], near: [] });
    const spotsFor = (building) => {
      const qs = new URLSearchParams({ lat: lat.toFixed(6), lng: lng.toFixed(6), radius: '600', limit: '50' });
      if (building) qs.set('building', building);
      return api(`/places/spots?${qs}`, { signal: ctrl.signal });
    };
    api(`/places/reverse?lat=${lat.toFixed(6)}&lng=${lng.toFixed(6)}`, { signal: ctrl.signal })
      .catch((err) => { if (err.name === 'AbortError') throw err; return null; })
      .then((r) => {
        const pl = r?.place;
        const name = pl?.kind && pl.kind !== 'none' ? pl.name || '' : '';
        setPlace((p) => (p?.key === key ? { ...p, status: 'ready', name, address: pl?.address || '' } : p));
        return spotsFor(name);
      })
      .then(async (d) => {
        // Nominatim often answers with something small inside a building (an exhibit, a cafe counter). When the
        // lookup name found no spots inside but a spot with a building sits right at the tap, use that building.
        const close = (d.near || []).find((s) => s.building && s.distanceM != null && s.distanceM <= 50);
        if (!(d.inside || []).length && close) {
          const again = await spotsFor(close.building);
          if ((again.inside || []).length) { setPlace((p) => (p?.key === key ? { ...p, name: close.building } : p)); return again; }
        }
        return d;
      })
      .then((d) => setPlace((p) => (p?.key === key ? { ...p, spotsStatus: 'ready', inside: d.inside || [], near: d.near || [] } : p)))
      .catch((err) => { if (err.name !== 'AbortError') setPlace((p) => (p?.key === key ? { ...p, status: 'ready', spotsStatus: 'ready' } : p)); });
  }, [dir.clear]);
  const closeCard = useCallback(() => { placeCtrl.current?.abort(); setSelectedId(null); setPicked(null); setPlace(null); setPin(null); }, []);
  const seeAllNear = useCallback(() => {
    if (!place) return;
    setOverride({ lat: place.lat, lng: place.lng, label: place.name || 'the dropped pin', radius: 600 });
    setPlace(null);
    setSnap((s) => (s === 'peek' ? 'half' : s));
  }, [place]);
  const clearOverride = useCallback(() => { setOverride(null); setPin(null); }, []);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !document.body.classList.contains('modal-open') && (selectedId || place)) closeCard(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedId, place, closeCard]);

  // Walking directions to a spot: from the place chosen in Near, else your position, else Doe Library. The route card
  // takes the spot card's place, so the spot card closes.
  const resolveFrom = useCallback(async () => {
    if (near.kind === 'place' || near.kind === 'pin') return { lat: near.lat, lng: near.lng, label: near.label };
    if (userPos) return { ...userPos, label: 'your location' };
    const here = await new Promise((resolve) => {
      if (!navigator.geolocation) return resolve(null);
      navigator.geolocation.getCurrentPosition((p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }), () => resolve(null), { enableHighAccuracy: privacy.preciseLocation, timeout: 8000, maximumAge: 60000 });
    });
    return here ? { ...here, label: 'your location' } : { ...DOE_LIBRARY, label: 'Doe Library', prompt: true };
  }, [near, userPos, privacy.preciseLocation]);
  const onDirections = useCallback((spot) => {
    // After the click has finished bubbling: closing the card inside the click would let it reach the map as a tap.
    setTimeout(() => {
      placeCtrl.current?.abort();
      setSelectedId(null); setPicked(null); setPlace(null); setPin(null);
      setSnap((s) => (s === 'peek' ? 'half' : s));
      dir.start(spot, resolveFrom);
    }, 0);
  }, [dir.start, resolveFrom]); // eslint-disable-line react-hooks/exhaustive-deps
  // Began at Doe Library because there was no position, and then a start was chosen in Near: draw it again.
  useEffect(() => { if (dir.state?.from?.prompt && near.kind !== 'default') onDirections(dir.state.spot); }, [near]); // eslint-disable-line react-hooks/exhaustive-deps
  const chooseStart = () => { const chip = document.getElementById('near-chip'); if (chip?.offsetParent) chip.click(); };

  // Search box suggestions: a spot opens on the map, a place becomes the Near origin.
  const suggest = !extras ? null : (
    <PlaceSuggest
      query={query} near={origin}
      onPickSpot={(r) => { f0.setQuery(''); select(r.id); setFocus({ lat: r.lat, lng: r.lng, zoom: 17 }); }}
      onPickPlace={(r) => { f0.setQuery(''); f0.setSort('distance'); nearApi.choosePlace(r); }}
    />
  );

  const moveTimer = useRef(0);
  const onMoveEnd = useCallback((pos) => {
    if (!privacy.rememberMapPosition) return;
    clearTimeout(moveTimer.current);
    moveTimer.current = setTimeout(() => api('/me/map-position', { method: 'PUT', body: pos }).catch(() => {}), 1200);
  }, [privacy.rememberMapPosition]);

  // Where the card goes: next to the pin (popup) when the list panel is showing and the map is wide, in the card
  // corner of the map otherwise, in the bottom sheet on phones.
  const mapEl = useRef(null);
  const [mapW, setMapW] = useState(1000);
  useEffect(() => {
    const el = mapEl.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(() => setMapW(el.clientWidth));
    ro.observe(el);
    setMapW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const cardMode = mobile ? 'sheet' : panel.mode !== 'closed' && mapW >= 720 ? 'popup' : 'slot';
  const cardVariant = cardMode === 'sheet' ? 'sheet' : cardMode;
  const card = useMemo(() => {
    if (selectedSpot) {
      return {
        lat: selectedSpot.lat, lng: selectedSpot.lng, key: `spot:${selectedSpot.id}`,
        node: <SpotPreviewCard spot={selectedSpot} units={prefs.units} variant={cardVariant} onClose={closeCard} onDirections={onDirections} />,
      };
    }
    if (place) {
      return {
        lat: place.lat, lng: place.lng, key: place.key,
        node: <PlaceCard place={place} variant={cardVariant} onClose={closeCard} onUseAsNear={(pl) => nearApi.choosePlace({ name: pl.name || 'Dropped pin', lat: pl.lat, lng: pl.lng }, 'pin')} onSelectSpot={(id) => select(id, [...place.inside, ...place.near].find((s) => s.id === id))} onSeeAll={seeAllNear} />,
      };
    }
    return null;
  }, [selectedSpot, place, prefs.units, cardVariant, closeCard, onDirections, select, seeAllNear]);
  const dismissCard = useCallback((key) => { if (card?.key === key) closeCard(); }, [card, closeCard]);

  const mapCenter = q.view?.center || start.center;
  const addHref = `/post/spot?lat=${mapCenter.lat.toFixed(6)}&lng=${mapCenter.lng.toFixed(6)}`;
  const listNote = override ? (
    <div className="map-note">
      <p className="label-13 truncate">Spots near {override.label}, closest first</p>
      <button type="button" className="map-linkbtn" onClick={clearOverride}>Show this area</button>
    </div>
  ) : q.truncated ? (
    <p className="map-note label-13 secondary">Showing the first {results.length} spots. Zoom in to see the rest.</p>
  ) : null;

  const panelProps = {
    panel, f, status, retry: q.retry, units: prefs.units, selectedId, onSelect: select, onHover: setHoverId,
    onFilters: openFilters, filtersOpen: !!filtersAnchor,
    suggest,
    nearSlot: !extras ? null : (
      <div className="near">
        <NearChip
          near={near} locating={nearApi.locating} pin={isOn('dropPin') ? pin : null} onMe={nearApi.chooseMe} onDefault={nearApi.chooseDefault}
          onPlace={(r) => { f0.setSort('distance'); nearApi.choosePlace(r); }} onPin={isOn('dropPin') ? (p) => nearApi.choosePlace({ name: 'Dropped pin', lat: p.lat, lng: p.lng }, 'pin') : undefined}
        />
        <WalkFilter walk={nearApi.walk} onWalk={nearApi.setWalk} />
      </div>
    ),
    accessibleNote: accessibility.accessibleOnly ? '“Show only accessible spots” is on, but no spots have accessibility info yet, so all are shown.' : null,
    listNote, refreshing: q.refreshing, addHref,
  };
  const pillShown = mobile || panel.mode === 'closed';

  return (
    <AppShell flush>
      <div className="explore" data-layout={mobile ? 'mobile' : 'desktop'} data-pill={pillShown || undefined} data-snap={mobile ? snap : undefined}>
        {!mobile && (
          <ResizablePanel
            panel={panel}
            strip={!isOn('panelHide') ? null : <PanelStrip onOpen={panel.open} onSearch={searchFromStrip} onFilters={openFilters} activeCount={f.activeCount} filtersOpen={!!filtersAnchor} count={results.length} />}
          >
            <MapPanel {...panelProps} />
          </ResizablePanel>
        )}

        <section className="explore__map" aria-label="Map of study spots" ref={mapEl} data-card={cardMode === 'slot' && card ? 'slot' : undefined}>
          <SpotMap
            spots={mapSpots}
            selectedId={selectedId}
            onSelect={select}
            onViewport={q.onViewport}
            onPlace={isOn('dropPin') ? openPlace : undefined}
            placePin={isOn('dropPin') ? pin : null}
            card={card}
            cardMode={cardMode}
            onDismissCard={dismissCard}
            insets={mobile ? { bottom: sheetH } : null}
            focus={focus}
            userPos={userPos}
            livePos={liveOn ? live.fix : null}
            flyTarget={liveOn ? flyTarget : null}
            onLocate={onLocateButton}
            locating={locating}
            center={start.center}
            zoom={start.zoom}
            mapStyle={appearance.mapStyle}
            onMoveEnd={onMoveEnd}
            sessionPins={isOn('groups') ? sessionPins : null}
            highlightId={hoverId}
          >
            {extras && <WalkRadius origin={origin} radiusM={nearApi.radiusM} showPoint={near.kind === 'place' || near.kind === 'pin'} fitKey={`${near.kind}|${near.lat}|${near.lng}`} bottomInset={mobile ? sheetH : 0} />}
            <DirectionsLayer state={dir.state} bottomInset={mobile ? sheetH : 0} />
          </SpotMap>
          {pillShown && (
            <div className="map-overlay map-overlay--top-left">
              <FloatingSearchPill
                query={f.query} onQuery={f.setQuery} suggest={suggest} activeCount={f.activeCount} onFilters={openFilters} filtersOpen={!!filtersAnchor}
                onShowList={mobile ? null : panel.open} count={results.length} kinds={f.kinds} onKind={f.toggleKind}
              />
            </div>
          )}
          {/* Slots for the map-browsing work. Each is empty until it is given content; none overlaps another corner:
              top center (Search this area), card (selected spot or place, bottom left, above the attribution). */}
          <div className="map-overlay map-overlay--top-center" data-slot="top-center">
            {extras && q.stale && !override && !dir.state && (
              <button type="button" className="btn btn--secondary map-area-btn" onClick={q.searchArea}>Search this area</button>
            )}
          </div>
          <div className="map-overlay map-overlay--card" data-slot="preview">{cardMode === 'slot' && !dir.state && card?.node}</div>
          {!mobile && <DirectionsPanel state={dir.state} units={prefs.units} onClear={dir.clear} onChooseStart={chooseStart} />}
          {isOn('groups') && <div className="live-share">
            <button type="button" className={`live-share__button ${liveOn ? 'is-on' : ''}`} aria-pressed={liveOn} onClick={toggleLive}>
              {live.status === 'starting' ? <LoaderCircle className="spin" aria-hidden="true" /> : liveOn ? <span className="live-share__dot" aria-hidden="true" /> : <Navigation aria-hidden="true" />}
              <span>{live.status === 'starting' ? 'Finding you…' : liveOn ? 'Sharing live location' : 'Share live location'}</span>
              {liveOn && <span className="live-share__stop">Stop</span>}
            </button>
            {liveOn && live.fix && <p className="live-share__note" role="status">Only you can see your dot{live.fix.accuracy > 50 ? ` · accurate to about ${live.fix.accuracy} m` : ''}</p>}
          </div>}
        </section>
        {mobile && (
          <MapBottomSheet snap={snap} onSnap={setSnap} title={dir.state ? `Walk to ${dir.state.spot.name}` : card ? (selectedSpot?.name || place?.name || 'Dropped pin') : f.summary} onHeight={setSheetH}>
            {dir.state ? <DirectionsPanel variant="sheet" state={dir.state} units={prefs.units} onClear={dir.clear} /> : card ? card.node : <MapPanel {...panelProps} mobile />}
          </MapBottomSheet>
        )}
      </div>
      {filtersAnchor && isOn('filters') && (
        <FiltersPopover
          anchor={filtersAnchor} sheet={mobile} onClose={closeFilters}
          filters={f.filters} onToggle={f.toggle} category={f.category} onCategory={f.setCategory}
          source={f.source} onSource={f.setSource} counts={q.counts} resultCount={results.length}
          activeCount={f.activeCount} onClear={f.clearFilters}
        />
      )}
    </AppShell>
  );
}
