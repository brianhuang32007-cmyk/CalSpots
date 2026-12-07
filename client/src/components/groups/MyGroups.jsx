import { useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { BellOff, Pin, Search } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext.jsx';
import { EmptyState, ErrorState } from '../States.jsx';
import { GroupAvatar, GroupSkeleton } from './ui.jsx';
import { listTime } from './groupsApi.js';
import { loadMine, useMyGroups } from './groupsStore.js';

const fold = (s) => (s || '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

/** One conversation in My groups: picture, name, last message, time, unread count, pin and mute marks. */
export function GroupRow({ group: g, active }) {
  const { user } = useAuth();
  const unread = g.unread > 0;
  const lm = g.lastMessage;
  const preview = lm
    ? `${lm.senderName && !g.isDirect ? `${lm.senderName}: ` : lm.senderName === 'You' ? 'You: ' : ''}${lm.preview || ''}`
    : g.isDirect ? `Say hi to ${(g.other?.name || g.name).split(' ')[0]}` : 'No messages yet';
  return (
    <Link
      to={`/groups/${g.id}`}
      className={`gr-row ${active ? 'is-active' : ''} ${unread && !g.muted ? 'is-unread' : ''}`}
      aria-current={active ? 'page' : undefined}
    >
      <GroupAvatar group={g} size={40} />
      <span className="gr-row__text">
        <span className="gr-row__line">
          <span className="gr-row__name">{g.name}</span>
          {lm?.at && <time className="gr-row__time" dateTime={lm.at}>{listTime(lm.at, user?.settings?.appearance)}</time>}
        </span>
        <span className="gr-row__line">
          <span className={`gr-row__preview ${lm ? '' : 'gr-row__preview--empty'}`}>{preview}</span>
          <span className="gr-row__marks">
            {g.pinned && <Pin className="gr-row__icon" aria-hidden="true" />}
            {g.pinned && <span className="visually-hidden">, pinned</span>}
            {g.muted && <BellOff className="gr-row__icon" aria-hidden="true" />}
            {g.muted && <span className="visually-hidden">, muted</span>}
            {unread && g.mentioned && <span className="gr-row__at" aria-hidden="true">@</span>}
            {unread && (
              <span className={`gr-unread ${g.muted ? 'gr-unread--muted' : ''}`}>
                <span aria-hidden="true">{g.unread > 99 ? '99+' : g.unread}</span>
                <span className="visually-hidden">, {g.unread} unread{g.mentioned ? ', you were mentioned' : ''}</span>
              </span>
            )}
          </span>
        </span>
      </span>
    </Link>
  );
}

export default function MyGroups({ activeId, onDiscover }) {
  const mine = useMyGroups();
  const [filter, setFilter] = useState('');
  const filterId = useId();
  const shown = useMemo(() => {
    const q = fold(filter.trim());
    if (!q) return mine.groups;
    return mine.groups.filter((g) => fold(`${g.name} ${g.topic || ''} ${g.other?.username || ''}`).includes(q));
  }, [mine.groups, filter]);

  if (mine.status === 'loading' || mine.status === 'idle') return <GroupSkeleton count={6} label="Loading your groups" />;
  if (mine.status === 'error') {
    return <ErrorState title="Your groups didn’t load" onRetry={() => loadMine()}>{mine.error}</ErrorState>;
  }
  if (!mine.groups.length) {
    return (
      <EmptyState
        title="No groups yet"
        action={<button type="button" className="btn btn--secondary" onClick={onDiscover}>Browse groups</button>}
      >
        Start one for a class or your usual study crew, or join one that meets near you.
      </EmptyState>
    );
  }
  return (
    <div className="gr-mine">
      {mine.groups.length > 6 && (
        <div className="search gr-filter">
          <label htmlFor={filterId} className="visually-hidden">Search your groups</label>
          <Search aria-hidden="true" />
          <input id={filterId} className="input" type="search" placeholder="Search your groups" value={filter} onChange={(e) => setFilter(e.target.value)} autoComplete="off" />
        </div>
      )}
      {shown.length ? (
        <ul className="gr-rows">
          {shown.map((g) => <li key={g.id}><GroupRow group={g} active={g.id === activeId} /></li>)}
        </ul>
      ) : (
        <p className="gr-hint">No groups match “{filter.trim()}”.</p>
      )}
    </div>
  );
}
