import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, Search, SlidersHorizontal } from 'lucide-react';
import SpotRow from '../SpotRow.jsx';
import { EmptyState, ErrorState, SkeletonRows } from '../States.jsx';
import KindChips from './KindChips.jsx';
import QuickChips from './QuickChips.jsx';
import ActiveFilters from './ActiveFilters.jsx';
import SortMenu from './SortMenu.jsx';
import SourceFilter from './SourceFilter.jsx';
import { isOn } from '../../lib/features.js';
import { prefersReducedMotion } from '../../lib/prefs.js';

/**
 * The list: header (desktop), search + Filters (desktop), quick chips, active filter chips, a fixed list
 * header (count + sort) and the scrolling spot rows. On phones (`mobile`) the header and search are left
 * out because the floating pill carries them; this component then fills the bottom sheet slot.
 * `nearSlot` is where the Near chip goes; `emptySlot` extends the empty state.
 */
export default function MapPanel({
  mobile = false, panel, f, status, retry, units, selectedId, onSelect, onHover, onFilters, filtersOpen,
  nearSlot, suggest, accessibleNote, listNote, refreshing = false, addHref = '/post/spot',
}) {
  const scroller = useRef(null);
  const searchId = panel.mode === 'open' ? 'spot-search' : 'spot-search-hidden'; // the pill owns #spot-search while the panel is closed

  // A pin was clicked (or ?spot= opened): bring its row into view. The row is highlighted by aria-current.
  useEffect(() => {
    if (!selectedId || !scroller.current) return;
    const row = [...scroller.current.querySelectorAll('[data-spot-id]')].find((el) => el.dataset.spotId === selectedId);
    row?.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }, [selectedId, status]);

  const { results } = f;
  const filtersOn = isOn('filters');
  const kindsOn = isOn('mapKindFilter');
  const kindActive = kindsOn && f.kinds.length > 0;
  const narrowed = f.activeCount > 0 || !!f.query.trim() || kindActive;
  return (
    <section className="map-list-panel" aria-labelledby="spots-heading">
      <div className="map-list-panel__top">
        {mobile ? (
          <h1 id="spots-heading" className="visually-hidden">Study spots</h1>
        ) : (
          <div className="map-head">
            <h1 id="spots-heading" className="display-20">Study spots</h1>
            {isOn('panelHide') && <button type="button" className="map-collapse" onClick={panel.collapse} aria-label="Hide list" aria-keyshortcuts="[" title="Hide list ([)">
              <ChevronLeft aria-hidden="true" />
              <span className="map-collapse__label">Hide list</span>
            </button>}
          </div>
        )}
        {nearSlot}
        {!mobile && filtersOn && <SourceFilter source={f.source} onSource={f.setSource} counts={f.counts} />}
        {!mobile && (
          <div className="map-find">
            <div className="search">
              <Search aria-hidden="true" />
              <label htmlFor={searchId} className="visually-hidden">Search spots</label>
              <input id={searchId} className="input" type="search" value={f.query} onChange={(e) => f.setQuery(e.target.value)} placeholder="Search spots" autoComplete="off" />
              {suggest}
            </div>
            {filtersOn && <button type="button" className="map-filters-btn" onClick={(e) => onFilters(e.currentTarget)} aria-haspopup="dialog" aria-expanded={filtersOpen} aria-label={f.activeCount ? `Filters, ${f.activeCount} on` : 'Filters'}>
              <SlidersHorizontal aria-hidden="true" />
              <span className="map-filters-btn__label">Filters</span>
              {f.activeCount > 0 && <span className="map-count" aria-hidden="true">{f.activeCount}</span>}
            </button>}
          </div>
        )}
        {kindsOn && !mobile && <KindChips kinds={f.kinds} onToggle={f.toggleKind} />}
        {filtersOn && <QuickChips filters={f.filters} onToggle={f.toggle} />}
        {accessibleNote && <p className="form-alert">{accessibleNote}</p>}
        {filtersOn && <ActiveFilters filters={f.filters} category={f.category} source={f.source} onToggle={f.toggle} onCategory={f.setCategory} onSource={f.setSource} onClear={f.clearFilters} />}
      </div>

      {status === 'ready' && (
        <div className="map-listhead">
          <p className="label-13" aria-live="polite">{f.summary}</p>
          {filtersOn && <SortMenu sort={f.sort} onSort={f.setSort} />}
        </div>
      )}

      {listNote}

      <div className={`map-list${refreshing ? ' is-refreshing' : ''}`} ref={scroller} aria-busy={refreshing || undefined}>
        {status === 'loading' && <SkeletonRows />}
        {status === 'error' && <ErrorState title="Couldn’t load spots" onRetry={retry}>Check your connection, then try again.</ErrorState>}
        {status === 'ready' && (results.length ? (
          <div className="spot-list">
            {results.map((s) => (
              <div key={s.id} className="map-row" data-spot-id={s.id} onMouseEnter={() => onHover?.(s.id)} onMouseLeave={() => onHover?.(null)} onFocus={() => onHover?.(s.id)} onBlur={() => onHover?.(null)}>
                <SpotRow spot={s} distance={s.distanceMi} units={units} selected={s.id === selectedId} onClick={() => onSelect(s.id)} />
              </div>
            ))}
          </div>
        ) : (
          <EmptyState
            title={narrowed ? (filtersOn ? 'No spots match those filters' : kindActive ? 'No spots match.' : 'No spots match that search') : 'No spots here yet. Add one?'}
            action={narrowed ? <button type="button" className="btn btn--secondary" onClick={f.clearAll}>{filtersOn ? 'Clear filters' : kindActive ? 'Clear the filter' : 'Clear search'}</button> : <Link to={addHref} className="btn btn--primary">Add a spot here</Link>}
          >
            {narrowed ? (filtersOn ? 'Try turning a filter off, or search for something broader.' : kindActive ? 'Clear the filter.' : 'Try a different name.') : 'Know a good place to study around here? Add it so others can find it.'}
          </EmptyState>
        ))}
      </div>
    </section>
  );
}
