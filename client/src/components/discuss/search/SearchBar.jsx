import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Search, X } from 'lucide-react';
import { useAuth } from '../../../auth/AuthContext.jsx';
import Avatar from '../../Avatar.jsx';
import { TableIcon } from '../tables/ui.jsx';
import { compact } from '../tables/tablesApi.js';
import { parseQuery, resultsUrl, searchApi } from './searchApi.js';
import { postHref } from '../../../lib/postUrl.js';

const DEBOUNCE_MS = 250;
const tableFromPath = (path) => {
  const m = /^\/t\/([A-Za-z0-9_]{3,21})(?:\/|$)/.exec(path);
  return m ? m[1] : null;
};
const recentText = (r) => (typeof r === 'string' ? r : r?.q || '');

/**
 * The Discussion search box (spec Part 7). After ~250 ms a dropdown shows the top 3 Tables, posts and people plus
 * "Search for 'xyz'"; "t/" searches only Tables and "@" only people. Empty: recent searches with Clear. Inside a
 * Table (/t/:handle…) it also offers "Search in t/handle". Arrow keys move through the options, Enter opens one,
 * Escape closes. Combobox + listbox semantics, so screen readers announce the active option.
 *
 * props: className, autoFocus, onDone() (after navigating, e.g. to close a mobile sheet), table (overrides the
 * Table read from the URL).
 */
