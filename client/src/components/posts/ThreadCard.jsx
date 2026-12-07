import { Link } from 'react-router-dom';
import { ImageIcon, MessageSquare } from 'lucide-react';
import VoteControl from './VoteControl.jsx';
import { plainText } from './Markdown.jsx';
import { Author, SpotChip, TimeAgo, topicLabel } from './bits.jsx';
import { plural } from './postsApi.js';

/**
 * One thread in the Discussion list: votes on the left; topic and class, title, two lines of the
 * body, linked spots, then who posted it, when, and how many comments. The title links to the
 * thread and its hit area covers the row; votes, spots and the author stay their own links.
 */
export default function ThreadCard({ thread: t, onTag, onTopic }) {
  const snippet = plainText(t.body);
  return (
    <article className="tcard" aria-labelledby={`t-${t.id}`}>
      <VoteControl targetType="thread" targetId={t.id} score={t.score} myVote={t.myVote} label={t.title} />
      <div className="tcard__main">
        <p className="tcard__tags">
          <button type="button" className="tcard__topic" onClick={() => onTopic?.(t.topic)}>{topicLabel(t.topic)}</button>
          {t.classTag && (
            <button type="button" className="tcard__class" onClick={() => onTag?.(t.classTag)} title={`Show threads tagged ${t.classTag}`}>{t.classTag}</button>
          )}
          {t.status === 'hidden' && <span className="tcard__hidden">Hidden for review</span>}
        </p>
        <h2 className="tcard__title" id={`t-${t.id}`}>
          <Link to={`/discussion/${t.id}`} state={{ from: 'discussion' }} className="tcard__link">{t.title}</Link>
        </h2>
        {snippet && <p className="tcard__snippet clamp-2">{snippet}</p>}
        {t.spots?.length > 0 && (
          <ul className="tcard__spots" aria-label="Linked spots">
            {t.spots.map((s) => <li key={s.id}><SpotChip spot={s} /></li>)}
          </ul>
        )}
        <div className="tcard__foot">
          <Author author={t.author} size={24} you={t.isMine && t.isAnonymous} />
          <span className="tcard__dot" aria-hidden="true">·</span>
          <span className="tcard__time"><TimeAgo value={t.createdAt} edited={t.edited} /></span>
          <span className="tcard__stats">
            {t.photos?.length > 0 && (
              <span className="tcard__stat" title={plural(t.photos.length, 'photo')}>
                <ImageIcon aria-hidden="true" /><span className="visually-hidden">{plural(t.photos.length, 'photo')}</span>
                <span aria-hidden="true">{t.photos.length}</span>
              </span>
            )}
            <span className="tcard__stat">
              <MessageSquare aria-hidden="true" />
              <span className="tabular">{(t.commentCount || 0).toLocaleString('en-US')}</span>
              <span className="visually-hidden"> {t.commentCount === 1 ? 'comment' : 'comments'}</span>
            </span>
          </span>
        </div>
      </div>
    </article>
  );
}

export function ThreadSkeleton({ count = 4 }) {
  return (
    <div className="tlist" aria-busy="true" role="status" aria-label="Loading threads">
      {Array.from({ length: count }, (_, i) => (
        <div className="tcard tcard--skeleton" key={i} aria-hidden="true">
          <span className="skeleton tcard__skel-votes" />
          <div className="tcard__main">
            <span className="skeleton" style={{ width: 120 }} />
            <span className="skeleton skeleton--title" style={{ width: `${[72, 54, 80, 46][i % 4]}%` }} />
            <span className="skeleton" style={{ width: `${[90, 76, 84, 68][i % 4]}%` }} />
            <span className="skeleton skeleton--short" />
          </div>
        </div>
      ))}
    </div>
  );
}
