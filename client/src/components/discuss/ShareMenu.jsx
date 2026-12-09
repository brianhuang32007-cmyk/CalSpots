import { useId, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Share2 } from 'lucide-react';
import Menu from '../friends/Menu.jsx';
import Modal from '../Modal.jsx';
import { useToast } from '../Toast.jsx';
import ShareDialog from '../posts/ShareDialog.jsx';
import { LIMITS, copyText } from '../posts/postsApi.js';
import { clearApiCache } from '../../lib/api.js';
import { isOn } from '../../lib/features.js';
import TableChooser from './TableChooser.jsx';
import { absolute, compactCount, discussApi } from './discussApi.js';
import { postHref } from '../../lib/postUrl.js';

const canNativeShare = () => typeof navigator !== 'undefined' && !!navigator.share && window.matchMedia('(pointer: coarse)').matches;

/**
 * Share (spec Part 4): Crosspost to a Table, Send to a group chat or friend, Copy link, and on phones the
 * system share sheet (copying the link when it isn't there). Each share is counted (POST /posts/:id/share);
 * the count shows on the button.
 * post: PostCard / PostDetail. onPatch(patch): updates shareCount / crosspostCount in the parent.
 * variant: 'card' (feed footer) | 'button' (post page).
 */
export default function ShareMenu({ post, onPatch, variant = 'card' }) {
  const toast = useToast();
  const [dialog, setDialog] = useState(null); // 'chat' | 'crosspost'
  const url = absolute(postHref(post));
  const canCrosspost = post.permissions ? post.permissions.canCrosspost !== false : post.status === 'active' && !post.tables?.some((t) => t.type === 'private');

  const count = (channel) => {
    onPatch?.({ shareCount: (post.shareCount || 0) + 1 });
    discussApi.share(post.id, channel)
      .then((r) => { if (typeof r?.shareCount === 'number') onPatch?.({ shareCount: r.shareCount }); })
      .catch(() => onPatch?.({ shareCount: post.shareCount || 0 }));
  };

  const copy = async () => {
    const ok = await copyText(url);
    toast(ok ? 'Link copied' : 'Couldn’t copy the link');
    if (ok) count('link');
  };
  const native = async () => {
    try {
      await navigator.share({ title: post.title, url });
      count('native');
    } catch (err) {
      if (err?.name !== 'AbortError') copy();
    }
  };

  const shares = post.shareCount || 0;
  return (
    <>
      <Menu
        label="Share"
        trigger={(p) => (
          <button {...p} className={variant === 'button' ? 'btn btn--secondary btn--sm' : 'pc__action'} aria-label={`Share${shares ? `, shared ${shares} ${shares === 1 ? 'time' : 'times'}` : ''}`}>
            <Share2 aria-hidden="true" />
            <span>Share</span>
            {shares > 0 && <span className="tabular pc__action-count" aria-hidden="true">{compactCount(shares)}</span>}
          </button>
        )}
        items={[
          canNativeShare() && { label: 'Share via…', onSelect: native },
          { label: 'Copy link', onSelect: copy },
          (isOn('groups') || isOn('friends')) && { label: 'Send to a chat or friend', onSelect: () => setDialog('chat') },
          canCrosspost && isOn('chooseTable') && { label: 'Crosspost to a Table', onSelect: () => setDialog('crosspost') },
        ]}
      />
      {dialog === 'chat' && <ShareDialog post={post} onClose={() => setDialog(null)} onShared={() => count('chat')} />}
      {dialog === 'crosspost' && <CrosspostDialog post={post} onClose={() => setDialog(null)} onDone={() => onPatch?.({ crosspostCount: (post.crosspostCount || 0) + 1 })} />}
    </>
  );
}

/** Crosspost: pick a Table you can post in and an optional new title. The new post shows the original as a card. */
export function CrosspostDialog({ post, onClose, onDone }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [table, setTable] = useState(null);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const titleId = useId();
  const original = post.type === 'crosspost' && post.crosspostOf?.available ? post.crosspostOf : post;

  const submit = async () => {
    if (!table) { setError('Pick a Table to crosspost to.'); return; }
    const t = title.trim();
    if (t && t.length < 3) { setError('Write a title of at least 3 characters, or leave it empty.'); return; }
    setBusy(true);
    setError('');
    try {
      const r = await discussApi.crosspost(original.id, { table: table.handle, ...(t ? { title: t } : null) });
      const made = r.post || r;
      clearApiCache();
      onDone?.(made);
      onClose();
      toast(
        <span className="toast__body">
          Crossposted to t/{table.handle}.{' '}
          {made?.url && <button type="button" className="toast__link" onClick={() => navigate(postHref(made))}>View post</button>}
        </span>,
        { duration: 7000 }
      );
    } catch (err) {
      setBusy(false);
      setError(err.fields?.title || err.fields?.table || (err.status === 429 ? 'You’re posting very fast. Wait a minute and try again.' : err.message));
    }
  };

  return (
    <Modal
      title="Crosspost to a Table"
      onClose={onClose}
      size="md"
      footer={(
        <>
          <button type="button" className="btn btn--secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn--primary" onClick={submit} disabled={busy || !table} aria-busy={busy || undefined}>
            {busy ? 'Posting…' : table ? `Post to t/${table.handle}` : 'Crosspost'}
          </button>
        </>
      )}
    >
      <div className="stack-4">
        <p className="body-14 secondary">
          The new post shows “{original.title}” as a card and credits {original.table ? `t/${original.table.handle}` : 'the original Table'}
          {original.isAnonymous || original.author?.anonymous ? '' : ' and its author'}.
        </p>
        <TableChooser value={table} onChange={(t) => { setTable(t); setError(''); }} exclude={(original.tables || [original.table]).filter(Boolean).map((t) => t.id)} label="Crosspost to" />
        <div className="field">
          <label className="field__label" htmlFor={titleId}>Title <span className="secondary">(optional)</span></label>
          <input id={titleId} className="input" value={title} maxLength={LIMITS.title} onChange={(e) => { setTitle(e.target.value); setError(''); }} placeholder={original.title} autoComplete="off" />
          <p className="field__hint">Leave it empty to keep the original title.</p>
        </div>
        {error && <p className="field__hint field__hint--error" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}
