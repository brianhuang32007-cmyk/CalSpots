import { useEffect, useId, useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { useAuth } from '../../../auth/AuthContext.jsx';
import { useToast } from '../../Toast.jsx';
import { EmptyState, ErrorState } from '../../States.jsx';
import Menu from '../../friends/Menu.jsx';
import PersonRow, { PersonSkeleton } from '../../friends/PersonRow.jsx';
import { cached } from '../../../lib/api.js';
import { friendsApi } from '../../friends/friendsApi.js';
import { sentAgo } from '../../friends/friendsApi.js';
import { Check } from 'lucide-react';
import usePaged from '../search/usePaged.js';
import PagedFooter from '../search/PagedFooter.jsx';
import { tablesApi } from '../tables/tablesApi.js';
import ActionDialog from './ActionDialog.jsx';

const ROLE = { owner: 'Owner', moderator: 'Moderator' };
const banLine = (m) => [m.banUntil ? `Until ${new Date(m.banUntil).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}` : 'Forever', m.banReason ? `“${m.banReason}”` : null].filter(Boolean).join(' · ');

/**
 * People: join requests (private Tables), invites, the member list (approve posters in restricted Tables, ban) and
 * current bans with Unban.
 */
export default function ModMembers({ table, onRequestsChange }) {
  const [bans, setBans] = useState(0); // bumped after a ban so the Banned list reloads
  return (
    <div className="mod-stack">
      <Requests table={table} onRequestsChange={onRequestsChange} />
      <Invite table={table} />
      <Members table={table} onBanned={() => setBans((n) => n + 1)} />
      <Bans table={table} key={bans} />
    </div>
  );
}

function Requests({ table, onRequestsChange }) {
  const toast = useToast();
  const paged = usePaged(`${tablesApi.path(table.handle)}/requests`, { pick: (d) => d?.requests || [] });
  const [busy, setBusy] = useState(null);
  useEffect(() => { if (paged.status === 'ready') onRequestsChange?.(paged.items.length); }, [paged.status, paged.items.length]); // eslint-disable-line react-hooks/exhaustive-deps
  if (table.type !== 'private' && paged.status === 'ready' && !paged.items.length) return null;

  const answer = async (r, approve) => {
    setBusy(r.id);
    try {
      if (approve) await tablesApi.approveRequest(table.handle, r.user.id);
      else await tablesApi.declineRequest(table.handle, r.user.id);
      paged.setItems((list) => list.filter((x) => x.id !== r.id));
      toast(approve ? `${r.user.name || r.user.username} joined t/${table.handle}` : 'Request declined');
    } catch (err) {
      toast(err.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="mod-sec" aria-labelledby="mod-req-title">
      <header className="mod-sec__head"><h2 className="display-20" id="mod-req-title">Join requests</h2></header>
      {paged.status === 'loading' && <PersonSkeleton count={2} />}
      {paged.status === 'error' && <ErrorState title="Requests didn’t load" onRetry={paged.retry}>{paged.error}</ErrorState>}
      {paged.status === 'ready' && !paged.items.length && <p className="body-14 secondary">No one is waiting. Requests to join show up here.</p>}
      {paged.items.length > 0 && (
        <ul className="person-list">
          {paged.items.map((r) => (
            <li key={r.id}>
              <PersonRow person={r.user} stack detail={sentAgo(r.requestedAt).replace('Sent', 'Asked')}
                trailing={(
                  <span className="tb-join-group">
                    <button type="button" className="btn btn--primary btn--sm" disabled={busy === r.id} onClick={() => answer(r, true)}>Approve</button>
                    <button type="button" className="btn btn--ghost btn--sm" disabled={busy === r.id} onClick={() => answer(r, false)}>Decline</button>
                  </span>
                )} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Invite({ table }) {
  const toast = useToast();
  const [picked, setPicked] = useState([]);
  const [names, setNames] = useState('');
  const [busy, setBusy] = useState(false);
  const id = useId();
  const typed = names.split(/[\s,]+/).map((n) => n.replace(/^@/, '').trim()).filter(Boolean);
  const all = [...new Set([...picked.map((p) => p.username), ...typed])];

  const send = async (e) => {
    e.preventDefault();
    if (!all.length) return;
    setBusy(true);
    try {
      const d = await tablesApi.invite(table.handle, all.slice(0, 20));
      const sent = d.invited?.length || 0;
      const skipped = d.skipped || [];
      const why = { member: 'already a member', banned: 'banned', already_invited: 'already invited', not_found: 'not found' };
      toast([sent ? `Invited ${sent} ${sent === 1 ? 'person' : 'people'}` : 'No invites sent', skipped.length ? `Skipped ${skipped.map((s) => `@${s.username} (${why[s.reason] || s.reason})`).join(', ')}` : null].filter(Boolean).join('. '));
      setPicked([]);
      setNames('');
    } catch (err) {
      toast(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mod-sec" aria-labelledby={`${id}-t`}>
      <header className="mod-sec__head">
        <h2 className="display-20" id={`${id}-t`}>Invite people</h2>
        <p className="body-14 secondary">{table.type === 'private' ? 'Invites are the main way into a private Table.' : 'They get a notification with a link to join.'} Up to 20 at a time.</p>
      </header>
      <form className="stack-4" onSubmit={send}>
        <FriendChips selected={picked} onChange={setPicked} />
        <div className="field">
          <label className="field__label" htmlFor={`${id}-u`}>Or type usernames</label>
          <input id={`${id}-u`} className="input" value={names} onChange={(e) => setNames(e.target.value)} placeholder="@maya_o, @dev.kapoor" autoCapitalize="none" spellCheck="false" />
        </div>
        <div><button type="submit" className="btn btn--secondary" disabled={busy || !all.length}>{busy ? 'Sending…' : all.length ? `Invite ${all.length}` : 'Invite'}</button></div>
      </form>
    </section>
  );
}

function Members({ table, onBanned }) {
  const { user } = useAuth();
  const toast = useToast();
  const paged = usePaged(`${tablesApi.path(table.handle)}/members`, { pick: (d) => d?.members || [] });
  const [dialog, setDialog] = useState(null);
  const restricted = table.type === 'restricted';
  const isOwner = !!table.permissions?.isOwner;

  const setPoster = async (m, allow) => {
    paged.setItems((list) => list.map((x) => (x.id === m.id ? { ...x, canPost: allow } : x)));
    try {
      await tablesApi.act(table.handle, { action: allow ? 'approve_poster' : 'revoke_poster', targetType: 'user', targetId: m.id });
      toast(allow ? `@${m.username} can post now` : `@${m.username} can no longer post`);
    } catch (err) {
      paged.setItems((list) => list.map((x) => (x.id === m.id ? { ...x, canPost: !allow } : x)));
      toast(err.message);
    }
  };
  const ban = (m) => setDialog({
    title: `Ban @${m.username} from t/${table.handle}?`, confirmLabel: 'Ban', danger: true, ban: true,
    body: 'They leave the Table and can’t post, comment or vote here until the ban ends.',
    reasonHint: 'Shown to them with the ban.',
    run: async ({ reason, banDays }) => {
      await tablesApi.act(table.handle, { action: 'ban', targetType: 'user', targetId: m.id, reason, banDays });
      paged.setItems((list) => list.filter((x) => x.id !== m.id));
      toast(`Banned @${m.username}`);
      onBanned?.();
    },
  });

  return (
    <section className="mod-sec" aria-labelledby="mod-mem-title">
      <header className="mod-sec__head">
        <h2 className="display-20" id="mod-mem-title">Members</h2>
        {restricted && <p className="body-14 secondary">This Table is restricted: members read and comment, and only the people you approve can post.</p>}
      </header>
      {paged.status === 'loading' && <PersonSkeleton count={4} />}
      {paged.status === 'error' && <ErrorState title="Members didn’t load" onRetry={paged.retry}>{paged.error}</ErrorState>}
      {paged.status === 'ready' && !paged.items.length && <EmptyState title="No members yet." />}
      {paged.items.length > 0 && (
        <ul className="person-list">
          {paged.items.map((m) => {
            const self = m.id === user?.id || m.relationship?.status === 'self';
            const canAct = !self && m.role !== 'owner' && (m.role !== 'moderator' || isOwner);
            const items = [
              restricted && m.role === 'member' && (m.canPost ? { label: 'Revoke posting', onSelect: () => setPoster(m, false) } : { label: 'Approve to post', onSelect: () => setPoster(m, true) }),
              canAct && { label: 'Ban from Table', danger: true, onSelect: () => ban(m) },
            ].filter(Boolean);
            const detail = [ROLE[m.role], restricted && m.role === 'member' ? (m.canPost ? 'Approved to post' : 'Can’t post yet') : null].filter(Boolean).join(' · ');
            return (
              <li key={m.id}>
                <PersonRow person={m} hideMutual detail={detail || null}
                  trailing={items.length ? (
                    <Menu label={`Actions for @${m.username}`} items={items}
                      trigger={(props) => <button {...props} className="icon-btn" aria-label={`Actions for @${m.username}`}><MoreHorizontal aria-hidden="true" /></button>} />
                  ) : null} />
              </li>
            );
          })}
        </ul>
      )}
      <PagedFooter paged={paged} label="More members" />
      {dialog && <ActionDialog {...dialog} onConfirm={dialog.run} onClose={() => setDialog(null)} />}
    </section>
  );
}

function Bans({ table }) {
  const toast = useToast();
  const paged = usePaged(`${tablesApi.path(table.handle)}/members?status=banned`, { pick: (d) => d?.members || [] });
  const [busy, setBusy] = useState(null);
  const unban = async (m) => {
    setBusy(m.id);
    try {
      await tablesApi.act(table.handle, { action: 'unban', targetType: 'user', targetId: m.id });
      paged.setItems((list) => list.filter((x) => x.id !== m.id));
      toast(`Unbanned @${m.username}`);
    } catch (err) {
      toast(err.message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="mod-sec" aria-labelledby="mod-bans-title">
      <header className="mod-sec__head"><h2 className="display-20" id="mod-bans-title">Banned</h2></header>
      {paged.status === 'loading' && <PersonSkeleton count={1} />}
      {paged.status === 'error' && <ErrorState title="Bans didn’t load" onRetry={paged.retry}>{paged.error}</ErrorState>}
      {paged.status === 'ready' && !paged.items.length && <p className="body-14 secondary">No one is banned. Ban people from the member list or the reports queue.</p>}
      {paged.items.length > 0 && (
        <ul className="person-list">
          {paged.items.map((m) => (
            <li key={m.id}>
              <PersonRow person={m} hideMutual stack detail={banLine(m)}
                trailing={<button type="button" className="btn btn--secondary btn--sm" disabled={busy === m.id} onClick={() => unban(m)}>Unban</button>} />
            </li>
          ))}
        </ul>
      )}
      <PagedFooter paged={paged} label="More" />
    </section>
  );
}

/** Your friends as toggle chips (search when there are many). selected: PersonCard[]. */
function FriendChips({ selected, onChange }) {
  const [friends, setFriends] = useState(() => cached('/friends?sort=recent')?.friends || null);
  const [q, setQ] = useState('');
  const id = useId();
  useEffect(() => { friendsApi.list().then((d) => setFriends(d.friends || [])).catch(() => setFriends((f) => f || [])); }, []);
  if (!friends) return <span className="skeleton skeleton--line" aria-hidden="true" />;
  if (!friends.length) return <p className="body-14 secondary">Add friends to pick them here, or type usernames below.</p>;
  const fold = (v) => (v || '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
  const shown = friends.filter((f) => !q.trim() || fold(`${f.name} ${f.username}`).includes(fold(q.trim()))).slice(0, 16);
  const on = (f) => selected.some((x) => x.id === f.id);
  return (
    <div className="field">
      <span className="field__label" id={`${id}-l`}>Friends</span>
      {friends.length > 8 && (
        <input className="input" type="search" placeholder="Search your friends" aria-label="Search your friends" value={q} onChange={(e) => setQ(e.target.value)} />
      )}
      <div className="pill-group" role="group" aria-labelledby={`${id}-l`}>
        {shown.map((f) => (
          <button key={f.id} type="button" className="pill" aria-pressed={on(f)} onClick={() => onChange(on(f) ? selected.filter((x) => x.id !== f.id) : [...selected, f])}>
            <Check className="pill__check" aria-hidden="true" />{f.name || f.username}
          </button>
        ))}
        {!shown.length && <span className="label-13 secondary">No friends match “{q.trim()}”.</span>}
      </div>
    </div>
  );
}
