import { useCallback, useEffect, useRef, useState } from 'react';

const GOOD_ENOUGH_M = 15; // stop once the fix is this tight
const GIVE_UP_MS = 20000; // keep the best fix after this long

/**
 * The device's live position, for placing a new spot. Watches the GPS for a few seconds and keeps
 * the most accurate reading (phones start rough and sharpen), then stops so it doesn't drain the
 * battery. Nothing here is sent anywhere; the page decides what to do with the fix.
 *
 * status: 'idle' | 'locating' | 'found' | 'denied' | 'unavailable' | 'unsupported'
 */
export function useLiveLocation({ auto = true } = {}) {
  const [state, setState] = useState({ status: 'idle', fix: null, refining: false });
  const watchId = useRef(null);
  const timer = useRef(null);

  const stop = useCallback(() => {
    if (watchId.current != null) navigator.geolocation.clearWatch(watchId.current);
    watchId.current = null;
    clearTimeout(timer.current);
    setState((s) => (s.refining ? { ...s, refining: false } : s));
  }, []);

  const start = useCallback(() => {
    if (!('geolocation' in navigator)) {
      setState({ status: 'unsupported', fix: null, refining: false });
      return;
    }
    if (watchId.current != null) navigator.geolocation.clearWatch(watchId.current);
    clearTimeout(timer.current);
    setState((s) => ({ status: s.fix ? 'found' : 'locating', fix: s.fix, refining: true }));
    let best = null;
    watchId.current = navigator.geolocation.watchPosition(
      (p) => {
        const fix = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy), at: p.timestamp };
        if (best && fix.accuracy > best.accuracy) return; // a worse reading: keep the better one
        best = fix;
        const done = fix.accuracy <= GOOD_ENOUGH_M;
        setState({ status: 'found', fix, refining: !done });
        if (done) stop();
      },
      (err) => {
        const status = err.code === err.PERMISSION_DENIED ? 'denied' : 'unavailable';
        // A timeout after a fix just means it won't get sharper: keep what we have.
        setState((s) => (s.fix && status !== 'denied' ? { ...s, refining: false } : { status, fix: null, refining: false }));
        stop();
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: GIVE_UP_MS }
    );
    timer.current = setTimeout(stop, GIVE_UP_MS);
  }, [stop]);

  useEffect(() => {
    if (auto) start();
    return () => {
      if (watchId.current != null) navigator.geolocation.clearWatch(watchId.current);
      clearTimeout(timer.current);
    };
  }, [auto, start]);

  return { ...state, start, stop };
}
