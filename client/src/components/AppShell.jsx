import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { Map as MapIcon, Menu, MessageSquare, Plus, Search, Settings, User, X } from 'lucide-react';
import Logo from './Logo.jsx';
import { useAuth } from '../auth/AuthContext.jsx';

const NAV = [
  { to: '/map', label: 'Map', icon: MapIcon },
  { to: '/search', label: 'Search', icon: Search },
  { to: '/feed', label: 'Feed', icon: MessageSquare },
  { to: '/profile', label: 'Profile', icon: User },
  { to: '/settings', label: 'Settings', icon: Settings },
];

export const initials = (u) => `${u.firstName[0] ?? ''}${u.lastName[0] ?? ''}`;

export default function AppShell({ children, flush = false }) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const location = useLocation();

  useEffect(() => setOpen(false), [location.pathname]);

  return (
    <div className="app">
      <header className="topbar">
        <Logo to="/map" />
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
      </header>

      <aside id="sidebar" className={`sidebar ${open ? 'is-open' : ''}`} aria-label="Main">
        <Logo to="/map" className="sidebar__logo" />
        <Link to="/post" className="btn btn--primary btn--block sidebar__action">
          <Plus aria-hidden="true" />
          Post a spot
        </Link>
        <nav className="stack-1">
          {NAV.map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to} className="nav-item">
              <Icon aria-hidden="true" />
              {label}
            </NavLink>
          ))}
        </nav>
        {user && (
          <Link to="/profile" className="sidebar__account">
            <span className="avatar" aria-hidden="true">{initials(user)}</span>
            <span className="stack-0">
              <span className="label-13 truncate">{user.firstName} {user.lastName}</span>
              <span className="label-12 secondary truncate">{user.email}</span>
            </span>
          </Link>
        )}
      </aside>

      <main className={flush ? 'main main--flush' : 'main'} id="main">
        {children}
      </main>
    </div>
  );
}
