import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Images, Lock, Trash2 } from 'lucide-react';
import { useToast } from '../Toast.jsx';
import { ConfirmDialog } from '../Modal.jsx';
import SpotPhoto from '../discover/SpotPhoto.jsx';
import ReportDialog from '../posts/ReportDialog.jsx';
import { Author, TimeAgo } from '../posts/bits.jsx';
import { copyText } from '../posts/postsApi.js';
import { OpenLine } from '../chat/study/SpotPicker.jsx';
import { isOn } from '../../lib/features.js';
import { CATEGORY_LABELS, FEATURE_LABELS } from '../../lib/spots.js';
import { clearApiCache } from '../../lib/api.js';
import { TableIcon } from './tables/ui.jsx';
import { absolute, compactCount, discussApi } from './discussApi.js';
import { SpotName } from '../spots/SpotBadge.jsx';
import '../../styles/spot-form.css';
import Stars from '../Stars.jsx';
import { StarPicker } from '../spots/FormSteps.jsx';
import { useAuth } from '../../auth/AuthContext.jsx';
import { api } from '../../lib/api.js';
import { postHref } from '../../lib/postUrl.js';

/* Pieces shared by the feed card (PostCard) and the post page (DiscussPost). */

const BADGE_ORDER = ['pinned', 'new_spot', 'crosspost', 'answered', 'locked', 'removed', 'edited'];

/** The labels a post earns: New spot, Pinned, Locked, Edited, Answered, Crosspost (and Removed for its author). */
export function badgesOf(post, { edited = true } = {}) {
  const list = post.badges?.length ? post.badges : [
    post.type === 'new_spot' && { key: 'new_spot', name: 'New spot' },
    post.pinned && { key: 'pinned', name: 'Pinned' },
    post.locked && { key: 'locked', name: 'Locked' },
    post.edited && { key: 'edited', name: 'Edited' },
    post.answered && { key: 'answered', name: 'Answered' },
    post.type === 'crosspost' && { key: 'crosspost', name: 'Crosspost' },
    post.status === 'removed' && { key: 'removed', name: 'Removed' },
  ].filter(Boolean);
  return list.filter((b) => edited || b.key !== 'edited').sort((a, b) => BADGE_ORDER.indexOf(a.key) - BADGE_ORDER.indexOf(b.key));
}

export function Badges({ post, edited = true }) {
  const list = badgesOf(post, { edited });
  if (!list.length) return null;
  return list.map((b) => (
    <span key={b.key} className={`pc-badge pc-badge--${b.key}`}>
      {b.key === 'locked' && <Lock aria-hidden="true" />}
      {b.name}
    </span>
  ));
}

/** Table icon + t/handle (links to the Table), author (links to their profile), time. */
export function PostByline({ post, showTable = true, showAuthor = true, size = 24 }) {
  if (!isOn('postByline')) return null;
  return (
    <div className="pc__by">
      {showTable && post.table && (
        <Link to={`/t/${post.table.handle}`} className="pc__table" title={post.table.displayName}>
          <TableIcon table={post.table} size={size} />
          <span className="pc__handle">t/{post.table.handle}</span>
        </Link>
      )}
      {showTable && post.table && showAuthor && <span className="pc__dot" aria-hidden="true">·</span>}
      {showAuthor && (
        post.author?.system
          ? <span className="pc__system">Posted by CalSpots</span>
          : <Author author={post.author} size={24} you={post.isMine && post.isAnonymous} className="pc__author" />
      )}
      {isOn('postDates') && <><span className="pc__dot" aria-hidden="true">·</span>
      <span className="pc__time"><TimeAgo value={post.createdAt} /></span></>}
    </div>
  );
}

/** Topic label and class tag. */
export function LabelRow({ post, children }) {
  if (!isOn('postLabels')) return null;
  if (!post.label && !post.classTag && !children) return null;
  return (
    <p className="pc__labels">
      {post.label && <span className="pc__label">{post.label.name}</span>}
      {post.classTag && <span className="tcard__class pc__class" title={`Class: ${post.classTag}`}>{post.classTag}</span>}
      {children}
    </p>
  );
}

const featureName = (f) => FEATURE_LABELS[f] || String(f).replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

/**
 * The spot on a New spot post: cover photo, name, kind of place, features, open or closed, and the poster's
 * first review. A spot that was deleted or hidden says so instead.
 */
