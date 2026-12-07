import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { api } from '../lib/api.js';
import { applyPreferences, clearPreferences } from '../lib/prefs.js';
import { LogoMark } from '../components/Logo.jsx';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [status, setStatus] = useState('loading');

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

  /** Returns { user, reactivated } or { twoFactor, challengeId, sentTo } when a code is needed. */
  const signIn = useCallback(async (identifier, password) => {
    const d = await api('/auth/signin', { method: 'POST', body: { identifier, password } });
    if (d.user) setUser(d.user);
    return d;
  }, []);

  const verifyTwoFactor = useCallback(async (challengeId, code) => {
    const d = await api('/auth/2fa/verify', { method: 'POST', body: { challengeId, code } });
    setUser(d.user);
    return d;
  }, []);

  const signUp = useCallback(async (payload) => {
    const d = await api('/auth/signup', { method: 'POST', body: payload });
    setUser(d.user);
    return d.user;
  }, []);

  const signOut = useCallback(async () => {
    await api('/auth/signout', { method: 'POST' }).catch(() => {});
    setUser(null);
  }, []);

  /** For pages that change the account (settings): replace the cached user with the server's copy. */
  const updateUser = useCallback((next) => setUser((u) => (typeof next === 'function' ? next(u) : next)), []);

  const value = useMemo(
    () => ({ user, status, signIn, verifyTwoFactor, signUp, signOut, updateUser }),
    [user, status, signIn, verifyTwoFactor, signUp, signOut, updateUser]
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
  const { user, status } = useAuth();
  const location = useLocation();
  if (status === 'loading') return <FullPageLoading />;
  if (!user) return <Navigate to="/signin" replace state={{ from: location.pathname }} />;
  return children;
}

export function PublicOnlyRoute({ children }) {
  const { user, status } = useAuth();
  if (status === 'loading') return <FullPageLoading />;
  if (user) return <Navigate to="/map" replace />;
  return children;
}
