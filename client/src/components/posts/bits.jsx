import { Link } from 'react-router-dom';
import { UserRound, X } from 'lucide-react';
import Avatar from '../Avatar.jsx';
import SpotPhoto from '../discover/SpotPhoto.jsx';
import { CategoryIcon } from '../../lib/categoryIcons.jsx';
import { CATEGORY_LABELS } from '../../lib/spots.js';
import { TOPIC_LABEL, ago, fullDate } from './postsApi.js';
import SpotBadge from '../spots/SpotBadge.jsx';
import { SpotName } from '../spots/SpotBadge.jsx';
import { isOn } from '../../lib/features.js';

/** Gray avatar for "Anonymous student": no initials, no color, nothing that hints at who it is. */
export function AnonAvatar({ size = 32 }) {
  if (!isOn('avatars')) return null;
  return (
    <span className={`av av--${size} post-anon-av`} aria-hidden="true">
      <UserRound />
    </span>
  );
}

export const isAnon = (author) => !author || author.anonymous;
export const authorName = (author) => (isAnon(author) ? author?.name || 'Anonymous student' : author.name || author.displayName || author.username);

/** Avatar + name (linked to the profile unless anonymous). */
export function Author({ author, size = 24, you = false, op = false, className = '' }) {
  const anon = isAnon(author);
  return (
    <span className={`post-author ${className}`}>
      {anon ? <AnonAvatar size={size} /> : <Avatar person={author} size={size} />}
      {anon || !isOn('profileLinks') ? (
        <span className="post-author__name">{authorName(author)}{you && <span className="secondary"> (you)</span>}</span>
      ) : (
        <Link to={`/u/${encodeURIComponent(author.username)}`} className="post-author__name post-author__link">{authorName(author)}</Link>
      )}
      {op && <span className="post-op" title="Posted the thread">OP</span>}
    </span>
  );
}

export function TimeAgo({ value, edited }) {
  return (
    <>
      <time dateTime={value} title={fullDate(value)}>{ago(value)}</time>
      {edited && <span className="post-edited" title={typeof edited === 'string' ? `Edited ${fullDate(edited)}` : 'Edited'}>edited</span>}
    </>
  );
}

export const topicLabel = (t) => TOPIC_LABEL[t] || 'General';

const spotPhoto = (s) => (typeof s?.photo === 'string' ? { url: s.photo } : s?.photo || null);

/** Small linked-spot chip for thread cards. */
export function SpotChip({ spot }) {
  return (
    <Link to={`/spots/${spot.id}`} className="spot-chip" onClick={(e) => e.stopPropagation()}>
      <CategoryIcon category={spot.category} size={14} />
      <span className="truncate">{spot.name}</span>
      <SpotBadge isOfficial={spot.isOfficial} showTip={false} />
    </Link>
  );
}

/** A linked spot as a small card (thread page): thumbnail, name, kind of place. */
export function SpotLinkCard({ spot, onRemove }) {
  const body = (
    <>
      <span className="spot-link__thumb"><SpotPhoto photo={spotPhoto(spot)} category={spot.category} ratio={1} credit={false} sizes="48px" /></span>
      <span className="spot-link__text">
        <span className="spot-link__name"><SpotName name={spot.name} isOfficial={spot.isOfficial} showTip={false} wrap /></span>
        <span className="label-12 secondary truncate">{CATEGORY_LABELS[spot.category] || 'Study spot'}</span>
      </span>
    </>
  );
  if (onRemove) {
    return (
      <div className="spot-link">
        {body}
        <button type="button" className="icon-btn spot-link__remove" onClick={onRemove} aria-label={`Remove ${spot.name}`}>
          <X aria-hidden="true" />
        </button>
      </div>
    );
  }
  return <Link to={`/spots/${spot.id}`} className="spot-link spot-link--link">{body}</Link>;
}

