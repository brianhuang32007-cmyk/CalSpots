import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import AuthLayout from '../components/AuthLayout.jsx';
import { Field, PasswordInput, TextInput } from '../components/Field.jsx';
import { useAuth } from '../auth/AuthContext.jsx';
import { useToast } from '../components/Toast.jsx';
import { api } from '../lib/api.js';

export default function SignIn() {
  const { signIn, verifyTwoFactor } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [challenge, setChallenge] = useState(null); // { challengeId, sentTo }
  const [code, setCode] = useState('');
  const idRef = useRef(null);
  const pwRef = useRef(null);
  const codeRef = useRef(null);

  useEffect(() => { document.title = 'Sign in · CalSpots'; }, []);
  useEffect(() => { if (challenge) codeRef.current?.focus(); }, [challenge]);

  const done = (d) => {
    toast(d.reactivated ? `Welcome back, ${d.user.firstName}. Your account is active again.` : `Welcome back, ${d.user.firstName}.`);
    navigate(location.state?.from || '/map', { replace: true });
  };

  async function onSubmit(e) {
    e.preventDefault();
    const next = {};
    if (!identifier.trim()) next.identifier = 'Enter your email or username';
    if (!password) next.password = 'Enter your password';
    setErrors(next);
    setFormError('');
    if (next.identifier) return idRef.current?.focus();
    if (next.password) return pwRef.current?.focus();
    setBusy(true);
    try {
      const d = await signIn(identifier.trim(), password);
      if (d.twoFactor) setChallenge({ challengeId: d.challengeId, sentTo: d.sentTo });
      else done(d);
    } catch (err) {
      setFormError(err.message);
      setPassword('');
      pwRef.current?.focus();
    } finally {
      setBusy(false);
    }
  }

  async function onCode(e) {
    e.preventDefault();
    setFormError('');
    if (!/^\d{6}$/.test(code)) return setErrors({ code: 'Enter the 6-digit code from the email' });
    setBusy(true);
    try {
      done(await verifyTwoFactor(challenge.challengeId, code));
    } catch (err) {
      if (err.code === 'expired') { setChallenge(null); setCode(''); setFormError(err.message); }
      else setErrors({ code: err.fields?.code || err.message });
    } finally {
      setBusy(false);
    }
  }

  const resend = async () => {
    try {
      const d = await api('/auth/2fa/resend', { method: 'POST', body: { challengeId: challenge.challengeId } });
      setChallenge((c) => ({ ...c, challengeId: d.challengeId }));
      setCode('');
      toast('New code sent');
    } catch (err) {
      setChallenge(null);
      setFormError(err.message);
    }
  };

  if (challenge) {
    return (
      <AuthLayout>
        <div className="stack-2">
          <h1 className="display-28">Check your email</h1>
          <p className="body-14 secondary break-anywhere">Two-step verification is on. We sent a 6-digit code to {challenge.sentTo}. It expires in 10 minutes.</p>
        </div>
        <form className="stack-4" onSubmit={onCode} noValidate>
          <Field label="Code" error={errors.code}>
            {(a) => <TextInput {...a} ref={codeRef} className="input input--code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => { setCode(e.target.value.replace(/\D/g, '')); setErrors({}); }} />}
          </Field>
          <button type="submit" className="btn btn--primary btn--block" disabled={busy} aria-busy={busy || undefined}>{busy ? 'Checking…' : 'Sign in'}</button>
        </form>
        <p className="body-14 secondary row wrap">
          <button type="button" className="link-button" onClick={resend}>Send a new code</button>
          <span aria-hidden="true">·</span>
          <button type="button" className="link-button" onClick={() => { setChallenge(null); setCode(''); }}>Use a different account</button>
        </p>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <div className="stack-2">
        <h1 className="display-28">Sign in</h1>
        <p className="body-14 secondary">Pick up where you left off.</p>
      </div>
      <form className="stack-4" onSubmit={onSubmit} noValidate>
        {formError && <p className="form-alert" role="alert">{formError}</p>}
        <Field label="Email or username" error={errors.identifier}>
          {(a) => (
            <TextInput {...a} ref={idRef} value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck="false" />
          )}
        </Field>
        <Field label="Password" error={errors.password} labelAside={<Link to="/forgot-password" className="label-13">Forgot password?</Link>}>
          {(a) => <PasswordInput {...a} ref={pwRef} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />}
        </Field>
        <button type="submit" className="btn btn--primary btn--block" disabled={busy} aria-busy={busy || undefined}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      <p className="body-14 secondary">
        New to CalSpots? <Link to="/signup">Create an account</Link>
      </p>
    </AuthLayout>
  );
}
