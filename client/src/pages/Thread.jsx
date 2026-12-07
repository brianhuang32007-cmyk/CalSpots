import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Bookmark, BookmarkCheck, ChevronLeft, ChevronRight, MapPin, MoreHorizontal, Share2 } from 'lucide-react';
import AppShell from '../components/AppShell.jsx';
import Modal, { ConfirmDialog } from '../components/Modal.jsx';
import { EmptyState, ErrorState } from '../components/States.jsx';
import { useToast } from '../components/Toast.jsx';
import Menu from '../components/friends/Menu.jsx';
import { StillMap } from '../components/chat/study/MiniMap.jsx';
import Comments from '../components/posts/Comments.jsx';
import Markdown from '../components/posts/Markdown.jsx';
import ReportDialog from '../components/posts/ReportDialog.jsx';
import ShareDialog from '../components/posts/ShareDialog.jsx';
import VoteControl from '../components/posts/VoteControl.jsx';
import { Author, SpotLinkCard, TimeAgo, topicLabel } from '../components/posts/bits.jsx';
import { copyText, threadUrl, threadsApi } from '../components/posts/postsApi.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { cached, clearApiCache } from '../lib/api.js';
import '../styles/posts.css';

function ThreadSkeletonPage() {
  return (
    <div className="thread" aria-busy="true" role="status" aria-label="Loading thread">
      <span className="skeleton" style={{ width: 160 }} />
      <span className="skeleton skeleton--title" style={{ width: '70%', height: 28 }} />
      <span className="skeleton" style={{ width: 200 }} />
      <span className="skeleton" style={{ width: '94%' }} />
      <span className="skeleton" style={{ width: '88%' }} />
      <span className="skeleton skeleton--short" />
    </div>
  );
}

/** Photos in a grid that keeps each one's shape; tapping one opens it larger. */
function Photos({ photos }) {
  const [open, setOpen] = useState(null);
  if (!photos?.length) return null;
  const p = open != null ? photos[open] : null;
  return (
    <>
      <ul className={`thread__photos thread__photos--${Math.min(photos.length, 4)}`} aria-label="Photos">
        {photos.map((ph, i) => (
          <li key={ph.url}>
            <button type="button" className="thread__photo" onClick={() => setOpen(i)} aria-label={`Open photo ${i + 1} of ${photos.length}`}
              style={photos.length === 1 && ph.width && ph.height ? { aspectRatio: `${ph.width} / ${ph.height}` } : undefined}>
              <img src={ph.url} alt="" width={ph.width || undefined} height={ph.height || undefined} loading={i ? 'lazy' : 'eager'} />
            </button>
          </li>
        ))}
      </ul>
      {p && (
        <Modal title={`Photo ${open + 1} of ${photos.length}`} onClose={() => setOpen(null)} size="lg"
          footer={photos.length > 1 ? (
            <>
              <button type="button" className="btn btn--secondary" onClick={() => setOpen((i) => (i - 1 + photos.length) % photos.length)}><ChevronLeft aria-hidden="true" />Previous</button>
              <button type="button" className="btn btn--secondary" onClick={() => setOpen((i) => (i + 1) % photos.length)}>Next<ChevronRight aria-hidden="true" /></button>
            </>
          ) : null}>
          <div className="photo-view">
            <img src={p.url} alt="" width={p.width || undefined} height={p.height || undefined} />
          </div>
        </Modal>
      )}
    </>
  );
}

