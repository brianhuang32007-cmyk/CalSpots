import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { api } from '../lib/api.js';
import { applyPreferences, clearPreferences } from '../lib/prefs.js';
import { resetNotifications } from '../lib/notifications.js';
import { LogoMark } from '../components/Logo.jsx';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [status, setStatus] = useState('loading');
  // True after choosing Sign out, so protected pages send you home instead of to Sign in.
  const [signedOut, setSignedOut] = useState(false);

  useEffect(() => {
    api('/auth/me')
      .then((d) => setUser(d.user))
      .catch(() => setUser(null))
      .finally(() => setStatus('ready'));
  }, []);

  // Keep the page's display settings in step with the account.
  useEffect(() => {
    if (status !== 'ready') return;
    if (user?.settings) applyPreferences(user.settings);
    else clearPreferences();
  }, [status, user?.settings]);

  // A different student (or nobody) means a different notification list.
  useEffect(() => { resetNotifications(); }, [user?.id]);

  /** Returns { user, reactivated } or { twoFactor, challengeId, sentTo } when a code is needed. */
  const signIn = useCallback(async (identifier, password) => {
    const d = await api('/auth/signin', { method: 'POST', body: { identifier, password } });
    if (d.user) { setSignedOut(false); setUser(d.user); }
    return d;
  }, []);

  const verifyTwoFactor = useCallback(async (challengeId, code) => {
    const d = await api('/auth/2fa/verify', { method: 'POST', body: { challengeId, code } });
    setSignedOut(false);
    setUser(d.user);
    return d;
  }, []);

  const signUp = useCallback(async (payload) => {
    const d = await api('/auth/signup', { method: 'POST', body: payload });
    setSignedOut(false);
    setUser(d.user);
    return d.user;
  }, []);

  const signOut = useCallback(async () => {
    await api('/auth/signout', { method: 'POST' }).catch(() => {});
    setSignedOut(true);
    setUser(null);
  }, []);

  /** For pages that change the account (settings): replace the cached user with the server's copy. */
  const updateUser = useCallback((next) => setUser((u) => (typeof next === 'function' ? next(u) : next)), []);

  const value = useMemo(
    () => ({ user, status, signedOut, signIn, verifyTwoFactor, signUp, signOut, updateUser }),
    [user, status, signedOut, signIn, verifyTwoFactor, signUp, signOut, updateUser]
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);

function FullPageLoading() {
  return (
    <div className="page-loading" role="status" aria-live="polite">
      <LogoMark size={32} />
      <span className="visually-hidden">Loading CalSpots</span>
    </div>
  );
}

export function ProtectedRoute({ children }) {
  const { user, status, signedOut } = useAuth();
  const location = useLocation();
  if (status === 'loading') return <FullPageLoading />;
  // One redirect only: home after Sign out (or deleting/deactivating), Sign in when a session ends.
  if (!user) return signedOut ? <Navigate to="/" replace /> : <Navigate to="/signin" replace state={{ from: location.pathname }} />;
  return children;
}

export function PublicOnlyRoute({ children }) {
  const { user, status } = useAuth();
  const location = useLocation();
  if (status === 'loading') return <FullPageLoading />;
  // Signing in or up lands here too, so this is the one redirect: back where you were headed, or the map.
  if (user) return <Navigate to={location.state?.from || '/map'} replace />;
  return children;
}
