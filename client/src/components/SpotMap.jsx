import { useEffect, useMemo, useRef } from 'react';
import L from 'leaflet';
import { Circle, MapContainer, Marker, Popup, TileLayer, useMap } from 'react-leaflet';
import { LocateFixed, Minus, Plus } from 'lucide-react';
import 'leaflet/dist/leaflet.css';
import '../styles/live-location.css';
import { useResolvedTheme } from '../lib/theme.js';
import { prefersReducedMotion } from '../lib/prefs.js';
import ClusterLayer from './map/ClusterLayer.jsx';
import { dropIcon, sessionIcon } from './map/pinIcon.js';
import { tileLayerProps, darkTilesAreNative } from './map/tiles.js';

// OpenStreetMap's standard map tiles (full color; recolored for the Berkeley theme and dark map in app.css).
// Pins come from our own /api/spots.
export const CAMPUS_CENTER = { lat: 37.8722, lng: -122.2578 };

const youIcon = L.divIcon({ className: 'pin-icon', html: '<span class="location-dot"></span>', iconSize: null });
// Live location: a blue dot with a soft pulse, like a phone's maps app.
const liveIcon = L.divIcon({ className: 'pin-icon', html: '<span class="live-dot"><span class="live-dot__pulse"></span></span>', iconSize: null });

// Moves the program makes (fly to a place, list click, panel resize) are marked so the list reloads by itself;
// moves the person makes only offer "Search this area".
const PROG_MS = 1500;
const markProg = (prog) => { prog.current = Date.now() + PROG_MS; };

