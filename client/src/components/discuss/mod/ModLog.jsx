import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useToast } from '../../Toast.jsx';
import { EmptyState, ErrorState } from '../../States.jsx';
import Avatar from '../../Avatar.jsx';
import { ago, fullDate } from '../../posts/postsApi.js';
import usePaged from '../search/usePaged.js';
import PagedFooter from '../search/PagedFooter.jsx';
import { tablesApi } from '../tables/tablesApi.js';
import { postHref } from '../../../lib/postUrl.js';

const VERB = {
  remove: 'removed', restore: 'restored', approve: 'approved', pin: 'pinned', unpin: 'unpinned', lock: 'locked', unlock: 'unlocked',
  ban: 'banned', unban: 'unbanned', approve_poster: 'approved a poster:', revoke_poster: 'stopped a poster:', approve_member: 'let in',
  decline_member: 'declined', invite: 'invited', add_moderator: 'made a moderator:', remove_moderator: 'removed a moderator:',
  edit_table: 'edited', edit_rules: 'edited the rules of', edit_labels: 'edited the labels of', reveal_author: 'looked up the author of',
  delete_table: 'deleted',
};
const NOUN = { post: 'post', comment: 'comment', user: '', table: '' };
const FIELDS = { displayName: 'name', description: 'description', about: 'About', category: 'category', type: 'type', homeSpot: 'home spot', homeBuilding: 'home spot', icon: 'icon', banner: 'banner', rules: 'rules', labels: 'labels' };

/**
 * Who did what, when (GET …/mod/log), newest first. Removed posts and comments can be restored from here; the server
 * marks removals restored since as `undone`, so Restore stays gone after a reload (and on older removals).
 */
export default function ModLog({ table }) {
  const toast = useToast();
  const paged = usePaged(`${tablesApi.path(table.handle)}/mod/log`, { pick: (d) => d?.actions || [] });
  const [restored, setRestored] = useState(() => new Set());
  const [busy, setBusy] = useState(null);

  const restore = async (a) => {
    setBusy(a.id);
    try {
      await tablesApi.act(table.handle, { action: 'restore', targetType: a.targetType, targetId: a.targetId });
      setRestored((s) => new Set(s).add(a.targetId));
      toast(`Restored the ${a.targetType}`);
    } catch (err) {
      toast(err.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="mod-sec" aria-labelledby="mod-log-title">
      <header className="mod-sec__head">
        <h2 className="display-20" id="mod-log-title">Mod log</h2>
        <p className="body-14 secondary">Every moderator action in t/{table.handle}. Members don’t see this.</p>
      </header>
      {paged.status === 'loading' && <div className="stack-2" aria-busy="true" role="status" aria-label="Loading the log">{[0, 1, 2, 3].map((i) => <span key={i} className="skeleton skeleton--line" />)}</div>}
      {paged.status === 'error' && <ErrorState title="The log didn’t load" onRetry={paged.retry}>{paged.error}</ErrorState>}
      {paged.status === 'ready' && !paged.items.length && <EmptyState title="No actions yet.">Removals, pins, bans and edits show up here.</EmptyState>}
      {paged.items.length > 0 && (
        <ol className="mod-log">
          {paged.items.map((a) => {
            const fields = a.detail?.fields?.map((f) => FIELDS[f] || f);
            const undone = a.undone || restored.has(a.targetId);
            const canRestore = a.action === 'remove' && (a.targetType === 'post' || a.targetType === 'comment') && !undone;
            return (
              <li key={a.id} className="mod-log__item">
                {a.moderator ? <Avatar person={a.moderator} size={24} /> : <span className="av av--24 av--slate" aria-hidden="true" />}
                <div className="mod-log__text">
                  <p className="body-14">
                    <span className="medium">{a.moderator ? a.moderator.name || `@${a.moderator.username}` : a.detail?.siteAdmin ? 'CalSpots' : 'A moderator'}</span>{' '}
                    {VERB[a.action] || a.action.replace(/_/g, ' ')}{' '}
                    {NOUN[a.targetType] ? `the ${NOUN[a.targetType]} ` : ''}
                    {a.target?.url ? <Link to={/\/posts\//.test(a.target.url) ? postHref(a.target.url) : a.target.url} className="mod-log__target">{a.target.label}</Link> : <span className="secondary">{a.target?.label || 'something deleted'}</span>}
                    {fields?.length ? <span className="secondary"> ({fields.join(', ')})</span> : null}
                  </p>
                  {a.reason && <p className="label-13 secondary mod-log__reason">“{a.reason}”</p>}
                  {a.action === 'remove' && undone && <p className="label-12 secondary">Restored since</p>}
                  <p className="label-12 secondary"><time dateTime={a.createdAt} title={fullDate(a.createdAt)}>{ago(a.createdAt)}</time></p>
                </div>
                {canRestore && <button type="button" className="btn btn--secondary btn--sm mod-log__undo" disabled={busy === a.id} onClick={() => restore(a)}>Restore</button>}
              </li>
            );
          })}
        </ol>
      )}
      <PagedFooter paged={paged} label="Older actions" />
    </section>
  );
}
