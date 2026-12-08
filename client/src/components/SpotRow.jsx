import { categoryLabel, featureSentence, spotOpenState } from '../lib/spots.js';
import { formatDistance } from '../lib/format.js';
import { isOn } from '../lib/features.js';
import { SpotName } from './spots/SpotBadge.jsx';

/** A plain list row. Pass onClick to make it a button, or meta to override the second line. */
export default function SpotRow({ spot, distance, units = 'mi', selected = false, onClick, meta }) {
  // Second line: kind of place, distance, and what the hours mean now ("Open until 10pm", "Hours not listed").
  const line2 = meta ?? [categoryLabel(spot.category, spot.categoryOther), distance != null && isOn('distances') ? formatDistance(distance, units) : null, spotOpenState(spot).label].filter(Boolean).join(' · ');
  const content = (
    <>
      <span className="spot-row__text">
        <SpotName className="spot-row__name" name={spot.name} isOfficial={spot.isOfficial} showTip={!onClick} />
        <span className="spot-row__meta truncate">{line2}</span>
        {isOn('spotLabels') && spot.features?.length > 0 && <span className="spot-row__features">{featureSentence(spot.features)}</span>}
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
