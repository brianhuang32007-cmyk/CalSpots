import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import AuthLayout from '../components/AuthLayout.jsx';
import { Field, TextInput } from '../components/Field.jsx';
import { api } from '../lib/api.js';

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [busy, setBusy] = useState(false);
  const ref = useRef(null);

  useEffect(() => { document.title = 'Reset your password · CalCorners'; }, []);

  async function onSubmit(e) {
    e.preventDefault();
    setFormError('');
    const value = email.trim();
    if (!value) {
      setError('Enter the email you signed up with');
      return ref.current?.focus();
    }
    setError('');
    setBusy(true);
    try {
      await api('/auth/forgot-password', { method: 'POST', body: { email: value } });
      setSentTo(value);
    } catch (err) {
      setFormError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (sentTo) {
    return (
      <AuthLayout>
        <div className="stack-2" role="status">
          <h1 className="display-28">Check your email</h1>
          <p className="body-16 secondary break-anywhere">
            If <span className="medium" style={{ color: 'var(--color-text)' }}>{sentTo}</span> has an account, we sent a link to reset your password. It expires in 30 minutes.
          </p>
        </div>
        <p className="body-14 secondary">Nothing after a few minutes? Check your spam folder, or <button type="button" className="link-button" onClick={() => setSentTo('')}>try a different email</button>.</p>
        {import.meta.env.DEV && (
          <p className="body-14 dev-note">Running locally: emails don’t really send. Open the <Link to="/dev/inbox">dev inbox</Link> to get the link.</p>
        )}
        <Link to="/signin" className="btn btn--secondary">Back to sign in</Link>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <div className="stack-2">
        <h1 className="display-28">Forgot your password?</h1>
        <p className="body-14 secondary">Enter your Berkeley email and we’ll send you a link to choose a new one.</p>
      </div>
      <form className="stack-4" onSubmit={onSubmit} noValidate>
        {formError && <p className="form-alert" role="alert">{formError}</p>}
        <Field label="Berkeley email" error={error}>
          {(a) => <TextInput {...a} ref={ref} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" autoCapitalize="none" spellCheck="false" placeholder="oski@berkeley.edu" />}
        </Field>
        <button type="submit" className="btn btn--primary btn--block" disabled={busy} aria-busy={busy || undefined}>
          {busy ? 'Sending…' : 'Send reset link'}
        </button>
      </form>
      <p className="body-14 secondary">
        Remembered it? <Link to="/signin">Sign in</Link>
      </p>
    </AuthLayout>
  );
}
