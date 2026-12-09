import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { MessageSquare, MoreHorizontal, Star } from 'lucide-react';
import Menu from '../friends/Menu.jsx';
import VoteControl from '../posts/VoteControl.jsx';
import { SpotChip } from '../posts/bits.jsx';
import ShareMenu from './ShareMenu.jsx';
import { Badges, CrosspostCard, LabelRow, DeletePostButton, NewSpotCard, PhotoPreview, PostByline, SpotPostRating, postMenuItems, usePostActions } from './PostBits.jsx';
import { TableIcon } from './tables/ui.jsx';
import { compactCount } from './discussApi.js';
import SaveButton from '../saves/SaveButton.jsx';
import '../../styles/discuss.css';
import { isOn } from '../../lib/features.js';
import { postHref } from '../../lib/postUrl.js';

// Clicks on these never open the post: they do their own thing.
const INTERACTIVE = '.pc-rate, a, button, input, select, textarea, label, [role="menu"], [role="dialog"], .modal-backdrop';

/**
 * One post in a feed, a Table or search results (spec Part 2). Vote column; Table and author; label and class;
 * title; three lines of text, the first photo (its own shape), the spot of a New spot post or the original of a
 * crosspost; linked spots; comments, Share, Save and "…". The whole card opens the post except its buttons and
 * links; the title is the keyboard link.
 *
 * view: 'card' | 'compact' (one line per post). context: 'feed' | 'table' (in a Table the Table chip is
 * dropped when it's that Table). A hidden post collapses to a one-line note with Undo. onRemove(post): the parent
 * drops a deleted post (without it the card just disappears).
 */
