import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { Circle, Marker, useMap } from 'react-leaflet';
import { prefersReducedMotion } from '../../lib/prefs.js';
import { WALK_MINUTES } from './useNear.js';

/** "Walk: Any / 5 / 10 / 15 / 20 min": limits the list and the pins to spots within that walk of the Near origin. */
export default function WalkFilter({ walk, onWalk }) {
  const choices = [{ id: null, label: 'Any' }, ...WALK_MINUTES.map((m) => ({ id: m, label: `${m} min` }))];
  return (
    <div className="near-walk">
      <p className="label-12 secondary" id="near-walk-label">Walking time</p>
      <div className="segmented near-walk__seg" role="radiogroup" aria-labelledby="near-walk-label">
        {choices.map((c) => (
          <span key={c.label}>
            <input type="radio" id={`near-walk-${c.id ?? 'any'}`} name="near-walk" checked={walk === c.id} onChange={() => onWalk(c.id)} />
            <label htmlFor={`near-walk-${c.id ?? 'any'}`}>{c.label}</label>
          </span>
        ))}
      </div>
    </div>
  );
}

const nearIcon = L.divIcon({ className: 'pin-icon', html: '<span class="near-pin"></span>', iconSize: null });

/**
 * Map layer (child of SpotMap): the walk circle around the Near origin (navy 2 px line, 6% fill; radius =
 * minutes x 80 m) and a small marker where a chosen place or dropped pin is. Fits the circle when the filter or
 * origin is chosen, not on every live-location step (`fitKey`).
 */
export function WalkRadius({ origin, radiusM, showPoint, fitKey, bottomInset = 0 }) {
  const map = useMap();
  const last = useRef('');
  useEffect(() => {
    if (!radiusM) { last.current = ''; return; }
    const key = `${fitKey}|${radiusM}`;
    if (last.current === key) return;
    last.current = key;
    const bounds = L.latLng(origin.lat, origin.lng).toBounds(radiusM * 2); // a square around the circle
    map.fitBounds(bounds, { paddingTopLeft: [28, 76], paddingBottomRight: [76, bottomInset ? bottomInset + 20 : 36], maxZoom: 17, animate: !prefersReducedMotion() });
  }, [map, origin, radiusM, fitKey]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      {radiusM && <Circle center={[origin.lat, origin.lng]} radius={radiusM} pathOptions={{ className: 'walk-radius', interactive: false }} />}
      {showPoint && <Marker position={[origin.lat, origin.lng]} icon={nearIcon} interactive={false} keyboard={false} zIndexOffset={-200} />}
    </>
  );
}
