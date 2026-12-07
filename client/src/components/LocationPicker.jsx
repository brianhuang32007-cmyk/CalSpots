import { useEffect, useMemo, useRef } from 'react';
import L from 'leaflet';
import { Circle, MapContainer, Marker, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { useResolvedTheme } from '../lib/theme.js';
import { prefersReducedMotion } from '../lib/prefs.js';
import { categoryIconSvg } from '../lib/categoryIcons.jsx';
import { CAMPUS_CENTER } from './SpotMap.jsx';

const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

const pickIcon = (category) =>
  L.divIcon({
    className: 'pin-icon',
    html: `<span class="pin pin--icon pin--pick is-selected">${categoryIconSvg(category || 'library')}</span>`,
    iconSize: null,
  });

/** Moves the map to a new GPS fix (not when the student drags the pin themselves). */
function Follow({ pos, follow }) {
  const map = useMap();
  useEffect(() => {
    if (!pos || !follow) return;
    const z = Math.max(map.getZoom(), 18);
    if (prefersReducedMotion()) map.setView([pos.lat, pos.lng], z, { animate: false });
    else map.flyTo([pos.lat, pos.lng], z, { duration: 0.5 });
  }, [map, pos, follow]);
  return null;
}

function TapToMove({ onMove }) {
  useMapEvents({ click: (e) => onMove({ lat: e.latlng.lat, lng: e.latlng.lng }) });
  return null;
}

/**
 * A small map for placing a new spot. The pin starts at the student's live location; they can drag
 * it or tap the map to put it exactly on the spot. accuracy (meters) draws the GPS uncertainty ring.
 */
export default function LocationPicker({ pos, accuracy, follow, category, onMove, label }) {
  const theme = useResolvedTheme();
  const still = prefersReducedMotion();
  const markerRef = useRef(null);
  const icon = useMemo(() => pickIcon(category), [category]);
  const start = pos || CAMPUS_CENTER;

  return (
    <MapContainer
      center={[start.lat, start.lng]}
      zoom={pos ? 18 : 16}
      minZoom={13}
      maxZoom={19}
      zoomSnap={0.5}
      zoomAnimation={!still}
      fadeAnimation={!still}
      markerZoomAnimation={!still}
      scrollWheelZoom={false}
      className={`spot-map spot-map--${theme} location-picker__map`}
    >
      <TileLayer url={TILE_URL} attribution={ATTRIBUTION} maxZoom={19} />
      <Follow pos={pos} follow={follow} />
      <TapToMove onMove={onMove} />
      {pos && accuracy > 0 && follow && (
        <Circle center={[pos.lat, pos.lng]} radius={accuracy} pathOptions={{ className: 'location-picker__accuracy', interactive: false }} />
      )}
      {pos && (
        <Marker
          ref={markerRef}
          position={[pos.lat, pos.lng]}
          icon={icon}
          draggable
          autoPan
          keyboard
          title={label}
          alt={label}
          eventHandlers={{
            dragend: () => {
              const m = markerRef.current;
              if (m) { const ll = m.getLatLng(); onMove({ lat: ll.lat, lng: ll.lng }); }
            },
          }}
        />
      )}
    </MapContainer>
  );
}
