import { useCallback, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { LoaderCircle, X } from 'lucide-react';
import { api } from '../../lib/api.js';
import { formatDistance } from '../../lib/format.js';
import { metersBetween } from '../../lib/liveLocation.js';
import { WALK_M_PER_MIN } from './useNear.js';

const MILE_M = 1609.344;

/** Same answer the server gives without a key, for when the request itself fails: straight line x 1.25 at 80 m/min. */
function localEstimate(from, to) {
  const distanceM = Math.round(metersBetween(from, to) * 1.25);
  return {
    route: null, distanceM, durationMin: Math.max(1, Math.ceil(distanceM / WALK_M_PER_MIN)), source: 'estimate',
    appleUrl: `https://maps.apple.com/?saddr=${from.lat},${from.lng}&daddr=${to.lat},${to.lng}&dirflg=w`,
    googleUrl: `https://www.google.com/maps/dir/?api=1&origin=${from.lat},${from.lng}&destination=${to.lat},${to.lng}&travelmode=walking`,
  };
}

/**
 * Walking directions state. start(spot, resolveFrom): resolveFrom() gives { lat, lng, label, prompt? } (it may
 * ask for the position), then GET /api/directions. state = null | { spot, from, to, status: 'locating'|'loading'|'ready', data }.
 * data.route is a GeoJSON LineString for source 'ors', null for 'estimate'.
 */
export function useDirections() {
  const [state, setState] = useState(null);
  const ctrl = useRef(null);
  const clear = useCallback(() => { ctrl.current?.abort(); ctrl.current = null; setState(null); }, []);
  const start = useCallback(async (spot, resolveFrom) => {
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    const to = { lat: spot.lat, lng: spot.lng };
    setState({ spot, from: null, to, status: 'locating', data: null });
    const from = await resolveFrom();
    if (c.signal.aborted) return;
    setState({ spot, from, to, status: 'loading', data: null });
    let data;
    try {
      data = await api(`/directions?fromLat=${from.lat}&fromLng=${from.lng}&toSpotId=${encodeURIComponent(spot.id)}`, { signal: c.signal });
    } catch (err) {
      if (err.name === 'AbortError') return;
      data = localEstimate(from, to); // the links and a number still help
    }
    if (c.signal.aborted) return;
    setState({ spot, from, to, status: 'ready', data });
  }, []);
  return { state, start, clear };
}

/**
 * The route's summary card (bottom left of the map, where the spot card sits; only one of them shows at a time):
 * "12 min walk · 0.6 mi", where it starts, the estimate note, Apple and Google Maps links, and a way to clear.
 */
export default function DirectionsPanel({ state, units, onClear, onChooseStart, variant = 'slot' }) {
  if (!state) return null;
  const { spot, from, data, status } = state;
  const busy = status !== 'ready';
  return (
    <div className={variant === 'sheet' ? 'route-card-wrap route-card-wrap--sheet' : 'map-overlay map-overlay--card route-card-wrap'}>
      <section className="route-card" aria-label={`Walking directions to ${spot.name}`}>
        <div className="route-card__head">
          <div className="route-card__title">
            <p className="label-12 secondary">Walk to</p>
            <p className="route-card__name" title={spot.name}>{spot.name}</p>
          </div>
          <button type="button" className="route-card__close" onClick={onClear} aria-label="Clear route"><X aria-hidden="true" /></button>
        </div>
        {busy ? (
          <p className="route-card__busy" role="status"><LoaderCircle className="spin" aria-hidden="true" /> {status === 'locating' ? 'Finding where you are' : 'Finding the walk'}</p>
        ) : (
          <>
            <p className="route-card__sum" role="status">
              <span className="route-card__min">{data.durationMin} min walk</span>
              <span className="secondary"> · {formatDistance(data.distanceM / MILE_M, units)}</span>
            </p>
            <p className="route-card__from label-12 secondary">
              From {from.label}
              {from.prompt && (onChooseStart ? <> · <button type="button" className="map-linkbtn route-card__change" onClick={onChooseStart}>Choose where you’re starting</button></> : ' · your location isn’t available')}
            </p>
            {data.source === 'estimate' && <p className="route-card__note label-12 secondary">Straight-line estimate. The real walk may be a bit longer; open a maps app for turn by turn.</p>}
            <div className="route-card__actions">
              <a className="btn btn--secondary btn--sm" href={data.appleUrl} target="_blank" rel="noopener noreferrer">Open in Apple Maps</a>
              <a className="btn btn--secondary btn--sm" href={data.googleUrl} target="_blank" rel="noopener noreferrer">Open in Google Maps</a>
            </div>
          </>
        )}
        <Link to={`/spots/${spot.id}`} className="route-card__details map-linkbtn">View spot details</Link>
      </section>
    </div>
  );
}
