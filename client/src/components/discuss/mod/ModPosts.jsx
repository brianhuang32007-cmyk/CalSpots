import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Lock, Pin } from 'lucide-react';
import { useToast } from '../../Toast.jsx';
import { EmptyState, ErrorState } from '../../States.jsx';
import { ago } from '../../posts/postsApi.js';
import { authorName } from '../../posts/bits.jsx';
import usePaged from '../search/usePaged.js';
import PagedFooter from '../search/PagedFooter.jsx';
import { LIMITS, tablesApi } from '../tables/tablesApi.js';
import ActionDialog from './ActionDialog.jsx';
import { postHref } from '../../../lib/postUrl.js';

/**
 * The Table's posts, newest first, with Pin / Unpin (up to 2), Lock / Unlock and Remove. Optimistic: the row
 * changes at once and goes back if the server says no. Removed posts leave the list; restore them from the log.
 */
export default function ModPosts({ table }) {
  const toast = useToast();
  const paged = usePaged(tablesApi.postsPath(table.handle, { sort: 'new' }));
  const [dialog, setDialog] = useState(null);
  const pinned = paged.items.filter((p) => p.pinned).length;

  const patch = (id, fields) => paged.setItems((list) => list.map((p) => (p.id === id ? { ...p, ...fields } : p)));
  const toggle = async (post, action, fields, undo, done) => {
    patch(post.id, fields);
    try {
      await tablesApi.act(table.handle, { action, targetType: 'post', targetId: post.id });
      toast(done);
    } catch (err) {
      patch(post.id, undo);
      toast(err.message);
    }
  };
  const remove = (post) => setDialog({
    title: 'Remove this post?', confirmLabel: 'Remove', danger: true,
    body: <>“{post.title}” is taken down for everyone except its author, who sees it marked Removed. You can restore it from the mod log.</>,
    reasonHint: 'Sent to the author with the removal notice.',
    run: async ({ reason }) => {
      await tablesApi.act(table.handle, { action: 'remove', targetType: 'post', targetId: post.id, reason });
      paged.setItems((list) => list.filter((p) => p.id !== post.id));
      toast('Post removed');
    },
  });

  return (
    <section className="mod-sec" aria-labelledby="mod-posts-title">
      <header className="mod-sec__head">
        <h2 className="display-20" id="mod-posts-title">Posts</h2>
        <p className="body-14 secondary">Pin up to {LIMITS.pins} posts to the top of the Table. Locked posts keep their comments but take no new ones.</p>
      </header>
      {paged.status === 'loading' && <div className="stack-4" aria-busy="true" role="status" aria-label="Loading posts">{[0, 1, 2].map((i) => <span key={i} className="skeleton" style={{ height: 56 }} />)}</div>}
      {paged.status === 'error' && <ErrorState title="Posts didn’t load" onRetry={paged.retry}>{paged.error}</ErrorState>}
      {paged.status === 'ready' && !paged.items.length && <EmptyState title="No posts yet." />}
      {paged.items.length > 0 && (
        <ul className="mod-list">
          {paged.items.map((p) => (
            <li key={p.id} className="mod-item mod-item--post">
              <div className="mod-item__main">
                <Link to={postHref(p)} className="mod-item__title body-14 medium">{p.title}</Link>
                <p className="mod-item__meta label-12 secondary">
                  {p.pinned && <span className="mod-tag"><Pin aria-hidden="true" />Pinned</span>}
                  {p.locked && <span className="mod-tag"><Lock aria-hidden="true" />Locked</span>}
                  {p.status === 'hidden' && <span className="mod-tag">Hidden for review</span>}
                  <span className="truncate">{authorName(p.author)}</span>
                  <span>{ago(p.createdAt)}</span>
                  {p.label && <span>{p.label.name}</span>}
                </p>
              </div>
              <div className="mod-item__actions">
                <button type="button" className="btn btn--secondary btn--sm" aria-pressed={p.pinned}
                  disabled={!p.pinned && pinned >= LIMITS.pins} title={!p.pinned && pinned >= LIMITS.pins ? `You can pin up to ${LIMITS.pins} posts. Unpin one first.` : undefined}
                  onClick={() => toggle(p, p.pinned ? 'unpin' : 'pin', { pinned: !p.pinned }, { pinned: p.pinned }, p.pinned ? 'Unpinned' : 'Pinned to the top')}>
                  {p.pinned ? 'Unpin' : 'Pin'}
                </button>
                <button type="button" className="btn btn--secondary btn--sm" aria-pressed={p.locked}
                  onClick={() => toggle(p, p.locked ? 'unlock' : 'lock', { locked: !p.locked }, { locked: p.locked }, p.locked ? 'Unlocked. People can comment again.' : 'Locked. No new comments.')}>
                  {p.locked ? 'Unlock' : 'Lock'}
                </button>
                <button type="button" className="btn btn--danger-outline btn--sm" onClick={() => remove(p)}>Remove</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <PagedFooter paged={paged} label="More posts" />
      {dialog && <ActionDialog {...dialog} onConfirm={dialog.run} onClose={() => setDialog(null)} />}
    </section>
  );
}
