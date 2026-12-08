import { useEffect, useMemo, useRef } from 'react';
import L from 'leaflet';
import { Circle, MapContainer, Marker, Popup, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import { LocateFixed, Minus, Plus } from 'lucide-react';
import 'leaflet/dist/leaflet.css';
import '../styles/live-location.css';
import { useResolvedTheme } from '../lib/theme.js';
import { prefersReducedMotion } from '../lib/prefs.js';
import { categoryLabel } from '../lib/spots.js';
import { categoryIconSvg } from '../lib/categoryIcons.jsx';

// OpenStreetMap's standard map tiles (full color; recolored for the Berkeley theme and dark map in app.css).
// Pins come from our own /api/spots.
const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
export const CAMPUS_CENTER = { lat: 37.8722, lng: -122.2578 };

const pinIcon = (category, selected) =>
  L.divIcon({
    className: 'pin-icon',
    html: `<span class="pin pin--icon${selected ? ' is-selected' : ''}">${categoryIconSvg(category)}</span>`,
    iconSize: null,
  });

// Upcoming study sessions of public groups (sessionPins prop): a small label flag above the spot's pin.
const CALENDAR_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/></svg>';
const escapeHtml = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const sessionIcon = (label) =>
  L.divIcon({ className: 'pin-icon', html: `<span class="pin--session">${CALENDAR_SVG}<span>${escapeHtml(label)}</span></span>`, iconSize: null });

const youIcon = L.divIcon({ className: 'pin-icon', html: '<span class="location-dot"></span>', iconSize: null });
// Live location: a blue dot with a soft pulse, like a phone's maps app.
const liveIcon = L.divIcon({ className: 'pin-icon', html: '<span class="live-dot"><span class="live-dot__pulse"></span></span>', iconSize: null });

function FlyTo({ target }) {
  const map = useMap();
  useEffect(() => {
    if (!target) return;
    const z = Math.max(map.getZoom(), 16);
    if (prefersReducedMotion()) map.setView([target.lat, target.lng], z, { animate: false });
    else map.flyTo([target.lat, target.lng], z, { duration: 0.6 });
  }, [map, target]);
  return null;
}

/**
 * Keeps the map right when its box changes size (the list panel is dragged, collapsed or closed):
 * re-measures it so no grey strips appear, and keeps the same point in the middle.
 */
function ResizeSync() {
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
        map.invalidateSize({ pan: false });
        map.setView(center, zoom, { animate: false });
      });
    });
    ro.observe(el);
    return () => { map.off('moveend', remember); ro.disconnect(); cancelAnimationFrame(frame); };
  }, [map]);
  return null;
}

function MoveWatcher({ onMoveEnd }) {
  const map = useMapEvents({ moveend: () => { const c = map.getCenter(); onMoveEnd({ lat: c.lat, lng: c.lng, zoom: map.getZoom() }); } });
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
 */
export default function SpotMap({ spots, selectedId = null, onSelect, userPos = null, livePos = null, flyTarget = null, onLocate, locating, renderPreview, interactive = true, center = CAMPUS_CENTER, zoom = 17, scrollZoom = true, mapStyle = 'standard', onMoveEnd, sessionPins = null, highlightId = null }) {
  const theme = useResolvedTheme();
  const still = prefersReducedMotion();
  // Map style: "dark" always dark; "standard" follows the page theme (light, or navy for Berkeley);
  // "minimal" is a quiet gray map. Classes: spot-map--light|berkeley|dark|minimal-light|minimal-berkeley.
  const look = mapStyle === 'dark' ? 'dark' : mapStyle === 'minimal' ? `minimal-${theme}` : theme;
  const markers = useRef({});
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;

  useEffect(() => {
    if (!selectedId) return;
    markers.current[selectedId]?.openPopup();
  }, [selectedId]);

  // A list row under the pointer lights up its pin (.pin.is-hover).
  useEffect(() => {
    if (!highlightId) return undefined;
    const pin = markers.current[highlightId]?.getElement()?.querySelector('.pin');
    pin?.classList.add('is-hover');
    return () => pin?.classList.remove('is-hover');
  }, [highlightId, spots, selectedId]);

  const icons = useMemo(
    () => Object.fromEntries(spots.map((s) => [s.id, pinIcon(s.category, s.id === selectedId)])),
    [spots, selectedId]
  );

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
      className={`spot-map spot-map--${look}`}
    >
      <TileLayer url={TILE_URL} attribution={ATTRIBUTION} maxZoom={19} />
      <ResizeSync />
      {interactive && !scrollZoom && <PinchZoom />}
      {onMoveEnd && <MoveWatcher onMoveEnd={onMoveEnd} />}
      {interactive && <Controls onLocate={onLocate} locating={locating} />}
      {(flyTarget || userPos) && <FlyTo target={flyTarget || userPos} />}
      {userPos && !livePos && <Marker position={[userPos.lat, userPos.lng]} icon={youIcon} interactive={false} keyboard={false} />}
      {livePos && livePos.accuracy > 8 && (
        <Circle center={[livePos.lat, livePos.lng]} radius={livePos.accuracy} pathOptions={{ className: 'live-accuracy', interactive: false }} />
      )}
      {livePos && <Marker position={[livePos.lat, livePos.lng]} icon={liveIcon} interactive={false} keyboard={false} zIndexOffset={2000} />}
      {interactive && sessionPins?.map((p) => (
        <Marker key={p.id} position={[p.lat, p.lng]} icon={sessionIcons[p.id]} title={p.title} alt={p.title} zIndexOffset={500}>
          <Popup closeButton={false} offset={[0, -44]} autoPanPadding={[24, 24]} className="cs-popup" autoPan={!still}>
            {p.popup}
          </Popup>
        </Marker>
      ))}
      {spots.map((s) => (
        <Marker
          key={s.id}
          position={[s.lat, s.lng]}
          icon={icons[s.id]}
          title={`${s.name} (${categoryLabel(s.category, s.categoryOther)})`}
          alt={s.name}
          interactive={interactive}
          keyboard={interactive}
          zIndexOffset={s.id === selectedId ? 1000 : 0}
          ref={(m) => { if (m) markers.current[s.id] = m; }}
          eventHandlers={
            interactive
              ? {
                  click: () => onSelect?.(s.id),
                  popupclose: () => { if (selectedRef.current === s.id) onSelect?.(null); },
                }
              : undefined
          }
        >
          {interactive && renderPreview && (
            <Popup closeButton={false} offset={[0, -16]} autoPanPadding={[24, 24]} className="cs-popup" autoPan={!still}>
              {renderPreview(s)}
            </Popup>
          )}
        </Marker>
      ))}
    </MapContainer>
  );
}
