import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { MapPin, MoreHorizontal, X } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext.jsx';
import { cached } from '../../lib/api.js';
import { ConfirmDialog } from '../Modal.jsx';
import { useToast } from '../Toast.jsx';
import Menu from '../friends/Menu.jsx';
import { Segmented } from '../settings/ui.jsx';
import { ErrorState } from '../States.jsx';
import Markdown from './Markdown.jsx';
import MentionTextarea from './MentionTextarea.jsx';
import PhotoUploader, { photosBusy, photosFailed, uploadedPhotos } from './PhotoUploader.jsx';
import ReportDialog from './ReportDialog.jsx';
import SpotLinkDialog from './SpotLinkDialog.jsx';
import VoteControl from './VoteControl.jsx';
import { Author, SpotChip, TimeAgo, isAnon } from './bits.jsx';
import { LIMITS, commentsApi, commentsPath, copyText, plural } from './postsApi.js';
import '../../styles/posts.css';

const SORTS = [
  { value: 'top', label: 'Top' },
  { value: 'new', label: 'New' },
  { value: 'old', label: 'Oldest' },
];
const DEFAULT_MAX_DEPTH = 2; // 0, 1, 2: three levels, then "Continue this thread"

// ---------------------------------------------------------------- tree helpers
const mapTree = (list, id, fn) => list.map((c) => (c.id === id ? fn(c) : c.replies?.length ? { ...c, replies: mapTree(c.replies, id, fn) } : c));
const dropFromTree = (list, id) => list.filter((c) => c.id !== id).map((c) => (c.replies?.length ? { ...c, replies: dropFromTree(c.replies, id) } : c));
const addReply = (list, parentId, reply) => list.map((c) => (c.id === parentId
  ? { ...c, replies: [...(c.replies || []), reply] }
  : c.replies?.length ? { ...c, replies: addReply(c.replies, parentId, reply) } : c));
const countTree = (list) => list.reduce((n, c) => n + (c.deleted ? 0 : 1) + countTree(c.replies || []), 0);

/**
 * Comments for a thread (and later a spot): sort, a composer, and a reply tree three levels deep.
 * canAnonymous: the viewer is the anonymous OP, so they may keep commenting as "Anonymous student".
 * onCountChange(delta) keeps the parent's comment count in step.
 * maxDepth: deepest indented level (0-based). Replies below it show behind "Continue this thread" and then
 * stay at that indent. 2 = three levels.
 */
