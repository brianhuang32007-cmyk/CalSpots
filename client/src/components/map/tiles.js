/*
 * Map tiles for every Leaflet map in the app (docs/map-plan.md 5.4).
 * VITE_MAP_TILE_KEY set  -> MapTiler Dataviz (muted, light) or Dataviz Dark, with "MapTiler" credited.
 * Not set                -> OpenStreetMap's standard tiles (fine for development; their policy forbids heavy production use).
 * The OpenStreetMap credit is always shown: the map data is theirs either way.
 * The key is public by nature (it ships to the browser): restrict it to the site's domain in the MapTiler dashboard.
 */
const KEY = (import.meta.env.VITE_MAP_TILE_KEY || '').trim();

const OSM_CREDIT = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';
const MAPTILER_CREDIT = '&copy; <a href="https://www.maptiler.com/copyright/" target="_blank" rel="noopener noreferrer">MapTiler</a>';

export const hasTileKey = Boolean(KEY);

/** { url, attribution, maxZoom } for a react-leaflet TileLayer. `dark` picks the dark style when a key is set. */
export function tileLayerProps({ dark = false } = {}) {
  if (KEY) {
    const style = dark ? 'dataviz-dark' : 'dataviz';
    return {
      url: `https://api.maptiler.com/maps/${style}/{z}/{x}/{y}.png?key=${encodeURIComponent(KEY)}`,
      attribution: `${MAPTILER_CREDIT} ${OSM_CREDIT}`,
      maxZoom: 19,
    };
  }
  return { url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', attribution: OSM_CREDIT, maxZoom: 19 };
}

/** True when the dark tiles are already dark, so the CSS invert filter for the dark map must be skipped. */
export const darkTilesAreNative = (dark) => dark && hasTileKey;
