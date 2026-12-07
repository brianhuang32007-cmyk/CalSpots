import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import AppShell from '../components/AppShell.jsx';
import SpotRow from '../components/SpotRow.jsx';
import { EmptyState, ErrorState, SkeletonRows } from '../components/States.jsx';
import { api, cached } from '../lib/api.js';
import { categoryLabel, spotOpenState } from '../lib/spots.js';

/** Spots the student saved from the map. Collections (named lists) come later. */
export default function Saved() {
  const navigate = useNavigate();
  const [state, setState] = useState(() => {
    const hit = cached('/me/saved');
    return hit ? { status: 'ready', spots: hit.spots } : { status: 'loading', spots: [] };
  });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => { document.title = 'Saved · CalSpots'; }, []);
  useEffect(() => {
    const ctrl = new AbortController();
    api('/me/saved', { signal: ctrl.signal })
      .then((d) => setState({ status: 'ready', spots: d.spots }))
      .catch((err) => { if (err.name !== 'AbortError') setState((s) => (s.status === 'ready' ? s : { status: 'error', spots: [], error: err.message })); });
    return () => ctrl.abort();
  }, [attempt]);

  return (
    <AppShell>
      <div className="container container--narrow stack-6">
        <header className="stack-2">
          <h1 className="display-28">Saved</h1>
          <p className="body-14 secondary">Spots you saved from the map. Collections, for sorting them into lists, are coming next.</p>
        </header>
        {state.status === 'loading' && <SkeletonRows count={3} />}
        {state.status === 'error' && <ErrorState title="Your saved spots didn’t load" onRetry={() => setAttempt((n) => n + 1)}>{state.error}</ErrorState>}
        {state.status === 'ready' && !state.spots.length && (
          <EmptyState title="Nothing saved yet" action={<Link to="/map" className="btn btn--secondary">Browse the map</Link>}>
            Tap a pin on the map and choose Save to keep a spot here for later.
          </EmptyState>
        )}
        {state.status === 'ready' && state.spots.length > 0 && (
          <ul className="spot-list">
            {state.spots.map((s) => (
              <li key={s.id}>
                <SpotRow spot={s} meta={[categoryLabel(s.category, s.categoryOther), spotOpenState(s).label].filter(Boolean).join(' · ')} onClick={() => navigate(`/map?spot=${s.id}`)} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </AppShell>
  );
}
