import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation } from 'react-router-dom';
import { Bell, BellOff, BellRing, Check } from 'lucide-react';
import { useAuth } from '../../../auth/AuthContext.jsx';
import { useToast } from '../../Toast.jsx';
import { ConfirmDialog } from '../../Modal.jsx';
import { tablesApi, optimisticJoin } from './tablesApi.js';

const NOTIFY = [
  { value: 'all', label: 'All posts', blurb: 'Every new post', icon: BellRing },
  { value: 'popular', label: 'Popular posts', blurb: 'Only posts that take off', icon: Bell },
  { value: 'none', label: 'None', blurb: 'No notifications', icon: BellOff },
];

/**
 * Join / Joined / Ask to join / Requested / Accept invite for one Table, optimistic with rollback.
 * table: a TableCard or TableDetail (needs handle, type, membership, memberCount).
 * onChange(nextTable): called with the updated Table (membership + memberCount) right away and again when the
 * server answers (or with the old one when it fails). onSettled(): after the server confirms a join or leave
 * (pages refresh permissions then). bell: show the notification menu once joined.
 * variant: 'primary' for the one main action on a page (Table header), 'secondary' in lists.
 */
export default function JoinButton({ table, onChange, onSettled, bell = false, variant = 'secondary', size = 'md' }) {
  const { user } = useAuth();
  const toast = useToast();
  const location = useLocation();
  const [busy, setBusy] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const latest = useRef(table);
  latest.current = table;
  const m = table.membership;
  const status = m?.status || 'none';
  const sm = size === 'sm' ? 'btn--sm' : '';
  const name = `t/${table.handle}`;

  const apply = (membership, delta = 0, extra = {}) => onChange?.({ ...latest.current, membership, memberCount: Math.max(0, (latest.current.memberCount || 0) + delta), ...extra });

  const join = async () => {
    const before = latest.current;
    const next = optimisticJoin(before);
    const joins = next.status === 'active';
    apply(next, joins ? 1 : 0);
    setBusy(true);
    try {
      const d = await tablesApi.join(before.handle);
      if (d.requested) {
        apply({ ...next, status: 'pending' }, 0);
        toast(`Asked to join ${name}. The moderators will decide.`);
      } else {
        onChange?.({ ...latest.current, ...(d.table ? { memberCount: d.table.memberCount, onlineCount: d.table.onlineCount ?? latest.current.onlineCount } : {}), membership: d.membership || next });
        toast(`Joined ${name}`);
      }
      onSettled?.();
    } catch (err) {
      onChange?.(before);
      toast(err.status === 0 ? err.message : `Couldn’t join ${name}. ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const leave = async () => {
    setConfirmLeave(false);
    const before = latest.current;
    const wasActive = before.membership?.status === 'active';
    apply(null, wasActive ? -1 : 0);
    setBusy(true);
    try {
      await tablesApi.leave(before.handle);
      toast(wasActive ? `Left ${name}` : before.membership?.status === 'invited' ? 'Invite declined' : 'Request canceled');
      onSettled?.();
    } catch (err) {
      onChange?.(before);
      toast(err.status === 0 ? err.message : `Couldn’t leave ${name}. ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const setLevel = async (notifyLevel) => {
    const before = latest.current;
    if (before.membership?.notifyLevel === notifyLevel) return;
    apply({ ...before.membership, notifyLevel }, 0);
    try {
      const d = await tablesApi.notify(before.handle, notifyLevel);
      if (d.membership) apply(d.membership, 0);
      toast({ all: `You’ll hear about every post in ${name}`, popular: `You’ll hear about popular posts in ${name}`, none: `Notifications off for ${name}` }[notifyLevel]);
    } catch (err) {
      onChange?.(before);
      toast(err.message);
    }
  };

  if (!user) {
    return <Link to="/signin" state={{ from: location.pathname }} className={`btn btn--${variant} ${sm} tb-join`}>Join</Link>;
  }
  if (status === 'banned') {
    return <button type="button" className={`btn btn--secondary ${sm} tb-join`} disabled title={m.banUntil ? `Banned until ${new Date(m.banUntil).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}` : 'Banned'}>Banned</button>;
  }
  if (status === 'invited') {
    return (
      <span className="tb-join-group">
        <button type="button" className={`btn btn--${variant} ${sm}`} onClick={join} disabled={busy}>Accept invite</button>
        <button type="button" className={`btn btn--ghost ${sm}`} onClick={leave} disabled={busy}>Decline</button>
      </span>
    );
  }
  if (status === 'pending') {
    return (
      <button type="button" className={`btn btn--secondary ${sm} tb-join tb-join--swap`} onClick={leave} disabled={busy} aria-label={`Requested. Cancel your request to join ${name}`}>
        <span className="tb-join__idle">Requested</span><span className="tb-join__hover" aria-hidden="true">Cancel</span>
      </button>
    );
  }
  if (status === 'active') {
    const owner = m.role === 'owner';
    return (
      <span className="tb-join-group">
        {owner ? (
          <span className={`btn btn--secondary ${sm} tb-join tb-join--static`} title="You own this Table">Owner</span>
        ) : (
          <button type="button" className={`btn btn--secondary ${sm} tb-join tb-join--swap`} onClick={() => (table.type === 'private' ? setConfirmLeave(true) : leave())} disabled={busy} aria-label={`Joined. Leave ${name}`}>
            <span className="tb-join__idle"><Check aria-hidden="true" />Joined</span><span className="tb-join__hover" aria-hidden="true">Leave</span>
          </button>
        )}
        {bell && <NotifyMenu value={m.notifyLevel || 'popular'} onChange={setLevel} name={name} small={size === 'sm'} />}
        {confirmLeave && (
          <ConfirmDialog title={`Leave ${name}?`} confirmLabel="Leave" danger onConfirm={leave} onCancel={() => setConfirmLeave(false)}>
            <p>It’s a private Table, so you’ll need a new invite or an approved request to come back.</p>
          </ConfirmDialog>
        )}
      </span>
    );
  }
  return (
    <button type="button" className={`btn btn--${variant} ${sm} tb-join`} onClick={join} disabled={busy} aria-label={`${table.type === 'private' ? 'Ask to join' : 'Join'} ${name}`}>
      {table.type === 'private' ? 'Ask to join' : 'Join'}
    </button>
  );
}

const GAP = 4;
const EDGE = 8;

/** Bell button with a radio menu: all posts, popular posts, none. Portaled, flips near edges (like friends/Menu). */
export function NotifyMenu({ value, onChange, name, small = false }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const btn = useRef(null);
  const menu = useRef(null);
  const id = useId();
  const current = NOTIFY.find((n) => n.value === value) || NOTIFY[1];
  const Icon = current.icon;

  const close = useCallback((refocus = true) => { setOpen(false); setPos(null); if (refocus) btn.current?.focus(); }, []);
  const place = useCallback(() => {
    const t = btn.current;
    const el = menu.current;
    if (!t || !el) return;
    const r = t.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    let left = Math.max(EDGE, Math.min(r.right - el.offsetWidth, vw - el.offsetWidth - EDGE));
    let top = r.bottom + GAP;
    if (top + el.offsetHeight > window.innerHeight - EDGE && r.top - GAP - el.offsetHeight >= EDGE) top = r.top - GAP - el.offsetHeight;
    setPos({ left, top, up: top < r.top });
  }, []);
  useLayoutEffect(() => { if (open) place(); }, [open, place]);
  useEffect(() => {
    if (!open) return undefined;
    const items = [...(menu.current?.querySelectorAll('[role="menuitemradio"]') || [])];
    (items.find((x) => x.getAttribute('aria-checked') === 'true') || items[0])?.focus();
    const onDown = (e) => { if (!menu.current?.contains(e.target) && !btn.current?.contains(e.target)) close(false); };
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, close, place]);

  const onKey = (e) => {
    const list = [...menu.current.querySelectorAll('[role="menuitemradio"]')];
    const i = list.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); list[(i + 1) % list.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); list[(i - 1 + list.length) % list.length]?.focus(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'Tab') close(false);
  };

  return (
    <>
      <button
        ref={btn}
        type="button"
        className={`icon-btn tb-bell ${small ? 'tb-bell--sm' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={`Notifications for ${name}: ${current.label}`}
        title={`Notifications: ${current.label}`}
        onClick={() => (open ? close(false) : setOpen(true))}
      >
        <Icon aria-hidden="true" />
      </button>
      {open && createPortal(
        <div ref={menu} id={id} role="menu" aria-label={`Notifications for ${name}`} tabIndex={-1} onKeyDown={onKey}
          className={`fr-menu tb-notify ${pos ? 'is-placed' : ''} ${pos?.up ? 'fr-menu--up' : ''}`} style={pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0 }}>
          <p className="tb-notify__title label-12 secondary">Notify me about</p>
          {NOTIFY.map((n) => (
            <button key={n.value} type="button" role="menuitemradio" aria-checked={value === n.value} tabIndex={-1} className="fr-menu__item tb-notify__item"
              onClick={() => { close(true); onChange(n.value); }}>
              <span className="tb-notify__text"><span>{n.label}</span><span className="label-12 secondary">{n.blurb}</span></span>
              {value === n.value && <Check className="tb-notify__check" aria-hidden="true" />}
            </button>
          ))}
        </div>,
        document.body
      )}
    </>
  );
}
