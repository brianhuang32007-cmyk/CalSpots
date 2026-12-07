import { Link } from 'react-router-dom';
import Avatar from '../Avatar.jsx';

/** "Economics · Class of 2028 · 3 mutual friends", leaving out whatever is hidden or zero. */
export function personMeta(p, { mutual = true } = {}) {
  return [
    p.major,
    p.gradYear ? `Class of ${p.gradYear}` : null,
    mutual && p.mutualCount ? `${p.mutualCount} mutual friend${p.mutualCount === 1 ? '' : 's'}` : null,
  ].filter(Boolean).join(' · ');
}

/**
 * One person in a list: avatar, name and @username, then major · class year · mutual friends, then an
 * optional detail line ("3 mutual friends", "Sent 2 hours ago"). The whole row opens their profile; the
 * trailing slot (buttons, a menu) sits above that link. `stack` lets wide trailing controls drop
 * under the text on phones instead of squeezing the name.
 */
export default function PersonRow({ person, trailing, detail, to, stack = false, hideMutual = false, headingLevel }) {
  const href = to ?? `/u/${encodeURIComponent(person.username)}`;
  const meta = personMeta(person, { mutual: !hideMutual });
  const Name = headingLevel ? `h${headingLevel}` : 'span';
  return (
    <div className={`person-row ${stack ? 'person-row--stack' : ''}`}>
      <Avatar person={person} size={40} className="person-row__avatar" />
      <div className="person-row__text">
        <Name className="person-row__title">
          <Link to={href} className="person-row__link">
            <span className="person-row__name">{person.name || person.username}</span>
            {person.name && <span className="person-row__user">@{person.username}</span>}
          </Link>
        </Name>
        {meta && <span className="person-row__meta">{meta}</span>}
        {detail && <span className="person-row__detail">{detail}</span>}
      </div>
      {trailing && <div className="person-row__trail">{trailing}</div>}
    </div>
  );
}

/** Loading rows shaped like PersonRow. */
export function PersonSkeleton({ count = 4, label = 'Loading people' }) {
  return (
    <div className="person-list" aria-busy="true" aria-label={label} role="status">
      {Array.from({ length: count }, (_, i) => (
        <div className="person-row person-row--skeleton" key={i} aria-hidden="true">
          <span className="skeleton person-row__skel-av" />
          <span className="person-row__text">
            <span className="skeleton skeleton--title" style={{ width: `${[46, 62, 38, 54][i % 4]}%` }} />
            <span className="skeleton" style={{ width: `${[70, 52, 64, 44][i % 4]}%` }} />
          </span>
        </div>
      ))}
    </div>
  );
}
