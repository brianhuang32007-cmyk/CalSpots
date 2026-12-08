import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { cached } from '../lib/api.js';
import { useToast } from '../components/Toast.jsx';
import { EmptyState, ErrorState } from '../components/States.jsx';
import { Segmented } from '../components/settings/ui.jsx';
import Avatar from '../components/Avatar.jsx';
import DiscussLayout from '../components/discuss/DiscussLayout.jsx';
import TableRow from '../components/discuss/tables/TableRow.jsx';
import { TableIcon, TableRowSkeleton } from '../components/discuss/tables/ui.jsx';
import { CATEGORIES, tablesApi } from '../components/discuss/tables/tablesApi.js';
import '../styles/discuss-tables.css';
import { isOn } from '../lib/features.js';

const SORTS = [
  { value: 'trending', label: 'Trending' },
  { value: 'popular', label: 'Popular' },
  { value: 'new', label: 'New' },
];
const SORT_HINT = {
  trending: 'Growing fastest this week.',
  popular: 'The most members.',
  new: 'Started most recently.',
};

/**
 * /discuss/tables: Browse Tables. Your invites first (when there are any), then a list by category with Trending
 * (fastest-growing this week), Popular (most members) and New. Category and sort live in the URL.
 */
export default function BrowseTables() {
  const [params, setParams] = useSearchParams();
  const sort = isOn('sorting') && SORTS.some((s) => s.value === params.get('sort')) ? params.get('sort') : 'trending';
  const category = CATEGORIES.some((c) => c.value === params.get('category')) ? params.get('category') : '';
  const path = tablesApi.listPath({ category, sort });
  const [state, setState] = useState(() => (cached(path) ? { status: 'ready', tables: cached(path).tables, next: cached(path).nextCursor } : { status: 'loading', tables: [], next: null }));
  const [more, setMore] = useState({ busy: false, error: '' });
  const [attempt, setAttempt] = useState(0);
  const sentinel = useRef(null);

  useEffect(() => { document.title = 'Browse Tables · CalSpots'; }, []);

  const set = (patch) => {
    const next = new URLSearchParams(params);
    Object.entries(patch).forEach(([k, v]) => { if (v) next.set(k, v); else next.delete(k); });
    if (next.get('sort') === 'trending') next.delete('sort');
    setParams(next, { replace: true, preventScrollReset: true });
  };

  useEffect(() => {
    const ctrl = new AbortController();
    const hit = cached(path);
    setState((s) => (hit ? { status: 'ready', tables: hit.tables, next: hit.nextCursor } : { ...s, status: s.tables.length ? 'switching' : 'loading' }));
    setMore({ busy: false, error: '' });
    tablesApi.list({ category, sort }, { signal: ctrl.signal })
      .then((d) => setState({ status: 'ready', tables: d.tables || [], next: d.nextCursor }))
      .catch((err) => { if (err.name !== 'AbortError') setState({ status: 'error', tables: [], next: null, error: err.message }); });
    return () => ctrl.abort();
  }, [path, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadMore = useCallback(async () => {
    if (more.busy || !state.next) return;
    setMore({ busy: true, error: '' });
    try {
      const d = await tablesApi.list({ category, sort, cursor: state.next });
      setState((s) => {
        const seen = new Set(s.tables.map((t) => t.id));
        return { ...s, tables: [...s.tables, ...(d.tables || []).filter((t) => !seen.has(t.id))], next: d.nextCursor };
      });
      setMore({ busy: false, error: '' });
    } catch (err) {
      setMore({ busy: false, error: err.message });
    }
  }, [more.busy, state.next, category, sort]);

  useEffect(() => {
    const el = sentinel.current;
    if (!el || !state.next || more.error) return undefined;
    const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) loadMore(); }, { rootMargin: '400px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [loadMore, state.next, more.error]);

  const update = (t) => setState((s) => ({ ...s, tables: s.tables.map((x) => (x.id === t.id ? t : x)) }));
  const catLabel = CATEGORIES.find((c) => c.value === category)?.label;

  return (
    <DiscussLayout>
      <div className="tb-browse">
        <header className="tb-browse__head">
          <div className="stack-1">
            <h1 className="display-28">Browse Tables</h1>
            <p className="body-14 secondary">Tables are communities for a class, a building, a club or anything else people study around.</p>
          </div>
          <Link to="/discuss/tables/new" className="btn btn--secondary tb-browse__create"><Plus aria-hidden="true" />Create a Table</Link>
        </header>

        <Invites />

        <div className="tb-browse__filters">
          {isOn('sorting') && <div className="tb-browse__sort">
            <span id="tb-browse-sort" className="visually-hidden">Sort Tables</span>
            <Segmented name="tb-browse-sort" labelledBy="tb-browse-sort" value={sort} options={SORTS} onChange={(v) => set({ sort: v })} />
            <span className="label-13 secondary tb-browse__hint">{SORT_HINT[sort]}</span>
          </div>}
          <div className="tb-labels" role="group" aria-label="Category">
            <button type="button" className="pill tb-labels__pill" aria-pressed={!category} onClick={() => set({ category: '' })}>All categories</button>
            {CATEGORIES.map((c) => (
              <button key={c.value} type="button" className="pill tb-labels__pill" aria-pressed={category === c.value} onClick={() => set({ category: category === c.value ? '' : c.value })}>{c.label}</button>
            ))}
          </div>
        </div>

        {state.status === 'loading' && <TableRowSkeleton count={6} />}
        {state.status === 'error' && <ErrorState title="Tables didn’t load" onRetry={() => setAttempt((n) => n + 1)}>{state.error}</ErrorState>}
        {(state.status === 'ready' || state.status === 'switching') && !state.tables.length && (
          <EmptyState title={catLabel ? `No ${catLabel.toLowerCase()} Tables yet.` : 'No Tables yet.'} action={<Link to="/discuss/tables/new" className="btn btn--secondary">Create a Table</Link>}>
            {catLabel ? 'Start the first one, or look in another category.' : 'Start the first one for your class, building or club.'}
          </EmptyState>
        )}
        {state.tables.length > 0 && (
          <ul className={`tb-rows ${state.status === 'switching' ? 'is-switching' : ''}`} aria-busy={state.status === 'switching'}>
            {state.tables.map((t, i) => (
              <li key={t.id}><TableRow table={t} onChange={update} rank={sort === 'new' ? null : i + 1} /></li>
            ))}
          </ul>
        )}
        {state.next && (
          <div className="tb-posts__more" ref={sentinel}>
            {more.error
              ? <ErrorState title="More Tables didn’t load" onRetry={() => { setMore({ busy: false, error: '' }); loadMore(); }}>{more.error}</ErrorState>
              : <button type="button" className="btn btn--secondary" onClick={loadMore} disabled={more.busy}>{more.busy ? 'Loading…' : 'Show more Tables'}</button>}
          </div>
        )}
      </div>
    </DiscussLayout>
  );
}

/** Pending invites to Tables (private ones included: you were invited). Hidden when there are none. */
function Invites() {
  const toast = useToast();
  const [invites, setInvites] = useState(() => cached('/tables/invites')?.invites || []);
  const [busy, setBusy] = useState(null);
  useEffect(() => {
    tablesApi.invites().then((d) => setInvites(d.invites || [])).catch(() => {});
  }, []);
  if (!invites.length) return null;

  const answer = async (inv, accept) => {
    setBusy(inv.id);
    try {
      if (accept) await tablesApi.acceptInvite(inv.id);
      else await tablesApi.declineInvite(inv.id);
      setInvites((list) => list.filter((x) => x.id !== inv.id));
      toast(accept ? `Joined t/${inv.table.handle}` : 'Invite declined');
    } catch (err) {
      toast(err.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="tb-invites" aria-labelledby="tb-invites-title">
      <h2 className="tb-about__title" id="tb-invites-title">Invites</h2>
      <ul className="tb-rows">
        {invites.map((inv) => (
          <li key={inv.id} className="tb-invite">
            <TableIcon table={inv.table} size={40} />
            <div className="tb-row__text">
              <span className="tb-invite__title"><strong className="medium">t/{inv.table.handle}</strong>{inv.table.type === 'private' ? ' · Private' : ''}</span>
              {inv.invitedBy && (
                <span className="label-12 secondary tb-invite__by"><Avatar person={inv.invitedBy} size={24} /> {inv.invitedBy.name || inv.invitedBy.username} invited you</span>
              )}
            </div>
            <div className="tb-join-group">
              <button type="button" className="btn btn--primary btn--sm" disabled={busy === inv.id} onClick={() => answer(inv, true)}>Accept</button>
              <button type="button" className="btn btn--ghost btn--sm" disabled={busy === inv.id} onClick={() => answer(inv, false)}>Decline</button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
