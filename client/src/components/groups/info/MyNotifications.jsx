import { useId, useRef } from 'react';
import { useAuth } from '../../../auth/AuthContext.jsx';
import { useToast } from '../../Toast.jsx';
import { Segmented, Toggle } from '../../settings/ui.jsx';
import { formatDate, formatTime } from '../../../lib/format.js';
import { groupsApi } from '../groupsApi.js';
import { patchGroup, setDetail } from '../groupsStore.js';

const NOTIFY = [
  { value: 'all', label: 'All' },
  { value: 'mentions', label: 'Mentions' },
  { value: 'none', label: 'Nothing' },
];
const MUTE = [
  { value: '', label: 'Not muted' },
  { value: '1h', label: 'For 1 hour' },
  { value: '8h', label: 'For 8 hours' },
  { value: '1w', label: 'For 1 week' },
  { value: 'forever', label: 'Until I turn it back on' },
];
const MUTE_MS = { '1h': 3600e3, '8h': 8 * 3600e3, '1w': 7 * 864e5 };
const FOREVER_YEAR = 9000;

const mutedNow = (m) => !!m?.mutedUntil && new Date(m.mutedUntil) > new Date();

/** Your own settings for this group: what notifies you, mute, session reminders, pin. Each saves on change. */
export default function MyNotifications({ group: g }) {
  const toast = useToast();
  const { user } = useAuth();
  const ap = user?.settings?.appearance;
  const me = g.myMember;
  const seq = useRef(0);
  const ids = { notify: useId(), mute: useId(), rem: useId(), pin: useId() };

  const save = async (patch, local, message = 'Saved') => {
    const mine = ++seq.current;
    const before = setDetail(g.id, (x) => ({ ...x, myMember: { ...x.myMember, ...local } }));
    const cardBefore = { pinned: g.pinned, muted: g.muted };
    if ('pinned' in local) patchGroup(g.id, { pinned: local.pinned });
    if ('mutedUntil' in local) patchGroup(g.id, { muted: mutedNow(local) });
    try {
      const d = await groupsApi.setMe(g.id, patch);
      if (mine === seq.current && d?.me) setDetail(g.id, (x) => ({ ...x, myMember: { ...x.myMember, ...d.me } }));
      if (mine === seq.current && d?.me && 'mutedUntil' in patch) patchGroup(g.id, { muted: mutedNow(d.me) });
      toast(message);
    } catch (err) {
      if (before) setDetail(g.id, () => before);
      patchGroup(g.id, cardBefore);
      toast(err.status === 0 ? err.message : `That didn’t save. ${err.message}`);
    }
  };

  const muted = mutedNow(me);
  const forever = muted && new Date(me.mutedUntil).getFullYear() >= FOREVER_YEAR;
  const setMute = (v) => {
    const until = !v ? null : v === 'forever' ? new Date(Date.UTC(9999, 11, 31)).toISOString() : new Date(Date.now() + MUTE_MS[v]).toISOString();
    save({ mutedUntil: v || null }, { mutedUntil: until }, v ? 'Muted' : 'Unmuted');
  };
  const muteDesc = !muted ? 'Messages notify you as set above.' : forever ? 'Muted until you turn it back on.' : `Muted until ${new Date(me.mutedUntil).toDateString() === new Date().toDateString() ? formatTime(me.mutedUntil, ap) : `${formatDate(me.mutedUntil, ap)}, ${formatTime(me.mutedUntil, ap)}`}.`;

  return (
    <section className="gr-info__section" aria-labelledby="gr-mine">
      <h3 className="gr-info__title" id="gr-mine">Your notifications</h3>
      <div className="gr-settings">
        <div className="gr-setting gr-setting--stack">
          <span className="gr-setting__text">
            <span className="gr-setting__label" id={ids.notify}>Notify me about</span>
            <span className="gr-setting__desc">{me.notify === 'none' ? 'No notifications from this group, not even mentions.' : me.notify === 'mentions' ? 'Only when someone mentions you or everyone.' : 'Every new message.'}</span>
          </span>
          <Segmented name={`${ids.notify}-v`} value={me.notify || 'all'} options={NOTIFY} onChange={(v) => save({ notify: v }, { notify: v })} labelledBy={ids.notify} />
        </div>
        <div className="gr-setting gr-setting--stack">
          <span className="gr-setting__text">
            <label className="gr-setting__label" htmlFor={ids.mute}>Mute</label>
            <span className="gr-setting__desc">{muteDesc}</span>
          </span>
          <select id={ids.mute} className="select select--auto" value={muted ? (forever ? 'forever' : 'custom') : ''} onChange={(e) => setMute(e.target.value)}>
            {muted && !forever && <option value="custom" disabled>Muted for now</option>}
            {MUTE.map((o) => <option key={o.value} value={o.value}>{o.value === '' && muted ? 'Unmute' : o.label}</option>)}
          </select>
        </div>
        <div className="gr-setting">
          <span className="gr-setting__text">
            <span className="gr-setting__label" id={ids.rem}>Study session reminders</span>
            <span className="gr-setting__desc">A reminder 30 minutes before sessions you’re going to.</span>
          </span>
          <Toggle checked={me.sessionReminders !== false} onChange={(v) => save({ sessionReminders: v }, { sessionReminders: v })} labelledBy={ids.rem} />
        </div>
        <div className="gr-setting">
          <span className="gr-setting__text">
            <span className="gr-setting__label" id={ids.pin}>Pin to the top of my list</span>
          </span>
          <Toggle checked={!!me.pinned} onChange={(v) => save({ pinned: v }, { pinned: v }, v ? 'Pinned' : 'Unpinned')} labelledBy={ids.pin} />
        </div>
      </div>
    </section>
  );
}
