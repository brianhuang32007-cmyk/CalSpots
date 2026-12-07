import { User } from '../models/User.js';
import { SESSION_COOKIE, readSession, clearSessionCookie } from '../lib/auth.js';

/** Sets req.user when the session cookie is valid; otherwise req.user stays null. */
export async function loadUser(req, res, next) {
  req.user = null;
  const token = req.cookies?.[SESSION_COOKIE];
  if (!token) return next();
  const payload = readSession(token);
  const user = payload ? await User.findById(payload.sub) : null;
  if (!user || user.tokenVersion !== payload.v) {
    clearSessionCookie(res);
    return next();
  }
  req.user = user;
  next();
}

export function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Sign in to continue.' });
  next();
}
