import { isTest } from '../config.js';

/**
 * Street address for a point, from OpenStreetMap's Nominatim. Their rules: identify the app, at most
 * one request a second, cache results. Only the pin's coordinates are sent, never who is asking.
 * Returns '' when nothing is found or the service is slow; posting never depends on it.
 */
const cache = new Map(); // "lat,lng" rounded to ~11 m -> address
const MAX_CACHE = 2000;
let lastCall = 0;

export function formatAddress(a = {}) {
  const street = [a.house_number, a.road].filter(Boolean).join(' ');
  const place = a.amenity || a.building || a.university || '';
  const first = place && street ? `${place}, ${street}` : place || street || a.neighbourhood || a.suburb || '';
  const city = a.city || a.town || a.village || '';
  return [first, city].filter(Boolean).join(', ').slice(0, 160);
}

export async function reverseGeocode(lat, lng, { fetchImpl = fetch } = {}) {
  const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  if (cache.has(key)) return cache.get(key);
  if (isTest && fetchImpl === fetch) return '';

  const wait = lastCall + 1000 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCall = Date.now();

  const url = new URL('https://nominatim.openstreetmap.org/reverse');
  url.search = new URLSearchParams({ lat: String(lat), lon: String(lng), format: 'jsonv2', zoom: '18', addressdetails: '1' }).toString();
  try {
    const res = await fetchImpl(url, {
      headers: { 'User-Agent': 'CalSpots/1.0 (study spot finder for UC Berkeley students)', 'Accept-Language': 'en' },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return '';
    const data = await res.json();
    const address = formatAddress(data.address);
    if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value);
    cache.set(key, address);
    return address;
  } catch {
    return '';
  }
}
