import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useToast } from '../Toast.jsx';
import { EmptyState, ErrorState } from '../States.jsx';
import { GroupAvatar, GroupSkeleton } from './ui.jsx';
import { ago, groupsApi, plural } from './groupsApi.js';
import { loadInvites, loadMine, setInvites, useInvites } from './groupsStore.js';

const firstOf = (p) => (p?.name || p?.username || 'Someone').split(' ')[0];

function InviteRow({ group: g, line, actions }) {
  return (
    <div className="gr-drow gr-drow--stack">
      <GroupAvatar group={g} size={40} />
      <div className="gr-drow__text">
        <Link to={`/groups/${g.id}`} className="gr-drow__link"><span className="gr-drow__name">{g.name}</span></Link>
        <span className="gr-drow__meta">{[g.topic, plural(g.memberCount, 'member')].filter(Boolean).join(' · ')}</span>
        <span className="gr-drow__why">{line}</span>
      </div>
      <div className="gr-drow__trail">{actions}</div>
    </div>
  );
}

export default function Invites({ onDiscover }) {
  const inv = useInvites();
  const toast = useToast();
  const navigate = useNavigate();
  const [busy, setBusy] = useState({});

  const without = (key, id) => setInvites((s) => ({ [key]: s[key].filter((x) => x.id !== id) }));
  const putBack = (key, item) => setInvites((s) => ({ [key]: [...s[key].filter((x) => x.id !== item.id), item].sort((a, b) => new Date(b.at) - new Date(a.at)) }));

  const run = async (key, item, call, done, fail) => {
    if (busy[item.id]) return;
    setBusy((b) => ({ ...b, [item.id]: true }));
    without(key, item.id);
    try {
      await call();
      done?.();
    } catch (err) {
      putBack(key, item);
      toast(err.status === 0 ? err.message : `${fail} ${err.message}`);
    } finally {
      setBusy(({ [item.id]: _, ...b }) => b);
    }
  };

  const accept = (item) => run('received', item, () => groupsApi.acceptInvite(item.id), () => {
    loadMine({ quiet: true });
    toast(`Joined ${item.group.name}`);
    navigate(`/groups/${item.group.id}`);
  }, `Couldn’t join ${item.group.name}.`);
  const decline = (item) => run('received', item, () => groupsApi.declineInvite(item.id), () => toast(`Declined the invite to ${item.group.name}`), 'Couldn’t decline the invite.');
  const cancel = (item) => run('requests', item, () => groupsApi.cancelRequest(item.id), () => toast(`Request to join ${item.group.name} canceled`), 'Couldn’t cancel the request.');

  if (inv.status === 'loading' || inv.status === 'idle') return <GroupSkeleton count={3} label="Loading invites" />;
  if (inv.status === 'error') return <ErrorState title="Invites didn’t load" onRetry={() => loadInvites()}>{inv.error}</ErrorState>;

  return (
    <div className="gr-invites">
      <section className="gr-section" aria-labelledby="gr-inv-received">
        <h2 className="gr-section__title" id="gr-inv-received">Invitations</h2>
        {inv.received.length ? (
          <ul className="gr-rows">
            {inv.received.map((item) => (
              <li key={item.id}>
                <InviteRow
                  group={item.group}
                  line={`${firstOf(item.from)} invited you · ${ago(item.at)}`}
                  actions={(
                    <>
                      <button type="button" className="btn btn--primary btn--sm" onClick={() => accept(item)}>Accept</button>
                      <button type="button" className="btn btn--secondary btn--sm" onClick={() => decline(item)}>Decline</button>
                    </>
                  )}
                />
              </li>
            ))}
          </ul>
        ) : (
          <p className="gr-hint">No invitations right now. When a friend adds you to an invite-only or private group, it shows up here.</p>
        )}
      </section>

      <section className="gr-section" aria-labelledby="gr-inv-requests">
        <h2 className="gr-section__title" id="gr-inv-requests">Your requests</h2>
        {inv.requests.length ? (
          <ul className="gr-rows">
            {inv.requests.map((item) => (
              <li key={item.id}>
                <InviteRow
                  group={item.group}
                  line={`Asked ${ago(item.at)} · waiting for an admin`}
                  actions={<button type="button" className="btn btn--secondary btn--sm" onClick={() => cancel(item)}>Cancel request</button>}
                />
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="No pending requests" action={<button type="button" className="btn btn--secondary" onClick={onDiscover}>Browse groups</button>}>
            Ask to join an invite-only group from Discover and you can follow it here.
          </EmptyState>
        )}
      </section>
    </div>
  );
}
