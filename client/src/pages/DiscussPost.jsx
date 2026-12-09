import { useEffect, useLayoutEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ChevronLeft, MapPin, MoreHorizontal } from 'lucide-react';
import SaveButton from '../components/saves/SaveButton.jsx';
import { cached, clearApiCache } from '../lib/api.js';
import { EmptyState, ErrorState } from '../components/States.jsx';
import { useToast } from '../components/Toast.jsx';
import Menu from '../components/friends/Menu.jsx';
import { StillMap } from '../components/chat/study/MiniMap.jsx';
import CommentTree from '../components/posts/CommentTree.jsx';
import Markdown from '../components/posts/Markdown.jsx';
import VoteControl from '../components/posts/VoteControl.jsx';
import { SpotLinkCard } from '../components/posts/bits.jsx';
import DiscussLayout from '../components/discuss/DiscussLayout.jsx';
import PhotoViewer from '../components/discuss/PhotoViewer.jsx';
import ShareMenu from '../components/discuss/ShareMenu.jsx';
import { Badges, CrosspostCard, DeletePostButton, LabelRow, NewSpotCard, PostByline, SpotPostRating, postMenuItems, usePostActions } from '../components/discuss/PostBits.jsx';
import TableAbout from '../components/discuss/tables/TableAbout.jsx';
import JoinButton from '../components/discuss/tables/JoinButton.jsx';
import { tablesApi } from '../components/discuss/tables/tablesApi.js';
import { TableIcon } from '../components/discuss/tables/ui.jsx';
import { commentUrl, compactCount, discussApi, postPath } from '../components/discuss/discussApi.js';
import '../styles/discuss.css';
import '../styles/discuss-tables.css';
import { isOn } from '../lib/features.js';

function PostSkeleton() {
  return (
    <div className="dp" aria-busy="true" role="status" aria-label="Loading post">
      <span className="skeleton" style={{ width: 220 }} />
      <span className="skeleton skeleton--title" style={{ width: '70%', height: 28 }} />
      <span className="skeleton" style={{ width: '94%' }} />
      <span className="skeleton" style={{ width: '88%' }} />
      <span className="skeleton skeleton--short" />
    </div>
  );
}

/** Photos in a grid that keeps each one's shape; tapping one opens the full-screen viewer. */
function Photos({ photos }) {
  const [open, setOpen] = useState(null);
  if (!photos?.length) return null;
  const one = photos.length === 1;
  return (
    <>
      <ul className={`dp-photos dp-photos--${Math.min(photos.length, 4)}`} aria-label="Photos">
        {photos.map((ph, i) => (
          <li key={ph.url}>
            <button type="button" className="dp-photo" onClick={() => setOpen(i)} aria-label={`Open photo ${i + 1} of ${photos.length}`}
              style={one && ph.width && ph.height ? { aspectRatio: `${ph.width} / ${ph.height}` } : undefined}>
              <img src={ph.url} alt="" width={ph.width || undefined} height={ph.height || undefined} loading={i ? 'lazy' : 'eager'} />
            </button>
          </li>
        ))}
      </ul>
      {open != null && <PhotoViewer photos={photos} start={open} onClose={() => setOpen(null)} />}
    </>
  );
}

/** Right rail on a post: the Table it's in (join from here) and its About summary and rules. */
function PostRail({ handle }) {
  const path = tablesApi.path(handle);
  const [table, setTable] = useState(() => cached(path)?.table || null);
  useEffect(() => {
    const ctrl = new AbortController();
    tablesApi.get(handle, { signal: ctrl.signal }).then((d) => setTable(d.table || d)).catch(() => {});
    return () => ctrl.abort();
  }, [handle]);
  if (!table) return null;
  return (
    <div className="dp-rail">
      <div className="dp-rail__table">
        <Link to={`/t/${table.handle}`} className="dp-rail__head">
          <TableIcon table={table} size={40} />
          <span className="dc-rail__text">
            <span className="dc-rail__handle">t/{table.handle}</span>
            <span className="label-12 secondary truncate">{table.displayName}</span>
          </span>
        </Link>
        {!table.isSystem && <JoinButton table={table} size="sm" onChange={setTable} />}
      </div>
      <TableAbout table={table} rail />
    </div>
  );
}

