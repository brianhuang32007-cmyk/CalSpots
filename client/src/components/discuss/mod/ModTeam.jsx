import { useId, useState } from 'react';
import { useToast } from '../../Toast.jsx';
import { ConfirmDialog } from '../../Modal.jsx';
import PersonRow from '../../friends/PersonRow.jsx';
import { tablesApi } from '../tables/tablesApi.js';

const SKIP = { not_found: 'no one with that username', banned: 'banned here', owner: 'the owner', already_moderator: 'already a moderator', not_moderator: 'not a moderator' };

/** Moderators of the Table. The owner adds people by username and removes moderators; others just see the team. */
export default function ModTeam({ table, onTable }) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(null);
  const id = useId();
  const owner = !!table.permissions?.isOwner;

  const change = async (body) => {
    setBusy(true);
    try {
      const d = await tablesApi.moderators(table.handle, body);
      onTable({ ...table, moderators: d.moderators });
      const skipped = (d.skipped || []).map((s) => `@${s.username} (${SKIP[s.reason] || s.reason})`);
      if (d.added?.length) toast(`@${d.added.join(', @')} ${d.added.length === 1 ? 'is' : 'are'} now a moderator`);
      else if (d.removed?.length) toast(`@${d.removed.join(', @')} is no longer a moderator`);
      if (skipped.length) toast(`Skipped ${skipped.join(', ')}`);
      return true;
    } catch (err) {
      toast(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const add = async (e) => {
    e.preventDefault();
    const u = name.trim().replace(/^@/, '');
    if (!u) return;
    if (await change({ add: [u] })) setName('');
  };

  return (
    <section className="mod-sec" aria-labelledby={`${id}-t`}>
      <header className="mod-sec__head">
        <h2 className="display-20" id={`${id}-t`}>Moderators</h2>
        <p className="body-14 secondary">{owner ? 'Moderators can use every tool here except this one. Only you, the owner, add or remove them.' : 'Only the owner adds or removes moderators.'}</p>
      </header>
      <ul className="person-list">
        {(table.moderators || []).map((m) => {
          const isOwner = m.id === table.owner?.id;
          return (
            <li key={m.id}>
              <PersonRow person={m} hideMutual detail={isOwner ? 'Owner' : 'Moderator'}
                trailing={owner && !isOwner ? <button type="button" className="btn btn--secondary btn--sm" disabled={busy} onClick={() => setRemoving(m)}>Remove</button> : null} />
            </li>
          );
        })}
      </ul>
      {owner && (
        <form className="inline-form mod-team__add" onSubmit={add}>
          <label htmlFor={`${id}-u`} className="visually-hidden">Username to add as a moderator</label>
          <input id={`${id}-u`} className="input" placeholder="@username" value={name} onChange={(e) => setName(e.target.value)} autoCapitalize="none" spellCheck="false" />
          <button type="submit" className="btn btn--secondary" disabled={busy || !name.trim()}>Add moderator</button>
        </form>
      )}
      {removing && (
        <ConfirmDialog title={`Remove @${removing.username} as a moderator?`} confirmLabel="Remove" danger busy={busy}
          onConfirm={async () => { await change({ remove: [removing.username] }); setRemoving(null); }} onCancel={() => setRemoving(null)}>
          <p>They stay a member of t/{table.handle}.</p>
        </ConfirmDialog>
      )}
    </section>
  );
}
