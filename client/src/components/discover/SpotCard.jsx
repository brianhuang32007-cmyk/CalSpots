import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { EyeOff, Star } from 'lucide-react';
import SaveButton from '../saves/SaveButton.jsx';
import { useSaved } from '../../lib/saves.js';
import SpotPhoto from './SpotPhoto.jsx';
import { FEATURE_LABELS, categoryLabel, hoursTags, spotOpenState } from '../../lib/spots.js';
import { formatDistance } from '../../lib/format.js';
import SpotBadge from '../spots/SpotBadge.jsx';
import { isOn } from '../../lib/features.js';

const LONG_PRESS_MS = 500;
// Features worth a tag on a small card, most telling first.
const TAG_ORDER = ['silent', 'talking', 'outlets', 'wifi', 'food', 'desks', 'couches', 'natural_light', 'view', 'cal_id'];

export function RatingLine({ spot, className = '' }) {
  if (!spot.ratingCount) {
    return <span className={`dmeta-quiet ${className}`}>{spot.isNew ? 'Just added' : 'No ratings yet'}</span>;
  }
  return (
    <span className={`rating drating ${className}`}>
      <Star aria-hidden="true" />
      <span aria-hidden="true">{spot.avgRating?.toFixed(1)} · {spot.ratingCount}</span>
      <span className="visually-hidden">Rated {spot.avgRating?.toFixed(1)} out of 5 from {spot.ratingCount} {spot.ratingCount === 1 ? 'rating' : 'ratings'}</span>
    </span>
  );
}

export const placeLine = (spot, units) =>
  [categoryLabel(spot.category, spot.categoryOther), spot.distanceMi != null && isOn('distances') ? formatDistance(spot.distanceMi, units) : null].filter(Boolean).join(' · ');

export const topTags = (features, n = 3) => TAG_ORDER.filter((f) => features?.includes(f)).slice(0, n);

/**
 * One spot in the Discover grid. The whole card opens the spot (a stretched link on the name);
 * Save and Not interested sit above that link, show on hover, on keyboard focus, or after a long
 * press on touch screens.
 */
export default function SpotCard({ card, units, hidden, onHide, onUndoHide, onOpen, trackImpression, eagerPhoto }) {
  const { spot } = card;
  const initialSaved = spot.isSaved ?? spot.saved;
  const { saved } = useSaved('spot', spot.id, initialSaved);
  const rootRef = useRef(null);
  const undoRef = useRef(null);
  const linkRef = useRef(null);
  const [revealed, setRevealed] = useState(false);
  const press = useRef({ timer: 0, x: 0, y: 0, fired: false });
  const wasHidden = useRef(hidden);

  useEffect(() => (hidden ? undefined : trackImpression?.(rootRef.current, spot.id)), [hidden, spot.id, trackImpression]);

  // Keep keyboard focus in a sensible place when the card collapses or comes back.
  useEffect(() => {
    if (hidden && !wasHidden.current) undoRef.current?.focus();
    if (!hidden && wasHidden.current) linkRef.current?.focus();
    wasHidden.current = hidden;
  }, [hidden]);

  // A tap anywhere else puts the revealed buttons away again.
  useEffect(() => {
    if (!revealed) return undefined;
    const away = (e) => { if (!rootRef.current?.contains(e.target)) setRevealed(false); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [revealed]);

  if (hidden) {
    return (
      <div className="dcard-hidden">
        <p className="body-14">Hidden from your feed. You’ll see fewer spots like {spot.name}.</p>
        <button ref={undoRef} type="button" className="btn btn--secondary btn--sm" onClick={() => onUndoHide(spot)}>
          Undo
        </button>
      </div>
    );
  }

  const cancelPress = () => clearTimeout(press.current.timer);
  const pointerHandlers = {
    onPointerDown: (e) => {
      press.current.fired = false;
      if (e.pointerType !== 'touch') return;
      press.current.x = e.clientX;
      press.current.y = e.clientY;
      cancelPress();
      press.current.timer = setTimeout(() => {
        press.current.fired = true;
        setRevealed(true);
      }, LONG_PRESS_MS);
    },
    onPointerMove: (e) => {
      if (Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > 10) cancelPress();
    },
    onPointerUp: cancelPress,
    onPointerCancel: cancelPress,
    onPointerLeave: cancelPress,
    onContextMenu: (e) => { if (press.current.fired) e.preventDefault(); },
    // The tap that ends a long press only reveals the buttons: it doesn't open the spot, and it
    // doesn't press a button that just appeared under the finger.
    onClickCapture: (e) => {
      if (press.current.fired) {
        e.preventDefault();
        e.stopPropagation();
      }
      press.current.fired = false;
    },
  };

  // Hours tags (Closes soon, Open late, Open 24 hours) are computed from the hours; then the spot's features.
  const state = spotOpenState(spot);
  const labelsOn = isOn('spotLabels');
  const timeTags = labelsOn ? hoursTags(state) : [];
  const tags = labelsOn ? topTags(spot.features, Math.max(0, 3 - timeTags.length)) : [];
  const place = placeLine(spot, units);
  const openClass = state.status === 'open' ? 'is-open' : 'is-closed';

  return (
    <div ref={rootRef} className={`dcard ${revealed ? 'is-revealed' : ''} ${saved ? 'is-saved' : ''}`} {...pointerHandlers}>
      {/* Name first in the DOM so Tab reaches a card's link, then its credit and buttons; CSS puts
          the photo on top. */}
      <div className="dcard__body">
        <h3 className="dcard__name">
          <Link ref={linkRef} to={`/spots/${spot.id}`} className="dcard__link" onClick={() => onOpen(spot)} draggable="false">
            {spot.name}
          </Link>
          <SpotBadge isOfficial={spot.isOfficial} className="spot-badge--after" />
        </h3>
        <p className="dcard__meta">
          <RatingLine spot={spot} />
          {place && <span className="dcard__place">{place}</span>}
        </p>
        <p className={`dstatus ${openClass}`}>{state.label}</p>
        {tags.length + timeTags.length > 0 && (
          <ul className="dtags" aria-label="Hours and features">
            {timeTags.map((t) => <li key={t.key} className="dtag">{t.label}</li>)}
            {tags.map((f) => <li key={f} className="dtag">{FEATURE_LABELS[f]}</li>)}
          </ul>
        )}
        {card.reason && isOn('discoverReasons') && <p className="dcard__reason">{card.reason}</p>}
      </div>
      <div className="dcard__media">
        <SpotPhoto photo={spot.photo} category={spot.category} sizes="(min-width: 1024px) 300px, 50vw" eager={eagerPhoto} />
      </div>
      <div className="dcard__actions">
        <SaveButton type="spot" id={spot.id} name={spot.name} initialSaved={initialSaved} size="sm" variant="label" bare className="dbtn dbtn--save" placement="discover-card" />
        {onHide && <button type="button" className="dbtn dbtn--icon" onClick={() => onHide(spot)} aria-label={`Not interested in ${spot.name}`} title="Not interested">
          <EyeOff aria-hidden="true" />
        </button>}
      </div>
    </div>
  );
}
