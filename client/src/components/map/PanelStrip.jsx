import { isOn } from '../../lib/features.js';
import { ChevronRight, List, Search, SlidersHorizontal } from 'lucide-react';

/** The collapsed 56 px column: reopen, search, filters (with a dot when some are on), list. */
export default function PanelStrip({ onOpen, onSearch, onFilters, activeCount, filtersOpen, count }) {
  return (
    <nav className="map-strip" aria-label="Spot list, collapsed">
      <button type="button" className="icon-btn" onClick={onOpen} aria-label="Show list" title="Show list ([)"><ChevronRight aria-hidden="true" /></button>
      <span className="map-strip__rule" aria-hidden="true" />
      <button type="button" className="icon-btn" onClick={onSearch} aria-label="Search spots" title="Search spots"><Search aria-hidden="true" /></button>
      {isOn('filters') && <button type="button" className="icon-btn map-strip__filters" onClick={(e) => onFilters(e.currentTarget)} aria-label={activeCount ? `Filters, ${activeCount} on` : 'Filters'} aria-haspopup="dialog" aria-expanded={filtersOpen} title="Filters">
        <SlidersHorizontal aria-hidden="true" />
        {activeCount > 0 && <span className="map-dot" aria-hidden="true" />}
      </button>}
      <button type="button" className="icon-btn" onClick={onOpen} aria-label={`Show list, ${count} spots`} title="Show list"><List aria-hidden="true" /></button>
    </nav>
  );
}
