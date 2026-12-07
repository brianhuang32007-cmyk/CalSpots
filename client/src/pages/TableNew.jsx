import { useEffect, useId, useRef, useState } from 'react';
import { useBlocker, useNavigate } from 'react-router-dom';
import { ArrowLeft, Check, X } from 'lucide-react';
import { ConfirmDialog } from '../components/Modal.jsx';
import { useToast } from '../components/Toast.jsx';
import { MarkdownEditor } from '../components/posts/Markdown.jsx';
import HomeSpotPicker from '../components/groups/HomeSpotPicker.jsx';
import DiscussLayout from '../components/discuss/DiscussLayout.jsx';
import { LabelsEditor, PicturesField, RulesEditor, cleanRules } from '../components/discuss/tables/editors.jsx';
import { CATEGORIES, DEFAULT_LABELS, LIMITS, TABLE_TYPES, handleProblem, tablesApi } from '../components/discuss/tables/tablesApi.js';
import '../styles/groups.css';
import '../styles/discuss-tables.css';

const STEPS = [
  { title: 'Handle and name', short: 'Name' },
  { title: 'Describe it', short: 'About' },
  { title: 'Icon and banner', short: 'Look' },
  { title: 'Category', short: 'Category' },
  { title: 'Who can see and post', short: 'Type' },
  { title: 'Home spot, rules and labels', short: 'Extras' },
];
const FIELD_STEP = { handle: 0, displayName: 0, description: 1, about: 1, icon: 2, banner: 2, category: 3, type: 4, homeSpot: 5, rules: 5, labels: 5 };
const CATEGORY_HINT = {
  class: 'A course, like ECON 101A or CS 61B',
  study_spot: 'One library, café or building',
  major: 'Everyone in a major or department',
  housing: 'A residence hall, co-op or apartment building',
  club: 'A student organization',
  hobby: 'Something you do outside class',
  campus_life: 'Events, food, getting around',
  other: 'Anything else',
};

