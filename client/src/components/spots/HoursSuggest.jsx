import { useState } from 'react';
import Modal from '../Modal.jsx';
import HoursEditor from './HoursEditor.jsx';
import { api } from '../../lib/api.js';
import { DAYS, emptyHours, hasHours, validateHours } from '../../lib/spots.js';

/** The spot's hours as editor rows (days it doesn't list start on Not sure). */
function startingHours(hours) {
  const base = emptyHours();
  if (!hours) return base;
  for (const d of DAYS) if (hours[d]?.mode) base[d] = { mode: hours[d].mode, ranges: (hours[d].ranges || []).map((r) => ({ ...r })) };
  return base;
}

/**
 * "Add hours" / "Update hours" on Spot details: the full hours editor, sent as a community update
 * (POST /api/spots/:id/edits, field 'hours'). It applies right away and the poster is told.
 */
export default function HoursSuggest({ spot, onClose, onSaved }) {
  const [hours, setHours] = useState(() => startingHours(spot.hours));
  const [notes, setNotes] = useState(spot.accessNotes || '');
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    const checked = validateHours(hours);
    if (!checked.ok) { setErrors({ hours: checked.error, hoursDay: checked.day }); return; }
    if (!hasHours(checked.value)) { setErrors({ hours: 'Fill in at least one day, or close this.' }); return; }
    setBusy(true);
    setErrors({});
    setFormError('');
    try {
      const d = await api(`/spots/${spot.id}/edits`, { method: 'POST', body: { field: 'hours', value: { hours: checked.value, accessNotes: notes.trim() } } });
      onSaved(d.spot);
    } catch (err) {
      setErrors(err.fields?.hours ? { hours: err.fields.hours } : err.fields || {});
      setFormError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={hasHours(spot.hours) ? 'Update hours' : 'Add hours'}
      onClose={onClose}
      size="wide"
      footer={
        <>
          <button type="button" className="btn btn--secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" form="hours-suggest" className="btn btn--primary" disabled={busy} aria-busy={busy || undefined}>{busy ? 'Saving…' : 'Save hours'}</button>
        </>
      }
    >
      <form id="hours-suggest" className="sf-modal-form" onSubmit={submit} noValidate>
        <p className="body-14 secondary">What you know is enough. Leave a day on Not sure if you don’t know it. Your update shows right away, with your name on it.</p>
        <HoursEditor hours={hours} onChange={(h) => { setHours(h); setErrors({}); }} notes={notes} onNotesChange={setNotes} errors={errors} />
        {formError && !errors.hours && <p className="form-alert" role="alert">{formError}</p>}
      </form>
    </Modal>
  );
}
