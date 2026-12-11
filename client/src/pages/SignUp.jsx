import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import AuthLayout from '../components/AuthLayout.jsx';
import { Field, PasswordChecklist, PasswordInput, TextInput } from '../components/Field.jsx';
import { useAuth } from '../auth/AuthContext.jsx';
import { useToast } from '../components/Toast.jsx';
import { api } from '../lib/api.js';
import { isOn } from '../lib/features.js';
import {
  checkBirthday, checkEmail, checkName, checkPassword, checkUsername, passwordChecks, toIsoDate,
} from '../lib/rules.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MAJORS = [
  'Architecture', 'Bioengineering', 'Business Administration', 'Chemistry', 'Civil Engineering', 'Cognitive Science',
  'Computer Science', 'Data Science', 'Economics', 'Electrical Engineering and Computer Sciences', 'English',
  'Environmental Sciences', 'History', 'Integrative Biology', 'Mathematics', 'Mechanical Engineering', 'Media Studies',
  'Molecular and Cell Biology', 'Physics', 'Political Science', 'Psychology', 'Public Health', 'Sociology', 'Statistics',
  'Undeclared',
];

const STEP1 = ['email', 'username', 'password', 'confirm'];
const STEP2 = ['firstName', 'lastName', 'birthday', 'acceptTerms'];

