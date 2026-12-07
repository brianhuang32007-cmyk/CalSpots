import { useEffect, useId, useState } from 'react';
import { ConfirmDialog } from '../../Modal.jsx';
import { useToast } from '../../Toast.jsx';
import { Segmented, Toggle } from '../../settings/ui.jsx';
import { groupsApi, PRIVACY } from '../groupsApi.js';
import { patchGroup, setDetail } from '../groupsStore.js';

const PERMS = [
  { key: 'send', label: 'Send messages' },
  { key: 'addMembers', label: 'Add people' },
  { key: 'editInfo', label: 'Edit name, photo and description' },
  { key: 'pin', label: 'Pin messages' },
  { key: 'createSessions', label: 'Plan sessions and start polls' },
];
const SLOW = [
  { value: 0, label: 'Off' },
  { value: 10, label: '10s' },
  { value: 30, label: '30s' },
  { value: 60, label: '1m' },
];

/** Exactly what changes when privacy changes, shown before it happens. */
function privacyChange(from, to) {
  if (to === 'private') {
    return [
      'Making this group private will remove it from search and from members’ profiles.',
      from === 'invite_only' ? 'Pending join requests stay where they are, but nobody new can find the group to ask.' : 'Nobody can find it or join on their own. People get in only with an invite or an invite link.',
    ];
  }
  if (to === 'invite_only') {
    return [
      from === 'private' ? 'The group will show up in Discover and on members’ profiles again.' : 'The group stays in Discover and on members’ profiles.',
      'People will have to ask to join, and an admin approves each request. Invites and invite links still let people straight in.',
    ];
  }
  return [
    from === 'private' ? 'The group will show up in Discover and on members’ profiles.' : 'The group stays in Discover and on members’ profiles.',
    'Anyone on CalSpots will be able to join without asking.',
  ];
}

