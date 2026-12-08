import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { EmptyState, ErrorState } from '../States.jsx';
import { cached } from '../../lib/api.js';
import CollectionCard, { CollectionCardSkeleton } from './CollectionCard.jsx';
import { collectionsApi } from './collectionsApi.js';

/** The "Collections" tab on /u/:username: that person's public collections. */
export default function ProfileCollections({ username, isSelf }) {
  const path = `/users/${encodeURIComponent(username)}/collections`;
  const [state, setState] = useState(() => (cached(path) ? { status: 'ready', list: cached(path).collections } : { status: 'loading', list: [] }));
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    collectionsApi.ofUser(username, ctrl.signal)
      .then((d) => setState({ status: 'ready', list: d.collections }))
      .catch((err) => { if (err.name !== 'AbortError') setState((s) => (s.status === 'ready' ? s : { status: err.status === 403 ? 'private' : 'error', list: [], error: err.message })); });
    return () => ctrl.abort();
  }, [username, attempt]);

  if (state.status === 'loading') return <CollectionCardSkeleton />;
  if (state.status === 'private') return <EmptyState title="This tab is hidden.">{state.error}</EmptyState>;
  if (state.status === 'error') return <ErrorState title="Collections didn’t load" onRetry={() => setAttempt((n) => n + 1)}>{state.error}</ErrorState>;
  if (!state.list.length) {
    return isSelf ? (
      <EmptyState title="No public collections yet." action={<Link to="/saved" className="btn btn--secondary">Go to Saved</Link>}>
        Make a collection public and it will show here for other students.
      </EmptyState>
    ) : (
      <EmptyState title="No public collections yet." />
    );
  }
  return (
    <div className="ccards">
      {state.list.map((c) => <CollectionCard key={c.id} collection={c} />)}
    </div>
  );
}
