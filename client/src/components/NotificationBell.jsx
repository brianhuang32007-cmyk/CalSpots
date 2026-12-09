import { useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AtSign, Bell, MessageCircle, Settings, Star, UserCheck, UserPlus } from 'lucide-react';
import SpotBadge from './spots/SpotBadge.jsx';
import { loadNotifications, markAllRead, markRead, shortAgo, useNotifications } from '../lib/notifications.js';
import { postHref } from '../lib/postUrl.js';

const ICONS = {
  friend_request: UserPlus,
  friend_accepted: UserCheck,
  new_message: MessageCircle,
  mentioned: AtSign,
  review_reply: MessageCircle,
  spot_reviewed: Star,
  review_helpful: Star,
};

/**
 * The bell above the profile row (and in the phone top bar). Opens a panel with friend requests,
 * new messages and the rest of the student's in-app notifications.
 * variant: "row" (sidebar, with a label) or "icon" (top bar).
 */
export default function NotificationBell({ variant = 'row', onOpen }) {
  const { unread, items, status, error } = useNotifications();
  const [open, setOpen] = useState(false);
  const buttonRef = useRef(null);
  const panelRef = useRef(null);
  const titleId = useId();
  const panelId = useId();
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => setOpen(false), [location.pathname]);

  useEffect(() => {
    if (!open) return undefined;
    loadNotifications();
    panelRef.current?.querySelector('h2')?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') { setOpen(false); buttonRef.current?.focus(); }
    };
    const onDown = (e) => {
      if (!panelRef.current?.contains(e.target) && !buttonRef.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open]);

  const toggle = () => {
    if (!open) onOpen?.();
    setOpen((o) => !o);
  };

  const openItem = (n) => {
    markRead(n.id);
    setOpen(false);
    if (n.link) navigate(/\/posts\//.test(n.link) ? postHref(n.link) : n.link);
  };

  const badge = unread > 0 && <span className="notif__badge" aria-hidden="true">{unread > 9 ? '9+' : unread}</span>;
  const label = unread ? `Notifications, ${unread} unread` : 'Notifications';

  return (
    <div className={`notif notif--${variant}`}>
      {variant === 'row' ? (
        <button ref={buttonRef} type="button" className={`nav-item notif__button ${open ? 'is-open' : ''}`} aria-label={label} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={toggle}>
          <span className="notif__icon"><Bell aria-hidden="true" />{unread > 0 && <span className="notif__dot" aria-hidden="true" />}</span>
          <span aria-hidden="true">Notifications</span>
          {badge}
        </button>
      ) : (
        <button ref={buttonRef} type="button" className="icon-btn notif__button" aria-label={label} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={toggle}>
          <Bell aria-hidden="true" />
          {badge}
        </button>
      )}

      {open && (
        <div ref={panelRef} id={panelId} className="notif__panel" role="dialog" aria-labelledby={titleId}>
          <div className="notif__head">
            <h2 id={titleId} className="display-20" tabIndex={-1}>Notifications</h2>
            {items.some((n) => !n.readAt) && (
              <button type="button" className="link-button label-13" onClick={markAllRead}>Mark all as read</button>
            )}
          </div>

          <div className="notif__body" aria-busy={status === 'loading'}>
            {status === 'loading' && (
              <ul className="notif__list" aria-hidden="true">
                {[0, 1, 2].map((i) => <li key={i} className="notif__item notif__item--skeleton"><span className="skeleton notif__skel-icon" /><span className="skeleton notif__skel-line" /></li>)}
              </ul>
            )}
            {status === 'error' && (
              <div className="notif__empty">
                <p className="notif__empty-title">Notifications didn’t load</p>
                <p className="body-14 secondary">{error}</p>
                <button type="button" className="btn btn--secondary btn--sm" onClick={loadNotifications}>Try again</button>
              </div>
            )}
            {(status === 'ready' || status === 'refreshing') && !items.length && (
              <div className="notif__empty">
                <span className="notif__empty-icon" aria-hidden="true"><Bell /></span>
                <p className="notif__empty-title">You’re all caught up</p>
                <p className="body-14 secondary">Friend requests and new messages will show up here.</p>
              </div>
            )}
            {(status === 'ready' || status === 'refreshing') && items.length > 0 && (
              <ul className="notif__list">
                {items.map((n) => {
                  const Icon = ICONS[n.type] || Bell;
                  return (
                    <li key={n.id}>
                      <button type="button" className={`notif__item ${n.readAt ? '' : 'is-unread'}`} onClick={() => openItem(n)}>
                        <span className={`notif__type notif__type--${n.type}`} aria-hidden="true"><Icon /></span>
                        <span className="notif__text">
                          <span className="notif__title">{n.title}{n.spot?.isOfficial && <SpotBadge isOfficial showTip={false} className="spot-badge--after" />}</span>
                          {n.body && <span className="notif__desc clamp-2">{n.body}</span>}
                          <span className="notif__time"><time dateTime={n.createdAt}>{shortAgo(n.createdAt)}</time>{!n.readAt && <span className="visually-hidden">, unread</span>}</span>
                        </span>
                        {!n.readAt && <span className="notif__unread" aria-hidden="true" />}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="notif__foot">
            <Link to="/settings/notifications" className="notif__settings label-13">
              <Settings aria-hidden="true" />
              Notification settings
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
