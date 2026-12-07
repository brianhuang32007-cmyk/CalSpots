import { Star } from 'lucide-react';
import { CATEGORY_LABELS, featureSentence, formatMiles } from '../lib/spots.js';

export function Rating({ value, size = 14 }) {
  return (
    <span className="rating">
      <Star aria-hidden="true" width={size} height={size} />
      <span>{value.toFixed(1)}</span>
    </span>
  );
}

/** A plain list row. Pass onClick to make it a button, or meta to override the second line. */
export default function SpotRow({ spot, distance, selected = false, onClick, meta }) {
  const line2 = meta ?? [CATEGORY_LABELS[spot.category], distance != null ? formatMiles(distance) : null, spot.hours].filter(Boolean).join(' · ');
  const content = (
    <>
      <span className="spot-row__text">
        <span className="spot-row__name truncate">{spot.name}</span>
        <span className="spot-row__meta truncate">{line2}</span>
        {spot.features.length > 0 && <span className="spot-row__features">{featureSentence(spot.features)}</span>}
      </span>
      <span className="spot-row__rating">
        <Rating value={spot.avgRating} />
        <span className="label-12 secondary tabular">{spot.ratingCount} ratings</span>
      </span>
    </>
  );
  if (!onClick) return <div className="spot-row">{content}</div>;
  return (
    <button type="button" className="spot-row spot-row--button" aria-current={selected || undefined} onClick={onClick}>
      {content}
    </button>
  );
}
