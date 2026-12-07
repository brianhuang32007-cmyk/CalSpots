import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, Lock, X } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext.jsx';
import { useToast } from '../../components/Toast.jsx';
import { api, cached } from '../../lib/api.js';
import Avatar from '../../components/Avatar.jsx';
import { ConfirmDialog } from '../../components/Modal.jsx';
import { EmptyState, ErrorState } from '../../components/States.jsx';
import { SectionHeader, Segmented, SettingGroup, SettingRow, Toggle, useSettingsSave, useUnsavedChanges } from '../../components/settings/ui.jsx';

/** Reads the browser's location permission without prompting. */
function useLocationPermission() {
  const [state, setState] = useState('unknown'); // 'granted' | 'denied' | 'prompt' | 'unsupported' | 'unknown'
  useEffect(() => {
    if (!('geolocation' in navigator)) return setState('unsupported');
    if (!navigator.permissions?.query) return setState('unknown');
    let status;
    navigator.permissions.query({ name: 'geolocation' }).then((s) => {
      status = s;
      setState(s.state);
      s.onchange = () => setState(s.state);
    }).catch(() => setState('unknown'));
    return () => { if (status) status.onchange = null; };
  }, []);
  return [state, setState];
}

const browserSteps = () => {
  const ua = navigator.userAgent;
  if (/Firefox\//.test(ua)) return 'Firefox: click the icon left of the address bar, then clear the blocked location permission and reload.';
  if (/Safari\//.test(ua) && !/Chrome\//.test(ua)) return 'Safari: open Safari > Settings for This Website (or Settings › Websites › Location on iPhone) and set Location to Ask or Allow.';
  return 'Chrome or Edge: click the icon left of the address bar, open Site settings, set Location to Allow, then reload this page.';
};

const REACH_OPTIONS = [
  { value: 'everyone', label: 'Everyone' },
  { value: 'friends_of_friends', label: 'Friends of friends' },
  { value: 'no_one', label: 'No one' },
];
const FRIEND_REQUEST_HINT = {
  everyone: 'Any student can send you a request.',
  friends_of_friends: 'Only students who share a friend with you can send one.',
  no_one: 'Nobody can send you a request. You can still send them.',
};
const SEARCH_HINT = {
  everyone: 'Any signed-in student can find you by name or username.',
  friends_of_friends: 'Only your friends and their friends can find you.',
  no_one: 'You don’t show up in search. Anyone with a link to your profile can still open it.',
};

const FOLLOW_OPTIONS = [
  { value: 'everyone', label: 'Everyone' },
  { value: 'friends', label: 'Friends only' },
  { value: 'no_one', label: 'No one' },
];
const FOLLOW_HINT = {
  everyone: 'Anyone can follow you and see your posts in their Home feed. People who already follow you stay.',
  friends: 'Only your friends can follow you. People who already follow you stay.',
  no_one: 'Nobody new can follow you. People who already follow you stay.',
};

function ToggleRow({ label, description, checked, onChange, id, disabled }) {
  return (
    <SettingRow label={label} description={description} labelId={id}>
      <Toggle labelledBy={id} checked={checked} onChange={onChange} disabled={disabled} />
    </SettingRow>
  );
}

export default function PrivacySection() {
  const { user, updateUser } = useAuth();
  const toast = useToast();
  const [p, save] = useSettingsSave('privacy');
  useEffect(() => { document.title = 'Privacy and Location · Settings · CalSpots'; }, []);

  // Location permission
  const [perm, setPerm] = useLocationPermission();
  const askLocation = () => {
    navigator.geolocation.getCurrentPosition(
      () => { setPerm('granted'); toast('Location is on'); },
      () => { setPerm('denied'); toast('Location is blocked in this browser'); },
      { enableHighAccuracy: p.preciseLocation, timeout: 10000 }
    );
  };
  const permLabel = { granted: 'Allowed', denied: 'Blocked', prompt: 'Not asked yet', unsupported: 'Not available in this browser', unknown: 'Unknown' }[perm];

  // Blocked users
  const [blocked, setBlocked] = useState(() => (cached('/me/blocked') ? { status: 'ready', items: cached('/me/blocked').blocked } : { status: 'loading', items: [] }));
  const loadBlocked = useCallback(() => {
    api('/me/blocked').then((d) => setBlocked({ status: 'ready', items: d.blocked })).catch((err) => setBlocked({ status: 'error', items: [], error: err.message }));
  }, []);
  useEffect(loadBlocked, [loadBlocked]);
  const [blockName, setBlockName] = useState('');
  const [blockErr, setBlockErr] = useState('');
  const blockUser = async (e) => {
    e.preventDefault();
    if (!blockName.trim()) return setBlockErr('Enter a username');
    try {
      await api('/me/blocked', { method: 'POST', body: { username: blockName.trim() } });
      setBlockName('');
      setBlockErr('');
      toast('Blocked');
      loadBlocked();
    } catch (err) {
      setBlockErr(err.fields?.username || err.message);
    }
  };
  const unblock = async (u) => {
    await api(`/me/blocked/${u.id}`, { method: 'DELETE' });
    toast(`Unblocked @${u.username}`);
    loadBlocked();
  };

  // Muted words
  const [word, setWord] = useState('');
  useUnsavedChanges(!!word.trim() || !!blockName.trim());
  const addWord = (e) => {
    e.preventDefault();
    const w = word.trim().toLowerCase();
    if (!w || p.mutedWords.includes(w)) return setWord('');
    save({ mutedWords: [...p.mutedWords, w] }, { message: `Muted “${w}”` });
    setWord('');
  };

  // Your data
  const [clearing, setClearing] = useState(null);
  const CLEAR = {
    search: ['Clear search history?', 'Your recent searches on the map are deleted.', 'Search history cleared'],
    recent: ['Clear recently viewed spots?', 'The list of spots you recently opened is deleted.', 'Recently viewed cleared'],
    filters: ['Clear saved map filters?', 'The map will open with no filters turned on.', 'Saved filters cleared'],
  };
  const doClear = async () => {
    try {
      const d = await api('/me/clear', { method: 'POST', body: { what: clearing } });
      updateUser(d.user);
      toast(CLEAR[clearing][2]);
    } catch (err) {
      toast(err.message);
    } finally {
      setClearing(null);
    }
  };

  return (
    <div className="settings-section">
      <SectionHeader title="Privacy and Location">Choose what others see and how CalSpots uses your location.</SectionHeader>

      <SettingGroup title="Profile visibility">
        <SettingRow label="Who can see my profile" labelId="lbl-vis" description={p.profileVisibility === 'only_me' ? 'Other students see “This profile is private.”' : 'Any signed-in or signed-out visitor can open your profile.'}>
          <Segmented name="vis" labelledBy="lbl-vis" value={p.profileVisibility} options={[{ value: 'everyone', label: 'Everyone' }, { value: 'only_me', label: 'Only me' }]} onChange={(v) => save({ profileVisibility: v })} />
        </SettingRow>
        <ToggleRow id="pv-name" label="Show my real name" description={p.showRealName ? `Shown as ${user.firstName} ${user.lastName}.` : `Only @${user.username}${user.displayName ? ` and “${user.displayName}”` : ''} is shown.`} checked={p.showRealName} onChange={(v) => save({ showRealName: v })} />
        <ToggleRow id="pv-major" label="Show my major and class year" checked={p.showMajorYear} onChange={(v) => save({ showMajorYear: v })} />
        <ToggleRow id="pv-res" label="Show my residence or neighborhood" checked={p.showResidence} onChange={(v) => save({ showResidence: v })} />
        <ToggleRow id="pv-stats" label="Show my stats" description="Spots posted, reviews, average rating given and helpful votes." checked={p.showStats} onChange={(v) => save({ showStats: v })} />
        <ToggleRow id="pv-study" label="Show my study style" description="Favorite spot types, what you look for and your favorite spot." checked={p.showStudyStyle} onChange={(v) => save({ showStudyStyle: v })} />
      </SettingGroup>

      <SettingGroup title="Friends">
        <SettingRow label="Who can send me friend requests" labelId="lbl-freq" description={FRIEND_REQUEST_HINT[p.friendRequests ?? 'everyone']}>
          <Segmented name="freq" labelledBy="lbl-freq" value={p.friendRequests ?? 'everyone'} options={REACH_OPTIONS} onChange={(v) => save({ friendRequests: v })} />
        </SettingRow>
        <SettingRow label="Who can find me in search" labelId="lbl-search" description={SEARCH_HINT[p.searchable ?? 'everyone']}>
          <Segmented name="search" labelledBy="lbl-search" value={p.searchable ?? 'everyone'} options={REACH_OPTIONS} onChange={(v) => save({ searchable: v })} />
        </SettingRow>
        <SettingRow label="Show my friends list on my profile" labelId="lbl-showfriends" description={(p.showFriends ?? 'friends') === 'friends' ? 'Your friends can open the list from your profile.' : 'Nobody else sees who your friends are. Mutual friends still show.'}>
          <Segmented name="showfriends" labelledBy="lbl-showfriends" value={p.showFriends ?? 'friends'} options={[{ value: 'friends', label: 'Friends' }, { value: 'only_me', label: 'Only me' }]} onChange={(v) => save({ showFriends: v })} />
        </SettingRow>
      </SettingGroup>

      <SettingGroup title="Discussion">
        <SettingRow label="Who can follow me" labelId="lbl-follow" description={FOLLOW_HINT[p.whoCanFollow ?? 'everyone']}>
          <Segmented name="follow" labelledBy="lbl-follow" value={p.whoCanFollow ?? 'everyone'} options={FOLLOW_OPTIONS} onChange={(v) => save({ whoCanFollow: v })} />
        </SettingRow>
        <ToggleRow id="pd-tables" label="Show my Tables on my profile" description="Public and restricted Tables you’re in. Private Tables never show." checked={p.showTables ?? true} onChange={(v) => save({ showTables: v })} />
        <ToggleRow id="pd-upvoted" label="Show my upvoted posts on my profile" description={(p.showUpvoted ?? false) ? 'Anyone who can see your profile can open your Upvoted tab.' : 'Only you see your Upvoted tab.'} checked={p.showUpvoted ?? false} onChange={(v) => save({ showUpvoted: v })} />
      </SettingGroup>

      <SettingGroup title="Activity">
        <ToggleRow id="pa-reviews" label="Show my reviews on my profile" checked={p.showReviews} onChange={(v) => save({ showReviews: v })} />
        <ToggleRow id="pa-saved" label="Show my saved spots on my profile" checked={p.showSaved} onChange={(v) => save({ showSaved: v })} />
        <ToggleRow id="pa-anon" label="Post reviews anonymously by default" description="Your reviews show as “Anonymous student”. You can change it on each review." checked={p.anonymousReviews} onChange={(v) => save({ anonymousReviews: v })} />
        <ToggleRow id="pa-checkin" label="Show when I’m studying at a spot" description="Check-ins aren’t available yet. This choice will apply when they are." checked={p.showCheckIns} onChange={(v) => save({ showCheckIns: v })} />
        <ToggleRow id="pa-online" label="Let others see I’m online in the feed" description="The feed isn’t available yet. This choice will apply when it is." checked={p.showOnline} onChange={(v) => save({ showOnline: v })} />
      </SettingGroup>

      <SettingGroup title="Location">
        <SettingRow label="Location access" description={perm === 'denied' ? browserSteps() : 'Used to sort spots by distance and center the map on you. It stays on your device.'}>
          <div className="row wrap location-status">
            <span className={`badge ${perm === 'granted' ? 'badge--ok' : perm === 'denied' ? 'badge--danger' : 'badge--neutral'}`}>{permLabel}</span>
            {(perm === 'prompt' || perm === 'unknown') && <button type="button" className="btn btn--secondary btn--sm" onClick={askLocation}>Turn on location</button>}
          </div>
        </SettingRow>
        <SettingRow label="Location accuracy" labelId="lbl-precise" description="Approximate is enough to sort spots; precise helps find a spot inside a big building.">
          <Segmented name="precise" labelledBy="lbl-precise" value={p.preciseLocation ? 'precise' : 'approx'} options={[{ value: 'approx', label: 'Approximate' }, { value: 'precise', label: 'Precise' }]} onChange={(v) => save({ preciseLocation: v === 'precise' })} />
        </SettingRow>
        <ToggleRow id="pl-sort" label="Use my location to sort spots by distance" checked={p.sortByDistance} onChange={(v) => save({ sortByDistance: v })} />
        <ToggleRow id="pl-remember" label="Remember my last map position" description="Turning this off also forgets the position we saved." checked={p.rememberMapPosition} onChange={(v) => save({ rememberMapPosition: v })} />
        <SettingRow label="Never share my location with other users" description="Always on. Your location is only used on your device and is never shown to anyone." labelId="pl-never">
          <span className="row label-13 secondary"><Lock width={14} height={14} aria-hidden="true" /> Always on</span>
        </SettingRow>
      </SettingGroup>

      <SettingGroup title="Interactions">
        <SettingRow label="Who can reply to my reviews" labelId="lbl-replies">
          <Segmented name="replies" labelledBy="lbl-replies" value={p.replies} options={[{ value: 'everyone', label: 'Everyone' }, { value: 'no_one', label: 'No one' }]} onChange={(v) => save({ replies: v })} />
        </SettingRow>
        <SettingRow label="Who can mention me in the feed" labelId="lbl-mentions">
          <Segmented name="mentions" labelledBy="lbl-mentions" value={p.mentions} options={[{ value: 'everyone', label: 'Everyone' }, { value: 'no_one', label: 'No one' }]} onChange={(v) => save({ mentions: v })} />
        </SettingRow>
        <div className="setting-row setting-row--stack">
          <div className="setting-row__text">
            <span className="setting-row__label">Blocked users</span>
            <span className="setting-row__desc">They can’t see your profile or reviews, and you won’t see theirs.</span>
          </div>
          <form className="inline-form" onSubmit={blockUser} noValidate>
            <label htmlFor="block-name" className="visually-hidden">Username to block</label>
            <input id="block-name" className="input" placeholder="@username" value={blockName} onChange={(e) => { setBlockName(e.target.value); setBlockErr(''); }} autoCapitalize="none" spellCheck="false" aria-invalid={blockErr ? 'true' : undefined} />
            <button type="submit" className="btn btn--secondary">Block</button>
          </form>
          {blockErr && <p className="field__hint field__hint--error">{blockErr}</p>}
          {blocked.status === 'error' && <ErrorState title="Couldn’t load blocked users" onRetry={loadBlocked}>{blocked.error}</ErrorState>}
          {blocked.status === 'ready' && !blocked.items.length && <EmptyState title="You haven’t blocked anyone">If someone bothers you, block them here or from their profile.</EmptyState>}
          {blocked.items.length > 0 && (
            <ul className="people-list">
              {blocked.items.map((u) => (
                <li key={u.id}>
                  <Avatar person={u} size={32} />
                  <span className="stack-0"><span className="body-14 truncate">{u.name}</span><span className="label-12 secondary truncate">@{u.username}</span></span>
                  <button type="button" className="btn btn--secondary btn--sm" onClick={() => unblock(u)}>Unblock</button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="setting-row setting-row--stack">
          <div className="setting-row__text">
            <span className="setting-row__label">Muted words in the feed</span>
            <span className="setting-row__desc">Posts containing these words will be hidden from you once the feed launches.</span>
          </div>
          <form className="inline-form" onSubmit={addWord} noValidate>
            <label htmlFor="mute-word" className="visually-hidden">Word to mute</label>
            <input id="mute-word" className="input" placeholder="Add a word" value={word} onChange={(e) => setWord(e.target.value)} maxLength={40} />
            <button type="submit" className="btn btn--secondary">Mute</button>
          </form>
          {p.mutedWords.length ? (
            <ul className="pill-group">
              {p.mutedWords.map((w) => (
                <li key={w} className="pill">
                  {w}
                  <button type="button" className="pill__remove" aria-label={`Unmute ${w}`} onClick={() => save({ mutedWords: p.mutedWords.filter((x) => x !== w) }, { message: `Unmuted “${w}”` })}><X aria-hidden="true" /></button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="label-12 secondary">No muted words.</p>
          )}
        </div>
      </SettingGroup>

      <SettingGroup title="Your data">
        <SettingRow label="Download my data" description="Your profile, settings, spots, reviews, saved spots and sign-ins, as a JSON file.">
          <a className="btn btn--secondary" href="/api/me/export" download>
            <Download aria-hidden="true" /> Download
          </a>
        </SettingRow>
        <SettingRow label="Clear search history" description="Searches you made on the map.">
          <button type="button" className="btn btn--danger-outline" onClick={() => setClearing('search')}>Clear</button>
        </SettingRow>
        <SettingRow label="Clear recently viewed spots" description="Spots you opened on the map.">
          <button type="button" className="btn btn--danger-outline" onClick={() => setClearing('recent')}>Clear</button>
        </SettingRow>
        <SettingRow label="Clear saved map filters" description={user.settings.map.defaultFilters.length ? `${user.settings.map.defaultFilters.length} filter${user.settings.map.defaultFilters.length === 1 ? '' : 's'} saved.` : 'No filters saved.'}>
          <button type="button" className="btn btn--danger-outline" disabled={!user.settings.map.defaultFilters.length} onClick={() => setClearing('filters')}>Clear</button>
        </SettingRow>
        <ToggleRow id="pd-analytics" label="Allow anonymous usage stats" description="Counts like which pages are used, never tied to you. CalSpots doesn’t collect any yet; this records your choice for when it does." checked={p.analytics} onChange={(v) => save({ analytics: v })} />
        <p className="label-13 row wrap">
          <Link to="/privacy">Privacy policy</Link>
          <span aria-hidden="true">·</span>
          <Link to="/terms">Terms of service</Link>
        </p>
      </SettingGroup>

      {clearing && (
        <ConfirmDialog title={CLEAR[clearing][0]} confirmLabel="Clear" danger onConfirm={doClear} onCancel={() => setClearing(null)}>
          <p>{CLEAR[clearing][1]} This can’t be undone.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