/** Admin settings: privacy (with a confirmation), who can do what, invite links, slow mode, size. */
export default function PrivacyPermissions({ group: g }) {
  const toast = useToast();
  const [confirm, setConfirm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [maxSize, setMaxSize] = useState(String(g.maxSize));
  const [sizeError, setSizeError] = useState('');
  const [savingSize, setSavingSize] = useState(false);
  const ids = { privacy: useId(), links: useId(), slow: useId(), size: useId() };
  useEffect(() => setMaxSize(String(g.maxSize)), [g.maxSize]);

  /** Optimistic settings save: show it now, put it back on failure. */
  const save = async (patch, message = 'Saved') => {
    const before = setDetail(g.id, (x) => ({ ...x, ...patch, permissions: patch.permissions ? { ...x.permissions, ...patch.permissions } : x.permissions }));
    try {
      const d = await groupsApi.update(g.id, patch);
      if (d?.group) setDetail(g.id, () => d.group);
      if (patch.privacy) patchGroup(g.id, { privacy: patch.privacy });
      toast(message);
      return true;
    } catch (err) {
      if (before) setDetail(g.id, () => before);
      toast(err.status === 0 ? err.message : `That didn’t save. ${err.fields?.maxSize || err.message}`);
      return false;
    }
  };

  const confirmPrivacy = async () => {
    setBusy(true);
    await save({ privacy: confirm }, `The group is now ${PRIVACY[confirm].label.toLowerCase()}`);
    setBusy(false);
    setConfirm(null);
  };

  const submitSize = async (e) => {
    e.preventDefault();
    const n = Number(maxSize);
    if (!Number.isInteger(n) || n < 2 || n > 500) return setSizeError('Pick a number from 2 to 500');
    if (n < g.memberCount) return setSizeError(`The group already has ${g.memberCount} people`);
    setSizeError('');
    setSavingSize(true);
    await save({ maxSize: n }, 'Size limit saved');
    setSavingSize(false);
  };

  return (
    <section className="gr-info__section" aria-labelledby="gr-privacy">
      <h3 className="gr-info__title" id="gr-privacy">Privacy and permissions</h3>

      <fieldset className="gr-privacy">
        <legend className="gr-setting__label" id={ids.privacy}>Who can find and join</legend>
        {Object.entries(PRIVACY).map(([value, p]) => (
          <label key={value} className="gr-radio">
            <input type="radio" name={`${ids.privacy}-v`} value={value} checked={g.privacy === value} onChange={() => setConfirm(value)} />
            <span className="gr-radio__text">
              <span className="gr-radio__label">{p.label}</span>
              <span className="gr-radio__desc">{p.blurb}</span>
            </span>
          </label>
        ))}
      </fieldset>

      <div className="gr-settings">
        <p className="gr-settings__sub">Who can</p>
        {PERMS.map((p) => (
          <div key={p.key} className="gr-setting">
            <label className="gr-setting__label" htmlFor={`${ids.privacy}-${p.key}`}>{p.label}</label>
            <select
              id={`${ids.privacy}-${p.key}`}
              className="select select--auto gr-setting__select"
              value={g.permissions?.[p.key] || 'everyone'}
              onChange={(e) => save({ permissions: { [p.key]: e.target.value } })}
            >
              <option value="everyone">Everyone</option>
              <option value="admins">Admins only</option>
            </select>
          </div>
        ))}
        <div className="gr-setting">
          <span className="gr-setting__text">
            <span className="gr-setting__label" id={ids.links}>Invite links</span>
            <span className="gr-setting__desc">{g.allowInviteLinks ? 'People who can add others can make links.' : 'Off. Existing links stop working while this is off.'}</span>
          </span>
          <Toggle checked={!!g.allowInviteLinks} onChange={(v) => save({ allowInviteLinks: v }, v ? 'Invite links on' : 'Invite links off')} labelledBy={ids.links} />
        </div>
        <div className="gr-setting gr-setting--stack">
          <span className="gr-setting__text">
            <span className="gr-setting__label" id={ids.slow}>Slow mode</span>
            <span className="gr-setting__desc">{g.slowModeSec ? `Members wait ${g.slowModeSec === 60 ? 'a minute' : `${g.slowModeSec} seconds`} between messages.` : 'Members can send as often as they like.'}</span>
          </span>
          <Segmented name={`${ids.slow}-v`} value={g.slowModeSec || 0} options={SLOW} onChange={(v) => save({ slowModeSec: v })} labelledBy={ids.slow} />
        </div>
        <form className="gr-setting gr-setting--stack" onSubmit={submitSize} noValidate>
          <span className="gr-setting__text">
            <label className="gr-setting__label" htmlFor={ids.size}>Size limit</label>
            <span className="gr-setting__desc">Up to 500. The group has {g.memberCount} now.</span>
          </span>
          <span className="gr-size">
            <input
              id={ids.size}
              className="input gr-size__input"
              type="number"
              inputMode="numeric"
              min={Math.max(2, g.memberCount)}
              max={500}
              value={maxSize}
              onChange={(e) => { setMaxSize(e.target.value); setSizeError(''); }}
              aria-invalid={!!sizeError}
              aria-describedby={sizeError ? `${ids.size}-e` : undefined}
            />
            <button type="submit" className="btn btn--secondary btn--sm" disabled={savingSize || Number(maxSize) === g.maxSize} aria-busy={savingSize || undefined}>{savingSize ? 'Saving…' : 'Save'}</button>
          </span>
          {sizeError && <span className="field__hint field__hint--error" id={`${ids.size}-e`}>{sizeError}</span>}
        </form>
      </div>

      {confirm && (
        <ConfirmDialog
          title={`Make this group ${PRIVACY[confirm].label.toLowerCase()}?`}
          confirmLabel={`Make it ${PRIVACY[confirm].label.toLowerCase()}`}
          busy={busy}
          onConfirm={confirmPrivacy}
          onCancel={() => setConfirm(null)}
        >
          {privacyChange(g.privacy, confirm).map((line) => <p key={line}>{line}</p>)}
          <p>Everyone in the group sees a note in the chat that you changed it.</p>
        </ConfirmDialog>
      )}
    </section>
  );
}
