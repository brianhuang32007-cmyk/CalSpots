import { isTest } from '../config.js';

/**
 * Street address for a point, from OpenStreetMap's Nominatim. Their rules: identify the app, at most
 * one request a second, cache results. Only the pin's coordinates are sent, never who is asking.
 * Returns '' when nothing is found or the service is slow; posting never depends on it.
 */
// Tests swap the network out here (setFetchForTests), so no test ever calls Nominatim.
let fetchOverride = null;
export const setFetchForTests = (fn) => { fetchOverride = fn; };
const defaultFetch = (...args) => (fetchOverride || fetch)(...args);

const cache = new Map(); // "lat,lng" rounded to ~11 m -> address
const MAX_CACHE = 2000;
const USER_AGENT = 'CalSpots/1.0 (study spot finder for UC Berkeley students)';
// One request a second across reverse lookups and searches: each call books the next free one-second slot,
// so calls that arrive together queue up instead of firing at once.
let nextSlot = 0;
function bookSlot() {
  const at = Math.max(Date.now(), nextSlot);
  nextSlot = at + 1000;
  return at - Date.now();
}
const remember = (map, key, value) => {
  if (map.size >= MAX_CACHE) map.delete(map.keys().next().value);
  map.set(key, value);
};

export function formatAddress(a = {}) {
  const street = [a.house_number, a.road].filter(Boolean).join(' ');
  const place = a.amenity || a.building || a.university || '';
  const first = place && street ? `${place}, ${street}` : place || street || a.neighbourhood || a.suburb || '';
  const city = a.city || a.town || a.village || '';
  return [first, city].filter(Boolean).join(', ').slice(0, 160);
}

export async function reverseGeocode(lat, lng, { fetchImpl = defaultFetch } = {}) {
  const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  if (cache.has(key)) return cache.get(key);
  if (isTest && fetchImpl === defaultFetch && !fetchOverride) return '';

  const wait = bookSlot();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));

  const url = new URL('https://nominatim.openstreetmap.org/reverse');
  url.search = new URLSearchParams({ lat: String(lat), lon: String(lng), format: 'jsonv2', zoom: '18', addressdetails: '1' }).toString();
  try {
    const res = await fetchImpl(url, {
      headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'en' },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return '';
    const data = await res.json();
    const address = formatAddress(data.address);
    remember(cache, key, address);
    return address;
  } catch {
    return '';
  }
}

/*
 * Address search for the spot form (GET /api/spots/geocode?q=): places and street addresses in the Berkeley box,
 * from Nominatim's /search with the same rules as above (our User-Agent, one request a second shared with reverse
 * lookups, results cached). Only the typed text is sent. Returns [{ name, address, lat, lng }] (at most 5), or []
 * when nothing matches, the service is slow, or the queue is already long (the client just tries again as the
 * student keeps typing).
 */
const searches = new Map(); // normalized query -> results
const MAX_QUEUE_MS = 2500;

export async function searchPlaces(query, box, { fetchImpl = defaultFetch } = {}) {
  const q = String(query || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (q.length < 3) return [];
  const key = q.toLowerCase();
  if (searches.has(key)) return searches.get(key);
  if (isTest && fetchImpl === defaultFetch && !fetchOverride) return [];
  if (nextSlot - Date.now() > MAX_QUEUE_MS) return [];

  const wait = bookSlot();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));

  const url = new URL('https://nominatim.openstreetmap.org/search');
  url.search = new URLSearchParams({
    q, format: 'jsonv2', addressdetails: '1', limit: '5', countrycodes: 'us', bounded: '1',
    viewbox: `${box.west},${box.north},${box.east},${box.south}`,
  }).toString();
  try {
    const res = await fetchImpl(url, { headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'en' }, signal: AbortSignal.timeout(4000) });
    if (!res.ok) return [];
    const rows = await res.json();
    const seen = new Set();
    const results = (Array.isArray(rows) ? rows : [])
      .map((r) => {
        const name = String(r.name || '').slice(0, 80);
        const street = formatAddress(r.address) || String(r.display_name || '').split(',').slice(0, 3).join(',').trim();
        // "Moffitt Library, University Drive, Berkeley": the place's own name first when the address leaves it out.
        const address = (name && !street.toLowerCase().includes(name.toLowerCase()) ? `${name}, ${street}` : street).slice(0, 160);
        return { name, address, lat: Number(r.lat), lng: Number(r.lon) };
      })
      .filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lng))
      .filter((r) => { const k = `${r.name}|${r.address}`; if (seen.has(k)) return false; seen.add(k); return true; });
    remember(searches, key, results);
    return results;
  } catch {
    return [];
  }
}


/*
 * Place under a point (GET /api/places/reverse): what the map's "tap a place" card shows. Same Nominatim rules as above
 * (our generic User-Agent, one request a second in the shared queue). Results are cached for 24 hours, keyed at four
 * decimals (about 11 m). Returns { name, kind: 'building'|'amenity'|'street'|'area'|'none', address, osmType, osmId, lat, lng },
 * or null when the service is slow or down (nothing is cached then, so the next tap tries again).
 */
const places = new Map(); // "lat,lng" -> { at, place }
const PLACE_TTL = 24 * 60 * 60 * 1000;
const AMENITY_CATEGORIES = new Set(['amenity', 'tourism', 'leisure', 'shop', 'office', 'craft', 'historic']);

export function placeFromNominatim(data, lat, lng) {
  const none = { name: '', kind: 'none', address: '', osmType: null, osmId: null, lat, lng };
  if (!data || typeof data !== 'object' || data.error) return none;
  const a = data.address || {};
  const category = String(data.category || data.class || '');
  const addresstype = String(data.addresstype || '');
  let kind = 'area';
  if (category === 'building' || addresstype === 'building') kind = 'building';
  else if (AMENITY_CATEGORIES.has(category) || AMENITY_CATEGORIES.has(addresstype)) kind = 'amenity';
  else if (category === 'highway' || addresstype === 'road') kind = 'street';
  const name = String(data.name || a.amenity || a.building || a.tourism || a.leisure || a.shop || a.university || (kind === 'street' ? a.road : '') || a.neighbourhood || a.suburb || '').slice(0, 80);
  const address = formatAddress(a);
  if (!name && !address) return none;
  return {
    name: name || address.split(',')[0],
    kind,
    address,
    osmType: data.osm_type || null,
    osmId: data.osm_id ?? null,
    lat,
    lng,
  };
}

export async function reversePlace(lat, lng, { fetchImpl = defaultFetch } = {}) {
  const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  const hit = places.get(key);
  if (hit && Date.now() - hit.at < PLACE_TTL) return hit.place;
  if (isTest && fetchImpl === defaultFetch && !fetchOverride) return null;
  if (nextSlot - Date.now() > MAX_QUEUE_MS) return null;

  const wait = bookSlot();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));

  const url = new URL('https://nominatim.openstreetmap.org/reverse');
  url.search = new URLSearchParams({ lat: String(lat), lon: String(lng), format: 'jsonv2', zoom: '18', addressdetails: '1' }).toString();
  try {
    const res = await fetchImpl(url, { headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'en' }, signal: AbortSignal.timeout(4000) });
    if (!res.ok) return null;
    const place = placeFromNominatim(await res.json(), lat, lng);
    if (places.size >= MAX_CACHE) places.delete(places.keys().next().value);
    places.set(key, { at: Date.now(), place });
    return place;
  } catch {
    return null;
  }
}

/** Clears the caches (tests). */
export const clearGeocodeCaches = () => { cache.clear(); searches.clear(); places.clear(); };