export default function Comments({ parentType, parentId, canAnonymous = false, onCountChange, title = 'Comments', count, maxDepth = DEFAULT_MAX_DEPTH }) {
  const { user } = useAuth();
  const [sort, setSort] = useState('top');
  const path = commentsPath(parentType, parentId, sort);
  const [state, setState] = useState(() => (cached(path) ? { status: 'ready', comments: cached(path).comments || [] } : { status: 'loading', comments: [] }));
  const [attempt, setAttempt] = useState(0);
  const location = useLocation();
  const headingId = useId();
  const sortLabel = useId();

  useEffect(() => {
    const ctrl = new AbortController();
    const hit = cached(path);
    setState((s) => (hit ? { status: 'ready', comments: hit.comments || [] } : { ...s, status: s.comments.length ? 'refreshing' : 'loading' }));
    commentsApi.list(parentType, parentId, sort, ctrl.signal)
      .then((d) => setState({ status: 'ready', comments: d.comments || [] }))
      .catch((err) => { if (err.name !== 'AbortError') setState((s) => (s.status === 'ready' ? s : { status: 'error', comments: [], error: err.message })); });
    return () => ctrl.abort();
  }, [parentType, parentId, sort, attempt, path]);

  // Arriving from a comment link (#c-… or ?comment=…, used by notifications and moderation): scroll to it.
  const scrolled = useRef(false);
  const targetId = location.hash.startsWith('#c-') ? location.hash.slice(3) : new URLSearchParams(location.search).get('comment');
  useEffect(() => {
    if (scrolled.current || state.status !== 'ready' || !targetId) return;
    const el = document.getElementById(`c-${targetId}`);
    if (el) { scrolled.current = true; el.scrollIntoView({ block: 'center' }); el.classList.add('is-target'); }
  }, [state.status, targetId]);

  const setComments = useCallback((fn) => setState((s) => ({ ...s, comments: fn(s.comments) })), []);

  const ctx = {
    me: user,
    canAnonymous,
    maxDepth,
    sort,
    parentType,
    parentId,
    update: (id, patch) => setComments((list) => mapTree(list, id, (c) => ({ ...c, ...patch }))),
    reply: (parentCommentId, c) => { setComments((list) => addReply(list, parentCommentId, c)); onCountChange?.(1); },
    remove: (c, soft) => {
      setComments((list) => (soft ? mapTree(list, c.id, (x) => ({ ...x, deleted: true, author: null, text: '', photo: null, spot: null, placeholder: 'Comment deleted' })) : dropFromTree(list, c.id)));
      onCountChange?.(-1);
    },
  };

  const shown = count ?? (state.status === 'ready' ? countTree(state.comments) : null);

  return (
    <section className="cmts" aria-labelledby={headingId}>
      <div className="cmts__head">
        <h2 id={headingId} className="display-20">
          {title} {shown != null && shown > 0 && <span className="secondary cmts__count tabular">{shown.toLocaleString('en-US')}</span>}
        </h2>
        <div className="cmts__sort">
          <span id={sortLabel} className="visually-hidden">Sort comments</span>
          <Segmented name={`cmt-sort-${parentId}`} value={sort} options={SORTS} onChange={setSort} labelledBy={sortLabel} />
        </div>
      </div>

      <Composer
        ctx={ctx}
        replyTo={null}
        placeholder={parentType === 'spot' ? 'Share a tip about this spot' : 'Add a comment'}
        onPosted={(c) => {
          setComments((list) => (sort === 'old' ? [...list, c] : [c, ...list]));
          onCountChange?.(1);
        }}
      />

      {state.status === 'loading' && <CommentSkeleton />}
      {state.status === 'error' && <ErrorState title="Comments didn’t load" onRetry={() => setAttempt((n) => n + 1)}>{state.error}</ErrorState>}
      {(state.status === 'ready' || state.status === 'refreshing') && (
        state.comments.length ? (
          <ul className={`cmt-list ${state.status === 'refreshing' ? 'is-refreshing' : ''}`}>
            {state.comments.map((c) => <Comment key={c.id} c={c} depth={0} ctx={ctx} />)}
          </ul>
        ) : (
          <div className="cmts__empty">
            <p className="state__title">No comments yet</p>
            <p className="state__body">{parentType === 'spot' ? 'Been here? Say what it’s like.' : 'Know the answer, or have a spot in mind? Be the first to reply.'}</p>
          </div>
        )
      )}
    </section>
  );
}

function CommentSkeleton() {
  return (
    <div className="cmt-list" aria-busy="true" role="status" aria-label="Loading comments">
      {[62, 80, 45].map((w, i) => (
        <div className="cmt cmt--skeleton" key={i} aria-hidden="true">
          <span className="skeleton" style={{ width: 140 }} />
          <span className="skeleton" style={{ width: `${w}%` }} />
          <span className="skeleton skeleton--short" />
        </div>
      ))}
    </div>
  );
}

/** Is this comment the viewer's? Prefer the server's isMine; anonymous OP comments are theirs when they're the OP. */
const mine = (c, ctx) => c.isMine ?? (isAnon(c.author) ? !!(ctx.canAnonymous && c.isOP) : !!ctx.me && c.author?.id === ctx.me.id);

