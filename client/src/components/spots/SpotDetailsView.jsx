import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Star } from 'lucide-react';
import Avatar from '../Avatar.jsx';
import SpotPhoto, { creditName } from '../discover/SpotPhoto.jsx';
import { RatingLine, placeLine } from '../discover/SpotCard.jsx';
import { FEATURES, FEATURE_LABELS, hasHours, hoursTags, relativeDay, spotOpenState, weekRows } from '../../lib/spots.js';
import { formatDate } from '../../lib/format.js';
import { SpotName } from './SpotBadge.jsx';

const FEATURE_ORDER = FEATURES.map((f) => f.key);

/**
 * The top of the Spot details page: photos, name, rating and place, hours status, and the facts list. The page
 * and the form's preview both render this, so the preview is exactly what the spot page will show.
 * editSlot(section) → an Edit button for 'photos' | 'details' | 'hours' | 'location' (preview only).
 * onAddHours: "Add hours" / "Update hours" (the page); in the preview, editSlot('hours') takes its place.
 */
export default function SpotDetailsView({ spot, units = 'mi', editSlot = () => null, onAddHours, preview = false }) {
  const [shown, setShown] = useState(0);
  useEffect(() => { setShown(0); }, [spot.id, spot.photos?.length]);
  const photos = spot.photos?.length ? spot.photos : spot.photo ? [spot.photo] : [];
  const main = photos[shown] || photos[0] || null;
  const features = FEATURE_ORDER.filter((f) => spot.features?.includes(f));
  const place = placeLine(spot, units);
  // Open now / Closes soon / Open late / Open 24 hours are computed from the hours, never tagged.
  const open = spotOpenState(spot);
  const timeTags = hoursTags(open);
  const structured = hasHours(spot.hours);
  const where = [spot.building, spot.floorOrRoom].filter(Boolean).join(', ');
  const about = spot.description || spot.note;
  const ratio = main?.width && main?.height ? Math.min(Math.max(main.height / main.width, 0.4), 1.5) : 0.6;

  return (
    <>
      <figure className="sd__figure">
        <div className="sd__photo" style={{ '--r': ratio }}>
          <SpotPhoto photo={main} category={spot.category} ratio={main ? ratio : 0.5} credit={false} eager />
          {editSlot('photos')}
        </div>
        {/* Credit line only when there's something to say: no bare "Photo" for a student's own upload. */}
        {main && !preview && (main.isPlaceholder || main.credit || main.license || main.sourceUrl) && (
          <figcaption className="sd__credit">
            {main.isPlaceholder && <span className="sd__similar">Photo of a similar place, not this exact spot.</span>}
            {(main.credit || main.license || main.sourceUrl) && (
              <span>
                {[main.credit ? `Photo: ${creditName(main.credit)}` : null, main.license || null].filter(Boolean).join(' · ')}
                {main.sourceUrl && (
                  <>
                    {main.credit || main.license ? ' · ' : ''}
                    <a href={main.sourceUrl} target="_blank" rel="noreferrer noopener">Source</a>
                  </>
                )}
              </span>
            )}
          </figcaption>
        )}
        {photos.length > 1 && (
          <ul className="sd__strip" aria-label="More photos">
            {photos.map((p, i) => (
              <li key={p.url}>
                <button type="button" className="sd__thumb" aria-current={i === shown || undefined} aria-label={`Show photo ${i + 1} of ${photos.length}`} onClick={() => setShown(i)}>
                  <SpotPhoto photo={p} category={spot.category} ratio={0.75} credit={false} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </figure>

      <header className="sd__head">
        <div className="sd-section-head">
          <h1 className="display-28 break-anywhere">
            <SpotName name={spot.name} isOfficial={spot.isOfficial} size="md" wrap />
          </h1>
          {editSlot('details')}
        </div>
        {!spot.isOfficial && spot.postedBy?.username && (
          <p className="sd__posted label-13 secondary">
            Posted by <Link to={`/u/${spot.postedBy.username}`}>@{spot.postedBy.username}</Link>
          </p>
        )}
        <p className="sd__meta">
          <RatingLine spot={spot} />
          {place && <span>{place}</span>}
          {spot.isNew && spot.ratingCount > 0 && <span className="sd__new">New</span>}
        </p>
        <p className="sd__hours">
          <span className={`dstatus ${open.status === 'open' ? 'is-open' : 'is-closed'}`}>{open.label}</span>
          {!structured && spot.hoursText && <span className="secondary"> · Listed as “{spot.hoursText}”</span>}
          {!structured && onAddHours && (
            <>
              {' · '}
              <button type="button" className="btn btn--ghost btn--sm sd__inline-btn" onClick={onAddHours}>Add hours</button>
            </>
          )}
          {!structured && editSlot('hours')}
        </p>
        {timeTags.length > 0 && (
          <ul className="dtags sd__hours-tags" aria-label="Hours">
            {timeTags.map((t) => <li key={t.key} className="dtag">{t.label}</li>)}
          </ul>
        )}
      </header>

      <dl className="sd__facts">
        {structured && (
          <div>
            <dt>Hours {editSlot('hours')}</dt>
            <dd>
              <dl className="sd__week">
                {weekRows(spot.hours).map((r) => (
                  <div key={r.day} className="sd__week-row">
                    <dt className={r.isToday ? 'is-today' : undefined}>{r.label}</dt>
                    <dd className={r.isToday ? 'is-today' : undefined}>{r.text}</dd>
                  </div>
                ))}
              </dl>
              {spot.accessNotes && <p className="sd__hours-note break-anywhere">{spot.accessNotes}</p>}
              <p className="sd__hours-note">
                {spot.hoursCheckedAt ? `Last checked ${relativeDay(spot.hoursCheckedAt)}.` : ''}
                {onAddHours && <> <button type="button" className="btn btn--ghost btn--sm sd__inline-btn" onClick={onAddHours}>Update hours</button></>}
              </p>
            </dd>
          </div>
        )}
        {(features.length > 0 || preview) && (
          <div>
            <dt>Features {editSlot('details')}</dt>
            <dd>
              {features.length ? (
                <ul className="dtags">
                  {features.map((f) => <li key={f} className="dtag">{FEATURE_LABELS[f]}</li>)}
                </ul>
              ) : <span className="secondary">None picked</span>}
            </dd>
          </div>
        )}
        {(where || preview) && (
          <div>
            <dt>Where {editSlot('location')}</dt>
            <dd className="break-anywhere">{where || <span className="secondary">No building or floor given</span>}</dd>
          </div>
        )}
        {spot.address && (
          <div>
            <dt>Address</dt>
            <dd className="break-anywhere">{spot.address}</dd>
          </div>
        )}
        {(about || preview) && (
          <div>
            <dt>About {editSlot('details')}</dt>
            <dd className="break-anywhere">{about || <span className="secondary">No description</span>}</dd>
          </div>
        )}
      </dl>
    </>
  );
}

/** The reviews list (Spot details, and the poster's own review in the preview). */
export function ReviewList({ reviews, appearance = {}, empty = 'No reviews yet.' }) {
  if (!reviews?.length) return <p className="body-14 secondary">{empty}</p>;
  return (
    <ul className="sd__review-list">
      {reviews.map((r) => (
        <li key={r.id} className="review">
          <Avatar person={r.user || { avatar: { color: 'slate', initials: '?' } }} size={32} />
          <div className="stack-1 sd__review-body">
            <p className="row wrap sd__review-head">
              {r.user ? <Link to={`/u/${r.user.username}`} className="medium sd__reviewer">{r.user.name}</Link> : <span className="medium">Anonymous student</span>}
              <span className="stars" role="img" aria-label={`${r.rating} out of 5 stars`}>
                {[1, 2, 3, 4, 5].map((n) => <Star key={n} className={n <= r.rating ? '' : 'is-empty'} aria-hidden="true" />)}
              </span>
              <time className="label-12 secondary" dateTime={r.at}>{formatDate(r.at, appearance)}</time>
            </p>
            {r.text && <p className="body-14 break-anywhere">{r.text}</p>}
          </div>
        </li>
      ))}
    </ul>
  );
}
