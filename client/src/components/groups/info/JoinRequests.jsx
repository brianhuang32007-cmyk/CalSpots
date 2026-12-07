import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import Avatar from '../../Avatar.jsx';
import { ErrorState } from '../../States.jsx';
import { useToast } from '../../Toast.jsx';
import { cached } from '../../../lib/api.js';
import { ago, groupsApi, plural } from '../groupsApi.js';
import { loadDetail, patchGroup } from '../groupsStore.js';

const nameOf = (p) => p.name || `@${p.username}`;

/** Admins: people asking to join, with mutual friends, to approve or decline. */
export default function JoinRequests({ group: g }) {
  const toast = useToast();
  const path = `/groups/${g.id}/requests`;
  const [state, setState] = useState(() => (cached(path) ? { status: 'ready', requests: cached(path).requests || [] } : { status: 'loading', requests: [] }));
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    groupsApi.requests(g.id, { signal: ctrl.signal })
      .then((d) => setState({ status: 'ready', requests: d.requests || [] }))
      .catch((err) => { if (err.name !== 'AbortError') setState((s) => (s.status === 'ready' ? s : { status: 'error', requests: [], error: err.message })); });
    return () => ctrl.abort();
  }, [g.id, attempt]);

  // Public groups have no requests to review; only show the section there if something is waiting.
  if (g.privacy === 'public' && state.status !== 'error' && !state.requests.length) return null;

  const decide = async (r, approve) => {
    const before = state.requests;
    setState((s) => ({ ...s, requests: s.requests.filter((x) => x.id !== r.id) }));
    try {
      await (approve ? groupsApi.approve(g.id, r.id) : groupsApi.decline(g.id, r.id));
      toast(approve ? `${nameOf(r.user)} joined the group` : `Declined ${nameOf(r.user)}’s request`);
      if (approve) { patchGroup(g.id, (x) => ({ memberCount: x.memberCount + 1 })); loadDetail(g.id, { quiet: true }); }
    } catch (err) {
      setState((s) => ({ ...s, requests: before }));
      toast(err.status === 0 ? err.message : `Couldn’t ${approve ? 'approve' : 'decline'} the request. ${err.message}`);
    }
  };

  return (
    <section className="gr-info__section" aria-labelledby="gr-requests">
      <h3 className="gr-info__title" id="gr-requests">Join requests {state.requests.length > 0 && <span className="gr-info__count">{state.requests.length}</span>}</h3>
      {state.status === 'loading' && <p className="gr-hint" role="status">Loading requests…</p>}
      {state.status === 'error' && <ErrorState title="Requests didn’t load" onRetry={() => { setState({ status: 'loading', requests: [] }); setAttempt((n) => n + 1); }}>{state.error}</ErrorState>}
      {state.status === 'ready' && !state.requests.length && <p className="gr-hint">No one is waiting. Requests from Discover show up here.</p>}
      {state.requests.length > 0 && (
        <ul className="gr-members">
          {state.requests.map((r) => (
            <li key={r.id} className="gr-member gr-member--request">
              <span className="gr-member__av"><Avatar person={r.user} size={32} /></span>
              <span className="gr-member__text">
                <Link to={`/u/${encodeURIComponent(r.user.username)}`} className="gr-member__name">{nameOf(r.user)}</Link>
                <span className="gr-member__sub">{[r.user.mutualCount ? plural(r.user.mutualCount, 'mutual friend') : null, `asked ${ago(r.at)}`].filter(Boolean).join(' · ')}</span>
              </span>
              <span className="gr-member__actions">
                <button type="button" className="btn btn--primary btn--sm" onClick={() => decide(r, true)}>Approve</button>
                <button type="button" className="btn btn--secondary btn--sm" onClick={() => decide(r, false)}>Decline</button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
