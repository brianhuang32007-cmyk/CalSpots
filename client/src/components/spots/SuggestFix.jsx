import { useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import Modal from '../Modal.jsx';
import Menu from '../friends/Menu.jsx';
import LocationPicker from '../LocationPicker.jsx';
import PhotoUploader, { photosBusy, photosFailed, uploadedPhotos } from '../posts/PhotoUploader.jsx';
import { api } from '../../lib/api.js';
import { FEATURES, toggleFeature } from '../../lib/spots.js';
import { inArea } from './spotDraft.js';
import '../../styles/posts.css';
import '../../styles/spot-form.css';

const NOTE_MAX = 200;
const PHOTOS_PER_EDIT = 4;

/** POST /api/spots/:id/edits. → { edit: { id, field, status }, spot } */
export const sendFix = (spotId, field, value) => api(`/spots/${spotId}/edits`, { method: 'POST', body: { field, value } });

function FixModal({ title, formId, busy, submitLabel, onClose, children, size = 'md', disabled = false }) {
  return (
    <Modal
      title={title}
      onClose={onClose}
      size={size}
      footer={
        <>
          <button type="button" className="btn btn--secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" form={formId} className="btn btn--primary" disabled={busy || disabled} aria-busy={busy || undefined}>{busy ? 'Sending…' : submitLabel}</button>
        </>
      }
    >
      {children}
    </Modal>
  );
}

function NoteField({ id, value, onChange, label = 'Anything to add?', placeholder }) {
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>{label} <span className="secondary">(optional)</span></label>
      <textarea id={id} className="textarea" rows={2} maxLength={NOTE_MAX} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} aria-describedby={`${id}-hint`} />
      <p id={`${id}-hint`} className="field__hint tabular">{value.length}/{NOTE_MAX}</p>
    </div>
  );
}

/** "Suggest a location fix": drag the pin to where the spot really is. A moderator reviews it. */
export function LocationFixDialog({ spot, onClose, onSent }) {
  const [pos, setPos] = useState({ lat: spot.lat, lng: spot.lng });
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const moved = Math.abs(pos.lat - spot.lat) > 1e-6 || Math.abs(pos.lng - spot.lng) > 1e-6;
  const submit = async (e) => {
    e.preventDefault();
    if (!moved) { setError('Drag the pin, or tap the map, where the spot really is.'); return; }
    if (!inArea(pos)) { setError('That pin is outside Berkeley. Move it to where the spot is.'); return; }
    setBusy(true);
    setError('');
    try {
      const d = await sendFix(spot.id, 'location', { lat: pos.lat, lng: pos.lng, note: note.trim() });
      onSent(d, 'Thanks. A moderator will check the new location.');
    } catch (err) {
      setError(err.fields?.location || err.message);
      setBusy(false);
    }
  };
  return (
    <FixModal title="Suggest a location fix" formId="fix-location" busy={busy} submitLabel="Send suggestion" onClose={onClose}>
      <form id="fix-location" className="sf-modal-form" onSubmit={submit} noValidate>
        <p className="body-14 secondary">Drag the pin, or tap the map, where {spot.name} really is. A moderator moves it after checking.</p>
        <div className={`location-picker sf-fix-map ${error && !moved ? 'is-invalid' : ''}`}>
          <LocationPicker pos={pos} follow={false} category={spot.category} onMove={(p) => { setPos(p); setError(''); }} label={`${spot.name} pin. Drag to move.`} />
        </div>
        <p className="label-12 secondary" role="status">{moved ? 'Pin moved. Send it when it’s right.' : 'The pin is where the spot is listed now.'}</p>
        <NoteField id="fix-location-note" value={note} onChange={setNote} placeholder="It’s on the other side of the building, by the north entrance." />
        {error && <p className="form-alert" role="alert">{error}</p>}
      </form>
    </FixModal>
  );
}

