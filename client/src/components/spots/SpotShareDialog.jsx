import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check } from 'lucide-react';
import Avatar from '../Avatar.jsx';
import Modal from '../Modal.jsx';
import { EmptyState, ErrorState } from '../States.jsx';
import { useToast } from '../Toast.jsx';
import { api, cached } from '../../lib/api.js';

/** Posts a spot into a group chat as a spot card (the same message the chat's own spot picker sends). */
export async function shareSpotToGroup(groupId, spotId) {
  const clientId = `spot-${spotId}-${groupId}`.slice(0, 64); // stable, so a double tap can't post it twice
  return api(`/groups/${groupId}/messages`, { method: 'POST', body: { clientId, type: 'spot', spotId } });
}

/**
 * "Share to a group chat": pick one of your chats (groups and direct chats, GET /api/groups/mine) and the spot is
 * posted there as a card. Same layout as the post ShareDialog in components/posts.
 */
export default function SpotShareDialog({ spot, onClose }) {
  const toast = useToast();
  const hit = cached('/groups/mine');
  const [state, setState] = useState(hit ? { status: 'ready', groups: hit.groups || [] } : { status: 'loading', groups: [] });
  const [attempt, setAttempt] = useState(0);
  const [chosen, setChosen] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const ctrl = new AbortController();
    api('/groups/mine', { signal: ctrl.signal })
      .then((d) => setState({ status: 'ready', groups: d.groups || [] }))
      .catch((err) => { if (err.name !== 'AbortError') setState((s) => (s.status === 'ready' ? s : { status: 'error', groups: [], error: err.message })); });
    return () => ctrl.abort();
  }, [attempt]);

  const send = async () => {
    const g = state.groups.find((x) => x.id === chosen);
    if (!g) { setError('Choose a chat.'); return; }
    setBusy(true);
    setError('');
    try {
      await shareSpotToGroup(g.id, spot.id);
      toast(`Sent ${spot.name} to ${g.name}`);
      onClose();
    } catch (err) {
      setBusy(false);
      setError(err.status === 403 ? 'You can’t send messages in that chat.' : err.message);
    }
  };

  return (
    <Modal
      title="Share to a chat"
      onClose={onClose}
      size="sm"
      footer={state.status === 'ready' && state.groups.length > 0 ? (
        <>
          <button type="button" className="btn btn--secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn--primary" onClick={send} disabled={busy || !chosen} aria-busy={busy || undefined}>{busy ? 'Sending…' : 'Send'}</button>
        </>
      ) : null}
    >
      {state.status === 'loading' && (
        <div className="share-list" aria-busy="true" role="status" aria-label="Loading your chats">
          {[0, 1, 2].map((i) => <span key={i} className="skeleton share-skel" />)}
        </div>
      )}
      {state.status === 'error' && <ErrorState title="Your chats didn’t load" onRetry={() => setAttempt((n) => n + 1)}>{state.error}</ErrorState>}
      {state.status === 'ready' && !state.groups.length && (
        <EmptyState title="No chats yet" action={<Link to="/groups" className="btn btn--secondary" onClick={onClose}>Find a group</Link>}>
          Join a group or message a friend, then you can send spots there.
        </EmptyState>
      )}
      {state.status === 'ready' && state.groups.length > 0 && (
        <div className="stack-2">
          <p className="body-14 secondary">{spot.name} is posted as a card the chat can open.</p>
          <ul className="share-list" role="radiogroup" aria-label="Chats">
            {state.groups.map((g) => (
              <li key={g.id}>
                <button type="button" role="radio" aria-checked={chosen === g.id} className="share-row" onClick={() => { setChosen(g.id); setError(''); }}>
                  <Avatar person={{ avatar: g.photo, firstName: g.name }} size={32} />
                  <span className="share-row__text">
                    <span className="share-row__name">{g.name}</span>
                    {!g.isDirect && <span className="label-12 secondary">{g.memberCount === 1 ? '1 member' : `${g.memberCount || 0} members`}</span>}
                  </span>
                  {chosen === g.id && <Check className="share-row__check" aria-hidden="true" />}
                </button>
              </li>
            ))}
          </ul>
          {error && <p className="field__hint field__hint--error" role="alert">{error}</p>}
        </div>
      )}
    </Modal>
  );
}
