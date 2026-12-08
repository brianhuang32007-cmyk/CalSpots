import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { ChevronLeft, X } from 'lucide-react';
import { Field, TextInput } from '../../Field.jsx';
import { ConfirmDialog } from '../../Modal.jsx';
import Avatar from '../../Avatar.jsx';
import { useToast } from '../../Toast.jsx';
import SpotPhoto from '../../discover/SpotPhoto.jsx';
import { formatTime } from '../../../lib/format.js';
import StudyModal from './StudyModal.jsx';
import SpotPicker, { OpenLine } from './SpotPicker.jsx';
import { DirectionsLink } from './SpotMessageCard.jsx';
import { normalizeSpot } from './spotData.js';
import { patchFrom, showNewMessage, studyApi } from './studyApi.js';
import { firstName } from './LocationCards.jsx';
import { SpotName } from '../../spots/SpotBadge.jsx';

export const NOTE_MAX = 280;
const MAX_HOURS = 12;

const pad = (n) => String(n).padStart(2, '0');
const dateValue = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const timeValue = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const combine = (date, time) => {
  const [y, m, d] = date.split('-').map(Number);
  const [h, min] = time.split(':').map(Number);
  return new Date(y, m - 1, d, h, min);
};

/** Next half hour from now, then two hours long. */
function defaults() {
  const s = new Date();
  s.setSeconds(0, 0);
  s.setMinutes(s.getMinutes() < 30 ? 30 : 60);
  const e = new Date(s.getTime() + 2 * 3600000);
  return { date: dateValue(s), start: timeValue(s), end: timeValue(e) };
}

