import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import AppShell, { initials } from '../components/AppShell.jsx';
import { EmptyState } from '../components/States.jsx';
import { useAuth } from '../auth/AuthContext.jsx';
import { useToast } from '../components/Toast.jsx';
import { getThemePref, setThemePref } from '../lib/theme.js';
import { api } from '../lib/api.js';

const formatBirthday = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

function useSignOut() {
  const { signOut } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  return async () => {
    await signOut();
    toast('You’re signed out.');
    navigate('/', { replace: true });
  };
}

export function Profile() {
  const { user } = useAuth();
  const signOut = useSignOut();
  useEffect(() => { document.title = 'Profile · CalCorners'; }, []);
  const rows = [
    ['Berkeley email', user.email],
    ['Username', `@${user.username}`],
    ['Birthday', `${formatBirthday(user.birthday)} (only you can see this)`],
    ['Graduation year', user.gradYear ? `Class of ${user.gradYear}` : 'Not set'],
    ['Major', user.major || 'Not set'],
    ['Member since', new Date(user.createdAt).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })],
  ];
  return (
    <AppShell>
      <div className="container container--narrow">
        <header className="profile-head">
          <span className="avatar avatar--lg" aria-hidden="true">{initials(user)}</span>
          <div className="stack-1">
            <h1 className="display-28 break-anywhere">{user.firstName} {user.lastName}</h1>
            <p className="body-14 secondary">@{user.username}</p>
          </div>
        </header>
        <dl className="details">
          {rows.map(([k, val]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd className="break-anywhere">{val}</dd>
            </div>
          ))}
        </dl>
        <section className="section">
          <h2 className="display-20">Your spots and reviews</h2>
          <EmptyState title="Nothing here yet" action={<Link to="/map" className="btn btn--secondary">Browse the map</Link>}>
            Spots you post and reviews you write will show up here.
          </EmptyState>
        </section>
        <button type="button" className="btn btn--secondary" onClick={signOut}>Sign out</button>
      </div>
    </AppShell>
  );
}

export function Settings() {
  const [theme, setTheme] = useState(getThemePref);
  const signOut = useSignOut();
  useEffect(() => { document.title = 'Settings · CalCorners'; }, []);
  const choose = (t) => { setTheme(t); setThemePref(t); };
  return (
    <AppShell>
      <div className="container container--narrow stack-8">
        <h1 className="display-28">Settings</h1>
        <section className="settings-row">
          <div className="stack-1">
            <h2 className="body-16 medium" id="theme-label">Appearance</h2>
            <p className="body-14 secondary">System follows your device’s light or dark setting.</p>
          </div>
          <div className="segmented" role="radiogroup" aria-labelledby="theme-label">
            {['system', 'light', 'dark'].map((t) => (
              <span key={t}>
                <input type="radio" id={`theme-${t}`} name="theme" checked={theme === t} onChange={() => choose(t)} />
                <label htmlFor={`theme-${t}`}>{t[0].toUpperCase() + t.slice(1)}</label>
              </span>
            ))}
          </div>
        </section>
        <section className="settings-row">
          <div className="stack-1">
            <h2 className="body-16 medium">Password</h2>
            <p className="body-14 secondary">Forgot it or want a new one? We’ll email you a reset link.</p>
          </div>
          <Link to="/forgot-password" className="btn btn--secondary">Reset password</Link>
        </section>
        <section className="settings-row">
          <div className="stack-1">
            <h2 className="body-16 medium">Sign out</h2>
            <p className="body-14 secondary">Signs you out on this device.</p>
          </div>
          <button type="button" className="btn btn--secondary" onClick={signOut}>Sign out</button>
        </section>
      </div>
    </AppShell>
  );
}

export function ComingNext({ title, children }) {
  useEffect(() => { document.title = `${title} · CalCorners`; }, [title]);
  return (
    <AppShell>
      <div className="container container--narrow">
        <h1 className="display-28">{title}</h1>
        <EmptyState title="Coming next" action={<Link to="/map" className="btn btn--secondary">Back to the map</Link>}>
          {children}
        </EmptyState>
      </div>
    </AppShell>
  );
}

export function NotFound() {
  useEffect(() => { document.title = 'Page not found · CalCorners'; }, []);
  return (
    <div className="container container--narrow not-found">
      <EmptyState title="That page isn’t here" action={<Link to="/" className="btn btn--secondary">Go to CalCorners</Link>}>
        The link might be old, or the address has a typo.
      </EmptyState>
    </div>
  );
}

export function DevInbox() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    document.title = 'Dev inbox · CalCorners';
    api('/dev/inbox').then(setData).catch((e) => setError(e.message));
  }, []);
  return (
    <div className="container container--narrow dev-inbox">
      <h1 className="display-28">Dev inbox</h1>
      <p className="body-14 secondary">Only exists when running locally. Emails land here instead of being sent.</p>
      {error && <p className="form-alert" role="alert">{error}</p>}
      {data && data.messages.length === 0 && <EmptyState title="No emails yet">Request a password reset and it will show up here.</EmptyState>}
      {data?.messages.map((m) => (
        <article key={m.sentAt} className="dev-inbox__msg">
          <p className="label-12 secondary">To {m.to} · {new Date(m.sentAt).toLocaleTimeString()}</p>
          <p className="body-16 medium">{m.subject}</p>
          <pre className="body-14">{linkify(m.text)}</pre>
        </article>
      ))}
    </div>
  );
}

function linkify(text) {
  return text.split(/(https?:\/\/\S+)/g).map((part, i) =>
    /^https?:\/\//.test(part) ? <a key={i} href={part}>{part}</a> : part
  );
}
