/**
 * The viewer's position for Discover distances and Near me. Asked for once and kept for the tab
 * (in memory only, never stored), so moving between Discover and a spot doesn't ask again.
 * Nothing here is saved; the coordinates only go along with feed requests.
 */
let last = null; // { lat, lng, at }
const FRESH_MS = 5 * 60 * 1000;

export const knownPosition = () => (last && Date.now() - last.at < FRESH_MS ? { lat: last.lat, lng: last.lng } : null);

/** True only when the browser already allows location for this site (so asking won't show a prompt). */
export async function locationAllowed() {
  if (!('geolocation' in navigator) || !navigator.permissions?.query) return false;
  try {
    const s = await navigator.permissions.query({ name: 'geolocation' });
    return s.state === 'granted';
  } catch {
    return false;
  }
}

export function getViewerPosition({ precise = false, prompt = false } = {}) {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new Error('This browser can’t share your location, so Near me is off.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (p) => {
        last = { lat: p.coords.latitude, lng: p.coords.longitude, at: Date.now() };
        resolve({ lat: last.lat, lng: last.lng });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          reject(new Error(prompt
            ? 'Location is blocked for CalSpots, so Near me is off. Allow location for this site in your browser, then try again.'
            : 'Location is blocked.'));
        } else {
          reject(new Error('Couldn’t find your location just now, so Near me is off. Try again in a moment.'));
        }
      },
      { enableHighAccuracy: !!precise, timeout: 10000, maximumAge: 60000 }
    );
  });
}
