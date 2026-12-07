import { useMemo } from 'react';
import L from 'leaflet';
import { MapContainer, Marker, TileLayer } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { useResolvedTheme } from '../../lib/theme.js';
import { prefersReducedMotion } from '../../lib/prefs.js';
import { categoryIconSvg } from '../../lib/categoryIcons.jsx';

const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

/** A small map with the spot's pin that can't be moved (edit mode: the location isn't editable). */
export default function PinMap({ pos, category, label }) {
  const theme = useResolvedTheme();
  const still = prefersReducedMotion();
  const icon = useMemo(() => L.divIcon({
    className: 'pin-icon',
    html: `<span class="pin pin--icon pin--pick is-selected">${categoryIconSvg(category || 'library')}</span>`,
    iconSize: null,
  }), [category]);
  return (
    <MapContainer
      center={[pos.lat, pos.lng]}
      zoom={18}
      minZoom={13}
      maxZoom={19}
      zoomSnap={0.5}
      zoomAnimation={!still}
      fadeAnimation={!still}
      scrollWheelZoom={false}
      className={`spot-map spot-map--${theme} location-picker__map sf-pinmap`}
    >
      <TileLayer url={TILE_URL} attribution={ATTRIBUTION} maxZoom={19} />
      <Marker position={[pos.lat, pos.lng]} icon={icon} interactive={false} keyboard={false} title={label} alt={label} />
    </MapContainer>
  );
}
