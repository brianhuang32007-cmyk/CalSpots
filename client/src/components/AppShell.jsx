import { useEffect, useRef, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { Bookmark, ChevronRight, Compass, Map as MapIcon, Menu, MessagesSquare, Search, Users, UsersRound, X } from 'lucide-react';
import NotificationBell from './NotificationBell.jsx';
import Logo from './Logo.jsx';
import Avatar from './Avatar.jsx';
import { useAuth } from '../auth/AuthContext.jsx';
import { settingsHome } from '../lib/nav.js';
import { useSlidingIndicator } from '../lib/useSlidingIndicator.js';
import { useRequestCount } from './friends/requestsStore.js';
import { useUnreadTotal } from './groups/groupsStore.js';
import { useRealtime } from '../lib/realtime.js';
import { PostButton, PostFab, showsPostFab } from './posts/PostButton.jsx';

// Three groups, split by a small gap: find spots, people, your own.
const NAV = [
  { to: '/discover', label: 'Discover', icon: Compass },
  { to: '/map', label: 'Map', icon: MapIcon },
  { to: '/search', label: 'Search', icon: Search },
  { to: '/discuss', label: 'Discussion', icon: MessagesSquare, gap: true },
  { to: '/friends', label: 'Friends', icon: Users },
  { to: '/groups', label: 'Groups', icon: UsersRound },
  { to: '/saved', label: 'Saved', icon: Bookmark, gap: true },
];

export const initials = (u) => `${u.firstName[0] ?? ''}${u.lastName[0] ?? ''}`;

export default function AppShell({ children, flush = false }) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const friendRequests = useRequestCount(!!user);
  useRealtime(Boolean(user)); // one socket for the signed-in student, started and stopped here
  const groupUnread = useUnreadTotal(user?.id);

  useEffect(() => setOpen(false), [location.pathname]);
  const navRef = useRef(null);
  const inTable = location.pathname.startsWith('/t/');
  useSlidingIndicator(navRef, '.nav-item.active', [location.pathname, open], 'sidebar');

  return (
    <div className={user && showsPostFab(location.pathname) ? 'app app--fab' : 'app'}>
      <header className="topbar">
        <Logo to="/map" size={30} className="topbar__logo" />
        <div className="topbar__actions">
          {user && <NotificationBell variant="icon" onOpen={() => setOpen(false)} />}
          <button
            type="button"
            className="icon-btn"
            aria-label={open ? 'Close menu' : 'Open menu'}
            aria-expanded={open}
            aria-controls="sidebar"
            onClick={() => setOpen((o) => !o)}
          >
            {open ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
          </button>
        </div>
      </header>

      <aside id="sidebar" className={`sidebar ${open ? 'is-open' : ''}`} aria-label="Main">
        <Logo to="/map" size={36} className="sidebar__logo" />
        <PostButton />
        <nav className="stack-1 slide-ind slide-ind--nav" ref={navRef}>
          {NAV.map(({ to, label, icon: Icon, gap }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) => `nav-item ${gap ? 'nav-item--gap' : ''} ${isActive || (to === '/discuss' && inTable) ? 'active' : ''}`}
              // Table and post pages (/t/…) belong to Discussion, so its item stays selected there ('active').
            >
              <Icon aria-hidden="true" />
              {label}
              {to === '/friends' && friendRequests > 0 && (
                <span className="notif__badge">
                  <span aria-hidden="true">{friendRequests > 99 ? '99+' : friendRequests}</span>
                  <span className="visually-hidden">, {friendRequests} friend request{friendRequests === 1 ? '' : 's'}</span>
                </span>
              )}
              {to === '/groups' && groupUnread > 0 && (
                <span className="notif__badge">
                  <span aria-hidden="true">{groupUnread > 99 ? '99+' : groupUnread}</span>
                  <span className="visually-hidden">, {groupUnread} unread message{groupUnread === 1 ? '' : 's'}</span>
                </span>
              )}
            </NavLink>
          ))}
        </nav>
        {user && <NotificationBell />}
        {user && (
          <NavLink to={settingsHome()} className={({ isActive }) => `sidebar__account ${isActive || location.pathname.startsWith('/settings') ? 'active' : ''}`} aria-label={`Profile and settings for ${user.firstName} ${user.lastName}`}>
            <Avatar person={user} size={32} />
            <span className="stack-0" aria-hidden="true">
              <span className="label-13 truncate">{user.displayName || `${user.firstName} ${user.lastName}`}</span>
              <span className="label-12 secondary truncate">Profile and settings</span>
            </span>
            <ChevronRight className="sidebar__account-chevron" aria-hidden="true" />
          </NavLink>
        )}
      </aside>

      <main className={flush ? 'main main--flush' : 'main'} id="main">
        {children}
      </main>
      {user && <PostFab />}
    </div>
  );
}
