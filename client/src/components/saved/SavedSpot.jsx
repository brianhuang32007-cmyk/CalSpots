import { useState } from 'react';
import { isOn } from '../../lib/features.js';
import { Link } from 'react-router-dom';
import { MapPinned, NotebookPen, Star } from 'lucide-react';
import SaveButton from '../saves/SaveButton.jsx';
import SpotPhoto from '../discover/SpotPhoto.jsx';
import NoteEdit from './NoteEdit.jsx';
import { categoryLabel, hoursTags, spotOpenState } from '../../lib/spots.js';
import { formatDate, formatDistance } from '../../lib/format.js';
import { SpotName } from '../spots/SpotBadge.jsx';

function Rating({ spot }) {
  if (!spot.ratingCount) return <span className="sav-quiet">{spot.isNew ? 'Just added' : 'No ratings yet'}</span>;
  return (
    <span className="sav-rating">
      <Star aria-hidden="true" />
      <span aria-hidden="true">{spot.avgRating?.toFixed(1)} · {spot.ratingCount}</span>
      <span className="visually-hidden">Rated {spot.avgRating?.toFixed(1)} out of 5 from {spot.ratingCount} {spot.ratingCount === 1 ? 'rating' : 'ratings'}</span>
    </span>
  );
}

const directions = (spot) => `https://www.google.com/maps/dir/?api=1&destination=${spot.lat},${spot.lng}`;

/** Shared text of a saved spot: meta line, open state, note, collections, saved date. */
function Details({ item, note, collectionIds, units, collections, appearance, editing, setEditing }) {
  const { spot } = item;
  const state = spotOpenState(spot);
  const tags = isOn('spotLabels') ? hoursTags(state) : [];
  const place = [categoryLabel(spot.category, spot.categoryOther), spot.building, spot.distanceMi != null && isOn('distances') ? formatDistance(spot.distanceMi, units) : null].filter(Boolean).join(' · ');
  const names = collectionIds.map((id) => collections.get(id)).filter(Boolean);
  return (
    <>
      <p className="sav-meta"><Rating spot={spot} />{place && <span className="sav-place">{place}</span>}</p>
      <p className={`sav-status ${state.status === 'open' ? 'is-open' : ''}`}>
        {state.label}{tags.length > 0 && <span className="sav-status__tags"> · {tags.map((t) => t.label).join(' · ')}</span>}
      </p>
      {editing ? (
        <NoteEdit item={item} note={note} onCancel={() => setEditing(false)} onSaved={() => setEditing(false)} />
      ) : note ? (
        <p className="sav-note"><span className="sav-note__label">Your note</span>{note}</p>
      ) : null}
      <p className="sav-foot">
        {names.length > 0 && <span className="sav-foot__in">In {names.map((c) => c.name).join(', ')}</span>}
        <span>Saved {formatDate(item.savedAt, appearance)}</span>
      </p>
    </>
  );
}

function Actions({ item, note, editing, setEditing }) {
  const { spot } = item;
  return (
    <div className="sav-acts">
      <SaveButton type="spot" id={spot.id} name={spot.name} initialSaved size="md" variant="label" className="sav-save" />
      <button type="button" className="sav-act" onClick={() => setEditing(!editing)} aria-expanded={editing}>
        <NotebookPen aria-hidden="true" /><span>{note ? 'Edit note' : 'Add note'}</span>
        <span className="visually-hidden"> for {spot.name}</span>
      </button>
      {spot.lat != null && isOn('directions') && (
        <a className="sav-act" href={directions(spot)} target="_blank" rel="noopener noreferrer">
          <MapPinned aria-hidden="true" /><span>Directions</span>
          <span className="visually-hidden"> to {spot.name} (opens Google Maps)</span>
        </a>
      )}
    </div>
  );
}

/** One saved spot, grid view (photo on top) or list view (compact row with a small photo). */
export default function SavedSpot({ item, note, collectionIds, view, units, collections, appearance }) {
  const [editing, setEditing] = useState(false);
  const { spot } = item;
  const details = <Details item={item} note={note} collectionIds={collectionIds} units={units} collections={collections} appearance={appearance} editing={editing} setEditing={setEditing} />;
  return (
    <article className={`sav-spot sav-spot--${view}`}>
      <div className="sav-spot__media">
        <SpotPhoto photo={spot.photo} category={spot.category} ratio={view === 'list' ? 0.75 : 0.62} sizes={view === 'list' ? '120px' : '(min-width: 1024px) 340px, 50vw'} credit={view !== 'list'} />
      </div>
      <div className="sav-spot__body">
        <h3 className="sav-spot__name"><SpotName isOfficial={spot.isOfficial} wrap><Link to={`/spots/${spot.id}`}>{spot.name}</Link></SpotName></h3>
        {details}
        <Actions item={item} note={note} editing={editing} setEditing={setEditing} />
      </div>
    </article>
  );
}

