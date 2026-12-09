import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Author } from '../../posts/bits.jsx';
import { ago, fullDate } from '../../posts/postsApi.js';
import SaveButton from '../../saves/SaveButton.jsx';
import { postHref } from '../../../lib/postUrl.js';

/** "/t/x/posts/<id>/comment/<cid>": a comment's permalink (opens the post scrolled to it). */
export const commentHref = (c) => `${postHref(c.post?.url ? c.post : { id: c.postId })}/comment/${c.id}`;

/**
 * A comment outside its thread (search results, profile Comments): the post it's on and its Table, who wrote it and
 * when, the text, its score. The whole row opens the comment; author and Table links stay their own.
 * removed: shown to its author as Removed (profile only). anonymous: "Posted anonymously" (author's own filter).
 */
export default function CommentResult({ comment: c, showAuthor = true, showSave = true }) {
  const removed = c.status === 'removed' || c.status === 'hidden';
  return (
    <article className="cm-row">
      <p className="cm-row__on label-13 secondary">
        <span className="cm-row__on-text">
          {c.post?.table && <><Link to={`/t/${c.post.table.handle}`} className="cm-row__table">t/{c.post.table.handle}</Link><span aria-hidden="true"> · </span></>}
          <span>on </span>
          <Link to={commentHref(c)} className="cm-row__post">{c.post?.title || 'a post'}</Link>
        </span>
      </p>
      <div className="cm-row__meta label-12 secondary">
        {showAuthor && <Author author={c.author} size={24} you={c.isMine && c.isAnonymous} />}
        <time dateTime={c.createdAt} title={fullDate(c.createdAt)}>{ago(c.createdAt)}</time>
        {(c.edited || c.editedAt) && <EditedMark at={c.editedAt} />}
        <span className="tabular">{c.score === 1 || c.score === -1 ? `${c.score} point` : `${(c.score || 0).toLocaleString('en-US')} points`}</span>
        {c.isBestAnswer && <span className="cm-row__tag">Best answer</span>}
        {removed && <span className="cm-row__tag cm-row__tag--removed">{c.status === 'hidden' ? 'Hidden for review' : 'Removed'}</span>}
      </div>
      <p className="cm-row__text body-14 clamp-3">{c.placeholder || c.text}</p>
      {showSave && !c.placeholder && !removed && (
        <div className="cm-row__save">
          <SaveButton type="comment" id={c.id} name="comment" initialSaved={c.isSaved ?? c.saved} size="sm" variant="label" placement="comment-result" />
        </div>
      )}
    </article>
  );
}

/** "edited": the time shows on hover (title) and on tap (the button toggles it inline). */
export function EditedMark({ at }) {
  const [open, setOpen] = useState(false);
  if (!at) return <span className="cm-edited">edited</span>;
  return (
    <button type="button" className="cm-edited cm-edited--btn" title={`Edited ${fullDate(at)}`} aria-expanded={open} onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen((o) => !o); }}>
      {open ? `edited ${fullDate(at)}` : 'edited'}
    </button>
  );
}