export default function SearchBar({ className = '', autoFocus = false, onDone, table: tableProp }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const table = tableProp ?? tableFromPath(location.pathname);
  const initialQ = location.pathname === '/discuss/search' ? new URLSearchParams(location.search).get('q') || '' : '';
  const [q, setQ] = useState(initialQ);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [sugg, setSugg] = useState({ status: 'idle', q: '', tables: [], posts: [], people: [] });
  const [recent, setRecent] = useState({ status: 'idle', items: [] });
  const box = useRef(null);
  const input = useRef(null);
  const seq = useRef(0);
  const listId = useId();
  const optId = (i) => `${listId}-o${i}`;
  const { mode, term } = parseQuery(q);
  const trimmed = q.trim();

  // Keep the box in sync with the results page's query.
  useEffect(() => { if (location.pathname === '/discuss/search') setQ(new URLSearchParams(location.search).get('q') || ''); }, [location.pathname, location.search]);

  // Suggestions, debounced. Old answers never replace newer ones.
  useEffect(() => {
    if (!open || !term) return undefined;
    const mine = ++seq.current;
    const ctrl = new AbortController();
    setSugg((s) => ({ ...s, status: 'loading' }));
    const timer = setTimeout(() => {
      searchApi.suggest(trimmed, { table }, { signal: ctrl.signal })
        .then((d) => { if (mine === seq.current) setSugg({ status: 'ready', q: trimmed, tables: d.tables || [], posts: d.posts || [], people: d.people || [] }); })
        .catch((err) => { if (err.name !== 'AbortError' && mine === seq.current) setSugg({ status: 'error', q: trimmed, tables: [], posts: [], people: [] }); });
    }, DEBOUNCE_MS);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [trimmed, term, open, table]);

  // Recent searches, each time the box opens empty (the last list stays on screen meanwhile).
  const wantsRecent = open && !trimmed && !!user;
  useEffect(() => {
    if (!wantsRecent) return undefined;
    const ctrl = new AbortController();
    searchApi.recent({ signal: ctrl.signal })
      .then((d) => setRecent({ status: 'ready', items: (d.searches || d.recent || d.items || []).map(recentText).filter(Boolean).slice(0, 10) }))
      .catch((err) => { if (err.name !== 'AbortError') setRecent((r) => ({ ...r, status: 'ready' })); });
    return () => ctrl.abort();
  }, [wantsRecent]);

  // Close on a click or tap outside.
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (!box.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [open]);

  const go = (to, query) => {
    setOpen(false);
    setActive(-1);
    if (query != null) setQ(query);
    input.current?.blur();
    navigate(to);
    onDone?.();
  };

  // Every option in order, so arrow keys and aria-activedescendant share one index.
  const fresh = sugg.q === trimmed;
  const options = useMemo(() => {
    if (!trimmed) return recent.items.map((r, i) => ({ kind: 'recent', key: `r-${i}-${r}`, q: r, to: resultsUrl(r) }));
    const list = [];
    if (table && mode === 'all') list.push({ kind: 'in-table', key: 'in', to: resultsUrl(trimmed, { table }) });
    if (fresh) {
      if (mode !== 'people') sugg.tables.slice(0, 3).forEach((t) => list.push({ kind: 'table', key: `t-${t.id}`, table: t, to: `/t/${t.handle}` }));
      if (mode === 'all') sugg.posts.slice(0, 3).forEach((p) => list.push({ kind: 'post', key: `p-${p.id}`, post: p, to: postHref(p) }));
      if (mode !== 'tables') sugg.people.slice(0, 3).forEach((p) => list.push({ kind: 'person', key: `u-${p.id || p.username}`, person: p, to: `/u/${encodeURIComponent(p.username)}` }));
    }
    if (term) list.push({ kind: 'all', key: 'all', to: resultsUrl(trimmed) });
    return list;
  }, [trimmed, term, mode, table, fresh, sugg, recent.items]);

  useEffect(() => { setActive(-1); }, [trimmed]);

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) { setOpen(true); return; }
      setActive((i) => (options.length ? (i + 1) % options.length : -1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (options.length ? (i <= 0 ? options.length - 1 : i - 1) : -1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const opt = options[active];
      if (opt) go(opt.to, opt.kind === 'recent' ? opt.q : undefined);
      else if (term) go(resultsUrl(trimmed));
    } else if (e.key === 'Escape') {
      if (open) { e.preventDefault(); e.stopPropagation(); setOpen(false); setActive(-1); }
      else if (q) { e.preventDefault(); setQ(''); }
    } else if (e.key === 'Tab') {
      setOpen(false);
    }
  };

  useEffect(() => {
    if (active < 0) return;
    document.getElementById(optId(active))?.scrollIntoView({ block: 'nearest' });
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps

  const clearRecent = async () => {
    const before = recent.items;
    setRecent({ status: 'ready', items: [] });
    try {
      await searchApi.clearRecent();
    } catch {
      setRecent({ status: 'ready', items: before });
    }
    input.current?.focus();
  };

  const showPanel = open && (trimmed ? !!term : recent.items.length > 0);
  const groups = groupOptions(options);
  const placeholder = "Search Discussion";
  const loadingFirst = !!term && sugg.status === 'loading' && !fresh;
  const nothing = !!term && fresh && sugg.status === 'ready' && !sugg.tables.length && !sugg.posts.length && !sugg.people.length;

  return (
    <div className={`ds-search ${open ? 'is-open' : ''} ${className}`} ref={box}>
      <div className="search ds-search__field">
        <Search aria-hidden="true" />
        <input
          ref={input}
          type="search"
          className="input ds-search__input"
          placeholder={placeholder}
          aria-label="Search Discussion"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={showPanel}
          aria-controls={listId}
          aria-activedescendant={showPanel && active >= 0 ? optId(active) : undefined}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck="false"
          enterKeyHint="search"
          maxLength={100}
          value={q}
          autoFocus={autoFocus}
          onChange={(e) => { setQ(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
        />
        {q && (
          <button type="button" className="ds-search__clear" aria-label="Clear search" onClick={() => { setQ(''); setOpen(true); input.current?.focus(); }}>
            <X aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="ds-search__panel" hidden={!showPanel}>
        {!trimmed && (
          <div className="ds-search__head">
            <span className="label-12 secondary ds-search__heading" id={`${listId}-recent`}>Recent searches</span>
            <button type="button" className="link-button label-13 ds-search__clearall" onClick={clearRecent}>Clear</button>
          </div>
        )}
        <ul id={listId} role="listbox" aria-label={trimmed ? 'Search suggestions' : 'Recent searches'} className="ds-search__list">
          {groups.map((g, gi) => (
            <li key={`${gi}-${g.title || g.items[0].key}`} role="presentation" className="ds-search__group">
              {g.title && <span className="ds-search__heading label-12 secondary" aria-hidden="true">{g.title}</span>}
              <ul role="presentation">
                {g.items.map(({ opt, index }) => (
                  <li
                    key={`${index}-${opt.key}`}
                    id={optId(index)}
                    role="option"
                    aria-selected={index === active}
                    className={`ds-opt ds-opt--${opt.kind} ${index === active ? 'is-active' : ''}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseMove={() => setActive(index)}
                    onClick={() => go(opt.to, opt.kind === 'recent' ? opt.q : undefined)}
                  >
                    <Option opt={opt} q={trimmed} table={table} />
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
        {loadingFirst && <p className="ds-search__note label-13 secondary" role="status">Searching…</p>}
        {nothing && <p className="ds-search__note label-13 secondary" role="status">No quick matches. Press Enter to see all results.</p>}
        {term && sugg.status === 'error' && fresh && <p className="ds-search__note label-13 secondary" role="status">Suggestions didn’t load. Press Enter to search.</p>}
      </div>
    </div>
  );
}

function groupOptions(options) {
  const titles = { table: 'Tables', post: 'Posts', person: 'People' };
  const out = [];
  options.forEach((opt, index) => {
    const title = titles[opt.kind] || null;
    const last = out[out.length - 1];
    if (last && last.title === title && title) last.items.push({ opt, index });
    else out.push({ title, items: [{ opt, index }] });
  });
  return out;
}

function Option({ opt, q, table }) {
  if (opt.kind === 'recent') return <span className="ds-opt__main truncate">{opt.q}</span>;
  if (opt.kind === 'in-table') {
    return (
      <>
        <Search className="ds-opt__glyph" aria-hidden="true" />
        <span className="ds-opt__main truncate">Search in t/{table}<span className="secondary"> for “{q}”</span></span>
      </>
    );
  }
  if (opt.kind === 'all') {
    return (
      <>
        <Search className="ds-opt__glyph" aria-hidden="true" />
        <span className="ds-opt__main truncate">Search for “{q}”</span>
      </>
    );
  }
  if (opt.kind === 'table') {
    const t = opt.table;
    return (
      <>
        <TableIcon table={t} size={24} />
        <span className="ds-opt__text">
          <span className="ds-opt__main truncate">t/{t.handle}</span>
          <span className="ds-opt__sub label-12 secondary truncate">{[t.displayName, t.memberCount != null ? `${compact(t.memberCount)} ${t.memberCount === 1 ? 'member' : 'members'}` : null].filter(Boolean).join(' · ')}</span>
        </span>
      </>
    );
  }
  if (opt.kind === 'post') {
    const p = opt.post;
    return (
      <span className="ds-opt__text">
        <span className="ds-opt__main truncate">{p.title}</span>
        <span className="ds-opt__sub label-12 secondary truncate">{[p.table?.handle ? `t/${p.table.handle}` : null, p.commentCount != null ? `${p.commentCount} ${p.commentCount === 1 ? 'comment' : 'comments'}` : null].filter(Boolean).join(' · ')}</span>
      </span>
    );
  }
  const p = opt.person;
  return (
    <>
      <Avatar person={p} size={24} />
      <span className="ds-opt__text">
        <span className="ds-opt__main truncate">{p.name || p.username}</span>
        <span className="ds-opt__sub label-12 secondary truncate">@{p.username}</span>
      </span>
    </>
  );
}
