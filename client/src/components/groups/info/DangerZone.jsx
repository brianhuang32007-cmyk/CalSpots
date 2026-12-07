import { useId, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Modal, { ConfirmDialog } from '../../Modal.jsx';
import { useToast } from '../../Toast.jsx';
import { groupsApi } from '../groupsApi.js';
import { loadMine, removeGroup } from '../groupsStore.js';

const REASONS = ['Spam or scams', 'Harassment or hate', 'Inappropriate content', 'Pretending to be someone', 'Something else'];
const fold = (s) => (s || '').normalize('NFD').replace(/\p{Diacritic}/gu, '').trim().toLowerCase().replace(/\s+/g, ' ');

/** Leave, report and (owner) delete. */
export default function DangerZone({ group: g }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [open, setOpen] = useState(null); // 'leave' | 'report' | 'delete'
  const [busy, setBusy] = useState(false);
  const owner = g.myMember?.role === 'owner';

  const leave = async () => {
    setBusy(true);
    try {
      await groupsApi.leave(g.id);
      removeGroup(g.id);
      toast(`You left ${g.name}`);
      navigate('/groups', { replace: true });
      loadMine({ quiet: true });
    } catch (err) {
      toast(err.message);
      setBusy(false);
      setOpen(null);
    }
  };

  return (
    <section className="gr-info__section gr-danger" aria-label="Leave or report">
      <div className="gr-danger__actions">
        <button type="button" className="btn btn--danger-outline" onClick={() => setOpen('leave')}>Leave group</button>
        <button type="button" className="btn btn--ghost" onClick={() => setOpen('report')}>Report group</button>
        {owner && <button type="button" className="btn btn--ghost gr-danger__delete" onClick={() => setOpen('delete')}>Delete group</button>}
      </div>

      {open === 'leave' && (
        <ConfirmDialog title={`Leave ${g.name}?`} confirmLabel="Leave" danger busy={busy} onConfirm={leave} onCancel={() => setOpen(null)}>
          <p>You’ll stop getting its messages and it disappears from your list.{g.privacy === 'public' ? ' You can join again from Discover.' : ' To come back you’ll need an invite.'}</p>
          {owner && <p>You own this group, so the longest-serving admin becomes the owner (or the longest-serving member if there are no admins). If you’re the last one in, the group is deleted.</p>}
        </ConfirmDialog>
      )}
      {open === 'report' && <ReportModal group={g} onClose={() => setOpen(null)} />}
      {open === 'delete' && <DeleteModal group={g} onClose={() => setOpen(null)} />}
    </section>
  );
}

function ReportModal({ group: g, onClose }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [details, setDetails] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const ids = { reason: useId(), details: useId() };
  const submit = async (e) => {
    e.preventDefault();
    if (!reason) return setError('Pick what’s wrong');
    setBusy(true);
    try {
      await groupsApi.report(g.id, details.trim() ? `${reason}: ${details.trim()}` : reason);
      toast('Thanks. We’ll look at this group.');
      onClose();
    } catch (err) {
      toast(err.message);
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Report this group"
      size="sm"
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn--secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" form="gr-report" className="btn btn--danger" disabled={busy} aria-busy={busy || undefined}>{busy ? 'Sending…' : 'Send report'}</button>
        </>
      )}
    >
      <form id="gr-report" className="gr-form" onSubmit={submit} noValidate>
        <p className="body-14 secondary">Reports go to the CalSpots team. The group’s admins aren’t told who sent it.</p>
        <div className="field">
          <label className="field__label" htmlFor={ids.reason}>What’s wrong?</label>
          <select id={ids.reason} className="select" value={reason} onChange={(e) => { setReason(e.target.value); setError(''); }} aria-invalid={!!error}>
            <option value="">Choose one</option>
            {REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
          {error && <p className="field__hint field__hint--error">{error}</p>}
        </div>
        <div className="field">
          <label className="field__label" htmlFor={ids.details}>Anything else we should know? <span className="secondary">(optional)</span></label>
          <textarea id={ids.details} className="textarea" rows={3} maxLength={1500} value={details} onChange={(e) => setDetails(e.target.value)} />
        </div>
      </form>
    </Modal>
  );
}

function DeleteModal({ group: g, onClose }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const id = useId();
  const matches = fold(typed) === fold(g.name);
  const submit = async (e) => {
    e.preventDefault();
    if (!matches) return;
    setBusy(true);
    try {
      await groupsApi.remove(g.id, typed);
      removeGroup(g.id);
      toast(`Deleted ${g.name}`);
      navigate('/groups', { replace: true });
    } catch (err) {
      toast(err.message);
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Delete this group?"
      size="sm"
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn--secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" form="gr-delete" className="btn btn--danger" disabled={busy || !matches} aria-busy={busy || undefined}>{busy ? 'Deleting…' : 'Delete group'}</button>
        </>
      )}
    >
      <form id="gr-delete" className="gr-form" onSubmit={submit} noValidate>
        <p className="body-14 secondary">This deletes the chat, shared photos and files, sessions, polls and invite links for all {g.memberCount} members. It can’t be undone.</p>
        <div className="field">
          <label className="field__label" htmlFor={id}>Type <strong className="gr-delete__name">{g.name}</strong> to confirm</label>
          <input id={id} className="input" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} data-autofocus />
        </div>
      </form>
    </Modal>
  );
}