export function NewSpotCard({ spot, link = true }) {
  if (!spot) return null;
  if (spot.available === false) {
    return <div className="pc-spot pc-spot--gone"><p className="body-14 secondary">{spot.unavailableText || 'This spot is no longer available.'}</p></div>;
  }
  const features = isOn('spotLabels') ? (spot.features || []).slice(0, 4) : [];
  const body = (
    <>
      <span className="pc-spot__photo">
        <SpotPhoto photo={spot.photo} category={spot.category} ratio={0.62} credit={false} sizes="(max-width: 768px) 100vw, 560px" />
      </span>
      <span className="pc-spot__text">
        <span className="pc-spot__name"><SpotName name={spot.name} isOfficial={spot.isOfficial} showTip={false} wrap /></span>
        <span className="label-12 secondary pc-spot__meta">
          {CATEGORY_LABELS[spot.category] || 'Study spot'}
          {spot.open?.status && spot.open.status !== 'unknown' && <> · <OpenLine open={spot.open} /></>}
        </span>
        {features.length > 0 && <span className="pc-spot__features">{features.map((f) => <span key={f} className="pc-spot__feature">{featureName(f)}</span>)}</span>}
        {spot.review?.text && <span className="pc-spot__review body-14">“{spot.review.text}”</span>}
      </span>
    </>
  );
  return link ? <Link to={`/spots/${spot.id}`} className="pc-spot">{body}</Link> : <div className="pc-spot">{body}</div>;
}

/**
 * Rating of the spot a post is about: stars + average + count, and (signed in) a half-star picker that saves the
 * viewer's rating through the spot review endpoint (creates or updates their review, keeping any text).
 * Lives outside the spot card's link, so tapping stars never opens the spot.
 */
export function SpotPostRating({ spot }) {
  const { user } = useAuth();
  const toast = useToast();
  const [stats, setStats] = useState({ avg: spot?.avgRating ?? null, n: spot?.ratingCount || 0, mine: spot?.myRating ?? null });
  const [busy, setBusy] = useState(false);
  useEffect(() => { setStats({ avg: spot?.avgRating ?? null, n: spot?.ratingCount || 0, mine: spot?.myRating ?? null }); }, [spot?.id, spot?.avgRating, spot?.ratingCount, spot?.myRating]);
  if (!isOn('spotPostRating') || !spot || spot.available === false) return null;
  const rate = async (value) => {
    if (!value || busy) return; // picking the same star again would clear it; reviews can't be deleted, so ignore
    const before = stats;
    const total = (stats.avg || 0) * stats.n - (stats.mine || 0) + value;
    const n = stats.mine ? stats.n : stats.n + 1;
    setStats({ avg: Math.round((total / n) * 10) / 10, n, mine: value });
    setBusy(true);
    try {
      await api(`/spots/${spot.id}/reviews`, { method: 'POST', body: { rating: value } });
      toast('Thanks for rating.');
    } catch (err) {
      setStats(before);
      toast(err.message || 'Couldn’t save your rating.');
    } finally {
      setBusy(false);
    }
  };
  const id = `pc-rate-${spot.id}`;
  return (
    <div className="pc-rate" onClick={(e) => e.stopPropagation()}>
      <p className="pc-rate__summary label-13">
        {stats.n > 0 ? (
          <><Stars value={stats.avg} /><span className="medium tabular">{Number(stats.avg).toFixed(1)}</span><span className="secondary tabular">({stats.n} {stats.n === 1 ? 'rating' : 'ratings'})</span></>
        ) : <span className="secondary">No ratings yet</span>}
      </p>
      {user && (
        <div className="pc-rate__mine">
          <span className="label-13 medium" id={id}>{stats.mine ? `You rated ${stats.mine}` : 'Rate'}</span>
          <StarPicker value={stats.mine || 0} onChange={rate} labelledBy={id} />
        </div>
      )}
    </div>
  );
}

/** The original of a crosspost as a small card linking back (or a note when it's gone or private). */
export function CrosspostCard({ original }) {
  if (!original) return null;
  if (!original.available) return <div className="pc-xpost pc-xpost--gone"><p className="body-14 secondary">The original post isn’t available anymore.</p></div>;
  return (
    <Link to={postHref(original)} className="pc-xpost">
      {isOn('postByline') && <span className="pc-xpost__by label-12 secondary">
        {original.table && <><TableIcon table={original.table} size={24} /><span className="pc__handle">t/{original.table.handle}</span><span aria-hidden="true"> · </span></>}
        <span className="truncate">{original.author?.anonymous ? 'Anonymous student' : original.author?.name || 'Deleted user'}</span>
      </span>}
      <span className="pc-xpost__title">{original.title}</span>
      {original.bodyPreview && <span className="pc-xpost__text body-14 secondary">{original.bodyPreview}</span>}
      <span className="label-12 secondary tabular">{isOn('postVotes') && <>{compactCount(original.score)} points · </>}{compactCount(original.commentCount)} {original.commentCount === 1 ? 'comment' : 'comments'}</span>
    </Link>
  );
}

