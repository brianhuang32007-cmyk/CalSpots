import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { Check, ChevronLeft, MapPin, Plus, X } from 'lucide-react';
import { Field, TextInput } from '../../Field.jsx';
import { ConfirmDialog } from '../../Modal.jsx';
import { Segmented } from '../../settings/ui.jsx';
import { useToast } from '../../Toast.jsx';
import { formatTime } from '../../../lib/format.js';
import StudyModal from './StudyModal.jsx';
import SpotPicker from './SpotPicker.jsx';
import { ChosenSpot, isAdmin } from './Sessions.jsx';
import { patchFrom, showNewMessage, studyApi } from './studyApi.js';

const QUESTION_MAX = 200;
const OPTION_MAX = 80;
const MIN_OPTIONS = 2;
const MAX_OPTIONS = 6;

let nextKey = 1;
const blank = () => ({ key: nextKey++, text: '', spot: null });

const pad = (n) => String(n).padStart(2, '0');
const localInput = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
/** Tonight at 11 PM, or two hours from now if that's already close. */
function defaultClose() {
  const d = new Date();
  const tonight = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 0);
  return localInput(tonight - d > 2 * 3600000 ? tonight : new Date(d.getTime() + 2 * 3600000 - (d.getMinutes() % 5) * 60000));
}

