import { useEffect, useMemo, useRef } from 'react';
import L from 'leaflet';
import { Circle, MapContainer, Marker, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { useResolvedTheme } from '../lib/theme.js';
import { prefersReducedMotion } from '../lib/prefs.js';
import { categoryIconSvg } from '../lib/categoryIcons.jsx';
import { CAMPUS_CENTER } from './SpotMap.jsx';
import { tileLayerProps } from './map/tiles.js';
import { isOn } from '../lib/features.js';

const TILES = tileLayerProps();

const pickIcon = (category) =>
  L.divIcon({
    className: 'pin-icon',
    html: `<span class="pin pin--icon pin--pick is-selected">${categoryIconSvg(category || 'library')}</span>`,
    iconSize: null,
  });

/** Moves the map to a new GPS fix (not when the student drags the pin themselves). */
function Follow({ pos, follow }) {
  const map = useMap();
  const placed = useRef(false);
  const lat = pos?.lat;
  const lng = pos?.lng;
  useEffect(() => {
    if (lat == null || !follow) return;
    // First fix: jump straight there (the map just opened). Later, sharper fixes: a short glide.
    if (!placed.current || prefersReducedMotion()) {
      placed.current = true;
      map.setView([lat, lng], Math.max(map.getZoom(), 18), { animate: false });
    } else {
      map.panTo([lat, lng], { duration: 0.4 });
    }
  }, [map, lat, lng, follow]);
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
  const movable = isOn('dropPin'); // off: the marker is static, no tap-to-place and no dragging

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
      <TileLayer {...TILES} />
      <Follow pos={pos} follow={follow} />
      {movable && <TapToMove onMove={onMove} />}
      {pos && accuracy > 0 && follow && (
        <Circle center={[pos.lat, pos.lng]} radius={accuracy} pathOptions={{ className: 'location-picker__accuracy', interactive: false }} />
      )}
      {pos && (
        <Marker
          ref={markerRef}
          position={[pos.lat, pos.lng]}
          icon={icon}
          draggable={movable}
          autoPan={movable}
          keyboard={movable}
          interactive={movable}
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
