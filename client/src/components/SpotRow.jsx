import { CATEGORY_LABELS, featureSentence } from '../lib/spots.js';
import { formatDistance } from '../lib/format.js';

/** A plain list row. Pass onClick to make it a button, or meta to override the second line. */
export default function SpotRow({ spot, distance, units = 'mi', selected = false, onClick, meta }) {
  const line2 = meta ?? [CATEGORY_LABELS[spot.category], distance != null ? formatDistance(distance, units) : null, spot.hours].filter(Boolean).join(' · ');
  const content = (
    <>
      <span className="spot-row__text">
        <span className="spot-row__name truncate">{spot.name}</span>
        <span className="spot-row__meta truncate">{line2}</span>
        {spot.features.length > 0 && <span className="spot-row__features">{featureSentence(spot.features)}</span>}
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
