import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Lock, MapPin, MoreHorizontal, Share2, X } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext.jsx';
import { cached } from '../../lib/api.js';
import { ConfirmDialog } from '../Modal.jsx';
import { useToast } from '../Toast.jsx';
import Menu from '../friends/Menu.jsx';
import { ErrorState } from '../States.jsx';
import Markdown, { FormatTools, formatShortcut } from './Markdown.jsx';
import MentionTextarea from './MentionTextarea.jsx';
import PhotoUploader, { photosBusy, photosFailed, uploadedPhotos } from './PhotoUploader.jsx';
import ReportDialog from './ReportDialog.jsx';
import SpotLinkDialog from './SpotLinkDialog.jsx';
import VoteControl from './VoteControl.jsx';
import { useSaveMenuItem } from '../saves/SaveButton.jsx';
import Avatar from '../Avatar.jsx';
import { AnonAvatar, SpotChip, TimeAgo, authorName, isAnon } from './bits.jsx';
import { LIMITS, copyText, plural } from './postsApi.js';
import { COMMENT_SORTS, MAX_VISIBLE_DEPTH, absolute, commentUrl, commentsPath, discussApi } from '../discuss/discussApi.js';
import { isOn } from '../../lib/features.js';
import '../../styles/posts.css';
import { postHref } from '../../lib/postUrl.js';

/*
 * Comments of a post as a tree (docs/discussion-plan.md 2.5, spec Part 3). The server sends top-level comments
 * (~50 a page) with their best replies; this shows them 8 levels deep with a line per level. Clicking a line or
 * [–] collapses the branch to "[+] Maya · 12 replies". Below level 8 a branch opens on its own page
 * ("Continue this thread", /t/:handle/posts/:id/comment/:cid); "N more replies" and "Load more comments" page in
 * the rest. Votes, replies, edits and deletes show at once and roll back with a toast if the server says no.
 */

// ---------------------------------------------------------------- tree helpers
const mapTree = (list, id, fn) => list.map((c) => (c.id === id ? fn(c) : c.replies?.length ? { ...c, replies: mapTree(c.replies, id, fn) } : c));
const dropFromTree = (list, id) => list.filter((c) => c.id !== id).map((c) => (c.replies?.length ? { ...c, replies: dropFromTree(c.replies, id) } : c));
const findIn = (list, id) => {
  for (const c of list) {
    if (c.id === id) return c;
    const hit = c.replies?.length ? findIn(c.replies, id) : null;
    if (hit) return hit;
  }
  return null;
};
/** Loaded replies under a node plus the ones the server only counted. */
const replyCount = (c) => (c.replies || []).reduce((n, r) => n + 1 + replyCount(r), 0) + (c.moreReplies || 0);
const mergeById = (a, b) => {
  const seen = new Set(a.map((c) => c.id));
  return [...a, ...b.filter((c) => !seen.has(c.id))];
};
const nameOf = (c) => (c.placeholder ? c.placeholder : isAnon(c.author) ? 'Anonymous student' : authorName(c.author));
const BLOCK_REASON = {
  locked: 'This post is locked. Comments stay visible, but no one can add new ones.',
  banned: 'You’re banned from this Table, so you can’t comment here.',
  closed: 'Comments are closed while moderators review this post.',
  deleted: 'This post was deleted, so it can’t get new comments.',
  unauthorized: 'Sign in to comment.',
};

const narrow = () => window.matchMedia('(max-width: 480px)').matches;
const TreeContext = createContext(null);
const useTree = () => useContext(TreeContext);

/**
 * post: PostDetail (id, url, table, locked, isMine, isAnonymous, permissions, commentCount).
 * focusId: a comment id (permalink / "Continue this thread"): shows that comment with up to 3 parents above it.
 * bestAnswerId + onPickBest(comment | null): the author marks the best answer (Questions / Looking for a spot).
 * onCountChange(delta): keeps the post's comment count in step.
 */
