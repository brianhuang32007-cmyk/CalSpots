import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import AuthLayout from '../components/AuthLayout.jsx';
import { Field, PasswordChecklist, PasswordInput } from '../components/Field.jsx';
import { useToast } from '../components/Toast.jsx';
import { api } from '../lib/api.js';
import { checkPassword, passwordChecks } from '../lib/rules.js';

function ExpiredLink() {
  return (
    <AuthLayout>
      <div className="state state--error" role="alert">
        <h1 className="display-28">This link doesn’t work anymore</h1>
        <p className="state__body">Reset links work once and expire after 30 minutes. Ask for a new one and use the newest email.</p>
        <Link to="/forgot-password" className="btn btn--primary">Send a new link</Link>
      </div>
    </AuthLayout>
  );
}

export default function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const navigate = useNavigate();
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [expired, setExpired] = useState(token.length < 20);
  const [busy, setBusy] = useState(false);
  const pwRef = useRef(null);
  const confirmRef = useRef(null);

  useEffect(() => { document.title = 'Choose a new password · CalCorners'; }, []);
  const checks = useMemo(() => passwordChecks(password), [password]);

  if (expired) return <ExpiredLink />;

  async function onSubmit(e) {
    e.preventDefault();
    setFormError('');
    const next = {
      password: checkPassword(password),
      confirm: !confirm ? 'Type your new password again' : confirm !== password ? 'The passwords don’t match' : '',
    };
    setErrors(next);
    if (next.password) return pwRef.current?.focus();
    if (next.confirm) return confirmRef.current?.focus();
    setBusy(true);
    try {
      await api('/auth/reset-password', { method: 'POST', body: { token, password } });
      toast('Password updated. Sign in with your new password.');
      navigate('/signin', { replace: true });
    } catch (err) {
      if (err.code === 'invalid_token') return setExpired(true);
      if (err.fields?.password) {
        setErrors({ password: err.fields.password });
        pwRef.current?.focus();
      } else {
        setFormError(err.message);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout>
      <div className="stack-2">
        <h1 className="display-28">Choose a new password</h1>
        <p className="body-14 secondary">This signs you out everywhere else.</p>
      </div>
      <form className="stack-4" onSubmit={onSubmit} noValidate>
        {formError && <p className="form-alert" role="alert">{formError}</p>}
        <Field label="New password" error={errors.password}>
          {(a) => <PasswordInput {...a} ref={pwRef} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" maxLength={128} />}
        </Field>
        <PasswordChecklist checks={checks} />
        <Field label="Confirm new password" error={errors.confirm}>
          {(a) => <PasswordInput {...a} ref={confirmRef} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" maxLength={128} />}
        </Field>
        <button type="submit" className="btn btn--primary btn--block" disabled={busy} aria-busy={busy || undefined}>
          {busy ? 'Saving…' : 'Save new password'}
        </button>
      </form>
    </AuthLayout>
  );
}
