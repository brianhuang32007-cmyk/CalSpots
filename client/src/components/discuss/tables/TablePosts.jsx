import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Check } from 'lucide-react';
import { cached } from '../../../lib/api.js';
import { Segmented } from '../../settings/ui.jsx';
import { EmptyState, ErrorState } from '../../States.jsx';
import PostCard, { PostCardSkeleton } from '../PostCard.jsx';
import { tablesApi } from './tablesApi.js';
import { newPostUrl } from './TableHeader.jsx';
import { isOn } from '../../../lib/features.js';

const SORTS = [
  { value: 'hot', label: 'Hot' },
  { value: 'new', label: 'New' },
  { value: 'top', label: 'Top' },
  { value: 'rising', label: 'Rising' },
];
const TIMES = [
  { value: 'day', label: 'Today' },
  { value: 'week', label: 'This week' },
  { value: 'month', label: 'This month' },
  { value: 'year', label: 'This year' },
  { value: 'all', label: 'All time' },
];

/**
 * A Table's posts: same sorts as the feed (Hot, New, Top with a time range, Rising), filter by label, pinned
 * posts (up to 2) first on the first page, then infinite scroll. Sort, time and label live in the URL so Back
 * returns to the same list.
 */
export default function TablePosts({ table }) {
  const [params, setParams] = useSearchParams();
  const sort = isOn('discussSort') && SORTS.some((s) => s.value === params.get('sort')) ? params.get('sort') : 'hot';
  const time = TIMES.some((t) => t.value === params.get('time')) ? params.get('time') : 'week';
  const label = (table.labels || []).some((l) => l.key === params.get('label')) ? params.get('label') : '';
  const query = { sort, time, label };
  const path = tablesApi.postsPath(table.handle, query);
  const [state, setState] = useState(() => {
    const hit = cached(path);
    return hit ? { status: 'ready', items: hit.items, next: hit.nextCursor, path } : { status: 'loading', items: [], next: null, path: null };
  });
  const [more, setMore] = useState({ busy: false, error: '' });
  const [attempt, setAttempt] = useState(0);
  const sentinel = useRef(null);

  const set = (patch) => {
    const next = new URLSearchParams(params);
    Object.entries(patch).forEach(([k, v]) => { if (v) next.set(k, v); else next.delete(k); });
    if (next.get('sort') === 'hot') next.delete('sort');
    if (next.get('sort') !== 'top') next.delete('time');
    setParams(next, { replace: true, preventScrollReset: true });
  };

  useEffect(() => {
    const ctrl = new AbortController();
    const hit = cached(path);
    // Keep the current list (dimmed) while a new sort or label loads.
    setState((s) => (hit ? { status: 'ready', items: hit.items, next: hit.nextCursor, path } : { ...s, status: s.items.length ? 'switching' : 'loading' }));
    setMore({ busy: false, error: '' });
    tablesApi.posts(table.handle, query, { signal: ctrl.signal })
      .then((d) => setState({ status: 'ready', items: d.items || [], next: d.nextCursor, path }))
      .catch((err) => { if (err.name !== 'AbortError') setState({ status: 'error', items: [], next: null, error: err.message, path }); });
    return () => ctrl.abort();
  }, [path, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadMore = useCallback(async () => {
    if (more.busy || !state.next || state.status !== 'ready') return;
    setMore({ busy: true, error: '' });
    try {
      const d = await tablesApi.posts(table.handle, { ...query, cursor: state.next });
      setState((s) => {
        const seen = new Set(s.items.map((p) => p.id));
        return { ...s, items: [...s.items, ...(d.items || []).filter((p) => !seen.has(p.id))], next: d.nextCursor };
      });
      setMore({ busy: false, error: '' });
    } catch (err) {
      setMore({ busy: false, error: err.message });
    }
  }, [more.busy, state.next, state.status, table.handle, sort, time, label]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = sentinel.current;
    if (!el || !state.next || more.error) return undefined;
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) loadMore(); }, { rootMargin: '600px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [loadMore, state.next, more.error]);

  const labels = table.labels || [];
  const canPost = !!table.permissions?.canPost;
  const labelName = labels.find((l) => l.key === label)?.name;

  return (
    <section className="tb-posts" aria-label={`Posts in t/${table.handle}`}>
      <div className="tb-posts__controls">
        {isOn('discussSort') && <div className="tb-posts__sort">
          <span id="tb-sort" className="visually-hidden">Sort posts</span>
          <Segmented name="tb-sort" labelledBy="tb-sort" value={sort} options={SORTS} onChange={(v) => set({ sort: v })} />
          {sort === 'top' && (
            <label className="tb-posts__time">
              <span className="visually-hidden">Time range</span>
              <select className="select" value={time} onChange={(e) => set({ time: e.target.value })}>
                {TIMES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
            </label>
          )}
        </div>}
        {labels.length > 0 && (
          <div className="tb-labels" role="group" aria-label="Filter by label">
            <button type="button" className="pill tb-labels__pill" aria-pressed={!label} onClick={() => set({ label: '' })}>
              <Check className="pill__check" aria-hidden="true" />All
            </button>
            {labels.map((l) => (
              <button key={l.key} type="button" className="pill tb-labels__pill" aria-pressed={label === l.key} onClick={() => set({ label: label === l.key ? '' : l.key })}>
                <Check className="pill__check" aria-hidden="true" />{l.name}
              </button>
            ))}
          </div>
        )}
      </div>

      {state.status === 'loading' && <PostCardSkeleton count={3} />}
      {state.status === 'error' && <ErrorState title="Posts didn’t load" onRetry={() => setAttempt((n) => n + 1)}>{state.error}</ErrorState>}
      {(state.status === 'ready' || state.status === 'switching') && !state.items.length && (
        label ? (
          <EmptyState title={`No “${labelName}” posts yet.`} action={<button type="button" className="btn btn--secondary" onClick={() => set({ label: '' })}>Show all posts</button>} />
        ) : sort === 'top' && time !== 'all' ? (
          <EmptyState title="No posts in this time range." action={<button type="button" className="btn btn--secondary" onClick={() => set({ time: 'all' })}>Show all time</button>} />
        ) : sort === 'rising' ? (
          <EmptyState title="Nothing rising right now.">Rising shows posts from the last day that are getting votes and comments quickly.</EmptyState>
        ) : (
          <EmptyState title={canPost ? 'No posts yet. Start the first discussion.' : 'No posts yet.'} action={canPost ? <Link to={newPostUrl(table)} className="btn btn--primary">Create post</Link> : null} />
        )
      )}
      {state.items.length > 0 && (
        <ul className={`tb-posts__list ${state.status === 'switching' ? 'is-switching' : ''}`} aria-busy={state.status === 'switching'}>
          {state.items.map((p) => (
            <li key={p.id}><PostCard post={p} context="table" table={table} /></li>
          ))}
        </ul>
      )}
      {state.status === 'ready' && state.next && (
        <div className="tb-posts__more" ref={sentinel}>
          {more.error ? (
            <ErrorState title="More posts didn’t load" onRetry={() => { setMore({ busy: false, error: '' }); loadMore(); }}>{more.error}</ErrorState>
          ) : (
            <button type="button" className="btn btn--secondary" onClick={loadMore} disabled={more.busy} aria-busy={more.busy || undefined}>
              {more.busy ? 'Loading…' : 'Load more posts'}
            </button>
          )}
        </div>
      )}
      {state.status === 'ready' && !state.next && state.items.length > 8 && <p className="tb-posts__end label-13 secondary">You’ve reached the end of t/{table.handle}.</p>}
    </section>
  );
}
