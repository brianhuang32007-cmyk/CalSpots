import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Navigation, Share2, X } from 'lucide-react';
import SpotBadge from '../spots/SpotBadge.jsx';
import { isOn } from '../../lib/features.js';
import SpotShareDialog from '../spots/SpotShareDialog.jsx';
import PhotoCarousel from '../spots/PhotoCarousel.jsx';
import { RatingLine } from '../discover/SpotCard.jsx';
import SaveButton from '../saves/SaveButton.jsx';
import { formatDistance } from '../../lib/format.js';
import { FEATURE_LABELS, categoryLabel, spotOpenState } from '../../lib/spots.js';

const MAX_TAGS = 4;

/**
 * What a tapped spot shows: cover photo, name + Featured badge, category, rating and review count, distance and
 * walking time, open or closed with the closing time, feature tags, then Directions, Save, Share and View details.
 * `variant` is where it sits: 'popup' (next to the pin), 'slot' (the card corner of the map) or 'sheet' (mobile).
 * `onDirections(spot)` starts the walking route (the directions work).
 */
export default function SpotPreviewCard({ spot, units = 'mi', variant = 'popup', onClose, onDirections, children }) {
  const [sharing, setSharing] = useState(false);
  const open = spot.open?.label ? spot.open : spotOpenState(spot);
  const isOpen = open.status === 'open';
  const tags = !isOn('spotLabels') ? [] : (spot.features || []).map((k) => FEATURE_LABELS[k]).filter(Boolean);
  const dist = isOn('distances') && spot.distanceMi != null ? formatDistance(spot.distanceMi, units) : null;
  const walk = isOn('distances') && spot.walkMin != null ? `${spot.walkMin} min walk` : null;
  const photos = spot.photos?.length ? spot.photos : spot.photo ? [spot.photo] : [];
  const hasRating = spot.avgRating != null || spot.ratingCount > 0;

  return (
    <article className={`map-card map-card--${variant}`} aria-label={spot.name}>
      <div className="map-card__media">
        <PhotoCarousel variant="card" photos={photos} category={spot.category} label={`Photos of ${spot.name}`} />
        {onClose && (
          <button type="button" className="map-card__close" onClick={onClose} aria-label="Close preview"><X aria-hidden="true" /></button>
        )}
      </div>
      <div className="map-card__body">
        <div className="map-card__title">
          <h2 className="display-20">{spot.name}</h2>
          <SpotBadge isOfficial={!!spot.isOfficial} />
        </div>
        <p className="body-14 secondary map-card__line">
          <span>{categoryLabel(spot.category, spot.categoryOther)}</span>
          {hasRating ? <RatingLine spot={spot} /> : <span>No ratings yet</span>}
        </p>
        <p className="body-14 map-card__line">
          {(dist || walk) && <span>{[dist, walk].filter(Boolean).join(' · ')}</span>}
          <span className={isOpen ? 'map-card__open' : 'secondary'}>{open.label}</span>
        </p>
        {tags.length > 0 && (
          <ul className="map-card__tags" aria-label="Features">
            {tags.slice(0, MAX_TAGS).map((t) => <li key={t}>{t}</li>)}
            {tags.length > MAX_TAGS && <li className="map-card__more">+{tags.length - MAX_TAGS}</li>}
          </ul>
        )}
        {children}
        <div className="map-card__actions">
          <Link to={`/spots/${spot.id}`} className="btn btn--primary map-card__primary">View details</Link>
          <div className="map-card__secondary">
            {isOn('directions') && (
              <button type="button" className="btn btn--secondary btn--sm" onClick={() => onDirections?.(spot)}>
                <Navigation aria-hidden="true" />Directions
              </button>
            )}
            <SaveButton type="spot" id={spot.id} name={spot.name} initialSaved={spot.isSaved} size="sm" variant="label" />
            {isOn('groups') && (
              <button type="button" className="btn btn--secondary btn--sm" onClick={() => setSharing(true)}>
                <Share2 aria-hidden="true" />Share
              </button>
            )}
          </div>
        </div>
      </div>
      {sharing && <SpotShareDialog spot={spot} onClose={() => setSharing(false)} />}
    </article>
  );
}