function Comment({ c, depth, ctx, replyToName }) {
  const toast = useToast();
  const [replying, setReplying] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reporting, setReporting] = useState(false);
  // Replies shown flat after "Continue this thread" open with whatever was loaded under them.
  const [expanded, setExpanded] = useState(!!replyToName);
  const [more, setMore] = useState('idle'); // 'idle' | 'loading' | 'error'
  const isMine = mine(c, ctx);
  const gone = !!(c.deleted || c.placeholder);
  const replies = c.replies || [];
  const atLimit = depth >= ctx.maxDepth;
  const hidden = atLimit && !expanded ? replies.length + (c.moreReplies || 0) : c.moreReplies || 0;

  // "Continue this thread": replies already here just open; replies the server left out (moreReplies)
  // load as a subtree rooted at this comment.
  const continueThread = async () => {
    if (c.moreReplies > 0) {
      setMore('loading');
      try {
        const d = await commentsApi.list(ctx.parentType, ctx.parentId, ctx.sort, undefined, c.id);
        const root = d.comments?.[0];
        ctx.update(c.id, { replies: root?.replies || [], moreReplies: 0 });
        setMore('idle');
      } catch {
        setMore('error');
        return;
      }
    }
    setExpanded(true);
  };

  const del = async () => {
    setBusy(true);
    try {
      const r = await commentsApi.remove(c.id);
      const soft = r?.deleted ? r.deleted === 'soft' : replies.length > 0 || c.moreReplies > 0;
      ctx.remove(c, soft);
      toast('Comment deleted');
    } catch (err) {
      toast(err.message);
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  };

  const link = () => copyText(`${window.location.origin}${window.location.pathname}#c-${c.id}`).then((ok) => toast(ok ? 'Link copied' : 'Couldn’t copy the link'));

  return (
    <li className={`cmt ${depth ? 'cmt--reply' : ''}`} id={`c-${c.id}`}>
      <div className="cmt__head">
        {gone ? <span className="cmt__gone-av" aria-hidden="true" /> : <Author author={c.author} size={24} op={c.isOP} you={isMine && isAnon(c.author)} />}
        {replyToName && <span className="label-12 secondary cmt__to">replying to {replyToName}</span>}
        <span className="cmt__time label-12 secondary"><TimeAgo value={c.createdAt} edited={!gone && c.edited} /></span>
        {c.status === 'hidden' && !gone && <span className="tcard__hidden">Hidden for review</span>}
      </div>

      <div className="cmt__body">
        {gone ? (
          <p className="cmt__deleted">{c.placeholder || 'Comment deleted'}</p>
        ) : editing ? (
          <EditBox c={c} onDone={(patch) => { if (patch) ctx.update(c.id, patch); setEditing(false); }} />
        ) : (
          <>
            {c.text && <Markdown text={c.text} mentions={(c.mentions || []).map((m) => (m.username || m).toLowerCase())} className="cmt__text" />}
            {c.photo?.url && (
              <a href={c.photo.url} target="_blank" rel="noreferrer noopener" className="cmt__photo" style={{ aspectRatio: c.photo.width && c.photo.height ? `${c.photo.width} / ${c.photo.height}` : undefined }}>
                <img src={c.photo.url} alt="Photo in comment" width={c.photo.width || undefined} height={c.photo.height || undefined} loading="lazy" />
              </a>
            )}
            {c.spot && <div><SpotChip spot={c.spot} /></div>}
          </>
        )}

        {!gone && !editing && (
          <div className="cmt__actions">
            <VoteControl targetType="comment" targetId={c.id} score={c.score} myVote={c.myVote} allowDown={false} layout="row" label="this comment" />
            <button type="button" className="cmt__action" onClick={() => setReplying((r) => !r)} aria-expanded={replying}>Reply</button>
            <Menu
              label="Comment options"
              trigger={(p) => <button {...p} className="cmt__action cmt__more" aria-label="More options for this comment"><MoreHorizontal aria-hidden="true" /></button>}
              items={[
                { label: 'Copy link', onSelect: link },
                isMine && { label: 'Edit', onSelect: () => setEditing(true) },
                isMine && { label: 'Delete', danger: true, onSelect: () => setConfirm(true) },
                !isMine && { label: 'Report', onSelect: () => setReporting(true) },
              ]}
            />
          </div>
        )}

        {replying && (
          <Composer
            ctx={ctx}
            replyTo={c}
            autoFocus
            compact
            placeholder={`Reply to ${isAnon(c.author) ? 'Anonymous student' : c.author?.name || 'them'}`}
            onCancel={() => setReplying(false)}
            onPosted={(r) => { ctx.reply(c.id, r); setReplying(false); if (atLimit) setExpanded(true); }}
          />
        )}
      </div>

      {replies.length > 0 && (!atLimit || expanded) && (
        <ul className={`cmt-list cmt-replies ${atLimit ? 'cmt-replies--flat' : ''}`}>
          {replies.map((r) => (
            <Comment key={r.id} c={r} depth={atLimit ? ctx.maxDepth : depth + 1} ctx={ctx}
              replyToName={atLimit ? (gone ? 'a deleted comment' : isAnon(c.author) ? 'Anonymous student' : c.author?.name) : undefined} />
          ))}
        </ul>
      )}
      {hidden > 0 && (
        <button type="button" className="cmt__continue" onClick={continueThread} disabled={more === 'loading'} aria-busy={more === 'loading' || undefined}>
          {more === 'loading' ? 'Loading replies…' : more === 'error' ? 'Replies didn’t load. Try again' : <>Continue this thread <span className="secondary">· {plural(hidden, 'reply', 'replies')}</span></>}
        </button>
      )}

      {confirm && (
        <ConfirmDialog title="Delete this comment?" danger busy={busy} confirmLabel="Delete" onConfirm={del} onCancel={() => setConfirm(false)}>
          {replies.length ? 'The replies stay. Your comment shows as “Comment deleted”.' : 'This can’t be undone.'}
        </ConfirmDialog>
      )}
      {reporting && <ReportDialog targetType="comment" targetId={c.id} onClose={() => setReporting(false)} />}
    </li>
  );
}

