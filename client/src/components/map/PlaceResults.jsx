import { LoaderCircle } from 'lucide-react';
import SpotBadge from '../spots/SpotBadge.jsx';

/**
 * Result rows of GET /api/places/search, grouped "Spots" then "Places". Rows are buttons (`data-opt`) so the
 * arrow keys, Tab and Enter all work; `activeIndex` highlights one for a combobox. onPick(result).
 */
export default function PlaceResults({ state, onRetry, onPick, activeIndex = -1, idPrefix = 'place-opt', optionRole = null }) {
  const { status, results, q } = state;
  if (status === 'idle') return null;
  const spots = results.filter((r) => r.kind === 'spot');
  const places = results.filter((r) => r.kind !== 'spot');
  const index = (r) => results.indexOf(r);
  const row = (r) => (
    <button
      key={`${r.kind}-${r.id || ''}-${r.lat},${r.lng}`}
      type="button"
      id={`${idPrefix}-${index(r)}`}
      data-opt=""
      role={optionRole || undefined}
      aria-selected={optionRole ? index(r) === activeIndex : undefined}
      className={`place-opt ${index(r) === activeIndex ? 'is-active' : ''}`}
      onPointerDown={(e) => e.preventDefault() /* keep focus where it is */}
      onClick={() => onPick(r)}
    >
      <span className="place-opt__head">
        <span className="place-opt__name">{r.name}</span>
        {r.kind === 'spot' && <SpotBadge isOfficial={!!r.isOfficial} showTip={false} />}
      </span>
      {r.address && <span className="place-opt__line">{r.address}</span>}
    </button>
  );
  return (
    <>
      {status === 'loading' && !results.length && <p className="place-note" role="status"><LoaderCircle className="spin" aria-hidden="true" /> Searching</p>}
      {status === 'error' && (
        <p className="place-note" role="alert">Search isn’t working right now. <button type="button" className="map-linkbtn" onClick={onRetry}>Try again</button></p>
      )}
      {status === 'ready' && !results.length && <p className="place-note" role="status">Nothing matches “{q}”. Try a building name or a street address.</p>}
      {spots.length > 0 && <p className="place-group label-12 secondary" role="presentation">Spots</p>}
      {spots.map(row)}
      {places.length > 0 && <p className="place-group label-12 secondary" role="presentation">Places</p>}
      {places.map(row)}
      {places.length > 0 && <p className="place-credit label-12 secondary">Places from OpenStreetMap</p>}
    </>
  );
}
