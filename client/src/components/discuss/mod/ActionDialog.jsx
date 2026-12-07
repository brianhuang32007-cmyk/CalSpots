import { useId, useState } from 'react';
import Modal from '../../Modal.jsx';

export const BAN_LENGTHS = [
  { value: 1, label: '1 day' },
  { value: 3, label: '3 days' },
  { value: 7, label: '1 week' },
  { value: 30, label: '30 days' },
  { value: 365, label: '1 year' },
  { value: 0, label: 'Forever' },
];

/**
 * Confirm a moderator action with an optional reason (sent to the author on removals) and, for bans, how long.
 * onConfirm({ reason, banDays }) may throw; the dialog stays open and shows the error.
 */
export default function ActionDialog({ title, body, confirmLabel, danger = false, reasonLabel = 'Reason', reasonHint, ban = false, onConfirm, onClose }) {
  const [reason, setReason] = useState('');
  const [days, setDays] = useState(7);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const id = useId();

  const submit = async (e) => {
    e?.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onConfirm({ reason: reason.trim(), banDays: ban ? (days || null) : undefined });
      onClose();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={title}
      size="sm"
      onClose={busy ? undefined : onClose}
      footer={
        <>
          <button type="button" className="btn btn--secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" form={`${id}-f`} className={`btn ${danger ? 'btn--danger' : 'btn--primary'}`} disabled={busy} aria-busy={busy || undefined}>{busy ? 'Working…' : confirmLabel}</button>
        </>
      }
    >
      <form id={`${id}-f`} className="stack-4" onSubmit={submit} noValidate>
        {body && <div className="body-14 secondary">{body}</div>}
        {ban && (
          <fieldset className="mod-ban-length">
            <legend className="field__label">How long</legend>
            <div className="pill-group">
              {BAN_LENGTHS.map((b) => (
                <label key={b.value} className="pill-choice">
                  <input type="radio" name={`${id}-days`} value={b.value} checked={days === b.value} onChange={() => setDays(b.value)} />
                  <span className="pill">{b.label}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <div className="field">
          <label className="field__label" htmlFor={`${id}-r`}>{reasonLabel} <span className="secondary">(optional)</span></label>
          <textarea id={`${id}-r`} className="textarea" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} data-autofocus />
          {reasonHint && <p className="field__hint">{reasonHint}</p>}
        </div>
        {error && <p className="field__hint field__hint--error" role="alert">{error}</p>}
      </form>
    </Modal>
  );
}
