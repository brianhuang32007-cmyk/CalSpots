import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bookmark, BookmarkCheck, MessageSquare, MoreHorizontal } from 'lucide-react';
import Menu from '../friends/Menu.jsx';
import VoteControl from '../posts/VoteControl.jsx';
import { SpotChip } from '../posts/bits.jsx';
import ShareMenu from './ShareMenu.jsx';
import { Badges, CrosspostCard, LabelRow, NewSpotCard, PhotoPreview, PostByline, postMenuItems, usePostActions } from './PostBits.jsx';
import { TableIcon } from './tables/ui.jsx';
import { compactCount } from './discussApi.js';
import '../../styles/discuss.css';

// Clicks on these never open the post: they do their own thing.
const INTERACTIVE = 'a, button, input, select, textarea, label, [role="menu"], [role="dialog"], .modal-backdrop';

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
    if (e.metaKey || e.ctrlKey) window.open(post.url, '_blank', 'noopener');
    else navigate(post.url, { state: { from: 'discuss' } });
  };
  const sameTable = context === 'table' && viewing && post.table?.id === viewing.id && (post.tables?.length || 1) <= 1;
  const removed = post.status === 'removed' || post.status === 'hidden';
  const titleId = `pc-${post.id}`;
  const menu = (
    <Menu
      label="Post options"
      trigger={(p) => <button {...p} className="pc__action pc__more" aria-label={`More options for ${post.title}`}><MoreHorizontal aria-hidden="true" /></button>}
      items={postMenuItems(post, actions)}
    />
  );

  if (view === 'compact') {
    return (
      <article className={`pc pc--compact ${removed ? 'is-removed' : ''}`} aria-labelledby={titleId} onClick={open}>
        <VoteControl targetType="thread" targetId={post.id} score={post.score} myVote={post.myVote} layout="row" label={post.title} onChange={patch} />
        <div className="pc__line">
          <h2 className="pc__title pc__title--compact" id={titleId}>
            <Link to={post.url} state={{ from: 'discuss' }} className="pc__link">{post.title}</Link>
          </h2>
          <p className="pc__sub label-12 secondary">
            {!sameTable && post.table && (
              <Link to={`/t/${post.table.handle}`} className="pc__table pc__table--plain"><TableIcon table={post.table} size={24} /><span className="pc__handle">t/{post.table.handle}</span></Link>
            )}
            {post.label && <span className="pc__label">{post.label.name}</span>}
            <Badges post={post} edited={false} />
            <span className="pc__meta-item tabular"><MessageSquare aria-hidden="true" />{compactCount(post.commentCount)}<span className="visually-hidden"> comments</span></span>
          </p>
        </div>
        <div className="pc__end">
          <button type="button" className="pc__action pc__icon-only" onClick={actions.save} aria-pressed={!!post.saved} aria-label={post.saved ? 'Saved. Remove from saved' : 'Save'}>
            {post.saved ? <BookmarkCheck aria-hidden="true" /> : <Bookmark aria-hidden="true" />}
          </button>
          {menu}
        </div>
        {dialogs}
      </article>
    );
  }

  const hasMedia = post.type === 'new_spot' || post.type === 'crosspost' || post.photos?.length > 0;
  return (
    <article className={`pc ${removed ? 'is-removed' : ''}`} aria-labelledby={titleId} onClick={open}>
      <VoteControl targetType="thread" targetId={post.id} score={post.score} myVote={post.myVote} label={post.title} onChange={patch} />
      <div className="pc__main">
        <PostByline post={post} showTable={!sameTable} />
        {post.reason && <p className="pc__reason label-12 secondary">{post.reason}</p>}
        <LabelRow post={post.type === "new_spot" ? { ...post, label: null } : post}><Badges post={post} /></LabelRow>
        <h2 className="pc__title" id={titleId}>
          <Link to={post.url} state={{ from: 'discuss' }} className="pc__link">{post.title}</Link>
        </h2>
        {post.type === 'new_spot' ? (
          <NewSpotCard spot={post.spot} />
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
          <Link to={`${post.url}#comments`} state={{ from: 'discuss' }} className="pc__action">
            <MessageSquare aria-hidden="true" />
            <span className="tabular">{compactCount(post.commentCount)}</span>
            <span className="pc__action-label">{post.commentCount === 1 ? 'comment' : 'comments'}</span>
          </Link>
          <ShareMenu post={post} onPatch={patch} />
          <button type="button" className="pc__action" onClick={actions.save} aria-pressed={!!post.saved}>
            {post.saved ? <BookmarkCheck aria-hidden="true" /> : <Bookmark aria-hidden="true" />}
            <span>{post.saved ? 'Saved' : 'Save'}</span>
          </button>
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