function EditBox({ c, onDone }) {
  const toast = useToast();
  const [text, setText] = useState(c.text || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    const t = text.trim();
    if (!t && !c.photo) { setError('Write something, or delete the comment instead.'); return; }
    if (t.length > LIMITS.comment) { setError(`Keep it under ${LIMITS.comment.toLocaleString('en-US')} characters.`); return; }
    if (t === (c.text || '').trim()) { onDone(null); return; }
    setBusy(true);
    try {
      const r = await commentsApi.update(c.id, { text: t });
      onDone(r?.comment ? { ...r.comment, replies: c.replies } : { text: t, edited: true });
      toast('Comment updated');
    } catch (err) {
      setBusy(false);
      setError(err.message);
    }
  };
  return (
    <div className="cmt-compose cmt-compose--edit">
      <MentionTextarea value={text} onChange={(v) => { setText(v); setError(''); }} rows={3} aria-label="Edit comment" autoFocus
        onKeyDown={(e) => { if (e.key === 'Escape') onDone(null); if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save(); }}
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

/** New comment or reply: text with @mentions, one optional photo, one optional spot, anonymous for the anonymous OP. */
function Composer({ ctx, replyTo, onPosted, onCancel, autoFocus = false, compact = false, placeholder }) {
  const toast = useToast();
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

  const submit = async () => {
    if (empty || busy) return;
    if (over) { setError(`Keep it under ${LIMITS.comment.toLocaleString('en-US')} characters.`); return; }
    if (uploading) { setError('Wait for the photo to finish uploading.'); return; }
    if (failed) { setError('The photo didn’t upload. Retry it or remove it.'); return; }
    setBusy(true);
    setError('');
    try {
      const r = await commentsApi.create({
        parentType: ctx.parentType,
        parentId: ctx.parentId,
        replyTo: replyTo?.id || null,
        text: text.trim(),
        photo: uploadedPhotos(photos)[0] || null,
        spotId: spot?.id || null,
        anonymous: ctx.canAnonymous ? anonymous : false,
      });
      const c = r.comment || r;
      onPosted({ replies: [], ...c, ...(c.isMine == null ? { isMine: true } : null) });
      setText('');
      setPhotos([]);
      setSpot(null);
      if (!compact) setActive(false);
    } catch (err) {
      if (err.status === 429) setError('That’s a lot of comments today. Try again tomorrow.');
      else setError(err.message);
      if (err.status === 401) toast('Sign in again to comment.');
    } finally {
      setBusy(false);
    }
  };

  const open = active || !!text || photos.length > 0 || !!spot;
  return (
    <div className={`cmt-compose ${compact ? 'cmt-compose--reply' : ''} ${open ? 'is-open' : ''}`}>
      <MentionTextarea
        ref={ta}
        value={text}
        onChange={(v) => { setText(v); setError(''); }}
        onFocus={() => setActive(true)}
        rows={open ? 3 : 1}
        placeholder={placeholder}
        aria-label={replyTo ? placeholder : 'Add a comment'}
        aria-invalid={error || over ? 'true' : undefined}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); }
          if (e.key === 'Escape' && onCancel && !text) onCancel();
        }}
      />
      {open && (
        <>
          {spot && (
            <div className="cmt-compose__attached">
              {spot && (
                <span className="spot-chip spot-chip--removable">
                  <MapPin aria-hidden="true" /><span className="truncate">{spot.name}</span>
                  <button type="button" onClick={() => setSpot(null)} aria-label={`Remove ${spot.name}`}><X aria-hidden="true" /></button>
                </span>
              )}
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
              {ctx.canAnonymous && (
                <label className="cmt-compose__anon" htmlFor={anonId}>
                  <input id={anonId} type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} />
                  <span>As Anonymous student</span>
                </label>
              )}
            </div>
            <div className="cmt-compose__send">
              <span className={`label-12 tabular ${over ? 'cmt-compose__over' : 'secondary'}`} aria-live={over ? 'polite' : 'off'}>{text.length} / {LIMITS.comment}</span>
              {(onCancel || !compact) && (
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => { if (onCancel) onCancel(); else { setText(''); setPhotos([]); setSpot(null); setActive(false); setError(''); } }} disabled={busy}>Cancel</button>
              )}
              <button type="button" className="btn btn--primary btn--sm" onClick={submit} disabled={empty || busy || uploading} aria-busy={busy || undefined}>
                {busy ? 'Posting…' : replyTo ? 'Reply' : 'Comment'}
              </button>
            </div>
          </div>
        </>
      )}
      {picking && <SpotLinkDialog onClose={() => setPicking(false)} onPick={(s) => setSpot(s)} />}
    </div>
  );
}
