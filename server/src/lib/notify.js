import { Notification } from '../models/Activity.js';
import { User } from '../models/User.js';
import { resolveSettings } from './settings.js';
import { sendMail } from './mailer.js';
import { config } from '../config.js';

/** "HH:MM" in the student's time zone (falls back to Pacific, where campus is). */
function localTime(now, timeZone) {
  try {
    return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: timeZone || 'America/Los_Angeles' }).format(now);
  } catch {
    return localTime(now, 'America/Los_Angeles');
  }
}

/** True when `hhmm` falls inside start–end; handles ranges that cross midnight (22:00–08:00). */
export function inQuietHours(hhmm, start, end) {
  if (start === end) return false;
  return start < end ? hhmm >= start && hhmm < end : hhmm >= start || hhmm < end;
}

/**
 * Decides how one notification is delivered, given the student's settings.
 * Pausing stops everything; quiet hours only hold back in-app alerts (emails still arrive).
 */
export function deliveryFor(settingsIn, type, now = new Date()) {
  const n = resolveSettings(settingsIn).notifications;
  const pref = n.types[type] || { email: false, inApp: false };
  const paused = n.pausedUntil === 'forever' || (n.pausedUntil && new Date(n.pausedUntil) > now);
  if (paused) return { email: false, inApp: false, reason: 'paused' };
  const quiet = n.quietHours.enabled && inQuietHours(localTime(now, n.timeZone), n.quietHours.start, n.quietHours.end);
  return { email: !!pref.email, inApp: !!pref.inApp && !quiet, reason: quiet ? 'quiet_hours' : null };
}

/** Sends a notification to a student, respecting their settings. Never throws: a failed email is logged. */
export async function notify(userOrId, type, { title, body = '', link = '' }) {
  const user = typeof userOrId === 'object' && userOrId?.settings !== undefined ? userOrId : await User.findById(userOrId);
  if (!user || user.deactivatedAt) return { email: false, inApp: false };
  const how = deliveryFor(user.settings, type);
  if (how.inApp) await Notification.create({ user: user._id, type, title, body, link });
  if (how.email) {
    const url = link ? `${config.clientOrigin || ''}${link}` : '';
    try {
      await sendMail({
        to: user.email,
        subject: title,
        text: [`Hi ${user.displayName || user.firstName},`, '', body, url && `\n${url}`, '', 'Change which emails you get in Settings > Notifications.', 'CalSpots'].filter((l) => l !== '').join('\n'),
      });
    } catch (err) {
      console.error('[notify] email failed:', err.message);
    }
  }
  return how;
}
