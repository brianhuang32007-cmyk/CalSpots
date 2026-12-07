import { useEffect, useId } from 'react';
import { useAuth } from '../../auth/AuthContext.jsx';
import { formatDateTime } from '../../lib/format.js';
import { SectionHeader, SettingGroup, SettingRow, Toggle, useSettingsSave } from '../../components/settings/ui.jsx';

const GROUPS = [
  ['Your activity', [
    ['review_reply', 'Someone replied to my review', 'Replies arrive once replies launch.'],
    ['spot_reviewed', 'Someone rated or reviewed a spot I posted'],
    ['review_helpful', 'My review got marked helpful'],
    ['mentioned', 'Someone mentioned me in a group or the feed'],
    ['thread_comment', 'Someone commented on my thread'],
    ['comment_reply', 'Someone replied to my comment'],
    ['spot_comment', 'Someone commented on a spot I posted'],
    ['spot_edit', 'Someone updated a spot I posted', 'For example, new hours or features.'],
  ]],
  ['Friends and messages', [
    ['friend_request', 'Someone sent me a friend request', 'Friend requests arrive once Friends launches.'],
    ['friend_accepted', 'Someone accepted my friend request'],
    ['new_message', 'New messages in my groups and direct messages', 'At most one alert per chat every few minutes. Mute a chat from its info page.'],
    ['group_invite', 'Someone invited me to a group'],
    ['group_session', 'A study session I’m going to starts in 30 minutes'],
  ]],
  ['Spots', [
    ['new_spots_near', 'New spots added near me'],
    ['saved_spot_changed', 'A saved spot changed its hours or info'],
    ['crowd_alerts', 'Crowd alerts for my saved spots', 'For example, “Moffitt is getting full”. Coming later.'],
    ['finals_reminders', 'Finals-week reminders and busy-time alerts'],
  ]],
  ['From CalSpots', [
    ['weekly_digest', 'Weekly digest email', 'Top-rated new spots from the week.'],
    ['product_updates', 'Product updates and new features'],
    ['getting_started', 'Tips for getting started', 'A few emails in your first weeks.'],
  ]],
];

function ChannelRow({ type, label, description, value, onChange }) {
  const id = useId();
  return (
    <div className="setting-row notif-row">
      <div className="setting-row__text">
        <span className="setting-row__label" id={id}>{label}</span>
        {description && <span className="setting-row__desc">{description}</span>}
      </div>
      <div className="notif-row__channels" role="group" aria-labelledby={id}>
        <label className="check">
          <input type="checkbox" checked={value.email} onChange={(e) => onChange(type, { email: e.target.checked })} />
          <span>Email</span>
        </label>
        <label className="check">
          <input type="checkbox" checked={value.inApp} onChange={(e) => onChange(type, { inApp: e.target.checked })} />
          <span>In-app</span>
        </label>
      </div>
    </div>
  );
}

const pauseUntil = (choice) => {
  if (choice === 'off') return null;
  if (choice === 'forever') return 'forever';
  const d = new Date();
  if (choice === '1h') d.setHours(d.getHours() + 1);
  if (choice === 'tomorrow') { d.setDate(d.getDate() + 1); d.setHours(8, 0, 0, 0); }
  if (choice === '1w') d.setDate(d.getDate() + 7);
  return d.toISOString();
};

export default function NotificationsSection() {
  const { user } = useAuth();
  const [n, save] = useSettingsSave('notifications');
  const appearance = user.settings.appearance;
  useEffect(() => { document.title = 'Notifications · Settings · CalSpots'; }, []);

  // Quiet hours use local time: keep the stored time zone matching this browser.
  useEffect(() => {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz && tz !== n.timeZone) save({ timeZone: tz }, { message: '' });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const setType = (type, patch) => save({ types: { [type]: patch } });
  const paused = n.pausedUntil === 'forever' || (n.pausedUntil && new Date(n.pausedUntil) > new Date());

  return (
    <div className="settings-section">
      <SectionHeader title="Notifications">Choose what CalSpots tells you about, and how.</SectionHeader>

      <SettingGroup title="Delivery">
        <SettingRow
          label="Pause all notifications"
          htmlFor="pause"
          description={paused ? (n.pausedUntil === 'forever' ? 'Paused until you turn them back on.' : `Paused until ${formatDateTime(n.pausedUntil, appearance)}.`) : 'Stops every email and in-app alert for a while.'}
        >
          <select id="pause" className="select select--auto" value={paused ? 'keep' : 'off'} onChange={(e) => e.target.value !== 'keep' && save({ pausedUntil: pauseUntil(e.target.value) }, { message: e.target.value === 'off' ? 'Notifications are back on' : 'Notifications paused' })}>
            {paused && <option value="keep">Paused</option>}
            <option value="off">{paused ? 'Turn back on' : 'Not paused'}</option>
            <option value="1h">For 1 hour</option>
            <option value="tomorrow">Until tomorrow morning</option>
            <option value="1w">For 1 week</option>
            <option value="forever">Until I turn them back on</option>
          </select>
        </SettingRow>
        <SettingRow label="Quiet hours" description={`No in-app alerts during these hours (${n.timeZone.replace(/_/g, ' ')} time). Emails still arrive.`} labelId="lbl-quiet">
          <Toggle labelledBy="lbl-quiet" checked={n.quietHours.enabled} onChange={(v) => save({ quietHours: { enabled: v } })} />
        </SettingRow>
        {n.quietHours.enabled && (
          <div className="setting-row">
            <div className="setting-row__text"><span className="setting-row__label">From and to</span></div>
            <div className="row wrap">
              <label className="visually-hidden" htmlFor="quiet-start">Quiet hours start</label>
              <input id="quiet-start" type="time" className="input input--time" value={n.quietHours.start} onChange={(e) => e.target.value && save({ quietHours: { start: e.target.value } }, { debounce: 500 })} />
              <span className="secondary" aria-hidden="true">to</span>
              <label className="visually-hidden" htmlFor="quiet-end">Quiet hours end</label>
              <input id="quiet-end" type="time" className="input input--time" value={n.quietHours.end} onChange={(e) => e.target.value && save({ quietHours: { end: e.target.value } }, { debounce: 500 })} />
            </div>
          </div>
        )}
      </SettingGroup>

      {GROUPS.map(([title, rows]) => (
        <SettingGroup key={title} title={title}>
          {rows.map(([type, label, description]) => (
            <ChannelRow key={type} type={type} label={label} description={description} value={n.types[type]} onChange={setType} />
          ))}
        </SettingGroup>
      ))}
    </div>
  );
}
