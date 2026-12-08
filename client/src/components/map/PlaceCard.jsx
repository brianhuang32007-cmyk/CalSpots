import { Link } from 'react-router-dom';
import { X } from 'lucide-react';
import SpotBadge from '../spots/SpotBadge.jsx';
import { categoryLabel } from '../../lib/spots.js';
import { isOn } from '../../lib/features.js';

const NEAR_SHOWN = 3;

/** "3 min walk" when the server sent it, else a rounded distance. */
const away = (s) => !isOn('distances') ? '' : (s.walkMin != null ? `${s.walkMin} min walk` : s.distanceM != null ? `${Math.round(s.distanceM)} m` : '');

function groupByFloor(spots) {
  const groups = [];
  spots.forEach((s) => {
    const label = s.floorOrRoom || '';
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.spots.push(s); else groups.push({ label, spots: [s] });
  });
  return groups;
}

function SpotButton({ spot, onSelect }) {
  return (
    <button type="button" className="map-place__spot" onClick={() => onSelect(spot.id)}>
      <span className="map-place__spot-text">
        <span className="map-place__spot-name truncate">{spot.name}</span>
        <span className="label-12 secondary truncate">{[categoryLabel(spot.category, spot.categoryOther), away(spot)].filter(Boolean).join(' · ')}</span>
      </span>
      <SpotBadge isOfficial={!!spot.isOfficial} showTip={false} />
    </button>
  );
}

/**
 * What a tap on a non-spot point (or a right-click or long press) shows: the place name from the reverse lookup,
 * "Spots inside" when it is a building with spots (grouped by floor), "Spots near here" (3 closest + see all),
 * and "Add a spot here". `onUseAsNear(place)` is optional: when given, a "Measure from here" button appears.
 */
export default function PlaceCard({ place, variant = 'popup', onClose, onSelectSpot, onSeeAll, onUseAsNear }) {
  const { status, name, address, inside = [], near = [], spotsStatus } = place;
  const title = status === 'loading' ? null : name || 'Dropped pin';
  const addParams = new URLSearchParams({ lat: place.lat.toFixed(6), lng: place.lng.toFixed(6) });
  if (name) addParams.set('place', name);
  const loadingSpots = spotsStatus === 'loading';
  return (
    <section className={`map-card map-card--place map-card--${variant}`} aria-label={title || 'Place'}>
      <div className="map-card__body">
        <div className="map-card__title">
          {title ? <h2 className="display-20">{title}</h2> : <span className="skeleton map-place__sk-title" aria-label="Looking up this place" />}
          {onClose && <button type="button" className="map-card__x" onClick={onClose} aria-label="Close"><X aria-hidden="true" /></button>}
        </div>
        {title && address && address !== title && <p className="body-14 secondary truncate">{address}</p>}

        {inside.length > 0 && (
          <div className="map-place__group">
            <p className="label-13">Spots inside</p>
            {groupByFloor(inside).map((g) => (
              <div key={g.label || 'x'} className="map-place__floor">
                {g.label && <p className="label-12 secondary map-place__floor-label">{g.label}</p>}
                {g.spots.map((s) => <SpotButton key={s.id} spot={s} onSelect={onSelectSpot} />)}
              </div>
            ))}
          </div>
        )}

        <div className="map-place__group">
          <p className="label-13">Spots near here</p>
          {loadingSpots && <span className="skeleton map-place__sk-row" aria-label="Loading spots" />}
          {!loadingSpots && near.length === 0 && inside.length === 0 && <p className="body-14 secondary">No spots within a few minutes’ walk.</p>}
          {near.slice(0, NEAR_SHOWN).map((s) => <SpotButton key={s.id} spot={s} onSelect={onSelectSpot} />)}
          {near.length > NEAR_SHOWN && (
            <button type="button" className="map-linkbtn map-place__all" onClick={onSeeAll}>See all {near.length} in the list</button>
          )}
          {near.length > 0 && near.length <= NEAR_SHOWN && (
            <button type="button" className="map-linkbtn map-place__all" onClick={onSeeAll}>Show in the list</button>
          )}
        </div>

        <div className="map-card__actions">
          <Link to={`/post/spot?${addParams}`} className="btn btn--primary map-card__primary">Add a spot here</Link>
          {onUseAsNear && <button type="button" className="btn btn--secondary btn--sm" onClick={() => onUseAsNear(place)}>Measure from here</button>}
        </div>
      </div>
    </section>
  );
}
