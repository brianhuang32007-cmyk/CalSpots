import { useCallback, useEffect, useMemo, useState } from 'react';
import { DOE_LIBRARY } from '../../lib/spots.js';

/** Walking pace used everywhere on the map: 80 m a minute (docs/map-plan.md). */
export const WALK_M_PER_MIN = 80;
export const WALK_MINUTES = [5, 10, 15, 20];
const DEFAULT_NEAR = { kind: 'default', label: 'Doe Library', ...DOE_LIBRARY };

/**
 * The "Near" origin and the walking-time filter of the Map page. Both start fresh on every visit.
 *   near   { kind: 'default'|'me'|'place'|'pin', label, lat, lng }  (lat/lng of 'me' come from userPos)
 *   origin { lat, lng }  where distances are measured from
 *   walk   null | 5 | 10 | 15 | 20 minutes, radiusM = walk x 80
 *   query  { lat, lng, radius? }  what the spots query (GET /api/spots lat/lng/radius) should send
 * `userPos` / `setUserPos` are the page's own position state; `onMove(point)` flies the map to a place.
 */
export function useNear({ userPos, setUserPos, sortByDistance, precise, toast, onMove }) {
  const [near, setNear] = useState(DEFAULT_NEAR);
  const [walk, setWalk] = useState(null);
  const [locating, setLocating] = useState(false);

  // First fix with nothing chosen yet: distances switch from Doe Library to you (when "sort by distance" is allowed).
  useEffect(() => {
    if (userPos && sortByDistance) setNear((n) => (n.kind === 'default' ? { kind: 'me', label: 'My location' } : n));
  }, [userPos, sortByDistance]);

  const origin = useMemo(() => {
    if (near.kind === 'me') return userPos || DOE_LIBRARY;
    return { lat: near.lat, lng: near.lng };
  }, [near, userPos]);

  const chooseMe = useCallback(() => {
    if (userPos) { setNear({ kind: 'me', label: 'My location' }); onMove?.(userPos); return; }
    if (!navigator.geolocation) { toast('Your browser can’t share location, so distances stay from where you chose.'); return; }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => { const here = { lat: p.coords.latitude, lng: p.coords.longitude }; setUserPos(here); setNear({ kind: 'me', label: 'My location' }); setLocating(false); },
      () => { setLocating(false); toast('Location is off. Allow it for CalSpots in your browser, or pick a place instead.'); },
      { enableHighAccuracy: precise, timeout: 10000, maximumAge: 60000 }
    );
  }, [userPos, setUserPos, precise, toast, onMove]);

  const chooseDefault = useCallback(() => { setNear(DEFAULT_NEAR); onMove?.(DOE_LIBRARY); }, [onMove]);
  /** A search result (spot or place) or a dropped pin becomes the origin; the map moves there. */
  const choosePlace = useCallback((r, kind = 'place') => {
    setNear({ kind, label: r.name || (kind === 'pin' ? 'Dropped pin' : 'Chosen place'), lat: r.lat, lng: r.lng });
    onMove?.({ lat: r.lat, lng: r.lng });
  }, [onMove]);
  /** The locate button: distances switch to you as soon as there is a fix. */
  const wantMe = useCallback(() => setNear((n) => (n.kind === 'me' ? n : { kind: 'me', label: 'My location' })), []);

  const radiusM = walk ? walk * WALK_M_PER_MIN : null;
  const query = useMemo(() => (radiusM ? { lat: origin.lat, lng: origin.lng, radius: radiusM } : { lat: origin.lat, lng: origin.lng }), [origin, radiusM]);

  return { near, origin, walk, setWalk, radiusM, query, locating, chooseMe, chooseDefault, choosePlace, wantMe };
}
