import { NavLink, Outlet } from 'react-router-dom';
import { Shield, SlidersHorizontal, User } from 'lucide-react';
import AppShell from '../../components/AppShell.jsx';

export const SETTINGS_SECTIONS = [
  { to: 'profile', label: 'Profile', icon: User, blurb: 'Your name, photo and details' },
  { to: 'privacy', label: 'Privacy', icon: Shield, blurb: 'Who sees your profile and activity' },
  { to: 'preferences', label: 'Preferences', icon: SlidersHorizontal, blurb: 'Appearance, password and account' },
];

/** Settings & profile: a second sidebar of sections, each section rendered in the Outlet. */
export default function SettingsLayout() {
  return (
    <AppShell>
      <div className="container settings">
        <header className="settings__header">
          <h1 className="display-28">Settings</h1>
          <p className="body-14 secondary">Your profile, privacy and preferences.</p>
        </header>
        <div className="settings__body">
          <nav className="settings__nav" aria-label="Settings sections">
            {SETTINGS_SECTIONS.map(({ to, label, icon: Icon, blurb }) => (
              <NavLink key={to} to={to} className="settings__link">
                <Icon aria-hidden="true" />
                <span className="stack-0">
                  <span className="settings__link-label">{label}</span>
                  <span className="settings__link-blurb">{blurb}</span>
                </span>
              </NavLink>
            ))}
          </nav>
          <section className="settings__content">
            <Outlet />
          </section>
        </div>
      </div>
    </AppShell>
  );
}

/** Title block used at the top of each section. */
export function SectionHeader({ title, children }) {
  return (
    <header className="settings__section-header">
      <h2 className="display-20">{title}</h2>
      {children && <p className="body-14 secondary">{children}</p>}
    </header>
  );
}