/** Small spot row used in the creators: photo, name, kind of place / open status. */
export function ChosenSpot({ spot, onChange, onRemove, changeLabel = 'Change' }) {
  return (
    <div className="study-chosen">
      <span className="study-row__thumb"><SpotPhoto photo={spot.photo} category={spot.category} ratio={1} credit={false} sizes="56px" /></span>
      <span className="study-row__text">
        <span className="study-row__name"><SpotName name={spot.name} isOfficial={spot.isOfficial} showTip={false} /></span>
        <OpenLine open={spot.open} />
      </span>
      {onChange && <button type="button" className="btn btn--ghost btn--sm" onClick={onChange}>{changeLabel}<span className="visually-hidden"> spot</span></button>}
      {onRemove && (
        <button type="button" className="icon-btn study-icon-btn" onClick={onRemove} aria-label={`Remove ${spot.name}`}>
          <X aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

/** Attach menu item "Study session": spot, date, start and end, short note. */
export function SessionCreator({ groupId, group, me, onClose }) {
  const toast = useToast();
  const [step, setStep] = useState('form');
  const [spot, setSpot] = useState(() => (group?.homeSpot?.id ? normalizeSpot(group.homeSpot) : null));
  const [form, setForm] = useState(defaults);
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (patch) => { setForm((f) => ({ ...f, ...patch })); setErrors({}); };

  const times = useMemo(() => {
    if (!form.date || !form.start || !form.end) return null;
    const startsAt = combine(form.date, form.start);
    let endsAt = combine(form.date, form.end);
    const overnight = endsAt <= startsAt;
    if (overnight) endsAt = new Date(endsAt.getTime() + 24 * 3600000);
    return { startsAt, endsAt, overnight };
  }, [form]);

  const submit = async (e) => {
    e.preventDefault();
    const errs = {};
    if (!spot) errs.spot = 'Choose where you’re meeting';
    if (!times) errs.time = 'Set the date, start and end';
    else if (times.startsAt.getTime() < Date.now() - 5 * 60000) errs.time = 'That start time has already passed';
    else if (times.endsAt - times.startsAt > MAX_HOURS * 3600000) errs.time = `Sessions can be up to ${MAX_HOURS} hours long`;
    if (note.length > NOTE_MAX) errs.note = `Keep the note under ${NOTE_MAX} characters`;
    setErrors(errs);
    setFormError('');
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      const res = await studyApi.createSession(groupId, { spotId: spot.id, startsAt: times.startsAt.toISOString(), endsAt: times.endsAt.toISOString(), note: note.trim() });
      onClose();
      showNewMessage(groupId, res?.message);
      toast('Study session posted');
    } catch (err) {
      setBusy(false);
      const f = err.fields || {};
      setErrors({ spot: f.spotId, time: f.startsAt || f.endsAt ? err.message : undefined, note: f.note });
      setFormError(f.startsAt || f.endsAt ? '' : err.message);
    }
  };

  if (step === 'pick') {
    return (
      <StudyModal
        title="Where are you meeting?"
        onClose={onClose}
        className="study-modal--picker"
        footer={<button type="button" className="btn btn--ghost study-back" onClick={() => setStep('form')}><ChevronLeft aria-hidden="true" />Back</button>}
      >
        <SpotPicker groupId={groupId} me={me} selectedId={spot?.id} postLink={false} onPick={(s) => { setSpot(s); setErrors({}); setStep('form'); }} />
      </StudyModal>
    );
  }

  return (
    <StudyModal
      title="Plan a study session"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--secondary" onClick={onClose}>Cancel</button>
          <button type="submit" form={`session-form-${groupId}`} className="btn btn--primary" disabled={busy} aria-busy={busy || undefined}>{busy ? 'Posting…' : 'Post session'}</button>
        </>
      }
    >
      <form id={`session-form-${groupId}`} className="study-form" onSubmit={submit} noValidate>
        <div className="field">
          <span className="field__label" id={`session-spot-${groupId}`}>Spot</span>
          {spot ? (
            <ChosenSpot spot={spot} onChange={() => setStep('pick')} />
          ) : (
            <button type="button" className="btn btn--secondary study-choose" onClick={() => setStep('pick')} aria-describedby={errors.spot ? `session-spot-err-${groupId}` : undefined}>
              Choose a spot
            </button>
          )}
          {errors.spot && <p id={`session-spot-err-${groupId}`} className="field__hint field__hint--error">{errors.spot}</p>}
        </div>

        <div className="study-when">
          <Field label="Date">
            {(p) => <TextInput {...p} type="date" value={form.date} min={dateValue(new Date())} onChange={(e) => set({ date: e.target.value })} required />}
          </Field>
          <Field label="Starts">
            {(p) => <TextInput {...p} type="time" step={300} value={form.start} onChange={(e) => set({ start: e.target.value })} required />}
          </Field>
          <Field label="Ends">
            {(p) => <TextInput {...p} type="time" step={300} value={form.end} onChange={(e) => set({ end: e.target.value })} required />}
          </Field>
        </div>
        {errors.time ? (
          <p className="field__hint field__hint--error" role="alert">{errors.time}</p>
        ) : times?.overnight ? (
          <p className="field__hint">Ends the next day, at {formatTime(times.endsAt, me?.settings?.appearance)}.</p>
        ) : null}

        <Field label="Note (optional)" hint={`${note.length}/${NOTE_MAX}. What you’re working on, where to find you.`} error={errors.note}>
          {(p) => <textarea {...p} className="textarea" rows={3} maxLength={NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Problem set 7. We’ll be at the big table by the windows." />}
        </Field>

        {formError && <p className="form-alert" role="alert">{formError}</p>}
      </form>
    </StudyModal>
  );
}

// ---------------------------------------------------------------- Session card

const RSVPS = [
  { value: 'going', label: 'Going' },
  { value: 'maybe', label: 'Maybe' },
  { value: 'no', label: 'Can’t go' },
];

/** "Today", "Tomorrow", "Thu, Dec 11" */
function dayLabel(d) {
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - start.getTime()) / 86400000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  return new Date(d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

const samePerson = (a, b) => !!a && !!b && ((a.id && b.id && a.id === b.id) || (a.username && a.username === b.username));
export const isAdmin = (group) => ['owner', 'admin'].includes(group?.myMember?.role || group?.role);

function goingSentence(going, count, me) {
  if (!count) return 'No one has said they’re going yet.';
  const names = going.map((p) => (samePerson(p, me) ? 'You' : firstName(p)));
  const rest = count - names.slice(0, 2).length;
  const shown = names.slice(0, 2);
  if (!shown.length) return `${count} going`;
  const verb = count === 1 && shown[0] !== 'You' ? 'is' : 'are';
  if (rest <= 0) return `${shown.join(' and ')} ${verb} going`;
  return `${shown.join(', ')} and ${rest} ${rest === 1 ? 'other' : 'others'} are going`;
}

/** Message card for type 'session'. RSVP is optimistic; the server's answer replaces the guess. */
export function SessionCard({ message, group, me, mine, onUpdate }) {
  const toast = useToast();
  const appearance = me?.settings?.appearance;
  const session = message.session;
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [, tick] = useState(0);
  const seq = useRef(0); // only the newest RSVP's answer is applied, so quick changes can't land out of order
  const ended = session ? session.ended || new Date(session.endsAt).getTime() < Date.now() : false;
  useEffect(() => {
    if (!session || ended) return undefined;
    const ms = new Date(session.endsAt).getTime() - Date.now();
    const t = setTimeout(() => tick((n) => n + 1), Math.min(ms + 500, 2 ** 31 - 1));
    return () => clearTimeout(t);
  }, [session, ended]);

  if (!session) return <div className="study-card study-card--gone"><p className="body-14 secondary">This session was removed.</p></div>;
  const spot = normalizeSpot(session.spot);
  const counts = session.counts || { going: 0, maybe: 0, no: 0 };
  const canCancel = !session.cancelled && !ended && (mine || samePerson(session.createdBy, me) || isAdmin(group));
  const closed = session.cancelled || ended;

  const rsvp = async (status) => {
    if (status === session.myRsvp) status = null; // tapping your answer again takes it back
    const before = session;
    const nextCounts = { ...counts };
    if (status) nextCounts[status] = (counts[status] || 0) + 1;
    if (session.myRsvp) nextCounts[session.myRsvp] = Math.max(0, (counts[session.myRsvp] || 0) - 1);
    const meCard = { id: me?.id, username: me?.username, firstName: me?.firstName, name: me?.displayName || [me?.firstName, me?.lastName].filter(Boolean).join(' '), avatar: me?.avatar };
    const others = (session.going || []).filter((p) => !samePerson(p, me));
    const going = status === 'going' ? [meCard, ...others].slice(0, 8) : others;
    onUpdate?.({ session: { ...session, myRsvp: status, counts: nextCounts, going } });
    const ticket = ++seq.current;
    try {
      const patch = patchFrom(await studyApi.rsvp(session.id, status));
      if (patch && ticket === seq.current) onUpdate?.(patch);
    } catch (err) {
      if (ticket === seq.current) onUpdate?.({ session: before });
      toast(err.message);
    }
  };

  const cancel = async () => {
    setBusy(true);
    try {
      const res = await studyApi.cancelSession(session.id);
      onUpdate?.(patchFrom(res) || { session: { ...session, cancelled: true } });
      setConfirm(false);
      toast('Session cancelled');
    } catch (err) {
      toast(err.message);
    } finally {
      setBusy(false);
    }
  };

  const start = new Date(session.startsAt);
  const when = `${dayLabel(start)} · ${formatTime(start, appearance)} – ${formatTime(session.endsAt, appearance)}`;
  const eyebrow = session.cancelled ? 'Cancelled' : ended ? 'Study session · ended' : 'Study session';

  return (
    <article className={`study-card study-card--session ${closed ? 'is-closed' : ''}`} aria-label={`Study session ${when}${session.cancelled ? ', cancelled' : ''}`}>
      <div className="study-card__body">
        <p className={`study-eyebrow ${session.cancelled ? 'is-cancelled' : ''}`}>{eyebrow}</p>
        <h3 className="study-card__title study-session__when">
          {session.cancelled ? <s>{when}</s> : when}
        </h3>
        {spot && (
          <Link to={`/spots/${spot.id}`} className="study-session__spot">
            <span className="study-row__thumb"><SpotPhoto photo={spot.photo} category={spot.category} ratio={1} credit={false} sizes="56px" /></span>
            <span className="study-row__text">
              <span className="study-row__name"><SpotName name={spot.name} isOfficial={spot.isOfficial} showTip={false} /></span>
              {!closed && <OpenLine open={spot.open} />}
            </span>
          </Link>
        )}
        {session.note && <p className="study-card__note">{session.note}</p>}

        {!session.cancelled && (
          <>
            {!ended && (
              <div className="study-rsvp" role="group" aria-label="Are you going?">
                {RSVPS.map((r) => (
                  <button key={r.value} type="button" className="study-rsvp__btn" aria-pressed={session.myRsvp === r.value} onClick={() => rsvp(r.value)}>
                    <span>{r.label}</span>
                    <span className="study-rsvp__count" aria-label={`${counts[r.value] || 0} people`}>{counts[r.value] || 0}</span>
                  </button>
                ))}
              </div>
            )}
            <div className="study-going">
              {(session.going || []).length > 0 && (
                <span className="study-going__faces" aria-hidden="true">
                  {session.going.slice(0, 5).map((p) => <Avatar key={p.id || p.username} person={p} size={24} />)}
                </span>
              )}
              <p className="label-12 secondary">{ended && !counts.going ? 'No one RSVPed.' : goingSentence(session.going || [], counts.going || 0, me)}{counts.maybe ? ` · ${counts.maybe} maybe` : ''}</p>
            </div>
          </>
        )}

        {!closed && (
          <div className="study-card__actions">
            {spot && <DirectionsLink spot={spot} />}
            {canCancel && <button type="button" className="btn btn--ghost btn--sm" onClick={() => setConfirm(true)}>Cancel session</button>}
          </div>
        )}
      </div>
      {confirm && createPortal(
        <ConfirmDialog title="Cancel this session?" confirmLabel="Cancel session" cancelLabel="Keep it" danger busy={busy} onConfirm={cancel} onCancel={() => setConfirm(false)}>
          <p>Everyone in {group?.name || 'the group'} will see it as cancelled. RSVPs are kept but no reminder goes out.</p>
        </ConfirmDialog>,
        document.body
      )}
    </article>
  );
}
