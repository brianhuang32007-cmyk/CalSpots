import { Link } from 'react-router-dom';
import { Lock } from 'lucide-react';
import Avatar from './Avatar.jsx';
import SpotPhoto, { PhotoCredit } from './discover/SpotPhoto.jsx';
import { CATEGORY_LABELS, FEATURE_LABELS, categoryLabel } from '../lib/spots.js';
import { migrateCategory, migrateFeatures } from '@shared/taxonomy.js';
import { formatDate } from '../lib/format.js';
import '../styles/profile.css';
import SpotBadge from './spots/SpotBadge.jsx';

export const TIME_LABELS = { morning: 'Mornings', afternoon: 'Afternoons', evening: 'Evenings', late_night: 'Late nights' };
export const MODE_LABELS = { solo: 'Studies solo', group: 'Studies with a group', both: 'Studies solo or with a group' };
export const NOISE_LABELS = { silent: 'Likes it silent', low: 'Likes low chatter', background: 'Fine with background noise' };
// Same wording as the chips in Settings › Profile ('classroom' is an older category shown there as Classroom).
// Joins "a · b · c" so a wrapped line ends with the dot instead of starting with it.
const DOT = '\u00a0· ';
// Study tags use the shared lists; old keys (tea, quiet…) still read right until the migration has run.
const spotTypeLabel = (t) => CATEGORY_LABELS[migrateCategory(t)];

/**
 * How a profile looks to other students. Takes the public-profile shape from GET /api/users/:username
 * (fields the owner hides are null), so the settings preview and the real page render identically.
 *
 * actions: buttons shown across from the avatar (friend button, edit link, more menu).
 * children: extra rows under the bio (mutual friends on the real page).
 * headingAs: 'h1' on the profile page; the settings preview keeps it a paragraph.
 * A private profile (isPrivate) shows only the picture, names, the actions and a short note.
 */
export default function ProfileCard({ profile, appearance, actions, children, headingAs: Heading = 'p' }) {
  const p = profile;
  const title = p.displayName || p.name || `@${p.username}`;
  const subtitle = [p.displayName && p.name ? p.name : null, `@${p.username}`, p.pronouns].filter(Boolean).join(DOT);

  if (p.isPrivate) {
    return (
      <article className="pcard">
        <Banner banner={p.banner} />
        <div className="pcard__body">
          <div className="pcard__top">
            <Avatar person={p} size={96} className="pcard__avatar" />
            {actions && <div className="pcard__actions">{actions}</div>}
          </div>
          <div className="pcard__names">
            <Heading className="display-28 pcard__name" title={title}>{title}</Heading>
            <p className="body-14 secondary truncate" title={subtitle}>{subtitle}</p>
          </div>
          <p className="pcard__private body-14 secondary"><Lock aria-hidden="true" /> {p.viewerBlocked ? `You blocked @${p.username}. Unblock them to see their profile.` : 'This profile is private.'}</p>
        </div>
      </article>
    );
  }

  const academic = [p.major, p.secondMajor, p.gradYear ? `Class of ${p.gradYear}` : null, p.residence].filter(Boolean).join(DOT);
  const stats = p.stats;
  const s = p.study;
  const favorite = p.favoriteSpot ?? s?.favoriteSpot ?? null;
  const spotTypes = (s?.spotTypes || []).map(spotTypeLabel).filter(Boolean);
  const lookFor = migrateFeatures(s?.lookFor || []).map((f) => FEATURE_LABELS[f]).filter(Boolean);
  const habits = s
    ? [s.times?.length ? s.times.map((t, i) => (i ? TIME_LABELS[t].toLowerCase() : TIME_LABELS[t])).join(', ') : null, s.mode ? MODE_LABELS[s.mode] : null, s.noise ? NOISE_LABELS[s.noise] : null].filter(Boolean)
    : [];
  const hasStudy = spotTypes.length || lookFor.length || habits.length || favorite;

  return (
    <article className="pcard">
      <Banner banner={p.banner} />
      <div className="pcard__body">
        <div className="pcard__top">
          <Avatar person={p} size={96} className="pcard__avatar" />
          {actions && <div className="pcard__actions">{actions}</div>}
        </div>
        <div className="pcard__names">
          <Heading className="display-28 pcard__name" title={title}>{title}</Heading>
          <p className="body-14 secondary truncate" title={subtitle}>{subtitle}</p>
        </div>
        {academic && <p className="body-14 pcard__academic">{academic}</p>}
        {p.bio && <p className="body-14 pcard__bio">{p.bio}</p>}
        {stats && <Stats stats={stats} />}
        {children}

        {hasStudy && (
          <section className={`pcard__study ${favorite ? 'has-favorite' : ''}`} aria-label="Study style">
            <div className="pcard__study-main">
              <h2 className="pcard__label">Study style</h2>
              {spotTypes.length > 0 && (
                <div className="pcard__tagrow">
                  <span className="label-12 secondary">Spots</span>
                  <ul className="pcard__tags">{spotTypes.map((t) => <li key={t}>{t}</li>)}</ul>
                </div>
              )}
              {lookFor.length > 0 && (
                <div className="pcard__tagrow">
                  <span className="label-12 secondary">Looks for</span>
                  <ul className="pcard__tags">{lookFor.map((t) => <li key={t}>{t}</li>)}</ul>
                </div>
              )}
              {habits.length > 0 && <p className="body-14 secondary">{habits.join(DOT)}</p>}
            </div>
            {favorite && <FavoriteSpot spot={favorite} />}
          </section>
        )}

        {(p.joinedAt || p.memberSince) && <p className="label-12 secondary">Joined {formatDate(p.joinedAt || p.memberSince, appearance)}</p>}
      </div>
    </article>
  );
}

