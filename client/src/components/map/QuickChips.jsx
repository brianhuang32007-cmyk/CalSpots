import { Check } from 'lucide-react';
import { filterLabel } from './useMapFilters.js';

export const QUICK = ['open_now', 'silent', 'outlets', 'wifi', 'open_late'];

/** One scrollable row of the five filters people use most. They share state with the Filters popover. */
export default function QuickChips({ filters, onToggle }) {
  return (
    <div className="map-quick" role="group" aria-label="Quick filters">
      {QUICK.map((f) => (
        <button key={f} type="button" className="pill" aria-pressed={filters.includes(f)} onClick={() => onToggle(f)}>
          <Check className="pill__check" aria-hidden="true" />
          {filterLabel(f)}
        </button>
      ))}
    </div>
  );
}
