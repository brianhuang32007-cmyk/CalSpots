import { useEffect, useMemo, useRef } from 'react';
import L from 'leaflet';
import { MapContainer, Marker, Popup, TileLayer, useMap } from 'react-leaflet';
import { LocateFixed, Minus, Plus } from 'lucide-react';
import 'leaflet/dist/leaflet.css';
import { useResolvedTheme } from '../lib/theme.js';
import { CATEGORY_LABELS } from '../lib/spots.js';

// OpenStreetMap's standard map tiles (full color; inverted for dark mode in app.css).
// Pins come from our own /api/spots.
const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
export const CAMPUS_CENTER = { lat: 37.8722, lng: -122.2578 };

// Lucide icons (same set as the rest of the UI), one per kind of spot.
const ICON_PATHS = {
  library: '<path d="M12 7v14"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/>',
  cafe: '<path d="M10 2v2"/><path d="M14 2v2"/><path d="M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1"/><path d="M6 2v2"/>',
  outdoor: '<path d="M8 19a4 4 0 0 1-2.24-7.32A3.5 3.5 0 0 1 9 6.03V6a3 3 0 1 1 6 0v.04a3.5 3.5 0 0 1 3.24 5.65A4 4 0 0 1 16 19Z"/><path d="M12 19v3"/>',
  lounge: '<path d="M19 9V6a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v3"/><path d="M3 16a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5a2 2 0 0 0-4 0v1.5a.5.5 0 0 1-.5.5h-9a.5.5 0 0 1-.5-.5V11a2 2 0 0 0-4 0z"/><path d="M5 18v2"/><path d="M19 18v2"/>',
};
ICON_PATHS.classroom = ICON_PATHS.lounge;

const pinIcon = (category, selected) =>
  L.divIcon({
    className: 'pin-icon',
    html: `<span class="pin pin--icon${selected ? ' is-selected' : ''}"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICON_PATHS[category] || ICON_PATHS.library}</svg></span>`,
    iconSize: null,
  });

const youIcon = L.divIcon({ className: 'pin-icon', html: '<span class="location-dot"></span>', iconSize: null });

function FlyTo({ target }) {
  const map = useMap();
  useEffect(() => {
    if (target) map.flyTo([target.lat, target.lng], Math.max(map.getZoom(), 16), { duration: 0.6 });
  }, [map, target]);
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
 */
export default function SpotMap({ spots, selectedId = null, onSelect, userPos = null, onLocate, locating, renderPreview, interactive = true, center = CAMPUS_CENTER, scrollZoom = true }) {
  const theme = useResolvedTheme();
  const markers = useRef({});
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;

  useEffect(() => {
    if (!selectedId) return;
    markers.current[selectedId]?.openPopup();
  }, [selectedId]);

  const icons = useMemo(
    () => Object.fromEntries(spots.map((s) => [s.id, pinIcon(s.category, s.id === selectedId)])),
    [spots, selectedId]
  );

  return (
    <MapContainer
      center={[center.lat, center.lng]}
      zoom={17}
      minZoom={13}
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
      className={`spot-map spot-map--${theme}`}
    >
      <TileLayer url={TILE_URL} attribution={ATTRIBUTION} maxZoom={19} />
      {interactive && !scrollZoom && <PinchZoom />}
      {interactive && <Controls onLocate={onLocate} locating={locating} />}
      {userPos && <FlyTo target={userPos} />}
      {userPos && <Marker position={[userPos.lat, userPos.lng]} icon={youIcon} interactive={false} keyboard={false} />}
      {spots.map((s) => (
        <Marker
          key={s.id}
          position={[s.lat, s.lng]}
          icon={icons[s.id]}
          title={`${s.name} (${CATEGORY_LABELS[s.category] || 'Study spot'})`}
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
            <Popup closeButton={false} offset={[0, -16]} autoPanPadding={[24, 24]} className="cs-popup">
              {renderPreview(s)}
            </Popup>
          )}
        </Marker>
      ))}
    </MapContainer>
  );
}
