import { useEffect, useId, useRef, useState } from 'react';
import { usePlaceSearch } from './usePlaceSearch.js';
import PlaceResults from './PlaceResults.jsx';

/**
 * Suggestions under the Map's search box: spots first, then places (docs/map-plan.md 5.2). Render it inside the
 * box's positioned wrapper, next to the <input>; it finds that input itself, so it works for the list panel's
 * search and the floating pill alike. Spots open on the map; a place becomes the "Near" origin.
 * Nothing is requested until the input has focus, so the hidden copy of the search never searches.
 */
export default function PlaceSuggest({ query, near, onPickSpot, onPickPlace }) {
  const root = useRef(null);
  const listId = useId();
  const [input, setInput] = useState(null);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState('');
  const [active, setActive] = useState(-1);

  useEffect(() => {
    const el = root.current?.parentElement?.querySelector('input');
    setInput(el || null);
    if (!el) return undefined;
    const on = () => setFocused(true);
    const off = () => setFocused(false);
    el.addEventListener('focus', on);
    el.addEventListener('blur', off);
    if (document.activeElement === el) setFocused(true);
    return () => { el.removeEventListener('focus', on); el.removeEventListener('blur', off); };
  }, []);

  const wanted = focused && query.trim().length >= 2 && dismissed !== query;
  const [state, retry] = usePlaceSearch(query, { enabled: wanted, near });
  const open = wanted && state.status !== 'idle';
  const { results } = state;

  useEffect(() => { setActive(-1); }, [state.q, state.status]);
  useEffect(() => { if (query !== dismissed) setDismissed(''); }, [query]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (r) => {
    setDismissed('');
    setFocused(false);
    input?.blur();
    if (r.kind === 'spot') onPickSpot(r); else onPickPlace(r);
  };

  useEffect(() => {
    if (!input) return undefined;
    const onKey = (e) => {
      if (!open) return;
      if (e.key === 'ArrowDown' && results.length) { e.preventDefault(); setActive((a) => (a + 1) % results.length); }
      else if (e.key === 'ArrowUp' && results.length) { e.preventDefault(); setActive((a) => (a <= 0 ? results.length - 1 : a - 1)); }
      else if (e.key === 'Enter' && active >= 0 && results[active]) { e.preventDefault(); pick(results[active]); }
      else if (e.key === 'Escape') { e.stopPropagation(); setDismissed(query); }
    };
    input.addEventListener('keydown', onKey);
    return () => input.removeEventListener('keydown', onKey);
  }); // re-bound each render so it always sees the current results

  useEffect(() => {
    if (!input) return;
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', String(open));
    if (open) input.setAttribute('aria-controls', listId); else input.removeAttribute('aria-controls');
    if (open && active >= 0) input.setAttribute('aria-activedescendant', `${listId}-${active}`); else input.removeAttribute('aria-activedescendant');
  });

  return (
    <div ref={root} className="place-suggest" hidden={!open} id={listId} role="listbox" aria-label="Spots and places">
      {open && <PlaceResults state={state} onRetry={retry} onPick={pick} activeIndex={active} idPrefix={listId} optionRole="option" />}
    </div>
  );
}
