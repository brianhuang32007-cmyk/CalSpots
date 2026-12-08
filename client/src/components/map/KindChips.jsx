import { Check } from 'lucide-react';

export const KINDS = [
  { key: 'library', label: 'Library' },
  { key: 'cafe', label: 'Café' },
];

/** The two Map chips under the search box (FEATURES.mapKindFilter). None selected = every spot. */
export default function KindChips({ kinds, onToggle, className = '' }) {
  return (
    <div className={`map-kinds ${className}`.trim()} role="group" aria-label="Kind of spot">
      {KINDS.map((k) => (
        <button key={k.key} type="button" className="pill" aria-pressed={kinds.includes(k.key)} onClick={() => onToggle(k.key)}>
          <Check className="pill__check" aria-hidden="true" />
          {k.label}
        </button>
      ))}
    </div>
  );
}
