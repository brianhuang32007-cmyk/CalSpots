import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { MapContainer, Marker, Popup, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import { LocateFixed, Minus, Plus } from 'lucide-react';
import 'leaflet/dist/leaflet.css';
import { useResolvedTheme } from '../lib/theme.js';

const STAR =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"/></svg>';

// OpenStreetMap's standard tiles, muted with a CSS filter (see .spot-map in app.css)
// so the coral pins stay the only color on the map.
const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
export const CAMPUS_CENTER = { lat: 37.8722, lng: -122.2578 };
const PIN_ZOOM = 17; // below this, pins shrink to dots so they don't pile up

const pinIcon = (rating, selected, compact) =>
  L.divIcon({
    className: 'pin-icon',
    html: compact && !selected
      ? '<span class="pin-dot"></span>'
      : `<span class="pin${selected ? ' is-selected' : ''}">${STAR}<span>${rating.toFixed(1)}</span></span>`,
    iconSize: null,
  });

const youIcon = L.divIcon({ className: 'pin-icon', html: '<span class="location-dot"></span>', iconSize: null });

function ZoomWatcher({ onZoom }) {
  useMapEvents({ zoomend: (e) => onZoom(e.target.getZoom()) });
  return null;
}

function FlyTo({ target }) {
  const map = useMap();
  useEffect(() => {
    if (target) map.flyTo([target.lat, target.lng], Math.max(map.getZoom(), 16), { duration: 0.6 });
  }, [map, target]);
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
 * Campus map with rating pins.
 * interactive=false renders a still preview (landing page).
 */
export default function SpotMap({ spots, selectedId = null, onSelect, userPos = null, onLocate, locating, renderPreview, interactive = true, center = CAMPUS_CENTER, scrollZoom = true }) {
  const theme = useResolvedTheme();
  const [zoom, setZoom] = useState(PIN_ZOOM);
  const markers = useRef({});
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;

  useEffect(() => {
    if (!selectedId) return;
    markers.current[selectedId]?.openPopup();
  }, [selectedId]);

  const icons = useMemo(
    () => Object.fromEntries(spots.map((s) => [s.id, pinIcon(s.avgRating, s.id === selectedId, zoom < PIN_ZOOM)])),
    [spots, selectedId, zoom]
  );

  return (
    <MapContainer
      center={[center.lat, center.lng]}
      zoom={PIN_ZOOM}
      minZoom={14}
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
      <ZoomWatcher onZoom={setZoom} />
      {interactive && <Controls onLocate={onLocate} locating={locating} />}
      {userPos && <FlyTo target={userPos} />}
      {userPos && <Marker position={[userPos.lat, userPos.lng]} icon={youIcon} interactive={false} keyboard={false} />}
      {spots.map((s) => (
        <Marker
          key={s.id}
          position={[s.lat, s.lng]}
          icon={icons[s.id]}
          title={`${s.name}, rated ${s.avgRating.toFixed(1)}`}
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
            <Popup closeButton={false} offset={[0, -14]} autoPanPadding={[24, 24]} className="cc-popup">
              {renderPreview(s)}
            </Popup>
          )}
        </Marker>
      ))}
    </MapContainer>
  );
}
