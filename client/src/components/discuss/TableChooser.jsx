import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, Search } from 'lucide-react';
import { cached } from '../../lib/api.js';
import { ErrorState } from '../States.jsx';
import { tablesApi } from './tables/tablesApi.js';
import { searchApi } from './search/searchApi.js';
import { TableIcon } from './tables/ui.jsx';
import { compactCount } from './discussApi.js';

/** Can the viewer write a post in this Table? (TableCard: public anyone; restricted approved posters; private members.) */
export function canPostIn(t) {
  const m = t?.membership;
  if (m?.status === 'banned') return false;
  if (t.type === 'public') return true;
  return m?.status === 'active' && (t.type === 'private' || m.canPost !== false);
}
const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Pick a Table you can post in: a search box over your joined Tables (first), t/general and the most popular
 * public Tables; typing also asks the Tables search. A radio list, so arrow keys move through it.
 * value: the chosen TableCard (or null). onChange(table). exclude: Table ids to leave out (crossposting).
 */
export default function TableChooser({ value, onChange, exclude = [], autoFocus = false, label = 'Post to' }) {
  const mineHit = cached('/tables/mine');
  const popularPath = tablesApi.listPath({ sort: 'popular' });
  const popularHit = cached(popularPath);
  const [mine, setMine] = useState(mineHit?.tables || null);
  const [popular, setPopular] = useState(popularHit?.tables || null);
  const [found, setFound] = useState([]);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [q, setQ] = useState('');
  const inputId = useId();
  const listRef = useRef(null);

  useEffect(() => {
    const ctrl = new AbortController();
    setError('');
    Promise.all([
      tablesApi.mine({ signal: ctrl.signal }).then((d) => setMine(d.tables || [])).catch((e) => { if (e.name !== 'AbortError') { setMine((m) => m || []); throw e; } }),
      tablesApi.list({ sort: 'popular' }, { signal: ctrl.signal }).then((d) => setPopular(d.tables || [])),
    ]).catch((e) => { if (e.name !== 'AbortError') setError(e.message); });
    return () => ctrl.abort();
  }, [attempt]);

  // Typing also searches every Table (so a small one that isn't in the popular list can be found).
  useEffect(() => {
    const term = q.replace(/^t\//i, '').trim();
    if (term.length < 2) { setFound([]); return undefined; }
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      searchApi.search({ q: `t/${term}`, type: 'tables' }, { signal: ctrl.signal })
        .then((d) => setFound(d.results || d.tables || d.items || []))
        .catch(() => setFound([]));
    }, 250);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [q]);

  const groups = useMemo(() => {
    const skip = new Set(exclude);
    const term = fold(q.replace(/^t\//i, '').trim());
    const match = (t) => !term || fold(t.handle).includes(term) || fold(t.displayName).includes(term);
    const joined = (mine || []).filter((t) => t.membership?.status === 'active' && canPostIn(t) && !skip.has(t.id) && match(t));
    const joinedIds = new Set(joined.map((t) => t.id));
    const seen = new Set(joinedIds);
    const others = [...(popular || []), ...found]
      .filter((t) => t && t.id && !seen.has(t.id) && (seen.add(t.id), true))
      .filter((t) => canPostIn(t) && !skip.has(t.id) && match(t));
    // t/general always sits at the top of "Everyone can post".
    others.sort((a, b) => (b.handle?.toLowerCase() === 'general') - (a.handle?.toLowerCase() === 'general'));
    return { joined, others };
  }, [mine, popular, found, q, exclude]);

  const loading = mine == null || popular == null;
  const all = [...groups.joined, ...groups.others];

  const onKey = (e) => {
    if (!['ArrowDown', 'ArrowUp'].includes(e.key) || !all.length) return;
    e.preventDefault();
    const i = all.findIndex((t) => t.id === value?.id);
    const next = all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length];
    onChange(next);
    requestAnimationFrame(() => listRef.current?.querySelector(`[data-id="${next.id}"]`)?.scrollIntoView({ block: 'nearest' }));
  };

  const row = (t) => {
    const selected = value?.id === t.id;
    return (
      <li key={t.id}>
        <button type="button" role="radio" aria-checked={selected} data-id={t.id} tabIndex={selected || (!value && t === all[0]) ? 0 : -1}
          className="tchoose__row" onClick={() => onChange(t)} onKeyDown={onKey}>
          <TableIcon table={t} size={32} />
          <span className="tchoose__text">
            <span className="tchoose__handle">t/{t.handle}</span>
            <span className="label-12 secondary truncate">{t.displayName}{t.memberCount ? ` · ${compactCount(t.memberCount)} ${t.memberCount === 1 ? 'member' : 'members'}` : ''}</span>
          </span>
          {selected && <Check className="tchoose__check" aria-hidden="true" />}
        </button>
      </li>
    );
  };

  return (
    <div className="tchoose">
      <label htmlFor={inputId} className="visually-hidden">Search Tables</label>
      <div className="tchoose__search">
        <Search aria-hidden="true" />
        <input id={inputId} className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search Tables" autoComplete="off" autoFocus={autoFocus} enterKeyHint="search"
          onKeyDown={(e) => { if (e.key === 'ArrowDown' && all.length) { e.preventDefault(); onChange(value && all.some((t) => t.id === value.id) ? value : all[0]); requestAnimationFrame(() => listRef.current?.querySelector('[aria-checked="true"]')?.focus()); } }} />
      </div>
      {error && !all.length && <ErrorState title="Tables didn’t load" onRetry={() => setAttempt((n) => n + 1)}>{error}</ErrorState>}
      <div className="tchoose__list" ref={listRef} role="radiogroup" aria-label={label}>
        {loading && !all.length && [0, 1, 2, 3].map((i) => <span key={i} className="skeleton tchoose__skel" />)}
        {groups.joined.length > 0 && (
          <>
            <p className="tchoose__group">Your Tables</p>
            <ul>{groups.joined.map(row)}</ul>
          </>
        )}
        {groups.others.length > 0 && (
          <>
            <p className="tchoose__group">{groups.joined.length ? 'Everyone can post' : 'Tables'}</p>
            <ul>{groups.others.map(row)}</ul>
          </>
        )}
        {!loading && !all.length && !error && (
          <p className="body-14 secondary tchoose__none">{q ? `No Table you can post in matches “${q}”.` : 'No Tables to pick from yet.'}</p>
        )}
      </div>
    </div>
  );
}
