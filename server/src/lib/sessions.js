import crypto from 'node:crypto';
import { Session, LoginEvent } from '../models/Activity.js';
import { setSessionCookie } from './auth.js';

/** "iPhone", "Mac", "Windows PC"… plus the browser name, from the User-Agent header. Rough on purpose. */
export function describeDevice(ua = '') {
  const device =
    /iPad/.test(ua) ? 'iPad'
    : /iPhone/.test(ua) ? 'iPhone'
    : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Android phone' : 'Android tablet')
    : /CrOS/.test(ua) ? 'Chromebook'
    : /Macintosh|Mac OS X/.test(ua) ? 'Mac'
    : /Windows/.test(ua) ? 'Windows PC'
    : /Linux/.test(ua) ? 'Linux computer'
    : 'Unknown device';
  const browser =
    /Edg\//.test(ua) ? 'Edge'
    : /OPR\//.test(ua) ? 'Opera'
    : /Firefox\//.test(ua) ? 'Firefox'
    : /Chrome\//.test(ua) ? 'Chrome'
    : /Safari\//.test(ua) ? 'Safari'
    : /curl|node|undici|supertest/i.test(ua) ? 'Script'
    : 'Unknown browser';
  return { device, browser };
}

/** City and region from Vercel's edge headers ("Berkeley, CA"). Empty when running locally. */
export function roughLocation(req) {
  const dec = (v) => { try { return decodeURIComponent(v || ''); } catch { return v || ''; } };
  const city = dec(req.get('x-vercel-ip-city'));
  const region = req.get('x-vercel-ip-country-region') || '';
  const country = req.get('x-vercel-ip-country') || '';
  return [city, country === 'US' ? region : country].filter(Boolean).join(', ');
}

const clientInfo = (req) => ({ ...describeDevice(req.get('user-agent')), location: roughLocation(req) });

/** Starts a session for a successful sign-in (or sign-up): records the device and sets the cookie. */
export async function startSession(req, res, user, method = 'password') {
  const sid = crypto.randomBytes(18).toString('base64url');
  const info = clientInfo(req);
  await Session.create({ user: user._id, sid, ...info });
  await LoginEvent.create({ user: user._id, success: true, method, ...info });
  setSessionCookie(res, user, sid);
  return sid;
}

export async function recordFailedLogin(req, user) {
  if (!user) return;
  await LoginEvent.create({ user: user._id, success: false, ...clientInfo(req) });
}

/** Ends every session for a user, optionally keeping one (the device making the request). */
export async function revokeSessions(userId, { except } = {}) {
  const filter = { user: userId, revokedAt: null };
  if (except) filter.sid = { $ne: except };
  const res = await Session.updateMany(filter, { revokedAt: new Date() });
  return res.modifiedCount;
}
