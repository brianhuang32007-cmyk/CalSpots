import { forwardRef, useEffect, useId, useState } from 'react';
import { threadsApi } from './postsApi.js';

/** Tags come back as strings or { tag, count }; normalize to { tag, count }. */
const norm = (t) => (typeof t === 'string' ? { tag: t, count: null } : { tag: t.tag || t.label || t.name || t.classTag || '', count: t.count ?? null });

/**
 * Class tag box ("ECON 101A") with suggestions from GET /api/threads/tags?q=. Free text is allowed;
 * onPick(tag) fires when a suggestion is chosen (or Enter is pressed when `pickOnEnter`).
 */
const TagInput = forwardRef(function TagInput({ value, onChange, onPick, maxLength = 24, placeholder = 'e.g. ECON 101A', pickOnEnter = false, className = '', ...rest }, ref) {
  const listId = useId();
  const [tags, setTags] = useState([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const q = value.trim();

  useEffect(() => {
    if (!open) return undefined;
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      threadsApi.tags(q, ctrl.signal)
        .then((d) => { setTags((d.tags || []).map(norm).filter((x) => x.tag).slice(0, 8)); setActive(-1); })
        .catch(() => setTags([]));
    }, q ? 160 : 0);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [q, open]);

  const shown = open && tags.length > 0;
  const choose = (t) => { onChange(t.tag); onPick?.(t.tag); setOpen(false); };

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); if (tags.length) setActive((i) => (i + 1) % tags.length); }
    else if (e.key === 'ArrowUp' && shown) { e.preventDefault(); setActive((i) => (i <= 0 ? tags.length - 1 : i - 1)); }
    else if (e.key === 'Enter') {
      if (shown && active >= 0) { e.preventDefault(); choose(tags[active]); }
      else if (pickOnEnter && q) { e.preventDefault(); onPick?.(q); setOpen(false); }
    } else if (e.key === 'Escape' && shown) { e.preventDefault(); e.stopPropagation(); setOpen(false); }
  };

  return (
    <div className={`tag-input ${className}`}>
      <input
        ref={ref}
        className="input"
        type="text"
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={shown}
        aria-controls={shown ? listId : undefined}
        aria-activedescendant={shown && active >= 0 ? `${listId}-${active}` : undefined}
        onChange={(e) => { onChange(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={onKeyDown}
        {...rest}
      />
      {shown && (
        <ul className="tag-input__list" role="listbox" id={listId} aria-label="Class tags">
          {tags.map((t, i) => (
            <li key={t.tag} id={`${listId}-${i}`} role="option" aria-selected={i === active} className="tag-input__item"
              onPointerDown={(e) => { e.preventDefault(); choose(t); }} onPointerEnter={() => setActive(i)}>
              <span className="truncate">{t.tag}</span>
              {t.count != null && <span className="label-12 secondary tabular">{t.count === 1 ? '1 thread' : `${t.count} threads`}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
});

export default TagInput;
