import { useSyncExternalStore } from 'react';
import { isOn } from '../../../lib/features.js';
import { milesBetween } from '../../../lib/spots.js';
import { formatDistance } from '../../../lib/format.js';

/**
 * The student's position for distances in the spot picker and cards. It is only ever set after the
 * student asked for it (a "Use my location" or "Share location" button), never in the background,
 * and it stays in memory for this tab only. Nothing here sends it anywhere.
 */
let lastFix = null;
const listeners = new Set();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l); };

export const useLastFix = () => useSyncExternalStore(subscribe, () => lastFix, () => lastFix);
export const getLastFix = () => lastFix;
export function rememberFix(fix) {
  lastFix = fix ? { lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy, at: Date.now() } : null;
  emit();
}

export const LOCATION_ERRORS = {
  denied: 'Location is blocked for CalSpots. Click the icon at the left of the address bar, allow Location, then try again.',
  unavailable: 'Your location couldn’t be found. Try again near a window or outside.',
  unsupported: 'This browser can’t share your location.',
};

/** One GPS reading. The browser shows its permission prompt the first time. Rejects with { code, message }. */
export function getPosition({ precise = true, timeout = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject({ code: 'unsupported', message: LOCATION_ERRORS.unsupported });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (p) => {
        const fix = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy || 0) };
        rememberFix(fix);
        resolve(fix);
      },
      (err) => {
        const code = err.code === err.PERMISSION_DENIED ? 'denied' : 'unavailable';
        reject({ code, message: LOCATION_ERRORS[code] });
      },
      { enableHighAccuracy: precise, timeout, maximumAge: 15000 }
    );
  });
}

export const directionsUrl = (lat, lng) =>
  `https://www.google.com/maps/dir/?api=1&destination=${lat.toFixed(6)},${lng.toFixed(6)}&travelmode=walking`;
export const mapsUrl = (lat, lng) => `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lng.toFixed(6)}`;

/** "0.3 mi" from the student's last known position, or null. */
export function distanceTo(fix, spot, units = 'mi') {
  if (!isOn('distances') || !fix || spot?.lat == null || spot?.lng == null) return null;
  return formatDistance(milesBetween(fix, spot), units);
}
