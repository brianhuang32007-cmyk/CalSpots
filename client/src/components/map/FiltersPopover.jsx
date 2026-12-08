import { Check } from 'lucide-react';
import PopoverPortal from './PopoverPortal.jsx';
import { CATEGORIES, FEATURES } from '../../lib/spots.js';
import { SOURCES, filterLabel } from './useMapFilters.js';

/**
 * Category, features, hours and source. Changes apply to the map right away; "Show N spots" just closes.
 * Desktop: a popover under the Filters button. Phones: a bottom sheet.
 * `counts` ({all, official, community}) is optional and shows beside the source options.
 */
export default function FiltersPopover({ anchor, sheet, onClose, filters, onToggle, category, onCategory, source, onSource, counts, resultCount, activeCount, onClear }) {
  return (
    <PopoverPortal anchor={anchor} onClose={onClose} width={344} sheet={sheet} label="Filters" className="map-filters">
      <div className="map-filters__head">
        <h2 className="display-20">Filters</h2>
        {activeCount > 0 && <button type="button" className="map-linkbtn" onClick={onClear}>Clear all</button>}
      </div>
      <div className="map-filters__scroll">
        <div className="map-filters__group">
          <label className="label-13" htmlFor="map-f-category">Kind of place</label>
          <select id="map-f-category" className="select" value={category} onChange={(e) => onCategory(e.target.value)}>
            <option value="">Any kind of place</option>
            {CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select>
        </div>

        <div className="map-filters__group" role="group" aria-labelledby="map-f-features">
          <p className="label-13" id="map-f-features">Features</p>
          <div className="pill-group">
            {FEATURES.map((f) => (
              <button key={f.key} type="button" className="pill" aria-pressed={filters.includes(f.key)} onClick={() => onToggle(f.key)}>
                <Check className="pill__check" aria-hidden="true" />
                {f.label}
              </button>
            ))}
          </div>
        </div>

        <div className="map-filters__group" role="group" aria-labelledby="map-f-hours">
          <p className="label-13" id="map-f-hours">Hours</p>
          <div className="pill-group">
            {['open_now', 'open_late'].map((f) => (
              <button key={f} type="button" className="pill" aria-pressed={filters.includes(f)} onClick={() => onToggle(f)}>
                <Check className="pill__check" aria-hidden="true" />
                {filterLabel(f)}
              </button>
            ))}
          </div>
        </div>

        <div className="map-filters__group">
          <p className="label-13" id="map-f-source">Source</p>
          <div className="segmented map-source" role="radiogroup" aria-labelledby="map-f-source">
            {SOURCES.map((s) => (
              <span key={s.id}>
                <input type="radio" id={`map-src-${s.id}`} name="map-source" checked={source === s.id} onChange={() => onSource(s.id)} />
                <label htmlFor={`map-src-${s.id}`}>{s.label}</label>
              </span>
            ))}
          </div>
          {counts && <p className="label-12 secondary">{counts.all} spots: {counts.official} official, {counts.community} community</p>}
        </div>
      </div>
      <div className="map-filters__foot">
        <button type="button" className="btn btn--primary btn--block" onClick={() => onClose(true)}>
          {resultCount === 1 ? 'Show 1 spot' : `Show ${resultCount} spots`}
        </button>
      </div>
    </PopoverPortal>
  );
}