export default function SignUp() {
  const { signUp } = useAuth();
  const toast = useToast();
  const twoStep = isOn('signupProfileStep');
  const [step, setStep] = useState(1);
  const show1 = !twoStep || step === 1;
  const show2 = !twoStep || step === 2;
  const [v, setV] = useState({
    email: '', username: '', password: '', confirm: '',
    firstName: '', lastName: '', month: '', day: '', year: '', gradYear: '', major: '', acceptTerms: false,
  });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [nameStatus, setNameStatus] = useState({ state: 'idle', message: '' });
  const refs = useRef({});
  const heading = useRef(null);

  useEffect(() => { document.title = 'Create an account · CalSpots'; }, []);

  const set = (key) => (e) => {
    const value = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    setV((s) => ({ ...s, [key]: value }));
    if (errors[key] || (['month', 'day', 'year'].includes(key) && errors.birthday)) {
      setErrors((er) => ({ ...er, [key]: undefined, ...(['month', 'day', 'year'].includes(key) ? { birthday: undefined } : {}) }));
    }
  };

  // Live username availability (debounced).
  useEffect(() => {
    const u = v.username.trim();
    if (!u) return setNameStatus({ state: 'idle', message: '' });
    const local = checkUsername(u);
    if (local) return setNameStatus({ state: 'invalid', message: local });
    setNameStatus({ state: 'checking', message: 'Checking…' });
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      api(`/auth/username-available?u=${encodeURIComponent(u)}`, { signal: ctrl.signal })
        .then((d) => setNameStatus(d.available ? { state: 'ok', message: `@${u} is available` } : { state: 'invalid', message: d.reason }))
        .catch((err) => { if (err.name !== 'AbortError') setNameStatus({ state: 'idle', message: '' }); });
    }, 400);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [v.username]);

  const checks = useMemo(() => passwordChecks(v.password, v.username, v.email), [v.password, v.username, v.email]);
  const thisYear = new Date().getFullYear();
  const birthYears = Array.from({ length: 98 }, (_, i) => thisYear - 13 - i);
  const gradYears = Array.from({ length: 8 }, (_, i) => thisYear + i);

  function validateStep(n) {
    const e = {};
    if (n === 1) {
      e.email = checkEmail(v.email);
      e.username = checkUsername(v.username) || (nameStatus.state === 'invalid' ? nameStatus.message : '');
      e.password = checkPassword(v.password, v.username, v.email);
      e.confirm = !v.confirm ? 'Type your password again' : v.confirm !== v.password ? 'The passwords don’t match' : '';
    } else {
      e.firstName = checkName(v.firstName, 'first name');
      e.lastName = checkName(v.lastName, 'last name');
      e.birthday = checkBirthday(v);
      e.acceptTerms = v.acceptTerms ? '' : 'Agree to the terms to create an account';
    }
    Object.keys(e).forEach((k) => !e[k] && delete e[k]);
    return e;
  }

  function focusFirst(errs, order) {
    const first = order.find((k) => errs[k]);
    const key = first === 'birthday' ? 'month' : first;
    if (key) requestAnimationFrame(() => refs.current[key]?.focus());
  }

  function next(e) {
    e.preventDefault();
    const errs = validateStep(1);
    setErrors(errs);
    if (Object.keys(errs).length) return focusFirst(errs, STEP1);
    setStep(2);
    requestAnimationFrame(() => heading.current?.focus());
  }

  async function submit(e) {
    e.preventDefault();
    setFormError('');
    const errs = twoStep ? validateStep(2) : { ...validateStep(1), ...validateStep(2) };
    setErrors(errs);
    if (Object.keys(errs).length) return focusFirst(errs, twoStep ? STEP2 : [...STEP1, ...STEP2]);
    setBusy(true);
    try {
      const user = await signUp({
        email: v.email.trim(),
        username: v.username.trim(),
        password: v.password,
        firstName: v.firstName.trim(),
        lastName: v.lastName.trim(),
        birthday: toIsoDate(v),
        gradYear: twoStep && v.gradYear ? Number(v.gradYear) : null,
        major: twoStep ? v.major.trim() : '',
        acceptTerms: v.acceptTerms,
      });
      toast(`Welcome to CalSpots, ${user.firstName}. Here’s what’s near you.`);
    } catch (err) {
      const f = err.fields || {};
      setErrors(f);
      const onStep1 = STEP1.some((k) => f[k]);
      if (!twoStep && Object.keys(f).length) {
        focusFirst(f, [...STEP1, ...STEP2]);
      } else if (onStep1) {
        setStep(1);
        focusFirst(f, STEP1);
      } else if (Object.keys(f).length) {
        focusFirst(f, [...STEP2, 'gradYear', 'major']);
      } else {
        setFormError(err.message);
      }
    } finally {
      setBusy(false);
    }
  }

  const r = (key) => (el) => { refs.current[key] = el; };

  return (
    <AuthLayout>
      <div className="stack-2">
        {twoStep && <p className="label-13 secondary" aria-live="polite">Step {step} of 2</p>}
        <h1 className="display-28" tabIndex={-1} ref={heading}>{show1 ? 'Create your account' : 'A bit about you'}</h1>
        <p className="body-14 secondary">
          {show1 ? 'For Berkeley students. You’ll sign in with your email or username.' : 'Your name shows on reviews and posts. Your birthday stays private.'}
        </p>
      </div>

      <form className="stack-4" onSubmit={twoStep && step === 1 ? next : submit} noValidate>
        {formError && show2 && <p className="form-alert" role="alert">{formError}</p>}
        {show1 && (<>
          <Field label="Berkeley email" error={errors.email} hint="Must end in @berkeley.edu">
            {(a) => <TextInput {...a} ref={r('email')} type="email" value={v.email} onChange={set('email')} autoComplete="email" autoCapitalize="none" spellCheck="false" placeholder="oski@berkeley.edu" />}
          </Field>
          <Field
            label="Username"
            error={errors.username}
            hint={nameStatus.message || '3–20 characters: letters, numbers, _ and .'}
          >
            {(a) => (
              <div className="input-status">
                <TextInput {...a} ref={r('username')} value={v.username} onChange={set('username')} autoComplete="username" autoCapitalize="none" spellCheck="false" maxLength={20} />
                {nameStatus.state === 'ok' && !errors.username && <span className="input-status__ok">Available</span>}
              </div>
            )}
          </Field>
          <Field label="Password" error={errors.password}>
            {(a) => <PasswordInput {...a} ref={r('password')} value={v.password} onChange={set('password')} autoComplete="new-password" maxLength={128} />}
          </Field>
          <PasswordChecklist checks={checks} />
          <Field label="Confirm password" error={errors.confirm}>
            {(a) => <PasswordInput {...a} ref={r('confirm')} value={v.confirm} onChange={set('confirm')} autoComplete="new-password" maxLength={128} />}
          </Field>
          {twoStep && <button type="submit" className="btn btn--primary btn--block">Continue</button>}
        </>)}

        {show2 && (<>
          <div className="field-row">
            <Field label="First name" error={errors.firstName}>
              {(a) => <TextInput {...a} ref={r('firstName')} value={v.firstName} onChange={set('firstName')} autoComplete="given-name" maxLength={50} />}
            </Field>
            <Field label="Last name" error={errors.lastName}>
              {(a) => <TextInput {...a} ref={r('lastName')} value={v.lastName} onChange={set('lastName')} autoComplete="family-name" maxLength={50} />}
            </Field>
          </div>

          <fieldset className="fieldset" aria-describedby="birthday-hint">
            <legend className="field__label">Birthday</legend>
            <div className="birthday">
              <label className="visually-hidden" htmlFor="bday-month">Month</label>
              <select id="bday-month" ref={r('month')} className="select" value={v.month} onChange={set('month')} autoComplete="bday-month" aria-invalid={errors.birthday ? 'true' : undefined}>
                <option value="">Month</option>
                {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
              </select>
              <label className="visually-hidden" htmlFor="bday-day">Day</label>
              <select id="bday-day" className="select" value={v.day} onChange={set('day')} autoComplete="bday-day" aria-invalid={errors.birthday ? 'true' : undefined}>
                <option value="">Day</option>
                {Array.from({ length: 31 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
              </select>
              <label className="visually-hidden" htmlFor="bday-year">Year</label>
              <select id="bday-year" className="select" value={v.year} onChange={set('year')} autoComplete="bday-year" aria-invalid={errors.birthday ? 'true' : undefined}>
                <option value="">Year</option>
                {birthYears.map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
            </div>
            <p id="birthday-hint" className={`field__hint ${errors.birthday ? 'field__hint--error' : ''}`}>
              {errors.birthday || 'Used to confirm you’re 13 or older. Not shown on your profile.'}
            </p>
          </fieldset>

          {twoStep && (<div className="field-row">
            <Field label="Graduation year" hint="Optional" error={errors.gradYear}>
              {(a) => (
                <select {...a} ref={r('gradYear')} className="select" value={v.gradYear} onChange={set('gradYear')}>
                  <option value="">Prefer not to say</option>
                  {gradYears.map((y) => <option key={y} value={y}>Class of {y}</option>)}
                </select>
              )}
            </Field>
            <Field label="Major" hint="Optional" error={errors.major}>
              {(a) => <TextInput {...a} ref={r('major')} value={v.major} onChange={set('major')} list="majors" maxLength={80} autoComplete="off" />}
            </Field>
            <datalist id="majors">{MAJORS.map((m) => <option key={m} value={m} />)}</datalist>
          </div>)}

          <div className="field">
            <label className="checkbox">
              <input type="checkbox" ref={r('acceptTerms')} checked={v.acceptTerms} onChange={set('acceptTerms')} aria-invalid={errors.acceptTerms ? 'true' : undefined} aria-describedby={errors.acceptTerms ? 'terms-error' : undefined} />
              <span>I agree to the CalSpots terms and community guidelines, including keeping reviews honest and kind.</span>
            </label>
            {errors.acceptTerms && <p id="terms-error" className="field__hint field__hint--error">{errors.acceptTerms}</p>}
          </div>

          {twoStep ? (
            <div className="form-actions">
              <button type="button" className="btn btn--secondary" onClick={() => setStep(1)} disabled={busy}>Back</button>
              <button type="submit" className="btn btn--primary" disabled={busy} aria-busy={busy || undefined}>
                {busy ? 'Creating account…' : 'Create account'}
              </button>
            </div>
          ) : (
            <button type="submit" className="btn btn--primary btn--block" disabled={busy} aria-busy={busy || undefined}>
              {busy ? 'Creating account…' : 'Create account'}
            </button>
          )}
        </>)}
      </form>

      <p className="body-14 secondary">
        Already have an account? <Link to="/signin">Sign in</Link>
      </p>
    </AuthLayout>
  );
}
