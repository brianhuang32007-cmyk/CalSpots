import { Link } from 'react-router-dom';
import { Route } from 'lucide-react';
import SaveButton from '../../saves/SaveButton.jsx';
import SpotPhoto, { PhotoCredit } from '../../discover/SpotPhoto.jsx';
import { useToast } from '../../Toast.jsx';
import { featureSentence } from '../../../lib/spots.js';
import { normalizeSpot } from './spotData.js';
import { directionsUrl, distanceTo, useLastFix } from './geo.js';
import { OpenLine, SpotLine } from './SpotPicker.jsx';
import StudyModal from './StudyModal.jsx';
import SpotPicker from './SpotPicker.jsx';
import { isOn } from '../../../lib/features.js';
import { SpotName } from '../../spots/SpotBadge.jsx';

export function DirectionsLink({ spot }) {
  if (!isOn('directions')) return null;
  if (spot.lat == null || spot.lng == null) return null;
  return (
    <a className="btn btn--secondary btn--sm" href={directionsUrl(spot.lat, spot.lng)} target="_blank" rel="noreferrer noopener">
      <Route aria-hidden="true" />
      Directions
      <span className="visually-hidden"> to {spot.name} (opens Google Maps)</span>
    </a>
  );
}

/** Message card for type 'spot'. */
export function SpotMessageCard({ message, me }) {
  const fix = useLastFix();
  const units = me?.settings?.map?.units || 'mi';
  const spot = normalizeSpot(message.spot);
  if (!spot) {
    return <div className="study-card study-card--gone"><p className="body-14 secondary">This spot was removed.</p></div>;
  }
  const features = isOn('spotLabels') ? featureSentence(spot.features) : '';
  return (
    <article className="study-card study-card--spot" aria-label={`Spot: ${spot.name}`}>
      <div className="study-card__media">
        <SpotPhoto photo={spot.photo} category={spot.category} ratio={0.5} credit={false} sizes="320px" />
      </div>
      {spot.photo?.credit && <PhotoCredit photo={spot.photo} className="study-card__credit" />}
      <div className="study-card__body">
        <h3 className="study-card__title">
          <SpotName isOfficial={spot.isOfficial} wrap><Link to={`/spots/${spot.id}`}>{spot.name}</Link></SpotName>
        </h3>
        <SpotLine spot={spot} distance={isOn('distances') ? distanceTo(fix, spot, units) : null} />
        {features && <p className="study-card__features">{features}</p>}
        <OpenLine open={spot.open} />
        <div className="study-card__actions">
          <Link to={`/spots/${spot.id}`} className="btn btn--primary btn--sm">View spot</Link>
          <DirectionsLink spot={spot} />
          <SaveButton type="spot" id={spot.id} name={spot.name} initialSaved={spot.isSaved} size="sm" variant="label" placement="chat-spot-card" />
        </div>
      </div>
    </article>
  );
}

/** Attach menu item "Spot": pick one and send it as a spot message. */
export function SpotAttach({ groupId, me, onClose, send }) {
  const toast = useToast();
  const pick = (spot) => {
    onClose();
    // The chat's outbox shows it right away (spotPreview fills the card until the server answers) and handles retries.
    Promise.resolve()
      .then(() => send({ type: 'spot', spotId: spot.id, spotPreview: spot }))
      .catch((err) => { if (err?.retryAfter) toast(err?.message || 'That spot didn’t send. Try again.'); }); // other failures show on the message with Retry
  };
  return (
    <StudyModal title="Share a spot" onClose={onClose} className="study-modal--picker">
      <SpotPicker groupId={groupId} me={me} onPick={pick} />
    </StudyModal>
  );
}
