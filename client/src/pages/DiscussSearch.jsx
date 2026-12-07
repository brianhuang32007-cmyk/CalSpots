import { useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { X } from 'lucide-react';
import { useAuth } from '../auth/AuthContext.jsx';
import { EmptyState, ErrorState } from '../components/States.jsx';
import { Segmented } from '../components/settings/ui.jsx';
import PersonRow, { PersonSkeleton } from '../components/friends/PersonRow.jsx';
import FriendButton from '../components/friends/FriendButton.jsx';
import DiscussLayout from '../components/discuss/DiscussLayout.jsx';
import PostCard from '../components/discuss/PostCard.jsx';
import TableRow from '../components/discuss/tables/TableRow.jsx';
import { LineTabs, TableRowSkeleton } from '../components/discuss/tables/ui.jsx';
import { PostCardSkeleton } from '../components/discuss/PostCard.jsx';
import CommentResult from '../components/discuss/search/CommentResult.jsx';
import PagedFooter from '../components/discuss/search/PagedFooter.jsx';
import usePaged from '../components/discuss/search/usePaged.js';
import { SEARCH_SORTS, TIME_OPTIONS, parseQuery, searchApi } from '../components/discuss/search/searchApi.js';
import '../styles/friends.css';
import '../styles/discuss-tables.css';

const TABS = [
  { id: 'posts', label: 'Posts' },
  { id: 'comments', label: 'Comments' },
  { id: 'tables', label: 'Tables' },
  { id: 'people', label: 'People' },
];

/**
 * /discuss/search?q=&type=&table=&sort=&time= — results in four tabs (spec Part 7). "t/…" opens Tables and "@…"
 * People. With table=, posts and comments are limited to that Table.
 */
export default function DiscussSearch() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const q = (params.get('q') || '').trim();
  const { mode, term } = parseQuery(q);
  const forced = mode === 'tables' ? 'tables' : mode === 'people' ? 'people' : null;
  const type = forced || (TABS.some((t) => t.id === params.get('type')) ? params.get('type') : 'posts');
  const table = type === 'posts' || type === 'comments' ? params.get('table') || '' : '';
  const sorts = type === 'posts' || type === 'comments';
  const sort = sorts && SEARCH_SORTS.some((s) => s.value === params.get('sort')) ? params.get('sort') : 'relevance';
  const time = sort === 'top' && TIME_OPTIONS.some((t) => t.value === params.get('time')) ? params.get('time') : 'all';
  const path = term.length ? searchApi.path({ q, type, table, sort, time }) : null;
  const paged = usePaged(path, { enabled: !!path });

  useEffect(() => { document.title = q ? `${q} · Search · CalSpots` : 'Search · CalSpots'; }, [q]);

  const set = (patch) => {
    const next = new URLSearchParams(params);
    Object.entries(patch).forEach(([k, v]) => { if (v) next.set(k, v); else next.delete(k); });
    if (next.get('sort') === 'relevance') next.delete('sort');
    if (next.get('sort') !== 'top') next.delete('time');
    setParams(next, { replace: true, preventScrollReset: true });
  };
  const switchTab = (id) => {
    // Switching from a forced t/ or @ query to another tab searches the plain words.
    const patch = { type: id === 'posts' ? '' : id };
    if (forced && id !== forced) patch.q = term;
    if (id === 'tables' || id === 'people') Object.assign(patch, { sort: '', time: '' });
    set(patch);
  };

  const update = (t) => paged.setItems((items) => items.map((x) => (x.id === t.id ? t : x)));
  const scopeHandle = paged.data?.table?.handle || table;
  const loading = paged.status === 'loading';
  const ready = paged.status === 'ready' || paged.status === 'switching';

  return (
    <DiscussLayout>
      <div className="ds-results">
        <header className="ds-results__head">
          <h1 className="display-28 ds-results__title">{q ? <>Results for <span className="ds-results__q">“{q}”</span></> : 'Search'}</h1>
          {scopeHandle && sorts && (
            <p className="ds-scope label-13">
              <span>Only in <Link to={`/t/${scopeHandle}`}>t/{scopeHandle}</Link></span>
              <button type="button" className="ds-scope__clear" onClick={() => set({ table: '' })} aria-label={`Search all of Discussion instead of t/${scopeHandle}`}>
                <X aria-hidden="true" /><span>Search everywhere</span>
              </button>
            </p>
          )}
        </header>

        <LineTabs tabs={TABS} value={type} onChange={switchTab} label="Result types" idPrefix="ds" />

        {sorts && term && (
          <div className="ds-results__sort">
            <span id="ds-sort" className="visually-hidden">Sort results</span>
            <Segmented name="ds-sort" labelledBy="ds-sort" value={sort} options={SEARCH_SORTS} onChange={(v) => set({ sort: v })} />
            {sort === 'top' && (
              <label>
                <span className="visually-hidden">Time range</span>
                <select className="select" value={time} onChange={(e) => set({ time: e.target.value })}>
                  {TIME_OPTIONS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                </select>
              </label>
            )}
          </div>
        )}

        <div id={`ds-panel-${type}`} role="tabpanel" aria-labelledby={`ds-tab-${type}`} aria-busy={loading || paged.status === 'switching'} className="ds-panel">
          {!term && <EmptyState title="Search Discussion">Type a few words to find posts, comments, Tables and people. Start with t/ to look for Tables only, or @ for people.</EmptyState>}
          {term && loading && (type === 'tables' ? <TableRowSkeleton count={4} /> : type === 'people' ? <PersonSkeleton count={4} /> : <PostCardSkeleton count={3} />)}
          {term && paged.status === 'error' && <ErrorState title="Search didn’t load" onRetry={paged.retry}>{paged.error}</ErrorState>}
          {term && ready && !paged.items.length && <NoResults type={type} q={q} scoped={!!scopeHandle && sorts} onEverywhere={() => set({ table: '' })} />}
          {term && paged.items.length > 0 && (
            <ul className={`ds-list ds-list--${type} ${paged.status === 'switching' ? 'is-switching' : ''}`}>
              {paged.items.map((it) => (
                <li key={it.id || it.username}>
                  {type === 'posts' && <PostCard post={it} context="search" />}
                  {type === 'comments' && <CommentResult comment={it} />}
                  {type === 'tables' && <TableRow table={it} onChange={update} />}
                  {type === 'people' && (
                    <PersonRow person={it} stack
                      trailing={user && it.relationship?.status !== 'self' ? <FriendButton person={it} size="sm" onChange={(r) => paged.setItems((list) => list.map((x) => (x.id === it.id ? { ...x, relationship: r } : x)))} /> : null} />
                  )}
                </li>
              ))}
            </ul>
          )}
          <PagedFooter paged={paged} label="More results" />
        </div>
      </div>
    </DiscussLayout>
  );
}

function NoResults({ type, q, scoped, onEverywhere }) {
  const what = { posts: 'posts', comments: 'comments', tables: 'Tables', people: 'people' }[type];
  return (
    <EmptyState
      title={`No ${what} match “${q}”.`}
      action={scoped ? <button type="button" className="btn btn--secondary" onClick={onEverywhere}>Search all of Discussion</button> : type === 'tables' ? <Link to="/discuss/tables" className="btn btn--secondary">Browse Tables</Link> : null}
    >
      {type === 'people' ? 'Try their first name or @username. People who turned off search don’t show up.' : 'Check the spelling, try fewer words, or look in another tab.'}
    </EmptyState>
  );
}
