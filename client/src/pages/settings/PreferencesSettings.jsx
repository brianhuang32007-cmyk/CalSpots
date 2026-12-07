import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../auth/AuthContext.jsx';
import { useToast } from '../../components/Toast.jsx';
import { getThemePref, setThemePref } from '../../lib/theme.js';
import { SectionHeader } from './SettingsLayout.jsx';

export default function PreferencesSettings() {
  const { signOut } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [theme, setTheme] = useState(getThemePref);
  useEffect(() => { document.title = 'Preferences · Settings · CalSpots'; }, []);

  const choose = (t) => { setTheme(t); setThemePref(t); };
  const doSignOut = async () => {
    await signOut();
    toast('You’re signed out.');
    navigate('/', { replace: true });
  };

  return (
    <div className="stack-8">
      <SectionHeader title="Preferences">Appearance, password and your account.</SectionHeader>

      <div className="settings-rows">
        <section className="settings-row">
          <div className="stack-1">
            <h3 className="body-16 medium" id="theme-label">Appearance</h3>
            <p className="body-14 secondary">System follows your device’s light or dark setting.</p>
          </div>
          <div className="segmented" role="radiogroup" aria-labelledby="theme-label">
            {['system', 'light', 'dark'].map((t) => (
              <span key={t}>
                <input type="radio" id={`theme-${t}`} name="theme" checked={theme === t} onChange={() => choose(t)} />
                <label htmlFor={`theme-${t}`}>{t[0].toUpperCase() + t.slice(1)}</label>
              </span>
            ))}
          </div>
        </section>

        <section className="settings-row">
          <div className="stack-1">
            <h3 className="body-16 medium">Password</h3>
            <p className="body-14 secondary">We’ll email a reset link to your Berkeley address.</p>
          </div>
          <Link to="/forgot-password" className="btn btn--secondary">Reset password</Link>
        </section>

        <section className="settings-row">
          <div className="stack-1">
            <h3 className="body-16 medium">Sign out</h3>
            <p className="body-14 secondary">Signs you out on this device.</p>
          </div>
          <button type="button" className="btn btn--secondary" onClick={doSignOut}>Sign out</button>
        </section>
      </div>
    </div>
  );
}
