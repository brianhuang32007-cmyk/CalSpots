import { useEffect, useId, useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import Avatar from '../Avatar.jsx';
import { ErrorState } from '../States.jsx';
import { PersonSkeleton } from '../friends/PersonRow.jsx';
import { friendsApi } from '../friends/friendsApi.js';
import { cached } from '../../lib/api.js';

const fold = (s) => (s || '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

/**
 * Pick friends to add: search, tick several, see who's picked. Only friends are offered, because people who
 * aren't friends can only be added if they allow it; an invite link covers everyone else.
 * selected: PersonCard[]; excludeIds: Set of user ids already in the group.
 */
export default function FriendPicker({ selected, onChange, excludeIds, autoFocus = false }) {
  const [state, setState] = useState(() => (cached('/friends?sort=recent') ? { status: 'ready', friends: cached('/friends?sort=recent').friends } : { status: 'loading', friends: [] }));
  const [attempt, setAttempt] = useState(0);
  const [q, setQ] = useState('');
  const searchId = useId();
  useEffect(() => {
    const ctrl = new AbortController();
    friendsApi.list({ signal: ctrl.signal })
      .then((d) => setState({ status: 'ready', friends: d.friends }))
      .catch((err) => { if (err.name !== 'AbortError') setState((s) => (s.status === 'ready' ? s : { status: 'error', friends: [], error: err.message })); });
    return () => ctrl.abort();
  }, [attempt]);

  const pool = useMemo(() => state.friends.filter((f) => !excludeIds?.has(f.id)), [state.friends, excludeIds]);
  const shown = useMemo(() => {
    const t = fold(q.trim());
    return t ? pool.filter((f) => fold(`${f.name || ''} ${f.username}`).includes(t)) : pool;
  }, [pool, q]);
  const picked = new Set(selected.map((p) => p.id));
  const toggle = (f) => onChange(picked.has(f.id) ? selected.filter((p) => p.id !== f.id) : [...selected, f]);

  return (
    <div className="gr-picker">
      {selected.length > 0 && (
        <ul className="pill-group gr-picker__chosen" aria-label="Picked">
          {selected.map((p) => (
            <li key={p.id} className="pill">
              <Avatar person={p} size={24} />
              <span className="truncate gr-picker__chip-name">{p.name || p.username}</span>
              <button type="button" className="pill__remove" onClick={() => toggle(p)} aria-label={`Remove ${p.name || p.username}`}><X aria-hidden="true" /></button>
            </li>
          ))}
        </ul>
      )}
      <div className="search">
        <label htmlFor={searchId} className="visually-hidden">Search your friends</label>
        <Search aria-hidden="true" />
        <input id={searchId} className="input" type="search" placeholder="Search your friends" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" autoFocus={autoFocus} />
      </div>
      {state.status === 'loading' && <PersonSkeleton count={3} label="Loading your friends" />}
      {state.status === 'error' && <ErrorState title="Your friends didn’t load" onRetry={() => { setState({ status: 'loading', friends: [] }); setAttempt((n) => n + 1); }}>{state.error}</ErrorState>}
      {state.status === 'ready' && !pool.length && (
        <p className="gr-hint">{state.friends.length ? 'All your friends are already in this group.' : 'You haven’t added any friends yet. You can share an invite link once the group exists.'}</p>
      )}
      {state.status === 'ready' && pool.length > 0 && !shown.length && <p className="gr-hint">No friends match “{q.trim()}”.</p>}
      {shown.length > 0 && (
        <ul className="gr-picker__list">
          {shown.map((f) => (
            <li key={f.id}>
              <label className="gr-picker__row">
                <input type="checkbox" checked={picked.has(f.id)} onChange={() => toggle(f)} />
                <Avatar person={f} size={32} />
                <span className="gr-picker__text">
                  <span className="gr-picker__name">{f.name || f.username}</span>
                  {f.name && <span className="gr-picker__user">@{f.username}</span>}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
      <p className="gr-hint">Only friends show up here. Share an invite link for everyone else.</p>
    </div>
  );
}
