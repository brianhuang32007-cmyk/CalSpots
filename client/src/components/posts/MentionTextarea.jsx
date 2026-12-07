import { forwardRef, useEffect, useId, useImperativeHandle, useRef, useState } from 'react';
import Avatar from '../Avatar.jsx';
import { api } from '../../lib/api.js';

const TRIGGER = /(^|[^\w@])@([a-z0-9_.]{1,30})$/i;

/**
 * Textarea that suggests people after "@" (GET /api/users/search?q=@…). Arrow keys move through the
 * list, Enter or Tab picks, Escape closes it. Picking inserts "@username ".
 */
const MentionTextarea = forwardRef(function MentionTextarea({ value, onChange, onKeyDown, className = '', ...rest }, outer) {
  const ref = useRef(null);
  useImperativeHandle(outer, () => ref.current);
  const listId = useId();
  const [query, setQuery] = useState(null); // { text, start } of the "@word" before the caret
  const [people, setPeople] = useState([]);
  const [active, setActive] = useState(0);

  const readQuery = () => {
    const ta = ref.current;
    if (!ta || ta.selectionStart !== ta.selectionEnd) return setQuery(null);
    const before = ta.value.slice(0, ta.selectionStart);
    const m = before.match(TRIGGER);
    setQuery(m ? { text: m[2], start: ta.selectionStart - m[2].length - 1 } : null);
  };

  const q = query?.text;
  useEffect(() => {
    if (!q) { setPeople([]); return undefined; }
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      api(`/users/search?q=${encodeURIComponent(`@${q}`)}`, { signal: ctrl.signal })
        .then((d) => { setPeople((d.results || []).slice(0, 6)); setActive(0); })
        .catch(() => setPeople([]));
    }, 180);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [q]);

  const open = !!query && people.length > 0;

  const pick = (p) => {
    const ta = ref.current;
    const end = ta.selectionStart;
    const next = `${value.slice(0, query.start)}@${p.username} ${value.slice(end)}`;
    onChange(next);
    setQuery(null);
    setPeople([]);
    const caret = query.start + p.username.length + 2;
    requestAnimationFrame(() => { ta.focus(); ta.setSelectionRange(caret, caret); });
  };

  const keyDown = (e) => {
    if (open) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => (i + 1) % people.length); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => (i - 1 + people.length) % people.length); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(people[active]); return; }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setQuery(null); return; }
    }
    onKeyDown?.(e);
  };

  return (
    <div className="mention">
      <textarea
        ref={ref}
        className={`textarea ${className}`}
        value={value}
        onChange={(e) => { onChange(e.target.value); requestAnimationFrame(readQuery); }}
        onKeyDown={keyDown}
        onKeyUp={(e) => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) readQuery(); }}
        onClick={readQuery}
        onBlur={() => setTimeout(() => setQuery(null), 120)}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        {...rest}
      />
      {open && (
        <ul className="mention__list" role="listbox" id={listId} aria-label="People">
          {people.map((p, i) => (
            <li
              key={p.id || p.username}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className="mention__item"
              onPointerDown={(e) => { e.preventDefault(); pick(p); }}
              onPointerEnter={() => setActive(i)}
            >
              <Avatar person={p} size={24} />
              <span className="truncate"><span className="medium">{p.name || p.username}</span> <span className="secondary">@{p.username}</span></span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
});

export default MentionTextarea;