/** "Fix features": the chips with the conflict rule. Applies right away. */
export function FeaturesFixDialog({ spot, onClose, onSent }) {
  const [features, setFeatures] = useState(spot.features || []);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const same = [...features].sort().join() === [...(spot.features || [])].sort().join();
  const submit = async (e) => {
    e.preventDefault();
    if (same) { setError('Change at least one feature, or close this.'); return; }
    setBusy(true);
    setError('');
    try {
      const d = await sendFix(spot.id, 'features', features);
      onSent(d, 'Thanks. The features are updated.');
    } catch (err) {
      setError(err.fields?.features || err.message);
      setBusy(false);
    }
  };
  return (
    <FixModal title="Fix features" formId="fix-features" busy={busy} submitLabel="Save features" onClose={onClose}>
      <form id="fix-features" className="sf-modal-form" onSubmit={submit} noValidate>
        <p className="body-14 secondary">Turn on what {spot.name} has, and off what it doesn’t. Your change shows right away, with your name on it.</p>
        <div className="pill-group" role="group" aria-label="Features">
          {FEATURES.map((f) => (
            <button key={f.key} type="button" className="pill" aria-pressed={features.includes(f.key)} onClick={() => { setFeatures((list) => toggleFeature(list, f.key)); setError(''); }}>
              <Check className="pill__check" aria-hidden="true" />
              {f.label}
            </button>
          ))}
        </div>
        <p className="field__hint">Silent and Talking allowed can’t both be on.</p>
        {error && <p className="form-alert" role="alert">{error}</p>}
      </form>
    </FixModal>
  );
}

/** "Add photos": up to 4 at a time, added after the spot's own photos. */
export function PhotosAddDialog({ spot, onClose, onSent }) {
  const [items, setItems] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (photosBusy(items)) { setError('Wait for the photos to finish uploading.'); return; }
    if (photosFailed(items)) { setError('A photo didn’t upload. Retry it or remove it.'); return; }
    const photos = uploadedPhotos(items);
    if (!photos.length) { setError('Add at least one photo.'); return; }
    setBusy(true);
    setError('');
    try {
      const d = await sendFix(spot.id, 'photos', photos.map((p) => p.url));
      onSent(d, photos.length === 1 ? 'Thanks. Your photo is added.' : 'Thanks. Your photos are added.');
    } catch (err) {
      setError(err.fields?.photos || err.message);
      setBusy(false);
    }
  };
  return (
    <FixModal title="Add photos" formId="fix-photos" busy={busy} submitLabel="Add photos" onClose={onClose}>
      <form id="fix-photos" className="sf-modal-form" onSubmit={submit} noValidate>
        <p className="body-14 secondary">Show the seating, the outlets and the view. Avoid photos with people’s faces.</p>
        <PhotoUploader kind="spot" max={PHOTOS_PER_EDIT} items={items} setItems={(fn) => { setItems(fn); setError(''); }} label="New photos" describedBy="fix-photos-hint" />
        <p id="fix-photos-hint" className="field__hint">Up to {PHOTOS_PER_EDIT} at a time. They go after the spot’s current photos.</p>
        {error && <p className="form-alert" role="alert">{error}</p>}
      </form>
    </FixModal>
  );
}

/** "Report it closed": permanently closed or no longer open to students. A moderator reviews it. */
export function ClosedDialog({ spot, onClose, onSent }) {
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const d = await sendFix(spot.id, 'closed', note.trim() ? { note: note.trim() } : true);
      onSent(d, 'Thanks. A moderator will check it.');
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <FixModal title="Report it closed" formId="fix-closed" busy={busy} submitLabel="Send report" onClose={onClose} size="sm">
      <form id="fix-closed" className="sf-modal-form" onSubmit={submit} noValidate>
        <p className="body-14 secondary">Use this when {spot.name} has closed for good or students can’t use it anymore. For different hours, update the hours instead.</p>
        <NoteField id="fix-closed-note" value={note} onChange={setNote} label="What happened?" placeholder="The lounge became offices this fall." />
        {error && <p className="form-alert" role="alert">{error}</p>}
      </form>
    </FixModal>
  );
}

/** The "Suggest a fix" button and its menu on Spot details. onPick('hours' | 'photos' | 'features' | 'closed' | 'location'). */
export function SuggestFixMenu({ onPick, hasHours }) {
  return (
    <Menu
      label="Suggest a fix"
      trigger={(p) => (
        <button {...p} type="button" className="btn btn--secondary">
          Suggest a fix
          <ChevronDown aria-hidden="true" />
        </button>
      )}
      items={[
        { label: hasHours ? 'Update hours' : 'Add hours', onSelect: () => onPick('hours') },
        { label: 'Add photos', onSelect: () => onPick('photos') },
        { label: 'Fix features', onSelect: () => onPick('features') },
        { label: 'Move the pin', onSelect: () => onPick('location') },
        { label: 'Report it closed', onSelect: () => onPick('closed') },
      ]}
    />
  );
}