export default function PostCard({ post: initial, view = 'card', context = 'feed', table: viewing = null, onRemove, onOpen }) {
  const [post, setPost] = useState(initial);
  const navigate = useNavigate();
  useEffect(() => { setPost(initial); }, [initial]);
  const patch = (p) => setPost((x) => ({ ...x, ...p }));
  const [deleted, setDeleted] = useState(false);
  const { actions, dialogs } = usePostActions(post, patch, {
    onDeleted: () => { if (onRemove) onRemove(post); else setDeleted(true); },
  });

  if (deleted) return null;
  if (post.hidden) {
    return (
      <article className="pc pc--hidden">
        <p className="body-14 secondary">Post hidden. You won’t see it in your feeds.</p>
        <button type="button" className="link-button" onClick={actions.hide}>Undo</button>
        {dialogs}
      </article>
    );
  }

  const open = (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.target.closest(INTERACTIVE)) return;
    if (window.getSelection?.()?.toString()) return; // selecting text isn't a click
    onOpen?.(post);
    if (e.metaKey || e.ctrlKey) window.open(postHref(post), '_blank', 'noopener');
    else navigate(postHref(post), { state: { from: 'discuss' } });
  };
  const sameTable = context === 'table' && viewing && post.table?.id === viewing.id && (post.tables?.length || 1) <= 1;
  const removed = post.status === 'removed' || post.status === 'hidden';
  const titleId = `pc-${post.id}`;
  const menuItems = postMenuItems(post, actions).filter(Boolean);
  const menu = !menuItems.length || !isOn('moreMenus') ? null : (
    <Menu
      label="Post options"
      trigger={(p) => <button {...p} className="pc__action pc__more" aria-label={`More options for ${post.title}`}><MoreHorizontal aria-hidden="true" /></button>}
      items={menuItems}
    />
  );

  if (view === 'compact') {
    return (
      <article className={`pc pc--compact ${removed ? 'is-removed' : ''}`} aria-labelledby={titleId} onClick={open}>
        {isOn('postVotes') && <VoteControl targetType="thread" targetId={post.id} score={post.score} myVote={post.myVote} layout="row" label={post.title} onChange={patch} />}
        <div className="pc__line">
          <h2 className="pc__title pc__title--compact" id={titleId}>
            <Link to={postHref(post)} state={{ from: 'discuss' }} className="pc__link">{post.title}</Link>
          </h2>
          <p className="pc__sub label-12 secondary">
            {isOn('postByline') && !sameTable && post.table && (
              <Link to={`/t/${post.table.handle}`} className="pc__table pc__table--plain"><TableIcon table={post.table} size={24} /><span className="pc__handle">t/{post.table.handle}</span></Link>
            )}
            {isOn('postLabels') && post.label && <span className="pc__label">{post.label.name}</span>}
            {isOn('postLabels') && <Badges post={post} edited={false} />}
            <span className="pc__meta-item tabular"><MessageSquare aria-hidden="true" />{compactCount(post.commentCount)}<span className="visually-hidden"> comments</span></span>
          </p>
        </div>
        <div className="pc__end">
          <SaveButton type="post" id={post.id} name={post.title} initialSaved={post.isSaved ?? post.saved} size="sm" variant="icon" bare className="pc__action pc__icon-only" placement="post-card-compact" />
          <DeletePostButton post={post} actions={actions} className="pc__action pc__icon-only" />
          {menu}
        </div>
        {dialogs}
      </article>
    );
  }

  const hasMedia = post.type === 'new_spot' || post.type === 'crosspost' || post.photos?.length > 0;
  return (
    <article className={`pc ${removed ? 'is-removed' : ''}`} aria-labelledby={titleId} onClick={open}>
      {isOn('postVotes') && <VoteControl targetType="thread" targetId={post.id} score={post.score} myVote={post.myVote} label={post.title} onChange={patch} />}
      <div className="pc__main">
        <PostByline post={post} showTable={!sameTable} />
        {post.reason && <p className="pc__reason label-12 secondary">{post.reason}</p>}
        <LabelRow post={post.type === "new_spot" ? { ...post, label: null } : post}><Badges post={post} /></LabelRow>
        <h2 className="pc__title" id={titleId}>
          <Link to={postHref(post)} state={{ from: 'discuss' }} className="pc__link">{post.title}</Link>
        </h2>
        {post.type === 'new_spot' ? (
          <>
            <NewSpotCard spot={post.spot} />
            <SpotPostRating spot={post.spot} />
          </>
        ) : post.type === 'crosspost' ? (
          <CrosspostCard original={post.crosspostOf} />
        ) : post.photos?.length ? (
          <PhotoPreview photos={post.photos} />
        ) : null}
        {post.bodyPreview && post.type !== 'new_spot' && (!hasMedia || post.type === 'crosspost') && (
          <p className="pc__preview">{post.bodyPreview}</p>
        )}
        {post.spots?.length > 0 && post.type !== 'new_spot' && (
          <ul className="tcard__spots pc__spots" aria-label="Linked spots">
            {post.spots.map((s) => <li key={s.id}><SpotChip spot={s} /></li>)}
          </ul>
        )}
        <div className="pc__foot">
          {post.type === 'new_spot' && !isOn('spotComments') && post.spot?.id ? (
            // Study spots have reviews, not comments: the count is the spot's reviews and opens them on the spot page.
            <Link to={`/spots/${post.spot.id}#reviews`} className="pc__action">
              <Star aria-hidden="true" />
              <span className="tabular">{compactCount(post.spot.ratingCount || 0)}</span>
              <span className="pc__action-label">{post.spot.ratingCount === 1 ? 'review' : 'reviews'}</span>
            </Link>
          ) : (
          <Link to={`${postHref(post)}#comments`} state={{ from: 'discuss' }} className="pc__action">
            <MessageSquare aria-hidden="true" />
            <span className="tabular">{compactCount(post.commentCount)}</span>
            <span className="pc__action-label">{post.commentCount === 1 ? 'comment' : 'comments'}</span>
          </Link>
          )}
          {isOn('share') && <ShareMenu post={post} onPatch={patch} />}
          <SaveButton type="post" id={post.id} name={post.title} initialSaved={post.isSaved ?? post.saved} size="sm" variant="label" bare className="pc__action" placement="post-card" />
          <DeletePostButton post={post} actions={actions} />
          {menu}
        </div>
      </div>
      {dialogs}
    </article>
  );
}

export function PostCardSkeleton({ count = 3, view = 'card' }) {
  return (
    <div className="pc-list" aria-busy="true" role="status" aria-label="Loading posts">
      {Array.from({ length: count }, (_, i) => (
        <div className={`pc pc--skeleton ${view === 'compact' ? 'pc--compact' : ''}`} key={i} aria-hidden="true">
          <span className="skeleton pc__skel-votes" />
          <div className="pc__main">
            <span className="skeleton" style={{ width: 180 }} />
            <span className="skeleton skeleton--title" style={{ width: `${[72, 54, 80][i % 3]}%` }} />
            {view !== 'compact' && <span className="skeleton" style={{ width: `${[90, 76, 84][i % 3]}%` }} />}
            {view !== 'compact' && <span className="skeleton skeleton--short" />}
          </div>
        </div>
      ))}
    </div>
  );
}