/** First photo of a post, keeping its shape (very tall ones are capped), with "1 of 3" when there are more. */
export function PhotoPreview({ photos }) {
  const p = photos?.[0];
  if (!p?.url) return null;
  const ratio = p.width && p.height ? p.width / p.height : 4 / 3;
  return (
    <div className="pc-photo" style={{ aspectRatio: `${Math.max(ratio, 0.8)}` }}>
      <img src={p.url} alt="" width={p.width || undefined} height={p.height || undefined} loading="lazy" decoding="async" />
      {photos.length > 1 && <span className="pc-photo__count"><Images aria-hidden="true" />1 of {photos.length}</span>}
    </div>
  );
}

/**
 * Follow post, Hide, Copy link, Report, Delete for one post, all optimistic: the change shows at once and
 * is put back with a toast when the server says no. patch(fields) updates the post where it is shown.
 * Returns { actions, dialogs } — render `dialogs` somewhere inside the component.
 */
export function usePostActions(post, patch, { onDeleted } = {}) {
  const toast = useToast();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState(null); // 'report' | 'delete'
  const [busy, setBusy] = useState(false);

  const flip = async (key, call, on, done) => {
    patch({ [key]: on });
    try {
      await call(post.id, on);
      if (done) toast(done);
    } catch (err) {
      patch({ [key]: !on });
      toast(err.status === 429 ? 'Slow down a little. Wait a minute and try again.' : err.message);
    }
  };
  const actions = {
    follow: () => flip('following', discussApi.follow, !post.following, post.following ? 'You won’t get updates on this post' : 'You’ll be told about new comments'),
    hide: () => flip('hidden', discussApi.hide, !post.hidden, post.hidden ? 'Post is back in your feeds' : null),
    copy: () => copyText(absolute(postHref(post))).then((ok) => {
      toast(ok ? 'Link copied' : 'Couldn’t copy the link');
      if (ok) discussApi.share(post.id, 'link').then((r) => { if (typeof r?.shareCount === 'number') patch({ shareCount: r.shareCount }); }).catch(() => {});
    }),
    report: () => setDialog('report'),
    edit: () => navigate(`/post/thread?edit=${post.id}`),
    remove: () => setDialog('delete'),
  };

  const del = async () => {
    setBusy(true);
    try {
      await discussApi.deletePost(post.id);
      clearApiCache();
      setDialog(null);
      toast('Post deleted');
      onDeleted?.();
    } catch (err) {
      setDialog(null);
      toast(err.message);
    } finally {
      setBusy(false);
    }
  };

  const dialogs = (
    <>
      {dialog === 'report' && <ReportDialog targetType="thread" targetId={post.id} onClose={() => setDialog(null)} />}
      {dialog === 'delete' && (
        <ConfirmDialog title="Delete this post?" danger busy={busy} confirmLabel="Delete post" onConfirm={del} onCancel={() => setDialog(null)}>
          It’s removed from every Table and feed. Comments stay, under a “[deleted]” post. This can’t be undone.
        </ConfirmDialog>
      )}
    </>
  );
  return { actions, dialogs };
}

/** Items for the "…" menu (Hide, Report, Copy link, Follow post; Edit and Delete for the author). */
export function postMenuItems(post, actions, { page = false } = {}) {
  const canEdit = isOn('editPosts') && (post.permissions ? post.permissions.canEdit : post.isMine && post.type !== 'new_spot' && post.status !== 'deleted');
  // Delete lives in this menu. With postDeleteButton on, the author's Delete is the visible button (DeletePostButton)
  // instead and the menu only keeps moderator deletes.
  const allowed = post.permissions ? post.permissions.canDelete : post.isMine && post.type !== 'new_spot' && post.status !== 'deleted';
  const canDelete = isOn('postDeleteButton')
    ? isOn('modActions') && !post.isMine && !!post.permissions?.canDelete
    : (post.isMine || isOn('modActions')) && allowed;
  return [
    !page && { label: 'Copy link', onSelect: actions.copy },
    isOn('followPosts') && { label: post.following ? 'Unfollow post' : 'Follow post', onSelect: actions.follow },
    !page && isOn('hidePosts') && { label: post.hidden ? 'Unhide' : 'Hide', onSelect: actions.hide },
    canEdit && { label: 'Edit', onSelect: actions.edit },
    canDelete && { label: 'Delete', danger: true, onSelect: actions.remove },
    !post.isMine && isOn('reports') && { label: 'Report', onSelect: actions.report },
  ].filter(Boolean);
}

/** Simple Delete button for the author's own post (not New spot posts, which are deleted from their spot page). */
export function DeletePostButton({ post, actions, className = 'pc__action' }) {
  if (!isOn('postDeleteButton')) return null; // full app: Delete is in the … menu (postMenuItems)
  if (!post.isMine || post.type === 'new_spot' || post.status === 'deleted') return null;
  if (post.permissions && post.permissions.canDelete === false) return null;
  return (
    <button type="button" className={`${className} pc__delete`} onClick={actions.remove}>
      <Trash2 aria-hidden="true" />
      <span className="pc__action-label">Delete</span>
    </button>
  );
}
