import { useEffect, useSyncExternalStore } from 'react';

/**
 * "Share live location" on the map. When on, the browser's GPS is watched and the student's dot
 * follows them. Nothing is sent to the server or shown to anyone else; it only draws the dot and
 * measures distances. The choice lasts until the tab closes (never saved), and the GPS is only
 * used while the map is on screen, to save battery.
 *
 * status: 'off' | 'starting' | 'on' | 'denied' | 'unavailable' | 'unsupported'
 */
let state = { status: 'off', fix: null };
const listeners = new Set();
const emit = (patch) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};

let watchId = null;
let users = 0; // mounted maps that want the GPS

function watch() {
  if (watchId != null || !('geolocation' in navigator)) return;
  watchId = navigator.geolocation.watchPosition(
    (p) => {
      const fix = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy), heading: p.coords.heading, at: p.timestamp };
      // A much rougher reading right after a good one is usually a GPS hiccup: skip it.
      const prev = state.fix;
      if (prev && fix.accuracy > Math.max(100, prev.accuracy * 4) && fix.at - prev.at < 30000) return;
      emit({ status: 'on', fix });
    },
    (err) => {
      if (err.code === err.PERMISSION_DENIED) { unwatch(); emit({ status: 'denied', fix: null }); return; }
      // Timeouts and "position unavailable" are often brief; keep watching if we already have a dot.
      if (!state.fix) emit({ status: 'unavailable' });
    },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 }
  );
}
function unwatch() {
  if (watchId != null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
}

export function startLive() {
  if (!('geolocation' in navigator)) { emit({ status: 'unsupported', fix: null }); return; }
  emit({ status: state.fix ? 'on' : 'starting' });
  if (users > 0) watch();
}

export function stopLive() {
  unwatch();
  emit({ status: 'off', fix: null });
}

const wantsGps = () => state.status === 'starting' || state.status === 'on' || state.status === 'unavailable';

function subscribe(l) { listeners.add(l); return () => listeners.delete(l); }

/** Use on the page with the map. While mounted, an active share keeps the GPS running. */
export function useLiveLocation() {
  const snap = useSyncExternalStore(subscribe, () => state);
  useEffect(() => {
    users += 1;
    if (wantsGps()) watch();
    return () => {
      users -= 1;
      if (!users) unwatch();
    };
  }, []);
  return snap;
}

/** Meters between two points (good enough at campus scale). */
export function metersBetween(a, b) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
