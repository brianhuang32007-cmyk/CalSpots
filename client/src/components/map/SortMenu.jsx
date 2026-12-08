import { useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import PopoverPortal from './PopoverPortal.jsx';
import { SORTS } from './useMapFilters.js';

/** The list's sort order, as a small menu button in the list header. */
export default function SortMenu({ sort, onSort }) {
  const btn = useRef(null);
  const [open, setOpen] = useState(false);
  const current = SORTS.find((s) => s.id === sort) || SORTS[0];
  const close = (refocus) => { setOpen(false); if (refocus) btn.current?.focus(); };

  const onKey = (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [...e.currentTarget.querySelectorAll('[role="menuitemradio"]')];
    const i = items.indexOf(document.activeElement);
    items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
  };

  return (
    <>
      <button ref={btn} type="button" className="map-sort" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="secondary">Sort</span> {current.short}
        <ChevronDown aria-hidden="true" />
      </button>
      {open && (
        <PopoverPortal anchor={btn.current} onClose={close} width={208} align="end" role="menu" label="Sort spots" className="map-pop--menu">
          <div onKeyDown={onKey}>
            {SORTS.map((s) => (
              <button key={s.id} type="button" role="menuitemradio" aria-checked={s.id === sort} className="map-menu-item" onClick={() => { onSort(s.id); close(true); }}>
                <span>{s.label}</span>
                {s.id === sort && <Check aria-hidden="true" />}
              </button>
            ))}
          </div>
        </PopoverPortal>
      )}
    </>
  );
}
