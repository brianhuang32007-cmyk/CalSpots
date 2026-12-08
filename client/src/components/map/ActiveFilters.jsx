import { X } from 'lucide-react';
import { CATEGORY_LABELS } from '../../lib/spots.js';
import { SOURCES, filterLabel } from './useMapFilters.js';

/** Removable chips for every filter that is on, and "Clear all". Renders nothing when none are. */
export default function ActiveFilters({ filters, category, source, onToggle, onCategory, onSource, onClear }) {
  const items = [
    ...(category ? [{ id: `c-${category}`, label: CATEGORY_LABELS[category] || category, remove: () => onCategory('') }] : []),
    ...(source !== 'all' ? [{ id: `s-${source}`, label: SOURCES.find((s) => s.id === source)?.label || source, remove: () => onSource('all') }] : []),
    ...filters.map((f) => ({ id: `f-${f}`, label: filterLabel(f), remove: () => onToggle(f) })),
  ];
  if (!items.length) return null;
  return (
    <div className="map-active" role="group" aria-label="Active filters">
      <ul className="map-active__list">
        {items.map((it) => (
          <li key={it.id}>
            <button type="button" className="map-chip" onClick={it.remove} aria-label={`Remove filter: ${it.label}`}>
              <span className="truncate">{it.label}</span>
              <X aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className="map-active__clear" onClick={onClear}>Clear all</button>
    </div>
  );
}