/** /discuss/tables/new: Create a Table, in six steps (spec Part 5). */
export default function TableNew() {
  const navigate = useNavigate();
  const toast = useToast();
  const [step, setStep] = useState(0);
  const [form, setForm] = useState({
    handle: '', displayName: '', description: '', about: '', category: '', type: 'public', homeSpot: null,
    rules: [], labels: DEFAULT_LABELS.map((l) => ({ ...l })),
    icon: { color: 'blue', url: null, imageId: null }, banner: { color: 'blue', url: null, imageId: null },
  });
  const [nameTouched, setNameTouched] = useState(false);
  const [errors, setErrors] = useState({});
  const [ruleErrors, setRuleErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const check = useHandleCheck(form.handle);
  const done = useRef(false);
  const headingRef = useRef(null);
  const ids = { handle: useId(), name: useId(), desc: useId(), about: useId(), spot: useId(), rules: useId(), labels: useId(), cat: useId(), type: useId() };

  useEffect(() => { document.title = 'Create a Table · CalSpots'; }, []);
  const shown = useRef(step);
  useEffect(() => {
    if (shown.current === step) return;
    shown.current = step;
    headingRef.current?.focus();
  }, [step]);

  const dirty = !!(form.handle || form.displayName || form.description || form.about || form.homeSpot || form.rules.length || form.icon.url || form.banner.url);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && !done.current && currentLocation.pathname !== nextLocation.pathname);

  const set = (k, v) => { setForm((f) => ({ ...f, [k]: v })); setErrors((e) => ({ ...e, [k]: undefined })); };
  const setHandle = (v) => {
    const clean = v.replace(/^t\//i, '').replace(/\s+/g, '_').slice(0, LIMITS.handleMax);
    setForm((f) => ({ ...f, handle: clean, displayName: nameTouched ? f.displayName : clean.replace(/_/g, ' ') }));
    setErrors((e) => ({ ...e, handle: undefined }));
  };

  const validate = (s) => {
    const er = {};
    if (s === 0) {
      const p = handleProblem(form.handle);
      if (p) er.handle = p;
      else if (check.status === 'taken') er.handle = check.reason || 'That name is taken.';
      if (!form.displayName.trim()) er.displayName = 'Give the Table a name.';
    }
    if (s === 1 && form.description.length > LIMITS.description) er.description = `Keep it under ${LIMITS.description} characters.`;
    if (s === 1 && form.about.length > LIMITS.about) er.about = `Keep it under ${LIMITS.about.toLocaleString('en-US')} characters.`;
    if (s === 3 && !form.category) er.category = 'Pick the closest category.';
    if (s === 5) {
      const { errors: re } = cleanRules(form.rules);
      setRuleErrors(re);
      if (Object.keys(re).length) er.rules = 'Some rules need a title.';
    }
    setErrors(er);
    const first = Object.keys(er)[0];
    if (first) {
      const target = { handle: ids.handle, displayName: ids.name, description: ids.desc, about: ids.about }[first];
      if (target) document.getElementById(target)?.focus();
      return false;
    }
    return true;
  };

  const next = (e) => {
    e.preventDefault();
    if (!validate(step)) return;
    if (step < STEPS.length - 1) setStep(step + 1);
    else create();
  };

  const create = async () => {
    setSaving(true);
    try {
      const d = await tablesApi.create({
        handle: form.handle,
        displayName: form.displayName.trim(),
        description: form.description.trim(),
        about: form.about.trim(),
        category: form.category || 'other',
        type: form.type,
        homeSpot: form.homeSpot?.id || null,
        rules: cleanRules(form.rules).rules,
        labels: form.labels.map((l) => (l.key ? { key: l.key, name: l.name } : { name: l.name })),
        icon: { color: form.icon.color, ...(form.icon.imageId ? { imageId: form.icon.imageId } : {}) },
        banner: { color: form.banner.color, ...(form.banner.imageId ? { imageId: form.banner.imageId } : {}) },
      });
      done.current = true;
      toast(`t/${d.table.handle} is ready`);
      navigate(`/t/${d.table.handle}`, { replace: true });
    } catch (err) {
      const fields = err.fields || {};
      setErrors(fields);
      const first = Object.keys(fields).map((k) => FIELD_STEP[k.split('.')[0]]).filter((n) => n != null).sort()[0];
      if (first != null) setStep(first);
      toast(err.message);
      setSaving(false);
    }
  };

  const last = step === STEPS.length - 1;
  const handleHint = errors.handle || (check.status === 'taken' ? check.reason : null);

  return (
    <DiscussLayout>
      <div className="gr-new-page tb-new">
        <button type="button" className="gr-new-page__back link-button" onClick={() => (step ? setStep(step - 1) : navigate(-1))}>
          <ArrowLeft aria-hidden="true" />{step ? 'Back' : 'Cancel'}
        </button>
        <header className="gr-new-page__head">
          <h1 className="display-28">Create a Table</h1>
          <ol className="gr-steps tb-steps" aria-label="Steps">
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
            <span className="gr-new-form__count">Step {step + 1} of {STEPS.length}</span>
            {STEPS[step].title}
          </h2>

          {step === 0 && (
            <div className="gr-form">
              <div className="field">
                <label className="field__label" htmlFor={ids.handle}>Handle</label>
                <div className="tb-handle-input">
                  <span className="tb-handle-input__prefix" aria-hidden="true">t/</span>
                  <input id={ids.handle} className="input" value={form.handle} onChange={(e) => setHandle(e.target.value)} maxLength={LIMITS.handleMax}
                    placeholder="Econ101A" autoFocus autoCapitalize="none" autoComplete="off" spellCheck="false"
                    aria-invalid={!!handleHint} aria-describedby={`${ids.handle}-h ${ids.handle}-s`} />
                  <HandleStatus check={check} problem={handleProblem(form.handle)} id={`${ids.handle}-s`} />
                </div>
                <p className={`field__hint ${handleHint ? 'field__hint--error' : ''}`} id={`${ids.handle}-h`}>
                  {handleHint || '3 to 21 letters, numbers or underscores. It can’t be changed later.'}
                </p>
              </div>
              <div className="field">
                <label className="field__label" htmlFor={ids.name}>Display name</label>
                <input id={ids.name} className="input" value={form.displayName} maxLength={LIMITS.displayName} placeholder="ECON 101A: Intermediate Micro"
                  onChange={(e) => { setNameTouched(true); set('displayName', e.target.value); }} aria-invalid={!!errors.displayName} aria-describedby={`${ids.name}-h`} />
                <p className={`field__hint ${errors.displayName ? 'field__hint--error' : ''}`} id={`${ids.name}-h`}>{errors.displayName || 'Shown at the top of the Table. You can change it any time.'}</p>
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="gr-form">
              <div className="field">
                <label className="field__label" htmlFor={ids.desc}>Short description</label>
                <textarea id={ids.desc} className="textarea" rows={2} value={form.description} maxLength={LIMITS.description} autoFocus
                  placeholder="Problem sets, exam prep and finding study partners for the fall section."
                  onChange={(e) => set('description', e.target.value)} aria-invalid={!!errors.description} />
                <p className={`field__hint tabular ${errors.description ? 'field__hint--error' : ''}`}>{errors.description || `Shown in Browse and search. ${form.description.length} / ${LIMITS.description}`}</p>
              </div>
              <div className="field">
                <label className="field__label" htmlFor={ids.about}>About <span className="secondary">(optional)</span></label>
                <MarkdownEditor id={ids.about} value={form.about} onChange={(v) => set('about', v)} max={LIMITS.about} rows={6} label="About" invalid={!!errors.about}
                  placeholder="Who it’s for, what to post here and what not to." />
                {errors.about && <p className="field__hint field__hint--error">{errors.about}</p>}
              </div>
            </div>
          )}

          {step === 2 && (
            <PicturesField table={{ handle: form.handle, displayName: form.displayName }} value={{ icon: form.icon, banner: form.banner }} onChange={(k, v) => set(k, v)} />
          )}

          {step === 3 && (
            <fieldset className="gr-privacy tb-cats" aria-describedby={errors.category ? `${ids.cat}-e` : undefined}>
              <legend className="visually-hidden">Category</legend>
              {CATEGORIES.map((c) => (
                <label key={c.value} className="gr-radio">
                  <input type="radio" name={ids.cat} value={c.value} checked={form.category === c.value} onChange={() => set('category', c.value)} />
                  <span className="gr-radio__text">
                    <span className="gr-radio__label">{c.label}</span>
                    <span className="gr-radio__desc">{CATEGORY_HINT[c.value]}</span>
                  </span>
                </label>
              ))}
              {errors.category && <p className="field__hint field__hint--error" id={`${ids.cat}-e`} role="alert">{errors.category}</p>}
            </fieldset>
          )}

          {step === 4 && (
            <fieldset className="gr-privacy gr-privacy--big">
              <legend className="visually-hidden">Who can see and post</legend>
              {TABLE_TYPES.map((t) => (
                <label key={t.value} className="gr-radio">
                  <input type="radio" name={ids.type} value={t.value} checked={form.type === t.value} onChange={() => set('type', t.value)} />
                  <span className="gr-radio__text">
                    <span className="gr-radio__label">{t.label}</span>
                    <span className="gr-radio__desc">{t.blurb}</span>
                  </span>
                </label>
              ))}
              <p className="field__hint">Moderators can change this later in Mod tools.</p>
            </fieldset>
          )}

          {step === 5 && (
            <div className="gr-form">
              <div className="field">
                <span className="field__label" id={ids.spot}>Home study spot <span className="secondary">(optional)</span></span>
                <p className="field__hint gr-field-hint-top">New spots posted there show up in this Table automatically.</p>
                <HomeSpotPicker value={form.homeSpot} onChange={(s) => set('homeSpot', s)} labelledBy={ids.spot} />
              </div>
              <div className="field">
                <span className="field__label" id={ids.rules}>Rules <span className="secondary">(optional)</span></span>
                <RulesEditor rules={form.rules} onChange={(r) => { set('rules', r); setRuleErrors({}); }} errors={ruleErrors} />
              </div>
              <div className="field">
                <span className="field__label" id={ids.labels}>Post labels</span>
                <p className="field__hint gr-field-hint-top">People pick one when they post, and readers filter by them.</p>
                <LabelsEditor labels={form.labels} onChange={(l) => set('labels', l)} />
                {errors.labels && <p className="field__hint field__hint--error">{errors.labels}</p>}
              </div>
            </div>
          )}

          <div className="gr-new-form__actions">
            {step > 0 && <button type="button" className="btn btn--secondary" onClick={() => setStep(step - 1)} disabled={saving}>Back</button>}
            <button type="submit" className="btn btn--primary tb-new__submit" disabled={saving || (step === 0 && check.status === 'checking')} aria-busy={saving || undefined}>
              {saving ? 'Creating…' : last ? `Create t/${form.handle}` : 'Next'}
            </button>
          </div>
        </form>
      </div>

      {blocker.state === 'blocked' && (
        <ConfirmDialog title="Discard this Table?" confirmLabel="Discard" cancelLabel="Keep editing" danger onConfirm={() => blocker.proceed()} onCancel={() => blocker.reset()}>
          <p>It hasn’t been created yet. If you leave now, what you’ve filled in is lost.</p>
        </ConfirmDialog>
      )}
    </DiscussLayout>
  );
}

/** Live availability: checks GET /api/tables/check 400 ms after typing stops. */
function useHandleCheck(handle) {
  const [state, setState] = useState({ status: 'idle', handle: '' });
  useEffect(() => {
    if (handleProblem(handle)) { setState({ status: 'idle', handle }); return undefined; }
    setState({ status: 'checking', handle });
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      tablesApi.check(handle, { signal: ctrl.signal })
        .then((d) => setState({ status: d.available ? 'available' : 'taken', handle, reason: d.reason }))
        .catch((err) => { if (err.name !== 'AbortError') setState({ status: 'idle', handle }); });
    }, 400);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [handle]);
  return state.handle === handle ? state : { status: 'idle', handle };
}

function HandleStatus({ check, problem, id }) {
  let content = null;
  if (!problem && check.status === 'checking') content = <span className="secondary">Checking…</span>;
  else if (!problem && check.status === 'available') content = <span className="tb-handle-input__ok"><Check aria-hidden="true" />Available</span>;
  else if (!problem && check.status === 'taken') content = <span className="tb-handle-input__bad"><X aria-hidden="true" />Taken</span>;
  return <span className="tb-handle-input__status label-13" id={id} aria-live="polite">{content}</span>;
}