export default function DiscussPost() {
  const { handle, id, cid } = useParams(); // handle only exists on /t/:handle/posts/:id (Tables on)
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();
  const path = postPath(id);
  const hit = cached(path);
  const [state, setState] = useState(() => (hit?.post ? { status: 'ready', post: hit.post } : { status: 'loading', post: null }));
  const [attempt, setAttempt] = useState(0);
  const [moreBody, setMoreBody] = useState(false);

  useLayoutEffect(() => { if (!cid && !location.hash) window.scrollTo(0, 0); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const ctrl = new AbortController();
    const c = cached(path);
    setState(c?.post ? { status: 'ready', post: c.post } : { status: 'loading', post: null });
    discussApi.post(id, ctrl.signal)
      .then((d) => setState({ status: 'ready', post: d.post || d }))
      .catch((err) => {
        if (err.name === 'AbortError') return;
        setState((s) => (s.status === 'ready' && err.status !== 404 ? s : { status: err.status === 404 || err.status === 400 ? 'missing' : 'error', post: null, error: err.message }));
      });
    return () => ctrl.abort();
  }, [id, path, attempt]);

  const p = state.post;
  useEffect(() => { document.title = `${p?.title || 'Post'} · CalSpots`; }, [p?.title]);

  // Old links (/discussion/:id) and links with the wrong Table: settle on the post's own URL.
  useEffect(() => {
    if (!p?.url || !isOn('tables')) return;
    const inPost = [p.table, ...(p.tables || [])].some((t) => t?.handle?.toLowerCase() === String(handle).toLowerCase());
    if (!inPost) navigate(`${cid ? commentUrl(p, cid) : p.url}${location.hash}`, { replace: true });
  }, [p?.url]); // eslint-disable-line react-hooks/exhaustive-deps

  const patch = (x) => setState((s) => ({ ...s, post: { ...s.post, ...x } }));
  const { actions, dialogs } = usePostActions(p || { id }, patch, { onDeleted: () => navigate('/discuss', { replace: true }) });

  const pickBest = async (comment) => {
    const before = { bestAnswerId: p.bestAnswerId, bestAnswer: p.bestAnswer, answered: p.answered };
    patch({ bestAnswerId: comment?.id || null, bestAnswer: comment || null, answered: !!comment });
    try {
      const r = await discussApi.bestAnswer(p.id, comment?.id || null);
      if (r?.post) patch({ bestAnswerId: r.post.bestAnswerId, bestAnswer: r.post.bestAnswer, answered: r.post.answered, badges: r.post.badges });
      clearApiCache();
      toast(comment ? 'Marked as the best answer' : 'Best answer removed');
    } catch (err) {
      patch(before);
      toast(err.message);
    }
  };

  const fromFeed = location.state?.from === 'discuss';
  const back = (
    <Link to={fromFeed || !isOn('tables') ? '/discuss' : `/t/${p?.table?.handle || handle}`} className="sd__back dp__back"
      onClick={(e) => { if (fromFeed) { e.preventDefault(); navigate(-1); } }}>
      <ChevronLeft aria-hidden="true" />
      {fromFeed ? 'Back' : !isOn('tables') ? (isOn('viewPostsName') ? 'Back to View posts' : 'Back to Discussion') : `t/${p?.table?.handle || handle}`}
    </Link>
  );

  const rail = isOn('tables') && p?.table ? <PostRail handle={p.table.handle} /> : false;
  const longBody = (p?.body || '').length > 1400;

  return (
    <DiscussLayout rail={rail}>
      <div className="dp-page">
        {back}
        {state.status === 'loading' && <PostSkeleton />}
        {state.status === 'error' && <ErrorState title="This post didn’t load" onRetry={() => setAttempt((n) => n + 1)}>{state.error}</ErrorState>}
        {state.status === 'missing' && (
          <EmptyState title="This post isn’t available" action={<Link to="/discuss" className="btn btn--secondary">Back to Discussion</Link>}>
            It may have been deleted{isOn('tables') ? ', or it’s in a private Table you’re not in' : ''}.
          </EmptyState>
        )}
        {state.status === 'ready' && p && (
          <>
            <article className="dp" aria-labelledby="dp-title">
              <div className="dp__layout">
                {isOn('postVotes') && <VoteControl targetType="thread" targetId={p.id} score={p.score} myVote={p.myVote} label={p.title} onChange={patch} />}
                <div className="dp__main">
                  <PostByline post={p} />
                  {isOn('tables') && p.tables?.length > 1 && (
                    <p className="label-12 secondary dp__also">
                      Also in {p.tables.filter((t) => t.id !== p.table?.id).map((t, i) => (
                        <span key={t.id}>{i > 0 && ', '}<Link to={`/t/${t.handle}`}>t/{t.handle}</Link></span>
                      ))}
                    </p>
                  )}
                  <LabelRow post={p}><Badges post={p} edited={false} /></LabelRow>
                  <h1 id="dp-title" className="display-28 dp__title">{p.title}</h1>
                  {isOn('postLabels') && p.edited && <p className="label-12 secondary dp__edited" title={p.editedAt ? new Date(p.editedAt).toLocaleString() : undefined}>Edited</p>}

                  {p.removed && (
                    <p className="dp__notice" role="note">
                      A moderator removed this post{p.removed.reason ? `: ${p.removed.reason}` : '.'} Only you and the moderators can see it.
                    </p>
                  )}
                  {p.status === 'hidden' && <p className="dp__notice" role="note">This post is hidden while a moderator reviews reports about it.</p>}

                  {p.type === 'new_spot' && <><NewSpotCard spot={p.spot} /><SpotPostRating spot={p.spot} /></>}
                  {p.type === 'crosspost' && <CrosspostCard original={p.crosspostOf} />}
                  {p.body && (
                    <div className={`dp__body ${longBody && !moreBody ? 'is-clamped' : ''}`}>
                      <Markdown text={p.body} />
                    </div>
                  )}
                  {longBody && <button type="button" className="link-button dp__more" onClick={() => setMoreBody((m) => !m)} aria-expanded={moreBody}>{moreBody ? 'Show less' : 'Read more'}</button>}
                  <Photos photos={p.photos} />
                  {p.spots?.length > 0 && (
                    <section className="dp__spots" aria-label="Linked spots">
                      {p.spots.map((s) => <SpotLinkCard key={s.id} spot={s} />)}
                    </section>
                  )}
                  {p.location?.lat != null && (
                    <section className="thread__loc" aria-label="Location">
                      <StillMap lat={p.location.lat} lng={p.location.lng} label={`Map pin${p.location.label ? ` at ${p.location.label}` : ''}`} zoom={17} />
                      <p className="thread__loc-label label-13">
                        <MapPin aria-hidden="true" />
                        <span className="truncate">{p.location.label || 'Pinned location'}</span>
                        <a href={`https://www.openstreetmap.org/?mlat=${p.location.lat.toFixed(5)}&mlon=${p.location.lng.toFixed(5)}#map=18/${p.location.lat.toFixed(5)}/${p.location.lng.toFixed(5)}`} target="_blank" rel="noreferrer noopener" className="thread__loc-link">Open larger map</a>
                      </p>
                    </section>
                  )}

                  <div className="dp__actions">
                    {isOn('postVotes') && <span className="dp__vote-row"><VoteControl targetType="thread" targetId={p.id} score={p.score} myVote={p.myVote} layout="row" label={p.title} onChange={patch} /></span>}
                    {isOn('share') && <ShareMenu post={p} onPatch={patch} variant="button" />}
                    <SaveButton type="post" id={p.id} name={p.title} initialSaved={p.isSaved ?? p.saved} size="sm" variant="label" bare className="btn btn--secondary btn--sm" placement="post-page" />
                    <button type="button" className="btn btn--secondary btn--sm dp__follow" onClick={actions.follow} aria-pressed={!!p.following}
                      title={p.following ? 'You’re told about new comments' : 'Get told about new comments'}>
                      {p.following ? 'Following' : 'Follow'}
                    </button>
                    <DeletePostButton post={p} actions={actions} className="btn btn--secondary btn--sm" />
                    {isOn('moreMenus') && postMenuItems(p, actions, { page: true }).length > 0 && <Menu
                      label="Post options"
                      trigger={(m) => <button {...m} className="btn btn--secondary btn--sm dp__menu" aria-label="More options for this post"><MoreHorizontal aria-hidden="true" /></button>}
                      items={postMenuItems(p, actions, { page: true })}
                    />}
                  </div>
                  {(p.crosspostCount > 0 || p.shareCount > 0 || p.upvoteRatio != null) && (
                    <p className="label-12 secondary dp__stats tabular">
                      {isOn('postVotes') && p.upvoteRatio != null && (p.score !== 0 || p.myVote) ? <span>{Math.round(p.upvoteRatio * 100)}% upvoted</span> : null}
                      {p.crosspostCount > 0 && <span>Crossposted {compactCount(p.crosspostCount)} {p.crosspostCount === 1 ? 'time' : 'times'}</span>}
                      {isOn('share') && p.shareCount > 0 && <span>Shared {compactCount(p.shareCount)} {p.shareCount === 1 ? 'time' : 'times'}</span>}
                    </p>
                  )}
                </div>
              </div>

              {p.bestAnswer && !cid && (
                <section className="dp-best" aria-labelledby="dp-best">
                  <p className="dp-best__label" id="dp-best">Best answer</p>
                  <div className="dp-best__who label-13">
                    <span className="medium">{p.bestAnswer.author?.anonymous ? 'Anonymous student' : p.bestAnswer.author?.name || 'Deleted user'}</span>
                  </div>
                  <Markdown text={p.bestAnswer.text || ''} mentions={(p.bestAnswer.mentions || []).map((m) => String(m.username || m).toLowerCase())} className="body-14" />
                  <Link to={commentUrl(p, p.bestAnswer.id)} className="label-13">See it in the thread</Link>
                </section>
              )}
            </article>

            {p.type === 'new_spot' && !isOn('spotComments') ? (
              // Study spots have reviews, not comments.
              p.spot?.id && <p className="body-14"><Link to={`/spots/${p.spot.id}#reviews`}>See {p.spot.ratingCount ? `all ${p.spot.ratingCount} ${p.spot.ratingCount === 1 ? 'review' : 'reviews'}` : 'reviews'} on the spot page</Link></p>
            ) : <div id="comments">
              <CommentTree
                key={`${p.id}:${cid || ''}`}
                post={p}
                focusId={cid || null}
                bestAnswerId={p.bestAnswerId}
                onPickBest={pickBest}
                onCountChange={(d) => setState((s) => ({ ...s, post: { ...s.post, commentCount: Math.max(0, (s.post.commentCount || 0) + d) } }))}
              />
            </div>}
          </>
        )}
        {dialogs}
      </div>
    </DiscussLayout>
  );
}
