import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { Circle, MapContainer, Marker, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import '../../../styles/live-location.css';
import { useResolvedTheme } from '../../../lib/theme.js';
import { prefersReducedMotion } from '../../../lib/prefs.js';
import { CAMPUS_CENTER } from '../../SpotMap.jsx';

// Same tiles and attribution as SpotMap / LocationPicker.
const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

// Lucide map-pin, as a string for Leaflet's HTML marker.
const PIN_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/></svg>';

export const placeIcon = L.divIcon({ className: 'pin-icon', html: `<span class="pin pin--icon study-pin">${PIN_SVG}</span>`, iconSize: null });
export const liveIcon = L.divIcon({ className: 'pin-icon', html: '<span class="live-dot"><span class="live-dot__pulse"></span></span>', iconSize: null });
export const endedIcon = L.divIcon({ className: 'pin-icon', html: '<span class="study-ended-dot"></span>', iconSize: null });

/** Plain "Leaflet" credit (the default prefix adds a flag icon, which the rest of the app doesn't show). */
function PlainPrefix() {
  const map = useMap();
  useEffect(() => { map.attributionControl?.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noreferrer">Leaflet</a>'); }, [map]);
  return null;
}

function Recenter({ lat, lng, smooth }) {
  const map = useMap();
  useEffect(() => {
    if (lat == null) return;
    if (smooth && !prefersReducedMotion()) map.panTo([lat, lng], { duration: 0.5 });
    else map.setView([lat, lng], map.getZoom(), { animate: false });
  }, [map, lat, lng, smooth]);
  return null;
}

/** Mounts the Leaflet map only once the card is near the screen, so a long chat doesn't load dozens of maps. */
function useNearScreen(ref) {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || near) return undefined;
    if (!('IntersectionObserver' in window)) { setNear(true); return undefined; }
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) setNear(true); }, { rootMargin: '300px' });
    io.observe(el);
    return () => io.disconnect();
  }, [ref, near]);
  return near;
}

/**
 * A small still map with one marker, for message cards. Not draggable or zoomable, so it never
 * steals the chat's scroll; the card links out to a full map instead.
 * kind: 'place' (pin) | 'live' (pulsing dot) | 'ended' (gray dot)
 */
export function StillMap({ lat, lng, accuracy = 0, kind = 'place', zoom = 16, label }) {
  const theme = useResolvedTheme();
  const box = useRef(null);
  const near = useNearScreen(box);
  const icon = kind === 'live' ? liveIcon : kind === 'ended' ? endedIcon : placeIcon;
  return (
    <div className="study-still-map" ref={box} role="img" aria-label={label}>
      {near && lat != null && (
        <MapContainer
          center={[lat, lng]}
          zoom={zoom}
          zoomControl={false}
          attributionControl
          dragging={false}
          scrollWheelZoom={false}
          doubleClickZoom={false}
          touchZoom={false}
          boxZoom={false}
          keyboard={false}
          className={`spot-map spot-map--${theme}`}
        >
          <TileLayer url={TILE_URL} attribution={ATTRIBUTION} maxZoom={19} />
          <PlainPrefix />
          <Recenter lat={lat} lng={lng} smooth={kind === 'live'} />
          {kind === 'live' && accuracy > 15 && accuracy < 400 && (
            <Circle center={[lat, lng]} radius={accuracy} pathOptions={{ className: 'live-accuracy', interactive: false }} />
          )}
          <Marker position={[lat, lng]} icon={icon} interactive={false} keyboard={false} />
        </MapContainer>
      )}
    </div>
  );
}

function TapToPlace({ onPlace }) {
  useMapEvents({ click: (e) => onPlace({ lat: e.latlng.lat, lng: e.latlng.lng }) });
  return null;
}

/** Map for "Drop a pin": tap anywhere to place the pin, drag it to adjust. */
export function PinPicker({ pos, onPlace, start }) {
  const theme = useResolvedTheme();
  const still = prefersReducedMotion();
  const markerRef = useRef(null);
  const center = useMemo(() => start || CAMPUS_CENTER, [start]);
  return (
    <MapContainer
      center={[center.lat, center.lng]}
      zoom={17}
      minZoom={13}
      maxZoom={19}
      zoomSnap={0.5}
      zoomAnimation={!still}
      fadeAnimation={!still}
      markerZoomAnimation={!still}
      scrollWheelZoom={false}
      className={`spot-map spot-map--${theme} study-pin-picker`}
    >
      <TileLayer url={TILE_URL} attribution={ATTRIBUTION} maxZoom={19} />
      <PlainPrefix />
      <TapToPlace onPlace={onPlace} />
      {pos && (
        <Marker
          ref={markerRef}
          position={[pos.lat, pos.lng]}
          icon={placeIcon}
          draggable
          autoPan
          keyboard
          title="Dropped pin. Drag to move."
          alt="Dropped pin"
          eventHandlers={{
            dragend: () => {
              const m = markerRef.current;
              if (m) { const ll = m.getLatLng(); onPlace({ lat: ll.lat, lng: ll.lng }); }
            },
          }}
        />
      )}
    </MapContainer>
  );
}
