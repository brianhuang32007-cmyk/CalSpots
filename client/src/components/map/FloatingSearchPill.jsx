import { isOn } from '../../lib/features.js';
import KindChips from './KindChips.jsx';
import { List, Search, SlidersHorizontal, X } from 'lucide-react';

/**
 * Search and Filters floating at the top left of the map: always on phones, and on desktop only while the
 * list panel is closed (then it also has "Show list", which restores the last width).
 */
export default function FloatingSearchPill({ query, onQuery, suggest, activeCount, onFilters, filtersOpen, onShowList, count, inputId = 'spot-search', kinds = null, onKind }) {
  const pill = (
    <div className="map-pill" role="search">
      <div className="map-pill__search">
        <Search aria-hidden="true" />
        <label htmlFor={inputId} className="visually-hidden">Search spots</label>
        <input id={inputId} type="search" value={query} onChange={(e) => onQuery(e.target.value)} placeholder="Search spots" autoComplete="off" />
        {query && <button type="button" className="map-pill__clear" onClick={() => onQuery('')} aria-label="Clear search"><X aria-hidden="true" /></button>}
        {suggest}
      </div>
      {isOn('filters') && <button type="button" className="map-pill__btn" onClick={(e) => onFilters(e.currentTarget)} aria-haspopup="dialog" aria-expanded={filtersOpen} aria-label={activeCount ? `Filters, ${activeCount} on` : 'Filters'}>
        <SlidersHorizontal aria-hidden="true" />
        <span className="map-pill__label">Filters</span>
        {activeCount > 0 && <span className="map-count" aria-hidden="true">{activeCount}</span>}
      </button>}
      {onShowList && (
        <button type="button" className="map-pill__btn" onClick={onShowList} aria-label={`Show list, ${count} spots`} title="Show list ([)">
          <List aria-hidden="true" />
          <span className="map-pill__label">Show list</span>
        </button>
      )}
    </div>
  );
  if (!kinds || !isOn('mapKindFilter')) return pill;
  return (
    <div className="map-pill-wrap">
      {pill}
      <KindChips kinds={kinds} onToggle={onKind} />
    </div>
  );
}