export default function CommentTree({ post, focusId = null, bestAnswerId = null, onPickBest, onCountChange }) {
  const { user } = useAuth();
  const toast = useToast();
  const [sort, setSort] = useState('best');
  const query = useMemo(() => ({ sort, comment: focusId || undefined }), [sort, focusId]);
  const path = commentsPath(post.id, query);
  const hit = cached(path);
  const fromCache = (d) => ({ status: 'ready', comments: d.comments || [], next: d.nextCursor || null, count: d.count ?? null, hasMoreContext: !!d.hasMoreContext, contextFrom: d.contextFrom || null });
  const [state, setState] = useState(() => (hit ? fromCache(hit) : { status: 'loading', comments: [], next: null, count: null }));
  const [attempt, setAttempt] = useState(0);
  const [more, setMore] = useState('idle'); // 'idle' | 'loading' | 'error'
  const [collapsed, setCollapsed] = useState(() => new Set());
  const headingId = useId();
  const sortId = useId();

  useEffect(() => {
    const ctrl = new AbortController();
    const c = cached(path);
    setState((s) => (c ? fromCache(c) : { ...s, status: s.comments.length ? 'refreshing' : 'loading' }));
    setMore('idle');
    discussApi.comments(post.id, query, ctrl.signal)
      .then((d) => setState(fromCache(d)))
      .catch((err) => {
        if (err.name === 'AbortError') return;
        setState((s) => (s.status === 'ready' ? s : { status: err.status === 404 && focusId ? 'missing' : 'error', comments: [], next: null, count: null, error: err.message }));
      });
    return () => ctrl.abort();
  }, [post.id, path, query, attempt, focusId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Arriving at a comment (permalink, notification, "#c-…"): scroll it into view and highlight it briefly.
  const target = focusId || (typeof window !== 'undefined' && window.location.hash.startsWith('#c-') ? window.location.hash.slice(3) : null);
  const scrolledTo = useRef(null);
  useEffect(() => {
    if (state.status !== 'ready' || !target || scrolledTo.current === target) return;
    const el = document.getElementById(`c-${target}`);
    if (!el) return;
    scrolledTo.current = target;
    requestAnimationFrame(() => {
      el.scrollIntoView({ block: 'center' });
      el.classList.add('is-target');
      setTimeout(() => el.classList.remove('is-target'), 2400);
    });
  }, [state.status, target]);

  const setComments = useCallback((fn) => setState((s) => ({ ...s, comments: fn(s.comments) })), []);

  const loadMore = async () => {
    if (!state.next || more === 'loading') return;
    setMore('loading');
    try {
      const d = await discussApi.comments(post.id, { sort, cursor: state.next });
      setState((s) => ({ ...s, comments: mergeById(s.comments, d.comments || []), next: d.nextCursor || null }));
      setMore('idle');
    } catch {
      setMore('error');
    }
  };

  const blocked = post.locked ? 'locked' : post.permissions?.canComment === false ? post.permissions?.commentBlockedReason || 'closed' : null;
  const ctx = {
    post,
    me: user,
    sort,
    canComment: !blocked && !!user,
    canAnonymous: !!(post.isMine && post.isAnonymous),
    canPickBest: !!post.permissions?.canPickBestAnswer,
    bestAnswerId,
    onPickBest,
    collapsed,
    toggle: (id) => setCollapsed((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; }),
    update: (id, patch) => setComments((list) => mapTree(list, id, (c) => ({ ...c, ...(typeof patch === 'function' ? patch(c) : patch) }))),
    find: (id) => findIn(state.comments, id),
    snapshot: () => state.comments,
    restore: (list) => setComments(() => list),
    addReply: (parentId, c) => setComments((list) => mapTree(list, parentId, (p) => ({ ...p, replies: [c, ...(p.replies || [])] }))),
    drop: (id) => setComments((list) => dropFromTree(list, id)),
    count: (d) => { setState((s) => ({ ...s, count: s.count == null ? s.count : Math.max(0, s.count + d) })); onCountChange?.(d); },
    toast,
  };

  const addTop = (c) => setComments((list) => (sort === 'old' ? [...list, c] : [c, ...list]));
  const shown = state.count ?? post.commentCount ?? 0;

  return (
    <TreeContext.Provider value={ctx}>
      <section className="ct-wrap" aria-labelledby={headingId}>
        <div className="ct-wrap__head">
          <h2 id={headingId} className="display-20">
            Comments {shown > 0 && <span className="secondary ct-wrap__count tabular">{shown.toLocaleString('en-US')}</span>}
          </h2>
          {isOn('sorting') && <label className="ct-sort" htmlFor={sortId}>
            <span className="label-13 secondary">Sort by</span>
            <select id={sortId} className="select select--auto ct-sort__select" value={sort} onChange={(e) => setSort(e.target.value)}>
              {COMMENT_SORTS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>}
        </div>

        {blocked && blocked !== 'unauthorized' ? (
          <p className="ct-locked" role="note">
            {blocked === 'locked' && <Lock aria-hidden="true" />}
            <span>{BLOCK_REASON[blocked] || BLOCK_REASON.closed}</span>
          </p>
        ) : user && !focusId ? (
          <Composer parent={null} placeholder="Add a comment" onPosted={addTop} onFailed={(id) => ctx.drop(id)} />
        ) : null}

        {focusId && (state.status === 'ready' || state.status === 'refreshing') && (
          <p className="ct-focus-note body-14">
            <span className="secondary">You’re viewing one comment thread.</span>{' '}
            <Link to={postHref(post)}>See all comments</Link>
            {state.hasMoreContext && state.contextFrom && (
              <>
                <span className="secondary" aria-hidden="true"> · </span>
                <Link to={`${postHref(post)}/comment/${state.contextFrom}`}>Show parent comments</Link>
              </>
            )}
          </p>
        )}

        {state.status === 'loading' && <CommentSkeleton />}
        {state.status === 'error' && <ErrorState title="Comments didn’t load" onRetry={() => setAttempt((n) => n + 1)}>{state.error}</ErrorState>}
        {state.status === 'missing' && (
          <div className="ct-empty">
            <p className="state__title">That comment isn’t here anymore</p>
            <p className="state__body">It may have been deleted. <Link to={postHref(post)}>See all comments</Link></p>
          </div>
        )}
        {(state.status === 'ready' || state.status === 'refreshing') && (
          state.comments.length ? (
            <>
              <ul className={`ct-list ${state.status === 'refreshing' ? 'is-refreshing' : ''}`}>
                {state.comments.map((c) => <Node key={c.id} c={c} depth={0} />)}
              </ul>
              {state.next && (
                <div className="ct-more">
                  {more === 'error' && <p className="body-14 secondary">More comments didn’t load.</p>}
                  <button type="button" className="btn btn--secondary btn--sm" onClick={loadMore} disabled={more === 'loading'} aria-busy={more === 'loading' || undefined}>
                    {more === 'loading' ? 'Loading…' : more === 'error' ? 'Try again' : 'Load more comments'}
                  </button>
                </div>
              )}
            </>
          ) : (
            <div className="ct-empty">
              <p className="state__title">No comments yet</p>
              <p className="state__body">{blocked ? 'Nobody commented before it was locked.' : 'Know the answer, or have a spot in mind? Be the first to reply.'}</p>
            </div>
          )
        )}
      </section>
    </TreeContext.Provider>
  );
}

function CommentSkeleton() {
  return (
    <div className="ct-list" aria-busy="true" role="status" aria-label="Loading comments">
      {[62, 80, 45].map((w, i) => (
        <div className="ct-skel" key={i} aria-hidden="true">
          <span className="skeleton ct-skel__av" />
          <div className="stack-2">
            <span className="skeleton" style={{ width: 140 }} />
            <span className="skeleton" style={{ width: `${w}%` }} />
            <span className="skeleton skeleton--short" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** One comment and its replies. depth: 0-based visual level (0..7). */
function Node({ c, depth }) {
  const t = useTree();
  const [replying, setReplying] = useState(false);
  const [editing, setEditing] = useState(false);
  const [dialog, setDialog] = useState(null); // 'delete' | 'report'
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState('idle');
  const gone = !!c.placeholder;
  const isCollapsed = t.collapsed.has(c.id);
  const replies = c.replies || [];
  const atLimit = depth >= MAX_VISIBLE_DEPTH - 1;
  const hasHidden = replies.length > 0 || c.moreReplies > 0 || !!c.continueAt;
  const name = nameOf(c);
  const total = replyCount(c);
  const saveMenuItem = useSaveMenuItem('comment', c.id, 'comment', c.isSaved ?? c.saved);

  if (isCollapsed) {
    return (
      <li className="ct ct--collapsed" id={`c-${c.id}`}>
        <button type="button" className="ct__expand" onClick={() => t.toggle(c.id)} aria-expanded="false" aria-label={`Expand comment by ${name}${total ? `, ${plural(total, 'reply', 'replies')}` : ''}`}>
          <span className="ct__bracket" aria-hidden="true">[+]</span>
          <span className="ct__expand-name">{name}</span>
          <span className="secondary">{total ? <>· {plural(total, 'reply', 'replies')}</> : isOn('commentDates') ? <>· <TimeAgo value={c.createdAt} /></> : null}</span>
        </button>
      </li>
    );
  }

  const loadReplies = async () => {
    setMore('loading');
    try {
      const d = await discussApi.comments(t.post.id, { sort: t.sort, parent: c.id, offset: replies.length });
      const added = (d.comments || []).filter((r) => !replies.some((x) => x.id === r.id));
      t.update(c.id, (x) => ({ ...x, replies: mergeById(x.replies || [], d.comments || []), moreReplies: d.nextCursor ? Math.max(0, (x.moreReplies || 0) - added.length) : 0 }));
      setMore('idle');
    } catch {
      setMore('error');
    }
  };

  const del = async () => {
    setBusy(true);
    const before = t.snapshot();
    const soft = replies.length > 0 || c.moreReplies > 0;
    if (soft) t.update(c.id, { placeholder: '[deleted]', status: 'deleted', author: null, text: '', photo: null, spot: null });
    else t.drop(c.id);
    setDialog(null);
    try {
      await discussApi.deleteComment(t.post.id, c.id);
      t.count(-1);
      t.toast('Comment deleted');
    } catch (err) {
      t.restore(before); // put it back where it was
      t.toast(`The comment wasn’t deleted. ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const link = absolute(commentUrl(t.post, c.id));
  const share = async () => {
    if (navigator.share && window.matchMedia('(pointer: coarse)').matches) {
      try { await navigator.share({ title: t.post.title, url: link }); return; } catch (err) { if (err?.name === 'AbortError') return; }
    }
    const ok = await copyText(link);
    t.toast(ok ? 'Link to the comment copied' : 'Couldn’t copy the link');
  };

  const pickBest = () => t.onPickBest?.(t.bestAnswerId === c.id ? null : c);
  const isBest = c.isBestAnswer || t.bestAnswerId === c.id;

  return (
    <li className={`ct ${depth ? 'ct--reply' : ''} ${c.pending ? 'is-pending' : ''}`} id={`c-${c.id}`}>
      <div className="ct__gutter">
        {gone ? <span className="ct__gone-av" aria-hidden="true" /> : isAnon(c.author) || c.author?.system || c.author?.deleted ? <AnonAvatar size={24} /> : <Avatar person={c.author} size={24} />}
        <button type="button" className="ct__line" onClick={() => t.toggle(c.id)} aria-label={`Collapse comment by ${name}`} title="Collapse" />
      </div>
      <div className="ct__main">
        <div className="ct__head">
          <button type="button" className="ct__bracket ct__collapse" onClick={() => t.toggle(c.id)} aria-label={`Collapse comment by ${name}`} aria-expanded="true">[–]</button>
          {gone ? null : (
            <AuthorName author={c.author} you={c.isMine && isAnon(c.author)} />
          )}
          {!gone && c.isOP && <span className="post-op" title="Wrote the post">OP</span>}
          {!gone && c.isModerator && <span className="post-op ct__mod" title="Moderator of this Table">Mod</span>}
          {!gone && isBest && <span className="ct__best">Best answer</span>}
          {(isOn('commentDates') || c.pending) && <span className="ct__time label-12 secondary">{c.pending ? 'Posting…' : <TimeAgo value={c.createdAt} edited={!gone && (c.editedAt || c.edited)} />}</span>}
          {c.status === 'removed' && !gone && <span className="tcard__hidden">Removed by a moderator</span>}
          {c.status === 'hidden' && !gone && <span className="tcard__hidden">Hidden for review</span>}
        </div>

        <div className="ct__body">
          {gone ? (
            <p className="ct__placeholder">{c.placeholder}</p>
          ) : editing ? (
            <EditBox c={c} onDone={(patch) => { if (patch) t.update(c.id, patch); setEditing(false); }} />
          ) : (
            <>
              {c.text && <Markdown text={c.text} mentions={(c.mentions || []).map((m) => (m.username || m).toLowerCase())} className="ct__text" />}
              {c.photo?.url && (
                <a href={c.photo.url} target="_blank" rel="noreferrer noopener" className="cmt__photo" style={{ aspectRatio: c.photo.width && c.photo.height ? `${c.photo.width} / ${c.photo.height}` : undefined }}>
                  <img src={c.photo.url} alt="Photo in comment" width={c.photo.width || undefined} height={c.photo.height || undefined} loading="lazy" />
                </a>
              )}
              {c.spot && <div><SpotChip spot={c.spot} /></div>}
            </>
          )}

          {!gone && !editing && !c.pending && (
            <div className="ct__actions">
              {isOn('postVotes') && <VoteControl targetType="comment" targetId={c.id} score={c.score} myVote={c.myVote} layout="row" label={`comment by ${name}`} />}
              {t.canComment && (
                <button type="button" className="cmt__action" onClick={() => setReplying((r) => !r)} aria-expanded={replying}>Reply</button>
              )}
              {isOn('share') && <button type="button" className="cmt__action ct__share" onClick={share}><Share2 aria-hidden="true" /><span>Share</span></button>}
              {!isOn('moreMenus') && c.isMine && <button type="button" className="cmt__action" onClick={() => setDialog('delete')}>Delete</button>}
              {isOn('moreMenus') && <Menu
                label="Comment options"
                trigger={(p) => <button {...p} onClick={(e) => { if (isOn('saved')) saveMenuItem.warm(); p.onClick(e); }} className="cmt__action cmt__more" aria-label={`More options for the comment by ${name}`}><MoreHorizontal aria-hidden="true" /></button>}
                items={[
                  narrow() && isOn('share') && { label: 'Share', onSelect: share },
                  { label: 'Copy link', onSelect: () => copyText(link).then((ok) => t.toast(ok ? 'Link to the comment copied' : 'Couldn’t copy the link')) },
                  isOn('saved') && !c.pending && saveMenuItem,
                  t.canPickBest && c.status === 'active' && { label: isBest ? 'Remove best answer' : 'Mark as best answer', onSelect: pickBest },
                  c.isMine && { label: 'Edit', onSelect: () => setEditing(true) },
                  c.isMine && { label: 'Delete', danger: true, onSelect: () => setDialog('delete') },
                  !c.isMine && isOn('reports') && { label: 'Report', onSelect: () => setDialog('report') },
                ]}
              />}
            </div>
          )}

          {replying && (
            <Composer
              parent={c}
              autoFocus
              compact
              placeholder={`Reply to ${name}`}
              onCancel={() => setReplying(false)}
              onPosted={(r) => { t.addReply(c.id, r); setReplying(false); }}
              onFailed={(id) => t.drop(id)}
            />
          )}
        </div>

        {hasHidden && atLimit ? (
          <Link to={commentUrl(t.post, c.continueAt || c.id)} className="ct__continue">
            Continue this thread <span className="secondary">· {plural(total, 'reply', 'replies')}</span>
          </Link>
        ) : (
          <>
            {replies.length > 0 && (
              <ul className="ct-list ct-kids">
                {replies.map((r) => <Node key={r.id} c={r} depth={depth + 1} />)}
              </ul>
            )}
            {c.moreReplies > 0 && (
              <button type="button" className="ct__more" onClick={loadReplies} disabled={more === 'loading'} aria-busy={more === 'loading' || undefined}>
                {more === 'loading' ? 'Loading replies…' : more === 'error' ? 'Replies didn’t load. Try again' : plural(c.moreReplies, 'more reply', 'more replies')}
              </button>
            )}
          </>
        )}
      </div>

      {dialog === 'delete' && (
        <ConfirmDialog title="Delete this comment?" danger busy={busy} confirmLabel="Delete" onConfirm={del} onCancel={() => setDialog(null)}>
          {replies.length || c.moreReplies ? 'The replies stay. Your comment shows as “[deleted]”.' : 'This can’t be undone.'}
        </ConfirmDialog>
      )}
      {dialog === 'report' && <ReportDialog targetType="comment" targetId={c.id} onClose={() => setDialog(null)} />}
    </li>
  );
}

function EditBox({ c, onDone }) {
  const t = useTree();
  const [text, setText] = useState(c.text || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ta = useRef(null);
  const save = async () => {
    const v = text.trim();
    if (!v && !c.photo) { setError('Write something, or delete the comment instead.'); return; }
    if (v.length > LIMITS.comment) { setError(`Keep it under ${LIMITS.comment.toLocaleString('en-US')} characters.`); return; }
    if (v === (c.text || '').trim()) { onDone(null); return; }
    setBusy(true);
    try {
      const r = await discussApi.updateComment(t.post.id, c.id, { text: v });
      onDone(r?.comment ? { ...r.comment, replies: c.replies, moreReplies: c.moreReplies, continueAt: c.continueAt } : { text: v, edited: true, editedAt: new Date().toISOString() });
      t.toast('Comment updated');
    } catch (err) {
      setBusy(false);
      setError(err.message);
    }
  };
  return (
    <div className="cmt-compose cmt-compose--edit is-open">
      <FormatTools textareaRef={ta} onChange={setText} label="Comment" />
      <MentionTextarea ref={ta} value={text} onChange={(v) => { setText(v); setError(''); }} rows={3} aria-label="Edit comment" autoFocus
        onKeyDown={(e) => { if (formatShortcut(e, setText)) return; if (e.key === 'Escape') onDone(null); if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save(); }}
        aria-invalid={error ? 'true' : undefined} />
      {error && <p className="field__hint field__hint--error" role="alert">{error}</p>}
      <div className="cmt-compose__foot">
        <span className={`label-12 tabular ${text.length > LIMITS.comment ? 'cmt-compose__over' : 'secondary'}`}>{text.length} / {LIMITS.comment}</span>
        <div className="row">
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => onDone(null)} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn--primary btn--sm" onClick={save} disabled={busy} aria-busy={busy || undefined}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </div>
  );
}

/** The name in a comment's header: a link to the profile, or plain text for Anonymous / Deleted user. */
function AuthorName({ author, you }) {
  if (isAnon(author) || !author?.username) {
    return <span className="ct__name">{authorName(author)}{you && <span className="secondary"> (you)</span>}</span>;
  }
  if (!isOn('profileLinks')) return <span className="ct__name">{authorName(author)}{you && <span className="secondary"> (you)</span>}</span>;
  return <Link to={`/u/${encodeURIComponent(author.username)}`} className="ct__name ct__name--link">{authorName(author)}</Link>;
}

let tmpId = 1;
const meAsAuthor = (me, anonymous) => (anonymous || !me
  ? { anonymous: true, name: 'Anonymous student' }
  : { id: me.id, username: me.username, name: me.displayName || `${me.firstName} ${me.lastName}`.trim(), avatar: me.avatar });

/**
 * "Add a comment": one line until focused, then formatting, @mentions, one photo and a linked spot.
 * Optimistic: the comment shows at once (dimmed, "Posting…"); a failure takes it out, puts the text back
 * and says why.
 */
function Composer({ parent, onPosted, onFailed, onCancel, autoFocus = false, compact = false, placeholder }) {
  const t = useTree();
  const [text, setText] = useState('');
  const [photos, setPhotos] = useState([]);
  const [spot, setSpot] = useState(null);
  const [anonymous, setAnonymous] = useState(true);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [active, setActive] = useState(autoFocus);
  const ta = useRef(null);
  const anonId = useId();

  useEffect(() => { if (autoFocus) ta.current?.focus(); }, [autoFocus]);

  const uploading = photosBusy(photos);
  const failed = photosFailed(photos);
  const empty = !text.trim() && !uploadedPhotos(photos).length && !spot;
  const over = text.length > LIMITS.comment;

  const reset = () => { setText(''); setPhotos([]); setSpot(null); setError(''); if (!compact) setActive(false); };

  const submit = async () => {
    if (empty || busy) return;
    if (over) { setError(`Keep it under ${LIMITS.comment.toLocaleString('en-US')} characters.`); return; }
    if (uploading) { setError('Wait for the photo to finish uploading.'); return; }
    if (failed) { setError('The photo didn’t upload. Retry it or remove it.'); return; }
    const anon = t.canAnonymous ? anonymous : false;
    const draft = { text, photos, spot };
    const photo = uploadedPhotos(photos)[0] || null;
    const temp = {
      id: `tmp-${tmpId++}`, pending: true, postId: t.post.id, parentId: parent?.id || null, author: meAsAuthor(t.me, anon), isAnonymous: anon,
      isOP: !!t.post.isMine, isMine: true, isModerator: false, text: text.trim(), photo, spot, mentions: [], score: 0, myVote: 0,
      status: 'active', placeholder: null, createdAt: new Date().toISOString(), replies: [], moreReplies: 0, continueAt: null,
    };
    setBusy(true);
    setError('');
    onPosted(temp);
    reset();
    try {
      const r = await discussApi.createComment(t.post.id, { parent: parent?.id || null, text: draft.text.trim(), photo, spot: draft.spot?.id || null, ...(t.canAnonymous ? { anonymous: anon } : null) });
      const c = r.comment || r;
      t.update(temp.id, { ...c, replies: [], pending: false });
      t.count(1);
    } catch (err) {
      onFailed?.(temp.id);
      setText(draft.text);
      setPhotos(draft.photos);
      setSpot(draft.spot);
      setActive(true);
      const msg = err.status === 429 ? 'That’s a lot of comments. Wait a minute and try again.' : err.message;
      setError(msg);
      t.toast(`Your comment didn’t post. ${msg}`);
    } finally {
      setBusy(false);
    }
  };

  const open = active || !!text || photos.length > 0 || !!spot;
  return (
    <div className={`cmt-compose ct-compose ${compact ? 'cmt-compose--reply' : ''} ${open ? 'is-open' : ''}`}>
      {open && <FormatTools textareaRef={ta} onChange={(v) => { setText(v); setError(''); }} label={parent ? 'Reply' : 'Comment'} />}
      <MentionTextarea
        ref={ta}
        value={text}
        onChange={(v) => { setText(v); setError(''); }}
        onFocus={() => setActive(true)}
        rows={open ? 3 : 1}
        placeholder={placeholder}
        aria-label={placeholder}
        aria-invalid={error || over ? 'true' : undefined}
        onKeyDown={(e) => {
          if (formatShortcut(e, (v) => { setText(v); setError(''); })) return;
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); }
          if (e.key === 'Escape' && onCancel && !text) onCancel();
        }}
      />
      {open && (
        <>
          {spot && (
            <div className="cmt-compose__attached">
              <span className="spot-chip spot-chip--removable">
                <MapPin aria-hidden="true" /><span className="truncate">{spot.name}</span>
                <button type="button" onClick={() => setSpot(null)} aria-label={`Remove ${spot.name}`}><X aria-hidden="true" /></button>
              </span>
            </div>
          )}
          {error && <p className="field__hint field__hint--error" role="alert">{error}</p>}
          <div className="cmt-compose__foot">
            <div className="cmt-compose__tools">
              <PhotoUploader kind="comment" max={1} items={photos} setItems={setPhotos} compact label="Comment photo" />
              {!spot && (
                <button type="button" className="cmt-compose__tool" onClick={() => setPicking(true)}>
                  <MapPin aria-hidden="true" /><span>Spot</span>
                </button>
              )}
              {t.canAnonymous && (
                <label className="cmt-compose__anon" htmlFor={anonId}>
                  <input id={anonId} type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} />
                  <span>As Anonymous student</span>
                </label>
              )}
            </div>
            <div className="cmt-compose__send">
              <span className={`label-12 tabular ${over ? 'cmt-compose__over' : 'secondary'}`} aria-live={over ? 'polite' : 'off'}>{text.length} / {LIMITS.comment}</span>
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => { if (onCancel) onCancel(); else reset(); }} disabled={busy}>Cancel</button>
              <button type="button" className="btn btn--primary btn--sm" onClick={submit} disabled={empty || busy || uploading} aria-busy={busy || undefined}>
                {parent ? 'Reply' : 'Comment'}
              </button>
            </div>
          </div>
        </>
      )}
      {picking && <SpotLinkDialog onClose={() => setPicking(false)} onPick={(s) => setSpot(s)} />}
    </div>
  );
}
