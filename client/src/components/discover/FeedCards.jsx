import { Link } from 'react-router-dom';
import { ArrowRight, Star } from 'lucide-react';
import Avatar from '../Avatar.jsx';
import SpotPhoto from './SpotPhoto.jsx';
import { relativeDay } from '../../lib/spots.js';
import { SpotName } from '../spots/SpotBadge.jsx';

/**
 * The cards mixed into the Discover grid between spots. Each is a quiet bordered panel, set apart
 * from the borderless spot cards by its frame and a small label, never by a bright fill.
 */

/** A themed list ("Late-night spots"). Pressing it applies the list's filters to the feed. */
export function CollectionCard({ collection, onApply }) {
  const tiles = collection.spots.slice(0, 4);
  return (
    <button type="button" className="fcard fcard--collection" onClick={() => onApply(collection)}>
      <span className={`fmosaic fmosaic--${Math.max(tiles.length, 1)}`} aria-hidden="true">
        {tiles.map((s) => (
          <SpotPhoto key={s.id} photo={s.photo} category={s.category || 'library'} ratio={1} credit={false} className="fmosaic__tile" />
        ))}
      </span>
      <span className="fcard__body">
        <span className="fcard__kicker">Collection</span>
        <span className="fcard__title">{collection.title}</span>
        {collection.description && <span className="fcard__text">{collection.description}</span>}
        <span className="fcard__cta">
          Show these spots
          <ArrowRight aria-hidden="true" />
        </span>
      </span>
    </button>
  );
}

const VERB = { reviewed: 'reviewed', rated: 'rated', saved: 'saved' };

/** "Alex reviewed Free Speech Movement Café", with their rating and a line of the review. */
export function ActivityCard({ activity, onOpen }) {
  const { user, spot } = activity;
  return (
    <div className="fcard fcard--activity">
      <div className="fcard__head">
        <Avatar person={user} size={32} />
        <p className="fcard__line">
          <span className="medium">{user.name}</span> {VERB[activity.kind] || 'liked'}{' '}
          <SpotName isOfficial={spot.isOfficial} wrap><Link to={`/spots/${spot.id}`} className="fcard__link" onClick={() => onOpen?.(spot)}>{spot.name}</Link></SpotName>
        </p>
      </div>
      {activity.rating != null && (
        <span className="stars" role="img" aria-label={`${activity.rating} out of 5 stars`}>
          {[1, 2, 3, 4, 5].map((n) => <Star key={n} className={n <= activity.rating ? '' : 'is-empty'} aria-hidden="true" />)}
        </span>
      )}
      {activity.text && <p className="fcard__quote">{activity.text}</p>}
      {spot.photo && <SpotPhoto photo={spot.photo} category={spot.category || 'library'} ratio={0.56} credit={false} className="fcard__thumb" />}
      <p className="fcard__foot">{activity.at ? `Friend activity · ${relativeDay(activity.at)}` : 'Friend activity'}</p>
    </div>
  );
}

/**
 * A study group meeting at a spot soon. isMember: the viewer is in it; otherwise it's a group
 * nearby they could look at, worded as a plain fact ("meets at"), never as theirs.
 */
export function GroupSessionCard({ session, onOpen }) {
  const shown = session.members.slice(0, 4);
  const count = session.memberCount || session.members.length;
  const who = session.course || session.name;
  const title = session.isMember
    ? `${who} group at ${session.spot.name}, ${session.label}`
    : `${who} group meets at ${session.spot.name}, ${session.label}`;
  return (
    <div className="fcard fcard--group">
      <span className="fcard__kicker">{session.isMember ? 'Your study group' : 'Study group nearby'}</span>
      <p className="fcard__title">
        <Link to={`/spots/${session.spot.id}`} className="fcard__link" onClick={() => onOpen?.(session.spot)}>
          {title}
        </Link>
      </p>
      {session.course && session.name && session.name !== session.course && <p className="fcard__text">{session.name}</p>}
      <div className="fcard__members">
        <span className="avstack" aria-hidden="true">
          {shown.map((m) => <Avatar key={m.username} person={m} size={24} />)}
        </span>
        <span className="label-12 secondary">
          {count} {count === 1 ? 'member' : 'members'}
          {shown.length ? ` · ${shown.slice(0, 2).map((m) => m.name.split(' ')[0]).join(', ')}${count > 2 ? ' and others' : ''}` : ''}
        </span>
      </div>
    </div>
  );
}
