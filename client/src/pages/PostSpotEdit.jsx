import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import AppShell from '../components/AppShell.jsx';
import SpotForm from '../components/spots/SpotForm.jsx';
import { EmptyState, ErrorState } from '../components/States.jsx';
import { api } from '../lib/api.js';
import '../styles/discover.css';
import '../styles/spot-form.css';

/** /spots/:id/edit: the poster edits their spot with the same steps as posting (everything except the pin). */
export default function PostSpotEdit() {
  const { id } = useParams();
  const [state, setState] = useState({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    setState({ status: 'loading' });
    api(`/spots/${id}`, { signal: ctrl.signal })
      .then((d) => setState({ status: 'ready', spot: d.spot }))
      .catch((err) => { if (err.name !== 'AbortError') setState({ status: err.status === 404 ? 'missing' : 'error', error: err.message }); });
    return () => ctrl.abort();
  }, [id, attempt]);

  useEffect(() => { if (state.status !== 'ready') document.title = 'Edit spot · CalSpots'; }, [state.status]);

  const back = (
    <Link to={`/spots/${id}`} className="sd__back">
      <ArrowLeft aria-hidden="true" />
      Back to the spot
    </Link>
  );

  let body;
  if (state.status === 'loading') {
    body = (
      <div className="sf" aria-busy="true" aria-label="Loading spot">
        {back}
        <span className="skeleton sf-skel-bar" />
        <span className="skeleton skeleton--title" style={{ height: 28, width: '45%' }} />
        <span className="skeleton sf-skel-map" />
      </div>
    );
  } else if (state.status === 'missing') {
    body = (
      <div className="sf">
        {back}
        <EmptyState title="We couldn’t find that spot" action={<Link to="/discover" className="btn btn--secondary">Back to Discover</Link>}>
          It may have been deleted, or the link is missing a character.
        </EmptyState>
      </div>
    );
  } else if (state.status === 'error') {
    body = (
      <div className="sf">
        {back}
        <ErrorState title="This spot didn’t load" onRetry={() => setAttempt((n) => n + 1)}>{state.error}</ErrorState>
      </div>
    );
  } else if (!state.spot.isMine) {
    body = (
      <div className="sf">
        {back}
        <EmptyState title="Only the student who posted this spot can edit it" action={<Link to={`/spots/${id}`} className="btn btn--secondary">Suggest a fix instead</Link>}>
          You can still update its hours, add photos, fix its features or report it closed from the spot’s page.
        </EmptyState>
      </div>
    );
  } else {
    body = <SpotForm key={state.spot.id} mode="edit" original={state.spot} />;
  }

  return (
    <AppShell>
      <div className="container container--narrow">{body}</div>
    </AppShell>
  );
}
