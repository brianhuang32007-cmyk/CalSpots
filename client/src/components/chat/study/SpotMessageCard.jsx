import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bookmark, BookmarkCheck, Route } from 'lucide-react';
import SpotPhoto, { PhotoCredit } from '../../discover/SpotPhoto.jsx';
import { useToast } from '../../Toast.jsx';
import { featureSentence } from '../../../lib/spots.js';
import { loadSaved, normalizeSpot, toggleSaved, useSavedSet } from './spotData.js';
import { directionsUrl, distanceTo, useLastFix } from './geo.js';
import { OpenLine, SpotLine } from './SpotPicker.jsx';
import StudyModal from './StudyModal.jsx';
import SpotPicker from './SpotPicker.jsx';

/** Save / Saved toggle shared by the spot and session cards. Optimistic, with a toast. */
export function SaveButton({ spot }) {
  const toast = useToast();
  const saved = useSavedSet();
  const [busy, setBusy] = useState(false);
  useEffect(() => { loadSaved(); }, []);
  const isSaved = saved.has(spot.id);
  const onClick = async () => {
    setBusy(true);
    try {
      const now = await toggleSaved(spot.id);
      toast(now ? `Saved ${spot.name}` : `Removed ${spot.name} from saved`);
    } catch (err) {
      toast(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" className="btn btn--secondary btn--sm" aria-pressed={isSaved} onClick={onClick} disabled={busy}>
      {isSaved ? <BookmarkCheck aria-hidden="true" /> : <Bookmark aria-hidden="true" />}
      {isSaved ? 'Saved' : 'Save'}
      <span className="visually-hidden"> {spot.name}</span>
    </button>
  );
}

export function DirectionsLink({ spot }) {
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
  const features = featureSentence(spot.features);
  return (
    <article className="study-card study-card--spot" aria-label={`Spot: ${spot.name}`}>
      <div className="study-card__media">
        <SpotPhoto photo={spot.photo} category={spot.category} ratio={0.5} credit={false} sizes="320px" />
      </div>
      {spot.photo?.credit && <PhotoCredit photo={spot.photo} className="study-card__credit" />}
      <div className="study-card__body">
        <h3 className="study-card__title">
          <Link to={`/spots/${spot.id}`}>{spot.name}</Link>
        </h3>
        <SpotLine spot={spot} distance={distanceTo(fix, spot, units)} />
        {features && <p className="study-card__features">{features}</p>}
        <OpenLine open={spot.open} />
        <div className="study-card__actions">
          <Link to={`/spots/${spot.id}`} className="btn btn--primary btn--sm">View spot</Link>
          <DirectionsLink spot={spot} />
          <SaveButton spot={spot} />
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
