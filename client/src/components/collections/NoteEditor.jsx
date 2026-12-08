import { useEffect, useId, useRef, useState } from 'react';

export const NOTE_MAX = 200;

/**
 * Editor for the private note on a saved spot (up to 200 characters, with a live counter).
 * onSave(text) may return a promise; errors it throws show under the field.
 */
export default function NoteEditor({ value = '', onSave, onCancel, label = 'Your note', autoFocus = true }) {
  const [text, setText] = useState(value);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const id = useId();
  const ref = useRef(null);
  useEffect(() => {
    if (!autoFocus) return;
    const el = ref.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
  }, [autoFocus]);

  const left = NOTE_MAX - text.length;
  const submit = async (e) => {
    e?.preventDefault();
    if (busy || left < 0) return;
    setBusy(true);
    setError('');
    try {
      await onSave(text.trim());
    } catch (err) {
      setError(err.fields?.note || err.message);
      setBusy(false);
    }
  };
  return (
    <form className="note-editor" onSubmit={submit}>
      <label className="field__label" htmlFor={id}>{label}</label>
      <textarea
        id={id}
        ref={ref}
        className="textarea note-editor__input"
        value={text}
        rows={3}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onCancel?.(); } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit(e); }}
        aria-invalid={left < 0 || !!error ? 'true' : undefined}
        aria-describedby={`${id}-count`}
        placeholder="Quiet after 3, ask for the back room"
      />
      <div className="note-editor__foot">
        <span id={`${id}-count`} className={`label-12 tabular note-editor__count ${left < 0 ? 'is-over' : ''}`} aria-live="polite">
          {left < 0 ? `${-left} over` : `${left} left`}
        </span>
        {error && <span className="field__hint field__hint--error" role="alert">{error}</span>}
        <span className="note-editor__actions">
          <button type="button" className="btn btn--secondary btn--sm" onClick={onCancel} disabled={busy}>Cancel</button>
          <button type="submit" className="btn btn--primary btn--sm" disabled={busy || left < 0} aria-busy={busy || undefined}>Save note</button>
        </span>
      </div>
    </form>
  );
}
