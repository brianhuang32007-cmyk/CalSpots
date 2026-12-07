import { useEffect, useId, useRef, useState } from 'react';
import { useBlocker, useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import AppShell from '../components/AppShell.jsx';
import { ConfirmDialog } from '../components/Modal.jsx';
import { useToast } from '../components/Toast.jsx';
import { cached } from '../lib/api.js';
import { groupsApi, PRIVACY } from '../components/groups/groupsApi.js';
import { upsertGroup } from '../components/groups/groupsStore.js';
import { addedMessage } from '../components/groups/info/Members.jsx';
import PhotoField from '../components/groups/PhotoField.jsx';
import HomeSpotPicker from '../components/groups/HomeSpotPicker.jsx';
import FriendPicker from '../components/groups/FriendPicker.jsx';
import '../styles/groups.css';

const STEPS = [
  { title: 'Name and picture', short: 'Basics' },
  { title: 'Class and home spot', short: 'Topic' },
  { title: 'Who can find it', short: 'Privacy' },
  { title: 'Add people', short: 'People' },
];
const FIELD_STEP = { name: 0, description: 0, color: 0, topic: 1, homeSpot: 1, privacy: 2, memberUsernames: 3 };

export default function GroupsNew() {
  const navigate = useNavigate();
  const toast = useToast();
  const [step, setStep] = useState(0);
  const [form, setForm] = useState({ name: '', description: '', topic: '', homeSpot: null, privacy: 'public', color: 'blue' });
  const [photo, setPhoto] = useState(null); // { blob, url }
  const [people, setPeople] = useState([]);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const done = useRef(false);
  const headingRef = useRef(null);
  const ids = { name: useId(), desc: useId(), topic: useId(), spot: useId(), privacy: useId(), people: useId() };
  const [topicList, setTopicList] = useState(() => cached('/groups/topics')?.topics || []);

  useEffect(() => { document.title = 'New group · CalSpots'; }, []);
  useEffect(() => { groupsApi.topics().then((d) => setTopicList(d.topics || [])).catch(() => {}); }, []);
  useEffect(() => () => { if (photo?.url) URL.revokeObjectURL(photo.url); }, [photo]);
  // Moving between steps puts focus on the new step's heading (not on first load).
  const shownStep = useRef(step);
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    headingRef.current?.focus();
  }, [step]);

  const dirty = !!(form.name.trim() || form.description.trim() || form.topic.trim() || form.homeSpot || photo || people.length);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && !done.current && currentLocation.pathname !== nextLocation.pathname);

  const set = (k) => (e) => { setForm((f) => ({ ...f, [k]: e.target.value })); setErrors((er) => ({ ...er, [k]: undefined })); };

  const check = (s) => {
    const er = {};
    if (s === 0) {
      if (!form.name.trim()) er.name = 'Give the group a name';
      else if (form.name.trim().length > 60) er.name = 'Keep the name to 60 characters';
      if (form.description.length > 300) er.description = 'Keep the description to 300 characters';
    }
    if (s === 1 && form.topic.trim().length > 40) er.topic = 'Keep the topic to 40 characters';
    setErrors(er);
    if (Object.keys(er).length) {
      document.getElementById(ids[Object.keys(er)[0] === 'description' ? 'desc' : Object.keys(er)[0]])?.focus();
      return false;
    }
    return true;
  };

  const next = (e) => {
    e.preventDefault();
    if (!check(step)) return;
    if (step < 3) setStep(step + 1);
    else create();
  };

  const create = async () => {
    setSaving(true);
    try {
      const d = await groupsApi.create({
        name: form.name.trim(),
        description: form.description.trim(),
        topic: form.topic.trim(),
        homeSpot: form.homeSpot?.id || null,
        privacy: form.privacy,
        color: form.color,
        memberUsernames: people.map((p) => p.username),
      });
      let group = d.group;
      if (photo) {
        try {
          const up = await groupsApi.uploadPhoto(group.id, photo.blob);
          if (up?.group) group = up.group;
        } catch {
          toast('The group is ready, but the photo didn’t upload. Try again from Edit group.');
        }
      }
      upsertGroup(group);
      done.current = true;
      if (people.length) toast(addedMessage(d, people));
      else toast(`${group.name} is ready`);
      navigate(`/groups/${group.id}`, { replace: true });
    } catch (err) {
      const fields = err.fields || {};
      setErrors(fields);
      const first = Object.keys(fields).map((k) => FIELD_STEP[k]).filter((n) => n != null).sort()[0];
      if (first != null) setStep(first);
      toast(err.message);
      setSaving(false);
    }
  };

  const last = step === 3;

  return (
    <AppShell>
      <div className="container gr-new-page">
        <button type="button" className="gr-new-page__back link-button" onClick={() => (step ? setStep(step - 1) : navigate('/groups'))}>
          <ArrowLeft aria-hidden="true" />{step ? 'Back' : 'Groups'}
        </button>
        <header className="gr-new-page__head">
          <h1 className="display-28">New group</h1>
          <ol className="gr-steps" aria-label="Steps">
            {STEPS.map((s, i) => (
              <li key={s.short} className={`gr-steps__item ${i < step ? 'is-done' : ''} ${i === step ? 'is-current' : ''}`} aria-current={i === step ? 'step' : undefined}>
                <span className="gr-steps__bar" aria-hidden="true" />
                <span className="gr-steps__label"><span className="visually-hidden">Step {i + 1}: </span>{s.short}</span>
              </li>
            ))}
          </ol>
        </header>

        <form className="gr-new-form" onSubmit={next} noValidate>
          <h2 className="display-20 gr-new-form__title" ref={headingRef} tabIndex={-1}>
            <span className="gr-new-form__count">Step {step + 1} of 4</span>
            {STEPS[step].title}
          </h2>

          {step === 0 && (
            <div className="gr-form">
              <div className="field">
                <label className="field__label" htmlFor={ids.name}>Name</label>
                <input id={ids.name} className="input" value={form.name} onChange={set('name')} maxLength={60} placeholder="For example, Econ 101A Midterm Grind" autoFocus aria-invalid={!!errors.name} aria-describedby={errors.name ? `${ids.name}-e` : undefined} />
                {errors.name && <p className="field__hint field__hint--error" id={`${ids.name}-e`}>{errors.name}</p>}
              </div>
              <div className="field">
                <span className="field__label">Picture</span>
                <PhotoField
                  name={form.name}
                  color={form.color}
                  onColor={(c) => setForm((f) => ({ ...f, color: c }))}
                  photoUrl={photo?.url || null}
                  onPhoto={(blob) => setPhoto({ blob, url: URL.createObjectURL(blob) })}
                  onRemove={() => setPhoto(null)}
                />
              </div>
              <div className="field">
                <label className="field__label" htmlFor={ids.desc}>Description <span className="secondary">(optional)</span></label>
                <textarea id={ids.desc} className="textarea" rows={3} value={form.description} onChange={set('description')} maxLength={300} placeholder="What you work on and when you usually meet" aria-invalid={!!errors.description} />
                <p className={`field__hint ${errors.description ? 'field__hint--error' : ''}`}>{errors.description || `${form.description.length} / 300`}</p>
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="gr-form">
              <div className="field">
                <label className="field__label" htmlFor={ids.topic}>Class or topic <span className="secondary">(optional)</span></label>
                <input id={ids.topic} className="input" value={form.topic} onChange={set('topic')} maxLength={40} placeholder="For example, ECON 101A" autoFocus aria-invalid={!!errors.topic} aria-describedby={`${ids.topic}-h`} />
                <p className={`field__hint ${errors.topic ? 'field__hint--error' : ''}`} id={`${ids.topic}-h`}>{errors.topic || 'People filter Discover by this, so use the course name as it appears in the catalog.'}</p>
                {topicList.length > 0 && (
                  <div className="gr-chips gr-chips--wrap" role="group" aria-label="Topics other groups use">
                    {topicList.slice(0, 8).map((t) => (
                      <button key={t.key} type="button" className="pill" aria-pressed={form.topic.trim().toLowerCase() === t.label.toLowerCase()} onClick={() => setForm((f) => ({ ...f, topic: t.label }))}>{t.label}</button>
                    ))}
                  </div>
                )}
              </div>
              <div className="field">
                <span className="field__label" id={ids.spot}>Home spot <span className="secondary">(optional)</span></span>
                <p className="field__hint gr-field-hint-top">Where the group usually studies. It shows on the group and helps people nearby find it.</p>
                <HomeSpotPicker value={form.homeSpot} onChange={(s) => setForm((f) => ({ ...f, homeSpot: s }))} labelledBy={ids.spot} />
                {errors.homeSpot && <p className="field__hint field__hint--error">{errors.homeSpot}</p>}
              </div>
            </div>
          )}

          {step === 2 && (
            <fieldset className="gr-privacy gr-privacy--big">
              <legend className="visually-hidden">Who can find and join the group</legend>
              {Object.entries(PRIVACY).map(([value, p]) => (
                <label key={value} className="gr-radio">
                  <input type="radio" name={ids.privacy} value={value} checked={form.privacy === value} onChange={() => setForm((f) => ({ ...f, privacy: value }))} />
                  <span className="gr-radio__text">
                    <span className="gr-radio__label">{p.label}</span>
                    <span className="gr-radio__desc">{p.blurb}</span>
                  </span>
                </label>
              ))}
              <p className="field__hint">You can change this later in the group’s settings.</p>
            </fieldset>
          )}

          {step === 3 && (
            <div className="gr-form">
              <p className="body-14 secondary" id={ids.people}>Pick friends to bring in now, or skip this and share an invite link from the group’s info later.</p>
              <FriendPicker selected={people} onChange={setPeople} />
            </div>
          )}

          <div className="gr-new-form__actions">
            {step > 0 && <button type="button" className="btn btn--secondary" onClick={() => setStep(step - 1)} disabled={saving}>Back</button>}
            <button type="submit" className="btn btn--primary" disabled={saving} aria-busy={saving || undefined}>
              {saving ? 'Creating…' : last ? (people.length ? `Create and add ${people.length}` : 'Skip and create group') : 'Next'}
            </button>
          </div>
        </form>
      </div>

      {blocker.state === 'blocked' && (
        <ConfirmDialog
          title="Discard this group?"
          confirmLabel="Discard"
          cancelLabel="Keep editing"
          danger
          onConfirm={() => blocker.proceed()}
          onCancel={() => blocker.reset()}
        >
          <p>The group hasn’t been created yet. If you leave now, what you’ve filled in is lost.</p>
        </ConfirmDialog>
      )}
    </AppShell>
  );
}
