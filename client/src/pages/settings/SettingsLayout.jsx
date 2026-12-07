import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Navigate, Outlet, useLocation } from 'react-router-dom';
import { Accessibility, Bell, ChevronLeft, ChevronRight, KeyRound, LifeBuoy, LogOut, MapPinned, Palette, ShieldCheck, User } from 'lucide-react';
import AppShell from '../../components/AppShell.jsx';
import Avatar from '../../components/Avatar.jsx';
import { useAuth } from '../../auth/AuthContext.jsx';
import { useToast } from '../../components/Toast.jsx';
import { UnsavedChangesProvider } from '../../components/settings/ui.jsx';
import { useSlidingIndicator } from '../../lib/useSlidingIndicator.js';

export const SETTINGS_SECTIONS = [
  { to: 'profile', label: 'Profile', icon: User },
  { to: 'account', label: 'Account', icon: KeyRound },
  { to: 'privacy', label: 'Privacy and Location', icon: ShieldCheck },
  { to: 'notifications', label: 'Notifications', icon: Bell },
  { to: 'appearance', label: 'Appearance', icon: Palette },
  { to: 'map', label: 'Map and Study Preferences', icon: MapPinned },
  { to: 'accessibility', label: 'Accessibility', icon: Accessibility },
  { to: 'help', label: 'Help and About', icon: LifeBuoy },
];

const MOBILE = '(max-width: 900px)';
function useIsMobile() {
  const [mobile, setMobile] = useState(() => window.matchMedia(MOBILE).matches);
  useEffect(() => {
    const mq = window.matchMedia(MOBILE);
    const on = () => setMobile(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return mobile;
}

function SettingsNav({ onSignOut }) {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const listRef = useRef(null);
  useSlidingIndicator(listRef, '.settings__link.active', [pathname]);
  return (
    <nav className="settings__nav" aria-label="Settings sections">
      <ul className="settings__nav-list slide-ind slide-ind--nav" ref={listRef}>
        {SETTINGS_SECTIONS.map(({ to, label, icon: Icon }) => (
          <li key={to}>
            <NavLink to={`/settings/${to}`} className="settings__link">
              <Icon aria-hidden="true" />
              <span className="settings__link-label">{label}</span>
              <ChevronRight className="settings__link-chevron" aria-hidden="true" />
            </NavLink>
          </li>
        ))}
      </ul>
      <div className="settings__me">
        <Avatar person={user} size={40} />
        <span className="stack-0">
          <span className="label-13 truncate">{user.displayName || `${user.firstName} ${user.lastName}`}</span>
          <span className="label-12 secondary truncate">@{user.username}</span>
        </span>
        <button type="button" className="btn btn--secondary btn--sm settings__signout" onClick={onSignOut}>
          <LogOut aria-hidden="true" />
          Sign out
        </button>
      </div>
    </nav>
  );
}

/**
 * Settings & profile. Desktop: section list on the left, the open section on the right.
 * Phones: /settings is a full-screen list; opening a section shows it with a back arrow.
 */
export default function SettingsLayout() {
  const { signOut } = useAuth();
  const toast = useToast();
  const { pathname } = useLocation();
  const mobile = useIsMobile();
  const atIndex = /^\/settings\/?$/.test(pathname);
  const current = SETTINGS_SECTIONS.find((s) => pathname.startsWith(`/settings/${s.to}`));

  useEffect(() => {
    if (atIndex && mobile) document.title = 'Settings · CalSpots';
  }, [atIndex, mobile]);

  if (atIndex && !mobile) return <Navigate to="/settings/profile" replace />;

  const doSignOut = async () => {
    await signOut();
    toast('You’re signed out.'); // the page then goes home on its own
  };

  return (
    <AppShell>
      <UnsavedChangesProvider>
        <div className={`settings ${mobile ? (atIndex ? 'settings--list' : 'settings--detail') : ''}`}>
          {(!mobile || atIndex) && (
            <header className="settings__header">
              <h1 className="display-28">Settings</h1>
              <p className="body-14 secondary">Your profile, account, privacy and how CalSpots works for you.</p>
            </header>
          )}
          <div className="settings__body">
            {(!mobile || atIndex) && <SettingsNav onSignOut={doSignOut} />}
            {(!mobile || !atIndex) && (
              <section className="settings__content" aria-label={current?.label}>
                {mobile && (
                  <Link to="/settings" className="settings__back">
                    <ChevronLeft aria-hidden="true" />
                    Settings
                  </Link>
                )}
                <Outlet />
              </section>
            )}
          </div>
        </div>
      </UnsavedChangesProvider>
    </AppShell>
  );
}
