import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { api } from '../lib/api.js';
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

  const signIn = useCallback(async (identifier, password) => {
    const d = await api('/auth/signin', { method: 'POST', body: { identifier, password } });
    setUser(d.user);
    return d.user;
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

  const value = useMemo(() => ({ user, status, signIn, signUp, signOut }), [user, status, signIn, signUp, signOut]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);

function FullPageLoading() {
  return (
    <div className="page-loading" role="status" aria-live="polite">
      <LogoMark size={32} />
      <span className="visually-hidden">Loading CalCorners</span>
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
