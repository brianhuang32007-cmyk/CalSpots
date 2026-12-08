import { useEffect, useRef, useState } from 'react';
import { LayoutGrid, List, Search, SlidersHorizontal, X } from 'lucide-react';

/** Search box that waits for a pause in typing before it updates the list. */
export function SearchBox({ value, onChange, label, placeholder }) {
  const [text, setText] = useState(value);
  const last = useRef(value);
  useEffect(() => { if (value !== last.current) { setText(value); last.current = value; } }, [value]);
  useEffect(() => {
    const t = setTimeout(() => { if (text !== last.current) { last.current = text; onChange(text); } }, 250);
    return () => clearTimeout(t);
  }, [text, onChange]);
  return (
    <div className="sav-search">
      <Search aria-hidden="true" />
      <input type="search" className="input sav-search__input" value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} aria-label={label} maxLength={80} />
      {text && (
        <button type="button" className="icon-btn sav-search__clear" onClick={() => { setText(''); last.current = ''; onChange(''); }} aria-label="Clear search"><X aria-hidden="true" /></button>
      )}
    </div>
  );
}

/** Filters toggle with the number of active filters. */
export function FilterToggle({ open, count, onClick, controls }) {
  return (
    <button type="button" className="btn btn--secondary sav-filter-btn" aria-expanded={open} aria-controls={controls} onClick={onClick}>
      <SlidersHorizontal aria-hidden="true" /> Filters{count > 0 && <span className="sav-count" aria-label={`, ${count} on`}>{count}</span>}
    </button>
  );
}

export function SortSelect({ value, options, onChange }) {
  return (
    <label className="sav-sort">
      <span className="visually-hidden">Sort by</span>
      <select className="select" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}

export function ViewToggle({ value, onChange }) {
  return (
    <div className="sav-views" role="group" aria-label="Layout">
      <button type="button" className="icon-btn" aria-pressed={value === 'grid'} onClick={() => onChange('grid')} aria-label="Grid"><LayoutGrid aria-hidden="true" /></button>
      <button type="button" className="icon-btn" aria-pressed={value === 'list'} onClick={() => onChange('list')} aria-label="List"><List aria-hidden="true" /></button>
    </div>
  );
}
