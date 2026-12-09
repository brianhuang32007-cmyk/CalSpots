import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useToast } from '../../Toast.jsx';
import { EmptyState, ErrorState } from '../../States.jsx';
import { REPORT_REASONS, ago } from '../../posts/postsApi.js';
import { authorName } from '../../posts/bits.jsx';
import usePaged from '../search/usePaged.js';
import { tablesApi } from '../tables/tablesApi.js';
import ActionDialog from './ActionDialog.jsx';
import { postHref } from '../../../lib/postUrl.js';

const REASON = Object.fromEntries(REPORT_REASONS.map((r) => [r.value, r.label]));

/**
 * Reported and auto-hidden posts and comments of this Table (GET …/mod/queue), most-reported first.
 * Approve keeps it (reports closed, hidden ones come back); Remove takes it down with an optional reason for the
 * author. Ban opens the ban dialog for named authors.
 */
export default function ModQueue({ table, onRequests, onCount }) {
  const toast = useToast();
  const paged = usePaged(`${tablesApi.path(table.handle)}/mod/queue`);
  useEffect(() => { if (paged.data) onRequests?.(paged.data.requests || 0); }, [paged.data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (paged.status === 'ready') onCount?.(paged.items.length); }, [paged.status, paged.items.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const [dialog, setDialog] = useState(null);
  const [busy, setBusy] = useState(null);

  const act = async (item, action, extra = {}) => {
    const res = await tablesApi.act(table.handle, { action, targetType: item.kind, targetId: item.id, ...extra });
    paged.setItems((list) => list.filter((x) => x.id !== item.id));
    toast(action === 'approve' ? `Approved. The ${item.kind} stays up.` : `Removed the ${item.kind}`);
    return res;
  };
  const approve = async (item) => {
    setBusy(item.id);
    try { await act(item, 'approve'); } catch (err) { toast(err.message); } finally { setBusy(null); }
  };
  const ban = (item) => setDialog({
    title: `Ban ${authorName(item.author)} from t/${table.handle}?`, confirmLabel: 'Ban', danger: true, ban: true,
    body: 'They can still read public posts, but can’t post, comment or vote here until the ban ends.',
    reasonHint: 'Shown to them with the ban.',
    run: async ({ reason, banDays }) => {
      await tablesApi.act(table.handle, { action: 'ban', targetType: 'user', targetId: item.author.id, reason, banDays });
      toast(`Banned @${item.author.username}`);
    },
  });

  return (
    <section className="mod-sec" aria-labelledby="mod-queue-title">
      <header className="mod-sec__head">
        <h2 className="display-20" id="mod-queue-title">Reports queue</h2>
        <p className="body-14 secondary">Posts and comments people reported, and anything hidden after 3 reports.</p>
      </header>
      {paged.status === 'loading' && <div className="stack-4" aria-busy="true" role="status" aria-label="Loading reports">{[0, 1].map((i) => <span key={i} className="skeleton" style={{ height: 72 }} />)}</div>}
      {paged.status === 'error' && <ErrorState title="The queue didn’t load" onRetry={paged.retry}>{paged.error}</ErrorState>}
      {paged.status === 'ready' && !paged.items.length && <EmptyState title="Nothing to review">Reported posts and comments show up here.</EmptyState>}
      {paged.items.length > 0 && (
        <ul className="mod-list">
          {paged.items.map((it) => {
            const reasons = Object.entries(it.reasons || {}).sort((a, b) => b[1] - a[1]);
            const named = it.author && !it.author.anonymous && !it.author.deleted && it.author.id && it.author.relationship?.status !== 'self';
            return (
              <li key={`${it.kind}-${it.id}`} className="mod-item">
                <div className="mod-item__main">
                  <p className="mod-item__meta label-12 secondary">
                    <span className="medium mod-item__kind">{it.kind === 'post' ? 'Post' : 'Comment'}</span>
                    {it.status === 'hidden' && <span className="mod-tag">Hidden</span>}
                    <span>{it.reportCount === 1 ? '1 report' : `${it.reportCount} reports`}</span>
                    <span>{ago(it.lastReportedAt || it.createdAt)}</span>
                    <span className="truncate">by {authorName(it.author)}</span>
                  </p>
                  {it.kind === 'post' ? <p className="mod-item__title body-14 medium">{it.title}</p> : <p className="label-12 secondary truncate">On “{it.post?.title}”</p>}
                  {it.text && <p className="mod-item__text body-14 clamp-3">{it.text}</p>}
                  {reasons.length > 0 && <p className="label-12 secondary">{reasons.map(([r, n]) => `${REASON[r] || r}${n > 1 ? ` (${n})` : ''}`).join(', ')}</p>}
                  {it.notes?.length > 0 && <ul className="mod-item__notes">{it.notes.slice(0, 3).map((n, i) => <li key={i} className="label-12">“{n.note}”</li>)}</ul>}
                  {it.post?.url && <Link to={it.kind === 'comment' ? `${postHref(it.post)}/comment/${it.id}` : postHref(it.post)} className="label-13">Open {it.kind}</Link>}
                </div>
                <div className="mod-item__actions">
                  <button type="button" className="btn btn--secondary btn--sm" disabled={busy === it.id} onClick={() => approve(it)}>Approve</button>
                  <button type="button" className="btn btn--danger-outline btn--sm" disabled={busy === it.id}
                    onClick={() => setDialog({
                      title: `Remove this ${it.kind}?`, confirmLabel: 'Remove', danger: true,
                      body: 'It’s taken down for everyone except its author, who sees it marked Removed.',
                      reasonHint: 'Sent to the author with the removal notice.',
                      run: ({ reason }) => act(it, 'remove', { reason }),
                    })}>Remove</button>
                  {named && <button type="button" className="btn btn--ghost btn--sm" onClick={() => ban(it)}>Ban author</button>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {dialog && <ActionDialog {...dialog} onConfirm={dialog.run} onClose={() => setDialog(null)} />}
    </section>
  );
}
