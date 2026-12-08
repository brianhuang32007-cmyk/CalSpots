import { useId, useRef, useState } from 'react';
import { Check, ChevronDown, LoaderCircle, LocateFixed, MapPin, Search, X } from 'lucide-react';
import PopoverPortal from './PopoverPortal.jsx';
import PlaceResults from './PlaceResults.jsx';
import { usePlaceSearch } from './usePlaceSearch.js';
import { useIsMobile } from './usePanelState.js';

/**
 * "Near: Doe Library": where distances and the walk filter are measured from. Opens a small picker with
 * My location, Doe Library (the default), a dropped pin when there is one, and a search for any spot,
 * building or address (GET /api/places/search). `near` and the choose* callbacks come from useNear().
 */
export default function NearChip({ near, locating, pin = null, onMe, onDefault, onPlace, onPin }) {
  const btn = useRef(null);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const listId = useId();
  const sheet = useIsMobile();
  const [state, retry] = usePlaceSearch(q, { enabled: open, near });
  const close = (refocus) => { setOpen(false); setQ(''); if (refocus) btn.current?.focus(); };

  const choose = (fn) => { fn(); close(true); };
  const onKey = (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const items = [...e.currentTarget.querySelectorAll('input, [data-opt]')];
    const i = items.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
  };
  const onSearchEnter = (e) => {
    if (e.key === 'Enter' && state.results[0]) { e.preventDefault(); choose(() => onPlace(state.results[0])); }
  };

  const typing = q.trim().length >= 2;
  const quick = [
    { id: 'me', label: 'My location', hint: locating ? 'Finding you' : null, on: near.kind === 'me', run: onMe },
    { id: 'default', label: 'Doe Library', hint: 'Default', on: near.kind === 'default', run: onDefault },
    ...(pin ? [{ id: 'pin', label: 'Dropped pin', hint: null, on: near.kind === 'pin', run: () => onPin(pin) }] : []),
  ];

  return (
    <>
      <button ref={btn} id="near-chip" type="button" className="near-chip" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {locating ? <LoaderCircle className="spin" aria-hidden="true" /> : <MapPin aria-hidden="true" />}
        <span className="near-chip__text"><span className="secondary">Near</span> <span className="near-chip__label">{near.label}</span></span>
        <ChevronDown className="near-chip__caret" aria-hidden="true" />
      </button>
      {open && (
        <PopoverPortal anchor={btn.current} onClose={close} width={340} sheet={sheet} label="Measure distances from" className="near-pop">
          <div className="near-pop__body" onKeyDown={onKey}>
            <p className="label-13 near-pop__title" id={`${listId}-t`}>Measure distances from</p>
            <div className="near-search">
              <Search aria-hidden="true" />
              <label htmlFor={`${listId}-q`} className="visually-hidden">Search for a place</label>
              <input id={`${listId}-q`} className="input" type="text" inputMode="search" enterKeyHint="search" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onSearchEnter} placeholder="Search a building, address or spot" autoComplete="off" maxLength={120} />
              {q && <button type="button" className="near-search__clear" onClick={() => setQ('')} aria-label="Clear search"><X aria-hidden="true" /></button>}
            </div>
            {typing ? (
              <div className="near-results"><PlaceResults state={state} onRetry={retry} onPick={(r) => choose(() => onPlace(r))} /></div>
            ) : (
              <div className="near-quick" role="group" aria-labelledby={`${listId}-t`}>
                {quick.map((o) => (
                  <button key={o.id} type="button" data-opt="" className="map-menu-item" aria-pressed={o.on} onClick={() => choose(o.run)}>
                    <span className="near-quick__main">
                      {o.id === 'me' && <LocateFixed aria-hidden="true" className="near-quick__icon" />}
                      <span>{o.label}</span>
                    </span>
                    {o.on ? <Check aria-hidden="true" /> : o.hint ? <span className="label-12 secondary">{o.hint}</span> : null}
                  </button>
                ))}
              </div>
            )}
          </div>
        </PopoverPortal>
      )}
    </>
  );
}