export default function Thread() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();
  const { user } = useAuth();
  const path = `/threads/${id}`;
  const hit = cached(path);
  const [state, setState] = useState(() => (hit?.thread ? { status: 'ready', thread: hit.thread } : { status: 'loading', thread: null }));
  const [attempt, setAttempt] = useState(0);
  const [dialog, setDialog] = useState(null); // 'share' | 'report' | 'delete'
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const ctrl = new AbortController();
    const c = cached(path);
    setState(c?.thread ? { status: 'ready', thread: c.thread } : { status: 'loading', thread: null });
    threadsApi.get(id, ctrl.signal)
      .then((d) => setState({ status: 'ready', thread: d.thread || d }))
      .catch((err) => {
        if (err.name === 'AbortError') return;
        setState((s) => (s.status === 'ready' && err.status !== 404 ? s : { status: err.status === 404 ? 'missing' : 'error', thread: null, error: err.message }));
      });
    return () => ctrl.abort();
  }, [id, path, attempt]);

  const t = state.thread;
  useEffect(() => { document.title = `${t?.title || 'Thread'} · CalSpots`; }, [t?.title]);

  const set = (patch) => setState((s) => ({ ...s, thread: { ...s.thread, ...patch } }));

  const toggleSave = async () => {
    const on = !t.saved;
    set({ saved: on });
    try {
      await threadsApi.save(t.id, on);
      toast(on ? 'Saved' : 'Removed from saved');
    } catch (err) {
      set({ saved: !on });
      toast(err.message);
    }
  };
  const copy = () => copyText(threadUrl(t.id)).then((ok) => toast(ok ? 'Link copied' : 'Couldn’t copy the link'));
  const del = async () => {
    setBusy(true);
    try {
      await threadsApi.remove(t.id);
      clearApiCache();
      toast('Thread deleted');
      navigate('/discussion', { replace: true });
    } catch (err) {
      setBusy(false);
      setDialog(null);
      toast(err.message);
    }
  };

  const back = (
    <Link to="/discussion" className="sd__back" onClick={(e) => { if (location.state?.from === 'discussion') { e.preventDefault(); navigate(-1); } }}>
      <ChevronLeft aria-hidden="true" />
      Discussion
    </Link>
  );

  return (
    <AppShell>
      <div className="container container--narrow thread-page">
        {back}
        {state.status === 'loading' && <ThreadSkeletonPage />}
        {state.status === 'error' && <ErrorState title="This thread didn’t load" onRetry={() => setAttempt((n) => n + 1)}>{state.error}</ErrorState>}
        {state.status === 'missing' && (
          <EmptyState title="This thread isn’t here" action={<Link to="/discussion" className="btn btn--secondary">Back to Discussion</Link>}>
            It may have been deleted, or the link is wrong.
          </EmptyState>
        )}
        {state.status === 'ready' && t && (
          <>
            <article className="thread" aria-labelledby="thread-title">
              <p className="thread__tags">
                <Link to={`/discussion?topic=${t.topic}`} className="tcard__topic">{topicLabel(t.topic)}</Link>
                {t.classTag && <Link to={`/discussion?class=${encodeURIComponent(t.classTag)}`} className="tcard__class">{t.classTag}</Link>}
              </p>
              <h1 id="thread-title" className="display-28 thread__title">{t.title}</h1>
              <p className="thread__byline">
                <Author author={t.author} size={32} you={t.isMine && t.isAnonymous} />
                <span className="label-13 secondary"><TimeAgo value={t.createdAt} edited={t.edited} /></span>
              </p>
              {t.status === 'hidden' && (
                <p className="thread__notice" role="note">This thread is hidden from Discussion while a moderator reviews reports about it.</p>
              )}
              {t.body && <Markdown text={t.body} className="thread__body" />}
              <Photos photos={t.photos} />
              {t.spots?.length > 0 && (
                <section className="thread__spots" aria-label="Linked spots">
                  {t.spots.map((s) => <SpotLinkCard key={s.id} spot={s} />)}
                </section>
              )}
              {t.location?.lat != null && (
                <section className="thread__loc" aria-label="Location">
                  <StillMap lat={t.location.lat} lng={t.location.lng} label={`Map pin${t.location.label ? ` at ${t.location.label}` : ''}`} zoom={17} />
                  <p className="thread__loc-label label-13">
                    <MapPin aria-hidden="true" />
                    <span className="truncate">{t.location.label || 'Pinned location'}</span>
                    <a href={`https://www.openstreetmap.org/?mlat=${t.location.lat.toFixed(5)}&mlon=${t.location.lng.toFixed(5)}#map=18/${t.location.lat.toFixed(5)}/${t.location.lng.toFixed(5)}`} target="_blank" rel="noreferrer noopener" className="thread__loc-link">Open larger map</a>
                  </p>
                </section>
              )}

              <div className="thread__actions">
                <VoteControl targetType="thread" targetId={t.id} score={t.score} myVote={t.myVote} layout="row" label={t.title} onChange={(v) => set(v)} />
                <button type="button" className="btn btn--secondary btn--sm" onClick={toggleSave} aria-pressed={!!t.saved}>
                  {t.saved ? <BookmarkCheck aria-hidden="true" /> : <Bookmark aria-hidden="true" />}
                  {t.saved ? 'Saved' : 'Save'}
                </button>
                <Menu
                  label="Share"
                  trigger={(p) => <button {...p} className="btn btn--secondary btn--sm"><Share2 aria-hidden="true" />Share</button>}
                  items={[
                    { label: 'Share to a group chat', onSelect: () => setDialog('share') },
                    { label: 'Copy link', onSelect: copy },
                  ]}
                />
                <Menu
                  label="Thread options"
                  trigger={(p) => <button {...p} className="btn btn--secondary btn--sm thread__more" aria-label="More options for this thread"><MoreHorizontal aria-hidden="true" /></button>}
                  items={[
                    t.isMine && { label: 'Edit', onSelect: () => navigate(`/post/thread?edit=${t.id}`) },
                    t.isMine && { label: 'Delete', danger: true, onSelect: () => setDialog('delete') },
                    !t.isMine && { label: 'Report', onSelect: () => setDialog('report') },
                    user?.role === 'admin' && { label: 'Moderation', onSelect: () => navigate('/admin/reports') },
                  ]}
                />
              </div>
            </article>

            <Comments
              parentType="thread"
              parentId={t.id}
              canAnonymous={!!(t.isMine && t.isAnonymous)}
              count={t.commentCount}
              onCountChange={(d) => setState((s) => ({ ...s, thread: { ...s.thread, commentCount: Math.max(0, (s.thread.commentCount || 0) + d) } }))}
            />
          </>
        )}

        {dialog === 'share' && t && <ShareDialog thread={t} onClose={() => setDialog(null)} />}
        {dialog === 'report' && t && <ReportDialog targetType="thread" targetId={t.id} onClose={() => setDialog(null)} />}
        {dialog === 'delete' && t && (
          <ConfirmDialog title="Delete this thread?" danger busy={busy} confirmLabel="Delete thread" onConfirm={del} onCancel={() => setDialog(null)}>
            The thread and its comments are removed from Discussion. This can’t be undone.
          </ConfirmDialog>
        )}
      </div>
    </AppShell>
  );
}

