import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import AuthLayout from '../components/AuthLayout.jsx';
import { Field, PasswordInput, TextInput } from '../components/Field.jsx';
import { useAuth } from '../auth/AuthContext.jsx';
import { useToast } from '../components/Toast.jsx';

export default function SignIn() {
  const { signIn } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const idRef = useRef(null);
  const pwRef = useRef(null);

  useEffect(() => { document.title = 'Sign in · CalCorners'; }, []);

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
      const user = await signIn(identifier.trim(), password);
      toast(`Welcome back, ${user.firstName}.`);
      navigate(location.state?.from || '/map', { replace: true });
    } catch (err) {
      setFormError(err.message);
      setPassword('');
      pwRef.current?.focus();
    } finally {
      setBusy(false);
    }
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
        New to CalCorners? <Link to="/signup">Create an account</Link>
      </p>
    </AuthLayout>
  );
}
