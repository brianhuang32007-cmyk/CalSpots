import { useId, useRef, useState } from 'react';
import { patchSave } from '../../lib/saves.js';

const MAX = 200;

/** Inline note editor for a saved spot (owner only, up to 200 characters). */
export default function NoteEdit({ item, note, onSaved, onCancel }) {
  const [text, setText] = useState(note || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const id = useId();
  const ref = useRef(null);
  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    const ok = await patchSave('spot', item.id, { note: text.trim() });
    if (ok) onSaved(text.trim());
    else { setError('That didn’t save. Try again.'); setBusy(false); }
  };
  return (
    <form className="sav-note-edit" onSubmit={submit} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onCancel(); } }}>
      <label className="field__label" htmlFor={id}>Your note</label>
      <textarea id={id} ref={ref} className="textarea sav-note-edit__input" value={text} maxLength={MAX} rows={3} autoFocus
        onChange={(e) => setText(e.target.value)} aria-invalid={!!error} aria-describedby={`${id}-hint`} />
      <p className={`field__hint ${error ? 'field__hint--error' : ''}`} id={`${id}-hint`}>{error || `Only you see this. ${text.length} of ${MAX}`}</p>
      <div className="sav-note-edit__actions">
        <button type="submit" className="btn btn--primary btn--sm" disabled={busy}>{busy ? 'Saving' : 'Save note'}</button>
        <button type="button" className="btn btn--secondary btn--sm" onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}
