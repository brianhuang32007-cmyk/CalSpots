import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { MoreHorizontal, UserPlus } from 'lucide-react';
import Avatar from '../../Avatar.jsx';
import Modal, { ConfirmDialog } from '../../Modal.jsx';
import Menu from '../../friends/Menu.jsx';
import { PersonSkeleton } from '../../friends/PersonRow.jsx';
import { ErrorState } from '../../States.jsx';
import { useToast } from '../../Toast.jsx';
import { cached } from '../../../lib/api.js';
import { can, groupsApi, isAdminRole } from '../groupsApi.js';
import { loadDetail, loadMine, patchGroup } from '../groupsStore.js';
import { RoleBadge } from '../ui.jsx';
import FriendPicker from '../FriendPicker.jsx';

const RANK = { owner: 0, admin: 1, member: 2 };
const order = (a, b) => (Number(!!b.online) - Number(!!a.online)) || (RANK[a.role] - RANK[b.role]) || (a.name || a.username).localeCompare(b.name || b.username);
const nameOf = (p) => p.name || `@${p.username}`;
const COLLAPSED = 8;

/** Members: online first, role badges, add people, and admin actions per person. */
export default function Members({ group: g }) {
  const toast = useToast();
  const path = `/groups/${g.id}/members`;
  const [state, setState] = useState(() => (cached(path) ? { status: 'ready', members: cached(path).members } : { status: 'loading', members: [] }));
  const [attempt, setAttempt] = useState(0);
  const [all, setAll] = useState(false);
  const [adding, setAdding] = useState(false);
  const [confirm, setConfirm] = useState(null); // { kind, member }
  const [busy, setBusy] = useState(false);
  const myRole = g.myMember?.role;
  const iAmAdmin = isAdminRole(myRole);

  const load = useCallback((signal) => groupsApi.members(g.id, { signal })
    .then((d) => setState({ status: 'ready', members: d.members }))
    .catch((err) => { if (err.name !== 'AbortError') setState((s) => (s.status === 'ready' ? s : { status: 'error', members: [], error: err.message })); }), [g.id]);
  useEffect(() => {
    const ctrl = new AbortController();
    load(ctrl.signal);
    return () => ctrl.abort();
  }, [load, attempt, g.memberCount]);

  const sorted = useMemo(() => [...state.members].sort(order), [state.members]);
  const shown = all ? sorted : sorted.slice(0, COLLAPSED);
  const memberIds = useMemo(() => new Set(state.members.map((m) => m.id)), [state.members]);

  /** Optimistic member change: apply locally, call the server, roll back with a toast on failure. */
  const change = async (apply, call, done, fail) => {
    const before = state.members;
    setState((s) => ({ ...s, members: apply(s.members) }));
    try {
      await call();
      if (done) toast(done);
      loadDetail(g.id, { quiet: true });
      return true;
    } catch (err) {
      setState((s) => ({ ...s, members: before }));
      toast(err.status === 0 ? err.message : `${fail} ${err.message}`);
      return false;
    }
  };

  const setRole = (m, role) => change(
    (list) => list.map((x) => (x.id === m.id ? { ...x, role } : x)),
    () => groupsApi.setRole(g.id, m.id, role),
    role === 'admin' ? `${nameOf(m)} is now an admin` : `${nameOf(m)} is no longer an admin`,
    'Couldn’t change their role.',
  );

  const runConfirm = async () => {
    const { kind, member: m } = confirm;
    setBusy(true);
    let ok;
    if (kind === 'remove') {
      ok = await change((list) => list.filter((x) => x.id !== m.id), () => groupsApi.removeMember(g.id, m.id), `Removed ${nameOf(m)}`, `Couldn’t remove ${nameOf(m)}.`);
      if (ok) patchGroup(g.id, (x) => ({ memberCount: Math.max(1, x.memberCount - 1) }));
    } else if (kind === 'ban') {
      ok = await change((list) => list.filter((x) => x.id !== m.id), () => groupsApi.ban(g.id, m.id), `Banned ${nameOf(m)}`, `Couldn’t ban ${nameOf(m)}.`);
      if (ok) patchGroup(g.id, (x) => ({ memberCount: Math.max(1, x.memberCount - 1) }));
    } else if (kind === 'transfer') {
      ok = await change(
        (list) => list.map((x) => (x.id === m.id ? { ...x, role: 'owner' } : x.role === 'owner' ? { ...x, role: 'admin' } : x)),
        () => groupsApi.transfer(g.id, m.id),
        `${nameOf(m)} owns the group now`,
        'Couldn’t transfer ownership.',
      );
      if (ok) { patchGroup(g.id, { role: 'admin' }); loadMine({ quiet: true }); }
    }
    setBusy(false);
    setConfirm(null);
  };

  const itemsFor = (m) => {
    const self = m.relationship?.status === 'self';
    if (self || !iAmAdmin || m.role === 'owner') return [];
    if (m.role === 'admin' && myRole !== 'owner') return [];
    return [
      m.role === 'member' ? { label: 'Make admin', onSelect: () => setRole(m, 'admin') } : { label: 'Remove as admin', onSelect: () => setRole(m, 'member') },
      myRole === 'owner' && { label: 'Make owner', onSelect: () => setConfirm({ kind: 'transfer', member: m }) },
      { label: 'Remove from group', danger: true, onSelect: () => setConfirm({ kind: 'remove', member: m }) },
      { label: 'Ban from group', danger: true, onSelect: () => setConfirm({ kind: 'ban', member: m }) },
    ].filter(Boolean);
  };

  return (
    <section className="gr-info__section" aria-labelledby="gr-members">
      <div className="gr-info__section-head">
        <h3 className="gr-info__title" id="gr-members">Members <span className="gr-info__count">{g.memberCount}</span></h3>
        {can(g, 'addMembers') && (
          <button type="button" className="btn btn--secondary btn--sm" onClick={() => setAdding(true)}><UserPlus aria-hidden="true" />Add people</button>
        )}
      </div>
      {state.status === 'loading' && <PersonSkeleton count={3} label="Loading members" />}
      {state.status === 'error' && <ErrorState title="Members didn’t load" onRetry={() => { setState({ status: 'loading', members: [] }); setAttempt((n) => n + 1); }}>{state.error}</ErrorState>}
      {state.status === 'ready' && (
        <ul className="gr-members">
          {shown.map((m) => {
            const items = itemsFor(m);
            const self = m.relationship?.status === 'self';
            return (
              <li key={m.id} className="gr-member">
                <span className="gr-member__av">
                  <Avatar person={m} size={32} />
                  {m.online && <span className="gr-online" aria-hidden="true" />}
                </span>
                <span className="gr-member__text">
                  <span className="gr-member__line">
                    {self ? <span className="gr-member__name">You</span> : <Link to={`/u/${encodeURIComponent(m.username)}`} className="gr-member__name">{nameOf(m)}</Link>}
                    <RoleBadge role={m.role} />
                  </span>
                  <span className="gr-member__sub">{m.online ? 'Online' : `@${m.username}`}</span>
                </span>
                {items.length > 0 && (
                  <Menu
                    label={`Options for ${nameOf(m)}`}
                    items={items}
                    trigger={(props) => (
                      <button {...props} className="icon-btn fr-more gr-member__more" aria-label={`Options for ${nameOf(m)}`}><MoreHorizontal aria-hidden="true" /></button>
                    )}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
      {state.status === 'ready' && sorted.length > COLLAPSED && (
        <button type="button" className="link-button gr-info__more" onClick={() => setAll((a) => !a)}>
          {all ? 'Show fewer' : `Show all ${sorted.length} members`}
        </button>
      )}

      {adding && <AddPeopleModal group={g} memberIds={memberIds} onClose={() => setAdding(false)} onAdded={() => { setAttempt((n) => n + 1); loadDetail(g.id, { quiet: true }); }} />}

      {confirm?.kind === 'remove' && (
        <ConfirmDialog title={`Remove ${nameOf(confirm.member)}?`} confirmLabel="Remove" danger busy={busy} onConfirm={runConfirm} onCancel={() => setConfirm(null)}>
          <p>They’ll leave the chat and stop getting messages. They can rejoin later if the group allows it.</p>
        </ConfirmDialog>
      )}
      {confirm?.kind === 'ban' && (
        <ConfirmDialog title={`Ban ${nameOf(confirm.member)}?`} confirmLabel="Ban" danger busy={busy} onConfirm={runConfirm} onCancel={() => setConfirm(null)}>
          <p>They’ll be removed and can’t rejoin, by link or by request, unless an admin unbans them.</p>
        </ConfirmDialog>
      )}
      {confirm?.kind === 'transfer' && (
        <ConfirmDialog title={`Make ${nameOf(confirm.member)} the owner?`} confirmLabel="Transfer ownership" danger busy={busy} onConfirm={runConfirm} onCancel={() => setConfirm(null)}>
          <p>{nameOf(confirm.member)} will be able to delete the group and change anyone’s role. You’ll stay on as an admin, and only they can make you owner again.</p>
        </ConfirmDialog>
      )}
    </section>
  );
}

/** "Added Maya", "Added 2 and invited 1", "Added 3. 1 couldn’t be added." from { added, invited, skipped }. */
export function addedMessage(d, picked) {
  const added = d?.added?.length ?? 0;
  const invited = d?.invited?.length ?? 0;
  const skipped = d?.skipped?.length ?? 0;
  const parts = [];
  if (added) parts.push(added === 1 && picked.length === 1 ? `Added ${nameOf(d.added[0])}` : `Added ${added}`);
  if (invited) parts.push(`${parts.length ? 'invited' : 'Invited'} ${invited === 1 && picked.length === 1 ? nameOf(d.invited[0]) : invited}`);
  let out = parts.join(' and ');
  if (skipped) out += `${out ? '. ' : ''}${skipped === 1 ? '1 person' : `${skipped} people`} couldn’t be added (already in, banned or blocked).`;
  return out || 'No one new was added.';
}

function AddPeopleModal({ group: g, memberIds, onClose, onAdded }) {
  const toast = useToast();
  const [picked, setPicked] = useState([]);
  const [busy, setBusy] = useState(false);
  const add = async () => {
    setBusy(true);
    try {
      const d = await groupsApi.addMembers(g.id, picked.map((p) => p.username));
      toast(addedMessage(d, picked));
      onAdded();
      onClose();
    } catch (err) {
      toast(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`Add people to ${g.name}`}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn--secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn--primary" onClick={add} disabled={busy || !picked.length} aria-busy={busy || undefined}>
            {busy ? 'Adding…' : picked.length ? `Add ${picked.length}` : 'Add'}
          </button>
        </>
      )}
    >
      <FriendPicker selected={picked} onChange={setPicked} excludeIds={memberIds} autoFocus />
    </Modal>
  );
}