/**
 * Activity numbers. Discussion profiles send { posts, comments, spots, score } (plus the older spot stats); the
 * settings preview only has spotsPosted / reviewsWritten.
 */
function Stats({ stats }) {
  const n = (v) => Number(v || 0).toLocaleString('en-US');
  const items = stats.posts != null
    ? [[stats.posts, 'post', 'posts'], [stats.comments, 'comment', 'comments'], [stats.spots ?? stats.spotsPosted, 'spot posted', 'spots posted'], [stats.score, 'point', 'points']]
    : [[stats.spotsPosted, 'spot posted', 'spots posted'], [stats.reviewsWritten, 'review written', 'reviews written']];
  return (
    <p className="pcard__stats body-14">
      {items.map(([v, one, many]) => <span key={many}><strong>{n(v)}</strong> {Number(v) === 1 ? one : many}</span>)}
    </p>
  );
}

function Banner({ banner }) {
  return (
    <div className={`pcard__banner banner--${banner?.color || 'blue'}`}>
      {banner?.url && <img src={banner.url} alt="" />}
    </div>
  );
}

/** The favorite spot as a small photo card. No photo: a neutral block with the spot's category icon. */
function FavoriteSpot({ spot }) {
  const photo = typeof spot.photo === 'string' ? { url: spot.photo } : spot.photo || null;
  const category = spot.category ? categoryLabel(spot.category, spot.categoryOther) : '';
  return (
    <div className="pcard__fav">
      <h2 className="pcard__label">Favorite spot</h2>
      <Link to={`/spots/${spot.id}`} className="pfav">
        <SpotPhoto photo={photo} category={spot.category || 'library'} ratio={0.62} credit={false} className="pfav__photo" />
        <span className="pfav__name clamp-2">{spot.name}<SpotBadge isOfficial={spot.isOfficial} showTip={false} className="spot-badge--after" /></span>
        {category && <span className="label-12 secondary">{category}</span>}
      </Link>
      {photo?.url && <PhotoCredit photo={photo} className="pfav__credit label-12 secondary truncate" />}
    </div>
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
    study: pv.showStudyStyle
      ? { ...user.study, favoriteSpot: fav ? { id: fav.id, name: fav.name, category: fav.category, photo: fav.photos?.[0] || null } : null }
      : null,
    stats: pv.showStats ? stats : null,
    memberSince: user.createdAt,
  };
}
