import { User } from '../models/User.js';
import { Session } from '../models/Activity.js';
import { SESSION_COOKIE, readSession, clearSessionCookie } from '../lib/auth.js';

const TOUCH_EVERY_MS = 5 * 60 * 1000;

/**
 * Sets req.user and req.session when the cookie names a live session; otherwise both stay null.
 * A session dies when it's revoked (signed out from another device), when the password changes
 * (tokenVersion), or when the account is deleted.
 */
export async function loadUser(req, res, next) {
  req.user = null;
  req.session = null;
  const token = req.cookies?.[SESSION_COOKIE];
  if (!token) return next();
  const payload = readSession(token);
  const [user, session] = payload?.sid
    ? await Promise.all([User.findById(payload.sub), Session.findOne({ sid: payload.sid, user: payload.sub, revokedAt: null })])
    : [null, null];
  if (!user || !session || user.tokenVersion !== payload.v) {
    clearSessionCookie(res);
    return next();
  }
  if (Date.now() - session.lastActiveAt.getTime() > TOUCH_EVERY_MS) {
    session.lastActiveAt = new Date();
    await session.save();
  }
  req.user = user;
  req.session = session;
  next();
}

export function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Sign in to continue.' });
  next();
}