function FlyTo({ target, prog }) {
  const map = useMap();
  useEffect(() => {
    if (!target) return;
    markProg(prog);
    const z = Math.max(map.getZoom(), target.zoom || 16);
    if (prefersReducedMotion()) map.setView([target.lat, target.lng], z, { animate: false });
    else map.flyTo([target.lat, target.lng], z, { duration: 0.6 });
  }, [map, target]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

/**
 * Keeps the map right when its box changes size (the list panel is dragged, collapsed or closed):
 * re-measures it so no grey strips appear, and keeps the same point in the middle.
 */
function ResizeSync({ prog }) {
  const map = useMap();
  useEffect(() => {
    const el = map.getContainer();
    let center = map.getCenter();
    let zoom = map.getZoom();
    let size = `${el.clientWidth}x${el.clientHeight}`;
    let frame = 0;
    const remember = () => { center = map.getCenter(); zoom = map.getZoom(); };
    map.on('moveend', remember);
    const ro = new ResizeObserver(() => {
      const now = `${el.clientWidth}x${el.clientHeight}`;
      if (now === size) return;
      size = now;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        markProg(prog);
        map.invalidateSize({ pan: false });
        map.setView(center, zoom, { animate: false });
      });
    });
    ro.observe(el);
    return () => { map.off('moveend', remember); ro.disconnect(); cancelAnimationFrame(frame); };
  }, [map]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

/**
 * Reports the visible area after every move: onMoveEnd (remember position) and onViewport (area loading).
 * `insets.bottom` is the part of the map a bottom sheet covers; it is left out of the area. Any pointer, wheel or
 * key input on the map clears the "program moved it" mark.
 */
function MoveWatcher({ onMoveEnd, onViewport, insets, prog }) {
  const map = useMap();
  const insetsRef = useRef(insets);
  insetsRef.current = insets;
  useEffect(() => {
    const el = map.getContainer();
    const report = () => {
      const c = map.getCenter();
      onMoveEnd?.({ lat: c.lat, lng: c.lng, zoom: map.getZoom() });
      if (!onViewport) return;
      const size = map.getSize();
      const bottom = Math.min(insetsRef.current?.bottom || 0, size.y * 0.8);
      const nw = map.containerPointToLatLng([0, 0]);
      const se = map.containerPointToLatLng([size.x, size.y - bottom]);
      const centre = map.containerPointToLatLng([size.x / 2, (size.y - bottom) / 2]);
      onViewport({ bbox: [nw.lng, se.lat, se.lng, nw.lat], zoom: map.getZoom(), center: { lat: centre.lat, lng: centre.lng } }, { user: Date.now() > prog.current });
    };
    const userInput = () => { prog.current = 0; };
    const popupMoved = () => markProg(prog); // a popup's own autopan is not the person moving the map
    map.on('popupopen', popupMoved);
    map.on('moveend', report);
    ['pointerdown', 'wheel', 'keydown'].forEach((t) => el.addEventListener(t, userInput, { passive: true }));
    map.whenReady(report);
    return () => { map.off('popupopen', popupMoved); map.off('moveend', report); ['pointerdown', 'wheel', 'keydown'].forEach((t) => el.removeEventListener(t, userInput)); };
  }, [map, onMoveEnd, onViewport, prog]);
  // the sheet changed height: the visible area changed with it
  useEffect(() => { if (insets) map.fire('moveend'); }, [map, insets?.bottom]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

/** Session labels show at zoom 17 and closer: the map gets a class the CSS reads. */
function ZoomClass() {
  const map = useMap();
  useEffect(() => {
    const el = map.getContainer();
    const set = () => el.classList.toggle('is-zoomed-in', map.getZoom() >= 17);
    set();
    map.on('zoomend', set);
    return () => { map.off('zoomend', set); el.classList.remove('is-zoomed-in'); };
  }, [map]);
  return null;
}

/**
 * Taps on empty map, right-clicks and long presses (touch, 500 ms) report a point: onPlace({ lat, lng }).
 * The click that follows a long press is swallowed.
 */
function PlaceTaps({ onPlace }) {
  const map = useMap();
  const ref = useRef(onPlace);
  ref.current = onPlace;
  useEffect(() => {
    const el = map.getContainer();
    let timer = 0;
    let start = null;
    let swallow = 0;
    const skip = (t) => t?.closest?.('.map-controls, .leaflet-marker-icon, .leaflet-popup, .leaflet-control');
    const cancel = () => { clearTimeout(timer); start = null; };
    const down = (e) => {
      if (e.pointerType === 'mouse' || !e.isPrimary || skip(e.target)) return;
      start = { x: e.clientX, y: e.clientY };
      const pt = map.mouseEventToLatLng(e);
      timer = setTimeout(() => { swallow = Date.now() + 700; start = null; ref.current?.({ lat: pt.lat, lng: pt.lng, via: 'press' }); }, 500);
    };
    const move = (e) => { if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) cancel(); };
    const click = (e) => { if (Date.now() > swallow) ref.current?.({ lat: e.latlng.lat, lng: e.latlng.lng, via: 'tap' }); };
    const ctx = (e) => {
      if (skip(e.originalEvent?.target)) return;
      L.DomEvent.preventDefault(e.originalEvent);
      if (e.originalEvent.pointerType === 'touch' || Date.now() < swallow) return; // a long press is handled above
      ref.current?.({ lat: e.latlng.lat, lng: e.latlng.lng, via: 'contextmenu' });
    };
    const block = (e) => { if (!skip(e.target)) e.preventDefault(); };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    ['pointerup', 'pointercancel'].forEach((t) => el.addEventListener(t, cancel));
    el.addEventListener('contextmenu', block);
    map.on('movestart zoomstart', cancel);
    map.on('click', click);
    map.on('contextmenu', ctx);
    return () => {
      cancel();
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      ['pointerup', 'pointercancel'].forEach((t) => el.removeEventListener(t, cancel));
      el.removeEventListener('contextmenu', block);
      map.off('movestart zoomstart', cancel);
      map.off('click', click);
      map.off('contextmenu', ctx);
    };
  }, [map]);
  return null;
}

/** The card next to its point. (react-leaflet reopens a Popup whenever its `position` array changes identity, so it is memoized.) */
function CardPopup({ card, still, onDismiss }) {
  const position = useMemo(() => [card.lat, card.lng], [card.lat, card.lng]);
  const handlers = useMemo(() => ({ remove: () => onDismiss?.(card.key) }), [onDismiss, card.key]);
  return (
    <Popup position={position} closeButton={false} closeOnClick={false} offset={POPUP_OFFSET} autoPanPadding={POPUP_PAD} className="cs-popup" autoPan={!still} eventHandlers={handlers}>
      {card.node}
    </Popup>
  );
}
const POPUP_OFFSET = [0, -18];
const POPUP_PAD = [24, 88];

/** Keeps a selected pin out from under the card: card = { lat, lng, key }; padding from where the card sits. */
function KeepVisible({ card, mode, insets, prog, still }) {
  const map = useMap();
  useEffect(() => {
    if (!card || mode === 'popup') return undefined;
    // Wait a frame so the card has its real height, then pan the point clear of it.
    const t = setTimeout(() => {
      const size = map.getSize();
      const slot = map.getContainer().parentElement?.querySelector('.map-overlay--card');
      const cover = mode === 'sheet' ? (insets?.bottom || 0) : (slot?.offsetHeight || 0) + 40;
      const bottom = Math.min(cover + 36, size.y - 120);
      markProg(prog);
      map.panInside([card.lat, card.lng], { paddingTopLeft: [24, 84], paddingBottomRight: [24, Math.max(bottom, 40)], animate: !still });
    }, 60);
    return () => clearTimeout(t);
  }, [map, card?.key, mode]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

/**
 * Trackpad pinch zoom without hijacking page scroll: browsers report a pinch as a wheel event with
 * ctrlKey set (Safari also sends gesture events), so only those zoom the map. A plain two-finger
 * scroll still scrolls the page.
 */
function PinchZoom() {
  const map = useMap();
  useEffect(() => {
    const el = map.getContainer();
    let pending = 0;
    let frame = 0;
    let anchor = null;
    const apply = () => {
      frame = 0;
      const next = Math.min(map.getMaxZoom(), Math.max(map.getMinZoom(), map.getZoom() + pending));
      pending = 0;
      map.setZoomAround(anchor, next, { animate: false });
    };
    const onWheel = (e) => {
      if (!e.ctrlKey) return; // normal scrolling: leave it to the page
      e.preventDefault();
      anchor = map.mouseEventToContainerPoint(e);
      pending += -e.deltaY * 0.012;
      if (!frame) frame = requestAnimationFrame(apply);
    };
    let startZoom = 0;
    const onGestureStart = (e) => { e.preventDefault(); startZoom = map.getZoom(); };
    const onGestureChange = (e) => {
      e.preventDefault();
      const next = Math.min(map.getMaxZoom(), Math.max(map.getMinZoom(), startZoom + Math.log2(e.scale)));
      map.setZoomAround(map.mouseEventToContainerPoint(e), next, { animate: false });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('gesturestart', onGestureStart);
    el.addEventListener('gesturechange', onGestureChange);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('gesturestart', onGestureStart);
      el.removeEventListener('gesturechange', onGestureChange);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [map]);
  return null;
}

function Controls({ onLocate, locating }) {
  const map = useMap();
  const ref = useRef(null);
  useEffect(() => {
    if (!ref.current) return;
    L.DomEvent.disableClickPropagation(ref.current);
    L.DomEvent.disableScrollPropagation(ref.current);
  }, []);
  return (
    <div className="map-controls" ref={ref}>
      <div className="map-zoom">
        <button type="button" className="icon-btn" onClick={() => map.zoomIn()} aria-label="Zoom in"><Plus aria-hidden="true" /></button>
        <button type="button" className="icon-btn" onClick={() => map.zoomOut()} aria-label="Zoom out"><Minus aria-hidden="true" /></button>
      </div>
      {onLocate && (
        <button type="button" className="icon-btn map-locate" onClick={onLocate} aria-label="Show spots near me" aria-busy={locating || undefined}>
          <LocateFixed aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

/**
 * Campus map of study spots; each pin shows what kind of place it is.
 * scrollZoom=false keeps the mouse wheel for page scrolling and zooms only on trackpad pinch.
 * interactive=false renders a still preview.
 * sessionPins (optional): [{ id, lat, lng, label, title, popup }] extra markers for upcoming public
 * study sessions (see components/chat/study/mapSessions.jsx); they never change the spot pins.
 *
 * Map browsing (Home):
 *   onViewport(view, { user })  visible area after every move (lib/useMapQuery.js)
 *   onPlace({ lat, lng, via })  tap on empty map, right-click or long press
 *   placePin                    { lat, lng } temporary pin for the tapped point
 *   card                        { lat, lng, key, node } what is open for the selected spot or place; `cardMode`
 *                               'popup' anchors it to the point with a popup, 'slot' / 'sheet' only keeps the point visible
 *                               (Home draws the card in the preview slot or the bottom sheet)
 *   onDismissCard(key)          the popup closed by itself (Escape): clear the selection if `key` is still the open card
 *   insets                      { bottom } px of the map a bottom sheet covers
 *   focus                       { lat, lng, zoom? } fly there (a new object each time)
 *   children                    extra react-leaflet layers (route, walk circle, ...)
 */
export default function SpotMap({
  spots, selectedId = null, onSelect, userPos = null, livePos = null, flyTarget = null, onLocate, locating, interactive = true,
  center = CAMPUS_CENTER, zoom = 17, scrollZoom = true, mapStyle = 'standard', onMoveEnd, sessionPins = null, highlightId = null,
  onViewport, onPlace, placePin = null, card = null, cardMode = 'popup', insets = null, focus = null, onDismissCard, children,
}) {
  const theme = useResolvedTheme();
  const still = prefersReducedMotion();
  // Map style: "dark" always dark; "standard" follows the page theme (light, or navy for Berkeley);
  // "minimal" is a quiet gray map. Classes: spot-map--light|berkeley|dark|minimal-light|minimal-berkeley.
  const look = mapStyle === 'dark' ? 'dark' : mapStyle === 'minimal' ? `minimal-${theme}` : theme;
  const prog = useRef(0);
  const sessionIcons = useMemo(() => Object.fromEntries((sessionPins || []).map((p) => [p.id, sessionIcon(p.label)])), [sessionPins]);

  return (
    <MapContainer
      center={[center.lat, center.lng]}
      zoom={zoom}
      minZoom={13}
      zoomAnimation={!still}
      fadeAnimation={!still}
      markerZoomAnimation={!still}
      maxZoom={19}
      zoomSnap={0.25}
      zoomDelta={0.5}
      wheelPxPerZoomLevel={90}
      zoomControl={false}
      attributionControl
      dragging={interactive}
      scrollWheelZoom={interactive && scrollZoom}
      doubleClickZoom={interactive}
      touchZoom={interactive}
      boxZoom={interactive}
      keyboard={interactive}
      className={`spot-map spot-map--${look}${darkTilesAreNative(look === 'dark') ? ' spot-map--tiles-dark' : ''}`}
    >
      <TileLayer {...tileLayerProps({ dark: look === 'dark' })} />
      <ResizeSync prog={prog} />
      <ZoomClass />
      {interactive && !scrollZoom && <PinchZoom />}
      {(onMoveEnd || onViewport) && <MoveWatcher onMoveEnd={onMoveEnd} onViewport={onViewport} insets={insets} prog={prog} />}
      {interactive && onPlace && <PlaceTaps onPlace={onPlace} />}
      {interactive && <Controls onLocate={onLocate} locating={locating} />}
      {(flyTarget || userPos) && <FlyTo target={flyTarget || userPos} prog={prog} />}
      {focus && <FlyTo target={focus} prog={prog} />}
      {userPos && !livePos && <Marker position={[userPos.lat, userPos.lng]} icon={youIcon} interactive={false} keyboard={false} />}
      {livePos && livePos.accuracy > 8 && (
        <Circle center={[livePos.lat, livePos.lng]} radius={livePos.accuracy} pathOptions={{ className: 'live-accuracy', interactive: false }} />
      )}
      {livePos && <Marker position={[livePos.lat, livePos.lng]} icon={liveIcon} interactive={false} keyboard={false} zIndexOffset={2000} />}
      {interactive && sessionPins?.map((p) => (
        <Marker
          key={p.id} position={[p.lat, p.lng]} icon={sessionIcons[p.id]} title={p.title} alt={p.title} zIndexOffset={-1000}
          eventHandlers={{
            popupopen: (e) => e.target.getElement()?.querySelector('.pin--session')?.classList.add('is-open'),
            popupclose: (e) => e.target.getElement()?.querySelector('.pin--session')?.classList.remove('is-open'),
          }}
        >
          <Popup closeButton={false} offset={[0, -44]} autoPanPadding={[24, 24]} className="cs-popup" autoPan={!still}>
            {p.popup}
          </Popup>
        </Marker>
      ))}
      <ClusterLayer spots={spots} selectedId={selectedId} hoverId={highlightId} onSelect={interactive ? onSelect : undefined} still={still} />
      {placePin && <Marker position={[placePin.lat, placePin.lng]} icon={dropIcon} interactive={false} keyboard={false} zIndexOffset={900} />}
      {interactive && card && cardMode === 'popup' && (
        <CardPopup key={card.key} card={card} still={still} onDismiss={onDismissCard} />
      )}
      {interactive && card && <KeepVisible card={card} mode={cardMode} insets={insets} prog={prog} still={still} />}
      {children}
    </MapContainer>
  );
}