/** Attach menu item "Poll": question, 2–6 options (text or a spot), one or several answers, optional end time. */
export function PollCreator({ groupId, me, onClose }) {
  const toast = useToast();
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(() => [blank(), blank()]);
  const [multiple, setMultiple] = useState('one');
  const [closes, setCloses] = useState('never');
  const [closesAt, setClosesAt] = useState(defaultClose);
  const [picking, setPicking] = useState(null); // option key being given a spot
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const focusKey = useRef(null);

  useEffect(() => {
    if (focusKey.current == null) return;
    document.getElementById(`poll-opt-${groupId}-${focusKey.current}`)?.focus();
    focusKey.current = null;
  }, [options, groupId]);

  const update = (key, patch) => { setOptions((os) => os.map((o) => (o.key === key ? { ...o, ...patch } : o))); setErrors({}); };
  const add = () => { const o = blank(); focusKey.current = o.key; setOptions((os) => [...os, o]); };
  const remove = (key) => setOptions((os) => os.filter((o) => o.key !== key));

  const submit = async (e) => {
    e.preventDefault();
    const errs = {};
    const filled = options.map((o) => ({ ...o, text: o.spot ? o.spot.name : o.text.trim() })).filter((o) => o.text);
    if (!question.trim()) errs.question = 'Ask a question';
    if (filled.length < MIN_OPTIONS) errs.options = 'Add at least two options';
    else if (new Set(filled.map((o) => o.text.toLowerCase())).size !== filled.length) errs.options = 'Two options are the same';
    let closeDate = null;
    if (closes === 'at') {
      closeDate = closesAt ? new Date(closesAt) : null;
      if (!closeDate || Number.isNaN(closeDate.getTime())) errs.closesAt = 'Pick when the poll closes';
      else if (closeDate.getTime() < Date.now() + 60000) errs.closesAt = 'Pick a time in the future';
    }
    setErrors(errs);
    setFormError('');
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      const res = await studyApi.createPoll(groupId, {
        question: question.trim(),
        options: filled.map((o) => ({ text: o.text.slice(0, OPTION_MAX), spotId: o.spot?.id || null })),
        multiple: multiple === 'many',
        closesAt: closeDate ? closeDate.toISOString() : null,
      });
      onClose();
      showNewMessage(groupId, res?.message);
      toast('Poll posted');
    } catch (err) {
      setBusy(false);
      setFormError(err.message);
    }
  };

  if (picking != null) {
    const current = options.find((o) => o.key === picking)?.spot;
    return (
      <StudyModal
        title="Choose a spot for this option"
        onClose={onClose}
        className="study-modal--picker"
        footer={<button type="button" className="btn btn--ghost study-back" onClick={() => setPicking(null)}><ChevronLeft aria-hidden="true" />Back</button>}
      >
        <SpotPicker groupId={groupId} me={me} selectedId={current?.id} postLink={false} onPick={(s) => { update(picking, { spot: s, text: '' }); setPicking(null); }} />
      </StudyModal>
    );
  }

  return (
    <StudyModal
      title="Create a poll"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--secondary" onClick={onClose}>Cancel</button>
          <button type="submit" form={`poll-form-${groupId}`} className="btn btn--primary" disabled={busy} aria-busy={busy || undefined}>{busy ? 'Posting…' : 'Post poll'}</button>
        </>
      }
    >
      <form id={`poll-form-${groupId}`} className="study-form" onSubmit={submit} noValidate>
        <Field label="Question" error={errors.question} hint={question.length > QUESTION_MAX - 40 ? `${question.length}/${QUESTION_MAX}` : undefined}>
          {(p) => <TextInput {...p} value={question} maxLength={QUESTION_MAX} autoComplete="off" placeholder="Where tonight?" onChange={(e) => { setQuestion(e.target.value); setErrors({}); }} data-autofocus />}
        </Field>

        <fieldset className="study-options" aria-describedby={errors.options ? `poll-opt-err-${groupId}` : undefined}>
          <legend className="field__label">Options</legend>
          {options.map((o, i) => (
            <div className="study-option-edit" key={o.key}>
              {o.spot ? (
                <ChosenSpot spot={o.spot} onChange={() => setPicking(o.key)} onRemove={options.length > MIN_OPTIONS ? () => remove(o.key) : () => update(o.key, { spot: null })} />
              ) : (
                <>
                  <label className="visually-hidden" htmlFor={`poll-opt-${groupId}-${o.key}`}>Option {i + 1}</label>
                  <input id={`poll-opt-${groupId}-${o.key}`} className="input" value={o.text} maxLength={OPTION_MAX} autoComplete="off" placeholder={`Option ${i + 1}`} onChange={(e) => update(o.key, { text: e.target.value })} />
                  <button type="button" className="icon-btn study-icon-btn" onClick={() => setPicking(o.key)} aria-label={`Use a spot for option ${i + 1}`} title="Use a spot">
                    <MapPin aria-hidden="true" />
                  </button>
                  {options.length > MIN_OPTIONS && (
                    <button type="button" className="icon-btn study-icon-btn" onClick={() => remove(o.key)} aria-label={`Remove option ${i + 1}`}>
                      <X aria-hidden="true" />
                    </button>
                  )}
                </>
              )}
            </div>
          ))}
          {errors.options && <p id={`poll-opt-err-${groupId}`} className="field__hint field__hint--error">{errors.options}</p>}
          {options.length < MAX_OPTIONS ? (
            <button type="button" className="btn btn--ghost study-add" onClick={add}><Plus aria-hidden="true" />Add option</button>
          ) : (
            <p className="field__hint">Six options is the most a poll can have.</p>
          )}
        </fieldset>

        <div className="stack-2">
          <span className="field__label" id={`poll-multi-${groupId}`}>Answers</span>
          <Segmented name={`poll-multi-${groupId}`} labelledBy={`poll-multi-${groupId}`} value={multiple} onChange={setMultiple} options={[{ value: 'one', label: 'One per person' }, { value: 'many', label: 'Several allowed' }]} />
        </div>

        <div className="stack-2">
          <span className="field__label" id={`poll-close-${groupId}`}>Closes</span>
          <Segmented name={`poll-close-${groupId}`} labelledBy={`poll-close-${groupId}`} value={closes} onChange={(v) => { setCloses(v); setErrors({}); }} options={[{ value: 'never', label: 'When I close it' }, { value: 'at', label: 'At a set time' }]} />
          {closes === 'at' && (
            <Field label="Closing time" error={errors.closesAt}>
              {(p) => <TextInput {...p} type="datetime-local" value={closesAt} min={localInput(new Date())} onChange={(e) => { setClosesAt(e.target.value); setErrors({}); }} />}
            </Field>
          )}
        </div>

        {formError && <p className="form-alert" role="alert">{formError}</p>}
      </form>
    </StudyModal>
  );
}

// ---------------------------------------------------------------- Poll card

/** A poll counts as closed once closedAt is set or closesAt has passed (same rule as the server). */
function useClosed(poll) {
  const closesAt = poll?.closesAt ? new Date(poll.closesAt).getTime() : 0;
  const [, tick] = useState(0);
  useEffect(() => {
    if (!closesAt || closesAt <= Date.now() || poll?.closed) return undefined;
    const t = setTimeout(() => tick((n) => n + 1), Math.min(closesAt - Date.now() + 250, 2 ** 31 - 1));
    return () => clearTimeout(t);
  }, [closesAt, poll?.closed]);
  return !!poll?.closed || (!!closesAt && closesAt <= Date.now());
}

/** The poll after my vote changes from `mineBefore` to `mineAfter` (sets of option ids). */
function applyVote(poll, after) {
  const before = new Set(poll.options.filter((o) => o.mine).map((o) => o.id));
  const options = poll.options.map((o) => {
    const had = before.has(o.id);
    const has = after.has(o.id);
    return { ...o, mine: has, votes: Math.max(0, (o.votes || 0) + (has ? 1 : 0) - (had ? 1 : 0)) };
  });
  const totalVoters = Math.max(0, (poll.totalVoters || 0) + (after.size && !before.size ? 1 : 0) - (!after.size && before.size ? 1 : 0));
  return { ...poll, options, totalVoters };
}

