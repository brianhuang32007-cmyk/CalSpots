import { useId } from 'react';
import { Segmented } from '../settings/ui.jsx';
import { isOn } from '../../lib/features.js';
import { FEED_SORTS, TIME_WINDOWS } from './discussApi.js';

export const VIEWS = [
  { value: 'card', label: 'Card' },
  { value: 'compact', label: 'Compact' },
];

/**
 * Sort (For You on Home only, Hot, New, Top with a time range, Rising) and Card / Compact view.
 * sorts: override the list (a Table page has no For You).
 */
export default function FeedControls({ sort, time, view, onSort, onTime, onView, feed = 'home', sorts }) {
  const sortId = useId();
  const timeId = useId();
  const viewLabel = useId();
  const options = (sorts || FEED_SORTS).filter((s) => !s.homeOnly || feed === 'home');
  const showView = !!onView && isOn('discussCompactView');
  if (!isOn('discussSort') && !showView) return null; // simpler mode: nothing to choose
  return (
    <div className="dc-controls">
      {isOn('discussSort') && <div className="dc-controls__sort">
        <label className="dc-controls__field" htmlFor={sortId}>
          <span className="label-13 secondary">Sort</span>
          <select id={sortId} className="select select--auto dc-select" value={sort} onChange={(e) => onSort(e.target.value)}>
            {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        {sort === 'top' && (
          <label className="dc-controls__field" htmlFor={timeId}>
            <span className="visually-hidden">Time range</span>
            <select id={timeId} className="select select--auto dc-select" value={time} onChange={(e) => onTime(e.target.value)}>
              {TIME_WINDOWS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
        )}
      </div>}
      {showView && (
        <div className="dc-controls__view">
          <span id={viewLabel} className="visually-hidden">View</span>
          <Segmented name="dc-view" value={view} options={VIEWS} onChange={onView} labelledBy={viewLabel} />
        </div>
      )}
    </div>
  );
}
