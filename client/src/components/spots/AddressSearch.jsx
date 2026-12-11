import { isOn } from '../../lib/features.js';
import { useEffect, useId, useRef, useState } from 'react';
import { LoaderCircle, Search, X } from 'lucide-react';
import { api } from '../../lib/api.js';

const DEBOUNCE_MS = 400;
const MIN_CHARS = 3;

/**
 * Address or place search with autocomplete (GET /api/spots/geocode, OpenStreetMap through our server). A
 * combobox: type, then pick a result with the mouse, a tap, or the arrow keys and Enter. Picking sets the location.
 * Controlled text: value + onChange(text). onPick({ name, address, lat, lng }).
 */
const TAP = () => isOn('dropPin');
const SUGGEST = () => isOn('placeSuggestions');
export default function AddressSearch({ value, onChange, onPick, invalid = false, describedBy, inputId }) {
  const autoId = useId();
  const id = inputId || `${autoId}-input`;
  const listId = `${autoId}-list`;
  const [open, setOpen] = useState(false);
  const [state, setState] = useState({ status: 'idle', results: [], q: '' });
  const [active, setActive] = useState(-1);
  const [attempt, setAttempt] = useState(0);
  const typed = useRef(false); // only search for text the student typed, not text set from the pin
  const boxRef = useRef(null);

  const [found, setFound] = useState({ status: 'idle', q: '', label: '' }); // submit mode (suggestions off)
  const q = value.trim();
  const submit = () => {
    if (q.length < 2) return;
    setFound({ status: 'loading', q, label: '' });
    api(`/spots/geocode?q=${encodeURIComponent(q)}`)
      .then((d) => {
        const r = (d.results || [])[0];
        if (!r) { setFound({ status: 'none', q, label: '' }); return; }
        typed.current = false;
        setFound({ status: 'ok', q, label: r.address && (!r.name || r.address.startsWith(r.name)) ? r.address : [r.name, r.address].filter(Boolean).join(', ') });
        onPick(r);
      })
      .catch(() => setFound({ status: 'error', q, label: '' }));
  };
  useEffect(() => {
    if (!SUGGEST()) return undefined;
    if (!typed.current || q.length < MIN_CHARS) { setState({ status: 'idle', results: [], q }); return undefined; }
    const ctrl = new AbortController();
    setState((s) => ({ ...s, status: 'loading' }));
    const t = setTimeout(() => {
      api(`/spots/geocode?q=${encodeURIComponent(q)}`, { signal: ctrl.signal })
        .then((d) => { setState({ status: 'ready', results: d.results || [], q }); setActive(-1); })
        .catch((err) => { if (err.name !== 'AbortError') setState({ status: 'error', results: [], q, error: err.message }); });
    }, DEBOUNCE_MS);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [q, attempt]);

  // Close when focus or a tap goes somewhere else.
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!boxRef.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  const pick = (r) => {
    typed.current = false;
    setOpen(false);
    setActive(-1);
    onPick(r);
  };

  const onKeyDown = (e) => {
    const n = state.results.length;
    if (e.key === 'ArrowDown' && n) { e.preventDefault(); setOpen(true); setActive((a) => (a + 1) % n); }
    else if (e.key === 'ArrowUp' && n) { e.preventDefault(); setOpen(true); setActive((a) => (a <= 0 ? n - 1 : a - 1)); }
    else if (e.key === 'Enter') {
      e.preventDefault(); // never submits the form
      if (!SUGGEST()) { submit(); return; }
      if (open && state.results[active >= 0 ? active : 0]) pick(state.results[active >= 0 ? active : 0]);
    } else if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); setOpen(false); }
  };

  const showList = SUGGEST() && open && typed.current && q.length >= MIN_CHARS && state.status !== 'idle';
  // The search box. With suggestions off it sits in a row with a Search button (below).
  const box = (
      <div className="addr__box">
        <Search className="addr__icon" aria-hidden="true" />
        <input
          id={id}
          className="input addr__input"
          type="text"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          spellCheck={false}
          role={SUGGEST() ? 'combobox' : undefined}
          aria-autocomplete={SUGGEST() ? 'list' : undefined}
          aria-expanded={showList}
          aria-controls={listId}
          aria-activedescendant={showList && active >= 0 ? `${listId}-${active}` : undefined}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          placeholder="Search an address or building"
          value={value}
          maxLength={120}
          onChange={(e) => { typed.current = true; setOpen(true); if (found.status !== 'idle') setFound({ status: 'idle', q: '', label: '' }); onChange(e.target.value); }}
          onFocus={() => { if (typed.current) setOpen(true); }}
          onKeyDown={onKeyDown}
        />
        {(SUGGEST() ? state.status === 'loading' && typed.current : found.status === 'loading') && <LoaderCircle className="addr__spin spin" aria-hidden="true" />}
        {value && (
          <button type="button" className="addr__clear" onClick={() => { typed.current = true; onChange(''); setOpen(false); document.getElementById(id)?.focus(); }} aria-label="Clear search">
            <X aria-hidden="true" />
          </button>
        )}
      </div>
  );
  return (
    <div className="addr" ref={boxRef}>
      {SUGGEST() ? box : (
        <div className="addr__row">
          {box}
          <button type="button" className="btn btn--secondary" onClick={submit} disabled={q.length < 2 || found.status === 'loading'}>Search</button>
        </div>
      )}
      {!SUGGEST() && found.status !== 'idle' && (
        <p className="addr__note" role="status">
          {found.status === 'loading' && 'Searching…'}
          {found.status === 'ok' && `Found: ${found.label}. Not right? Try a different search.`}
          {found.status === 'none' && `Nothing in Berkeley matches “${found.q}”. Try a street address${TAP() ? ', or tap the map' : ''}.`}
          {found.status === 'error' && `Search isn’t working right now. ${TAP() ? 'Tap the map where the spot is instead.' : 'Try again, or use your current location.'}`}
        </p>
      )}
      {showList && (
        <div className="addr__pop" id={listId} role="listbox" aria-label="Places">
          {state.status === 'loading' && !state.results.length && <p className="addr__note" role="status">Searching…</p>}
          {state.status === 'error' && (
            <p className="addr__note" role="alert">
              Search isn’t working right now. {TAP() ? 'Tap the map where the spot is instead.' : 'Try again, or use your current location.'}{' '}
              <button type="button" className="link-button" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
            </p>
          )}
          {state.status === 'ready' && !state.results.length && (
            <p className="addr__note" role="status">Nothing in Berkeley matches “{state.q}”. Try a street address{TAP() ? ', or tap the map' : ''}.</p>
          )}
          {state.results.map((r, i) => (
            <div
              key={`${r.lat},${r.lng},${i}`}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={`addr__option ${i === active ? 'is-active' : ''}`}
              onPointerDown={(e) => e.preventDefault() /* keep focus in the input */}
              onClick={() => pick(r)}
              onPointerEnter={() => setActive(i)}
            >
              <span className="addr__name">{r.name || r.address.split(',')[0]}</span>
              {r.address && <span className="addr__line">{r.address}</span>}
            </div>
          ))}
          <p className="addr__credit label-12">Places from OpenStreetMap</p>
        </div>
      )}
    </div>
  );
}
