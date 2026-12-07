import { useId, useState } from 'react';
import Modal from '../Modal.jsx';
import { useToast } from '../Toast.jsx';
import { LIMITS, REPORT_REASONS, report } from './postsApi.js';

const WHAT = { thread: 'post', post: 'post', comment: 'comment', spot: 'spot', message: 'message', group: 'group', table: 'Table', user: 'person' };

/** Report a thread, comment or spot: a reason, an optional note, then a thank-you toast. */
export default function ReportDialog({ targetType, targetId, onClose, onReported }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const name = useId();
  const noteId = useId();
  const what = WHAT[targetType] || 'post';

  const submit = async (e) => {
    e?.preventDefault();
    if (!reason) { setError('Choose a reason.'); return; }
    if (reason === 'other' && !note.trim()) { setError('Tell us what’s wrong in a few words.'); return; }
    setBusy(true);
    setError('');
    try {
      const r = await report({ targetType, targetId, reason, note: note.trim() });
      toast(r?.already ? `You already reported this ${what}.` : 'Thanks. A moderator will take a look.');
      onReported?.();
      onClose();
    } catch (err) {
      setBusy(false);
      if (err.status === 409) { toast(`You already reported this ${what}.`); onClose(); return; }
      setError(err.message);
    }
  };

  return (
    <Modal
      title={`Report this ${what}`}
      onClose={onClose}
      size="sm"
      footer={
        <>
          <button type="button" className="btn btn--secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" form={`${name}-form`} className="btn btn--danger" disabled={busy} aria-busy={busy || undefined}>
            {busy ? 'Sending…' : 'Send report'}
          </button>
        </>
      }
    >
      <form id={`${name}-form`} className="stack-4" onSubmit={submit} noValidate>
        <p className="body-14 secondary">Reports are private. The person who posted it isn’t told who reported it.</p>
        <fieldset className="report__reasons">
          <legend className="field__label">What’s wrong with it?</legend>
          {REPORT_REASONS.map((r) => (
            <label key={r.value} className="report__reason">
              <input type="radio" name={name} value={r.value} checked={reason === r.value} onChange={() => { setReason(r.value); setError(''); }} />
              <span>{r.label}</span>
            </label>
          ))}
        </fieldset>
        <div className="field">
          <label className="field__label" htmlFor={noteId}>Anything else? {reason !== 'other' && <span className="secondary">(optional)</span>}</label>
          <textarea id={noteId} className="textarea" rows={3} maxLength={LIMITS.reportNote} value={note} onChange={(e) => setNote(e.target.value)} />
          <p className="field__hint tabular">{note.length} / {LIMITS.reportNote}</p>
        </div>
        {error && <p className="field__hint field__hint--error" role="alert">{error}</p>}
      </form>
    </Modal>
  );
}
