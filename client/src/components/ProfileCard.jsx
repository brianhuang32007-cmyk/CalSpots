import Avatar from './Avatar.jsx';
import { CATEGORY_LABELS, FEATURE_LABELS } from '../lib/spots.js';
import { formatDate } from '../lib/format.js';

export const TIME_LABELS = { morning: 'Mornings', afternoon: 'Afternoons', evening: 'Evenings', late_night: 'Late nights' };
export const MODE_LABELS = { solo: 'Studies solo', group: 'Studies with a group', both: 'Studies solo or with a group' };
export const NOISE_LABELS = { silent: 'Likes it silent', low: 'Likes low chatter', background: 'Fine with background noise' };

/**
 * How a profile looks to other students. Takes the public-profile shape from GET /api/users/:username
 * (fields the owner hides are null), so the settings preview and the real page render identically.
 */
export default function ProfileCard({ profile, appearance, footer }) {
  const p = profile;
  const title = p.displayName || p.name || `@${p.username}`;
  const subtitle = [p.displayName && p.name ? p.name : null, `@${p.username}`, p.pronouns].filter(Boolean).join(' · ');
  const academic = [p.major, p.secondMajor, p.gradYear ? `Class of ${p.gradYear}` : null].filter(Boolean).join(' · ');
  const s = p.study;
  const studyLine = s
    ? [
        s.spotTypes?.length ? s.spotTypes.map((t) => CATEGORY_LABELS[t]).filter(Boolean).join(', ') : null,
        s.lookFor?.length ? `Looks for ${s.lookFor.map((f) => FEATURE_LABELS[f].toLowerCase()).join(', ')}` : null,
        s.times?.length ? s.times.map((t) => TIME_LABELS[t]).join(', ') : null,
        s.mode ? MODE_LABELS[s.mode] : null,
        s.noise ? NOISE_LABELS[s.noise] : null,
      ].filter(Boolean)
    : [];

  return (
    <article className="profile-card2">
      <div className={`profile-card2__banner banner--${p.banner?.color || 'blue'}`}>
        {p.banner?.url && <img src={p.banner.url} alt="" />}
      </div>
      <div className="profile-card2__body">
        <Avatar person={p} size={96} className="profile-card2__avatar" />
        <div className="stack-1 profile-card2__names">
          <p className="display-20 break-anywhere">{title}</p>
          <p className="body-14 secondary truncate">{subtitle}</p>
        </div>
        {(academic || p.residence) && (
          <p className="body-14">{[academic, p.residence].filter(Boolean).join(' · ')}</p>
        )}
        {p.bio && <p className="body-14 profile-card2__bio">{p.bio}</p>}
        {studyLine.length > 0 && (
          <ul className="profile-card2__study">
            {studyLine.map((line) => <li key={line} className="label-12">{line}</li>)}
          </ul>
        )}
        {s?.favoriteSpot && (
          <p className="body-14"><span className="secondary">Favorite spot:</span> {s.favoriteSpot.name}</p>
        )}
        {p.stats && (
          <dl className="profile-stats">
            <div><dt>Spots posted</dt><dd className="number-32">{p.stats.spotsPosted}</dd></div>
            <div><dt>Reviews</dt><dd className="number-32">{p.stats.reviewsWritten}</dd></div>
            <div><dt>Avg rating given</dt><dd className="number-32">{p.stats.averageRatingGiven ?? '–'}</dd></div>
            <div><dt>Helpful votes</dt><dd className="number-32">{p.stats.helpfulVotes}</dd></div>
          </dl>
        )}
        <p className="label-12 secondary">Member since {formatDate(p.memberSince, appearance)}</p>
        {footer}
      </div>
    </article>
  );
}

/** Builds the public view of your own profile from your account and privacy settings. */
export function publicViewOf(user, stats, spotsById = {}) {
  const pv = user.settings.privacy;
  const fav = user.study.favoriteSpot && spotsById[user.study.favoriteSpot];
  return {
    username: user.username,
    name: pv.showRealName ? `${user.firstName} ${user.lastName}` : null,
    displayName: user.displayName || null,
    pronouns: user.pronouns || null,
    bio: user.bio || null,
    major: pv.showMajorYear ? user.major || null : null,
    secondMajor: pv.showMajorYear ? user.secondMajor || null : null,
    gradYear: pv.showMajorYear ? user.gradYear : null,
    residence: pv.showResidence ? user.residence || null : null,
    avatar: { ...user.avatar, initials: `${user.firstName[0]}${user.lastName[0]}` },
    banner: user.banner,
    study: pv.showStudyStyle ? { ...user.study, favoriteSpot: fav ? { id: fav.id, name: fav.name } : null } : null,
    stats: pv.showStats ? stats : null,
    memberSince: user.createdAt,
  };
}
