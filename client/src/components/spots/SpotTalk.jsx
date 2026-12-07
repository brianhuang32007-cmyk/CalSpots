import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import PostCard, { PostCardSkeleton } from '../discuss/PostCard.jsx';
import CommentTree from '../posts/CommentTree.jsx';
import { ErrorState } from '../States.jsx';
import { api, cached } from '../../lib/api.js';
import { discussApi } from '../discuss/discussApi.js';

/**
 * "Discussions" on Spot details: threads that link this spot (GET /api/spots/:id/discussions), newest first, as
 * PostCards that open /t/:handle/posts/:id. Empty, loading and error states; "Show more" pages in the rest.
 */
export function SpotDiscussions({ spot }) {
  const path = `/spots/${spot.id}/discussions`;
  const hit = cached(path);
  const [state, setState] = useState(hit ? { status: 'ready', posts: hit.posts || [], next: hit.nextCursor || null } : { status: 'loading', posts: [], next: null });
  const [attempt, setAttempt] = useState(0);
  const [more, setMore] = useState('idle');

  useEffect(() => {
    const ctrl = new AbortController();
    api(path, { signal: ctrl.signal })
      .then((d) => setState({ status: 'ready', posts: d.posts || [], next: d.nextCursor || null }))
      .catch((err) => { if (err.name !== 'AbortError') setState((s) => (s.status === 'ready' ? s : { status: 'error', posts: [], next: null, error: err.message })); });
    return () => ctrl.abort();
  }, [path, attempt]);

  const loadMore = async () => {
    setMore('loading');
    try {
      const d = await api(`${path}?cursor=${encodeURIComponent(state.next)}`);
      setState((s) => ({ ...s, posts: [...s.posts, ...(d.posts || []).filter((p) => !s.posts.some((x) => x.id === p.id))], next: d.nextCursor || null }));
      setMore('idle');
    } catch {
      setMore('error');
    }
  };

  return (
    <section className="sd-talk" aria-labelledby="sd-discussions">
      <div className="sd-section-head">
        <h2 id="sd-discussions" className="display-20">Discussions</h2>
        <Link to={`/post/thread?spot=${spot.id}`} className="btn btn--secondary btn--sm">Start a thread</Link>
      </div>
      {state.status === 'loading' && <PostCardSkeleton count={2} />}
      {state.status === 'error' && <ErrorState title="Discussions didn’t load" onRetry={() => setAttempt((n) => n + 1)}>{state.error}</ErrorState>}
      {state.status === 'ready' && !state.posts.length && (
        <p className="body-14 secondary">No threads mention {spot.name} yet. Ask about it, or share a tip, and link the spot.</p>
      )}
      {state.status === 'ready' && state.posts.length > 0 && (
        <ul className="sd-talk__list">
          {state.posts.map((p) => <li key={p.id}><PostCard post={p} onRemove={(gone) => setState((s) => ({ ...s, posts: s.posts.filter((x) => x.id !== gone.id) }))} /></li>)}
        </ul>
      )}
      {state.next && (
        <div>
          <button type="button" className="btn btn--secondary btn--sm" onClick={loadMore} disabled={more === 'loading'} aria-busy={more === 'loading' || undefined}>
            {more === 'loading' ? 'Loading…' : 'Show more threads'}
          </button>
          {more === 'error' && <p className="field__hint field__hint--error" role="alert">Those didn’t load. Try again.</p>}
        </div>
      )}
    </section>
  );
}

/**
 * The spot's comments. They live on the spot's "New spot" Discussion post (GET /api/spots/:id/comments returns its
 * postId), so this loads that post and mounts the shared CommentTree on it.
 */
export function SpotComments({ spot }) {
  const [state, setState] = useState({ status: 'loading', post: null });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    setState((s) => (s.post ? s : { status: 'loading', post: null }));
    (async () => {
      const c = await api(`/spots/${spot.id}/comments?sort=best`, { signal: ctrl.signal });
      let post;
      try {
        const d = await discussApi.post(c.postId, ctrl.signal);
        post = d.post || d;
      } catch (err) {
        if (err.name === 'AbortError') throw err;
        // The post page couldn't be read: comment on it with what the spot endpoint told us.
        post = { id: c.postId, url: c.postUrl, locked: !!c.locked, isMine: !!spot.isMine, isAnonymous: false, permissions: { canComment: !c.locked } };
      }
      setState({ status: 'ready', post });
    })().catch((err) => { if (err.name !== 'AbortError') setState({ status: 'error', post: null, error: err.message }); });
    return () => ctrl.abort();
  }, [spot.id, spot.isMine, attempt]);

  return (
    <section className="sd-talk sd-comments" aria-label="Comments">
      {state.status === 'loading' && (
        <div className="stack-2" aria-busy="true" aria-label="Loading comments">
          <span className="skeleton skeleton--title" style={{ width: 140 }} />
          <span className="skeleton sd-comments__skel" />
        </div>
      )}
      {state.status === 'error' && <ErrorState title="Comments didn’t load" onRetry={() => setAttempt((n) => n + 1)}>{state.error}</ErrorState>}
      {state.status === 'ready' && (
        <CommentTree
          key={state.post.id}
          post={state.post}
          onCountChange={(d) => setState((s) => ({ ...s, post: { ...s.post, commentCount: Math.max(0, (s.post.commentCount || 0) + d) } }))}
        />
      )}
    </section>
  );
}