/** Message card for type 'poll': live results, your vote marked, tap to vote or change it. */
export function PollCard({ message, group, me, mine, onUpdate }) {
  const toast = useToast();
  const poll = message.poll;
  const closed = useClosed(poll);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0); // only the newest vote's answer is applied
  if (!poll) return <div className="study-card study-card--gone"><p className="body-14 secondary">This poll was removed.</p></div>;

  const appearance = me?.settings?.appearance;
  const total = poll.totalVoters || 0;
  const leader = Math.max(0, ...poll.options.map((o) => o.votes || 0));
  const canClose = !closed && (mine || (poll.createdBy && poll.createdBy === me?.id) || isAdmin(group));

  const vote = async (optionId) => {
    if (closed) return;
    const current = new Set(poll.options.filter((o) => o.mine).map((o) => o.id));
    let next;
    if (poll.multiple) {
      next = new Set(current);
      if (next.has(optionId)) next.delete(optionId); else next.add(optionId);
    } else {
      next = current.has(optionId) ? new Set() : new Set([optionId]); // tapping your answer again takes the vote back
    }
    const before = poll;
    onUpdate?.({ poll: applyVote(poll, next) });
    const ticket = ++seq.current;
    try {
      const patch = patchFrom(await studyApi.vote(poll.id, [...next]));
      if (patch && ticket === seq.current) onUpdate?.(patch);
    } catch (err) {
      if (ticket === seq.current) onUpdate?.({ poll: before });
      toast(err.message);
    }
  };

  const close = async () => {
    setBusy(true);
    try {
      const res = await studyApi.closePoll(poll.id);
      onUpdate?.(patchFrom(res) || { poll: { ...poll, closed: true } });
      setConfirm(false);
    } catch (err) {
      toast(err.message);
    } finally {
      setBusy(false);
    }
  };

  const how = poll.multiple ? 'Choose any' : 'Choose one';
  const footer = closed
    ? `Final results · ${total} ${total === 1 ? 'person' : 'people'} voted`
    : [`${total} ${total === 1 ? 'person' : 'people'} voted`, how, poll.closesAt ? `closes ${formatTime(poll.closesAt, appearance)}` : null].filter(Boolean).join(' · ');

  return (
    <article className={`study-card study-card--poll ${closed ? 'is-closed' : ''}`} aria-label={`Poll: ${poll.question}`}>
      <div className="study-card__body">
        <p className="study-eyebrow">{closed ? 'Poll · closed' : 'Poll'}</p>
        <h3 className="study-card__title study-poll__q">{poll.question}</h3>
        <ul className="study-poll__options" role="list">
          {poll.options.map((o) => {
            const pct = total ? Math.round(((o.votes || 0) / total) * 100) : 0;
            const label = (
              <>
                <span className="study-poll__fill" style={{ width: `${pct}%` }} aria-hidden="true" />
                <span className={`study-poll__mark ${poll.multiple ? 'is-box' : ''}`} aria-hidden="true">{o.mine && <Check />}</span>
                <span className="study-poll__text">{o.spot ? o.spot.name || o.text : o.text}</span>
                <span className="study-poll__count">
                  <span aria-hidden="true">{pct}%</span>
                  <span className="visually-hidden">{o.votes || 0} {o.votes === 1 ? 'vote' : 'votes'}, {pct} percent</span>
                </span>
              </>
            );
            return (
              <li key={o.id} className={`study-poll__option ${o.mine ? 'is-mine' : ''} ${closed && leader > 0 && o.votes === leader ? 'is-leader' : ''}`}>
                {closed ? (
                  <div className="study-poll__btn">{label}</div>
                ) : (
                  <button type="button" className="study-poll__btn" aria-pressed={!!o.mine} onClick={() => vote(o.id)}>{label}</button>
                )}
                {o.spot?.id && <Link className="study-poll__spot" to={`/spots/${o.spot.id}`}>View spot<span className="visually-hidden">: {o.spot.name || o.text}</span></Link>}
              </li>
            );
          })}
        </ul>
        <div className="study-poll__foot">
          <p className="label-12 secondary">{footer}</p>
          {canClose && <button type="button" className="btn btn--ghost btn--sm" onClick={() => setConfirm(true)}>Close poll</button>}
        </div>
      </div>
      {confirm && createPortal(
        <ConfirmDialog title="Close this poll?" confirmLabel="Close poll" busy={busy} onConfirm={close} onCancel={() => setConfirm(false)}>
          <p>No one can vote or change their vote after this. The results stay in the chat.</p>
        </ConfirmDialog>,
        document.body
      )}
    </article>
  );
}
