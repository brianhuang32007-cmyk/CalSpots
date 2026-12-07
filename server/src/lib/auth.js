import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { config, isProd, isTest } from '../config.js';

export const SESSION_COOKIE = 'cc_session';
const ROUNDS = isTest ? 4 : 12;

export const hashPassword = (password) => bcrypt.hash(password, ROUNDS);
export const verifyPassword = (password, hash) => bcrypt.compare(password, hash);

// Compared against when no account matches, so a wrong username takes as long as a wrong password.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password-1', ROUNDS);
export const burnTime = (password) => bcrypt.compare(password, DUMMY_HASH);

export function signSession(user) {
  return jwt.sign({ sub: user._id.toString(), v: user.tokenVersion }, config.jwtSecret, {
    expiresIn: `${config.sessionDays}d`,
  });
}

export function readSession(token) {
  try {
    return jwt.verify(token, config.jwtSecret);
  } catch {
    return null;
  }
}

const cookieOptions = () => ({
  httpOnly: true,
  sameSite: 'lax',
  secure: isProd,
  path: '/',
});

export function setSessionCookie(res, user) {
  res.cookie(SESSION_COOKIE, signSession(user), {
    ...cookieOptions(),
    maxAge: config.sessionDays * 24 * 60 * 60 * 1000,
  });
}

export function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE, cookieOptions());
}

export function newResetToken() {
  const token = crypto.randomBytes(32).toString('base64url');
  return { token, tokenHash: hashToken(token) };
}

export const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');
