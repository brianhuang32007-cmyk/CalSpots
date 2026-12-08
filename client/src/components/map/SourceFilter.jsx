import { SOURCES } from './useMapFilters.js';

const SHORT = { all: 'All', official: 'Featured', community: 'Community' };

/** All / Featured / Community with the counts for the visible area: "All 64 · Featured 38 · Community 26". */
export default function SourceFilter({ source, onSource, counts }) {
  return (
    <div className="segmented map-source map-source--panel" role="radiogroup" aria-label="Show spots from">
      {SOURCES.map((s) => (
        <span key={s.id}>
          <input type="radio" id={`map-src-top-${s.id}`} name="map-source-top" checked={source === s.id} onChange={() => onSource(s.id)} />
          <label htmlFor={`map-src-top-${s.id}`}>
            {SHORT[s.id]}
            {counts && <span className="map-source__n label-12">{counts[s.id]}</span>}
          </label>
        </span>
      ))}
    </div>
  );
}
