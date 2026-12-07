import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import AppShell from '../components/AppShell.jsx';
import { EmptyState } from '../components/States.jsx';
import { api } from '../lib/api.js';

export function ComingNext({ title, children }) {
  useEffect(() => { document.title = `${title} · CalSpots`; }, [title]);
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
  useEffect(() => { document.title = 'Page not found · CalSpots'; }, []);
  return (
    <div className="container container--narrow not-found">
      <EmptyState title="That page isn’t here" action={<Link to="/" className="btn btn--secondary">Go to CalSpots</Link>}>
        The link might be old, or the address has a typo.
      </EmptyState>
    </div>
  );
}

export function DevInbox() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    document.title = 'Dev inbox · CalSpots';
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
