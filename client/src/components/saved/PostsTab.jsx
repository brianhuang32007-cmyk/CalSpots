import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import PostCard, { PostCardSkeleton } from '../discuss/PostCard.jsx';
import CommentResult from '../discuss/search/CommentResult.jsx';
import { EmptyState, ErrorState } from '../States.jsx';
import { Segmented } from '../settings/ui.jsx';
import { isOn } from '../../lib/features.js';
import { useAuth } from '../../auth/AuthContext.jsx';
import MoreSentinel from './MoreSentinel.jsx';
import SavedEntry from './SavedEntry.jsx';
import { SearchBox, SortSelect } from './Toolbar.jsx';
import { useSavedList } from './useSavedList.js';
import '../../styles/discuss.css';

const KINDS = [
  { value: 'posts_all', label: 'All' },
  { value: 'post', label: 'Posts' },
  { value: 'comment', label: 'Comments' },
];
const SORTS = [
  { value: 'recent', label: 'Recently saved' },
  { value: 'newest', label: 'Newest first' },
  { value: 'top', label: 'Top' },
];

const tableOf = (it) => it.post?.table || it.comment?.post?.table || null;

export default function PostsTab({ total, onCount }) {
  const { user } = useAuth();
  const view = isOn('discussCompactView') && user?.settings?.discuss?.view === 'compact' ? 'compact' : 'card';
  const [kind, setKind] = useState('posts_all');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('recent');
  const [table, setTable] = useState('');
  const [tables, setTables] = useState(() => new Map());

  const params = useMemo(() => ({ type: kind, q: q.trim(), sort, table }), [kind, q, sort, table]);
  const list = useSavedList(params);

  // The Table choices are the Tables seen so far in this person's saved posts.
  useEffect(() => {
    setTables((prev) => {
      let next = prev;
      for (const it of list.items) {
        const t = tableOf(it);
        if (t?.handle && !next.has(t.handle)) { if (next === prev) next = new Map(prev); next.set(t.handle, t.displayName || t.handle); }
      }
      return next;
    });
  }, [list.items]);

  const searching = !!q.trim() || !!table;
  const clearAll = () => { setQ(''); setTable(''); };

  let body;
  if (list.status === 'loading') {
    body = <PostCardSkeleton count={4} view={view} />;
  } else if (list.status === 'error') {
    body = <ErrorState title="Your saved posts didn’t load" onRetry={list.retry}>{list.error}</ErrorState>;
  } else if (!list.items.length) {
    body = searching ? (
      <EmptyState title="No saved post matches that" action={<button type="button" className="btn btn--secondary" onClick={clearAll}>Clear search and filters</button>}>
        Try a different word or another Table. Only posts and comments you saved are searched.
      </EmptyState>
    ) : kind === 'comment' ? (
      <EmptyState title="No saved comments yet" action={<Link to="/discuss" className="btn btn--secondary">Browse Discussion</Link>}>
        Open the “…” menu on a comment and choose Save to keep a good answer.
      </EmptyState>
    ) : (
      <EmptyState title={kind === 'post' ? 'No saved posts yet' : 'Nothing saved from Discussion yet'} action={<Link to="/discuss" className="btn btn--primary">Browse Discussion</Link>}>
        Tap Save on a post or comment. Come back here when you need the answer again.
      </EmptyState>
    );
  } else {
    body = (
      <>
        <ul className={`pc-list sav-posts ${view === 'compact' ? 'pc-list--compact' : ''} ${list.status === 'refreshing' ? 'is-refreshing' : ''}`} aria-busy={list.status === 'refreshing' || undefined}>
          {list.items.map((it) => (
            <li key={`${it.kind}:${it.id}`}>
              <SavedEntry item={it} onGone={list.remove} onCount={onCount}>
                {() => it.kind === 'post' ? <PostCard post={it.post} view={view} onRemove={() => list.remove(it)} /> : (
                  <div className="sav-comment">
                    <CommentResult comment={it.comment} showAuthor />
                  </div>
                )}
              </SavedEntry>
            </li>
          ))}
        </ul>
        <MoreSentinel next={list.next} more={list.more} onMore={list.loadMore} />
      </>
    );
  }

  return (
    <div className="sav-tab">
      {(total > 0 || searching) && (
        <div className="sav-toolbar">
          <div className="sav-toolbar__kind">
            <Segmented name="sav-kind" value={kind} options={KINDS} onChange={setKind} labelledBy="sav-kind-label" />
            <span id="sav-kind-label" className="visually-hidden">Show</span>
          </div>
          <SearchBox value={q} onChange={setQ} label="Search saved posts and comments" placeholder="Search titles and text" />
          <div className="sav-toolbar__row">
            {tables.size > 0 && (
              <label className="sav-sort">
                <span className="visually-hidden">Table</span>
                <select className="select" value={table} onChange={(e) => setTable(e.target.value)}>
                  <option value="">All Tables</option>
                  {[...tables].map(([h, name]) => <option key={h} value={h}>{name}</option>)}
                </select>
              </label>
            )}
            <SortSelect value={sort} options={SORTS} onChange={setSort} />
          </div>
        </div>
      )}
      {body}
    </div>
  );
}
