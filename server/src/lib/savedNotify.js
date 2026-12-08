import { Save } from '../models/Save.js';
import { User } from '../models/User.js';
import { Notification } from '../models/Activity.js';
import { notify } from './notify.js';
import { idStr } from './saves.js';

/*
 * Notifications to the people who saved a spot (docs/saved-plan.md 3.3).
 *   saved_spot_changed  the hours or details changed (throttled: once a day per spot per person)
 *   saved_spot_closed   the spot was hidden or removed (once per spot per person, ever)
 * Never to the editor, never to someone who blocked the editor or was blocked by them, never to a deactivated
 * account. Savers are read in one query, their accounts in one, the dedupe check in one; the sends run in small
 * parallel chunks through the normal notify() helper (which applies each person's settings). Never throws.
 */

const DAY = 24 * 60 * 60 * 1000;
const CHUNK = 25;

async function notifySavers(spot, type, { editorId = null, title, body = '', throttleMs = 0, now = new Date() }) {
  try {
    const spotId = idStr(spot._id || spot);
    const link = `/spots/${spotId}`;
    const rows = await Save.find({ targetType: 'spot', target: spotId }, { user: 1 }).lean();
    const editor = idStr(editorId);
    const ids = [...new Set(rows.map((r) => idStr(r.user)))].filter((id) => id !== editor);
    if (!ids.length) return { sent: 0 };
    const [users, already, editorUser] = await Promise.all([
      User.find({ _id: { $in: ids }, deactivatedAt: null }).lean(),
      Notification.find({ user: { $in: ids }, type, link, ...(throttleMs ? { createdAt: { $gt: new Date(now.getTime() - throttleMs) } } : {}) }, { user: 1 }).lean(),
      editor ? User.findById(editor, { blocked: 1 }).lean() : null,
    ]);
    const done = new Set(already.map((n) => idStr(n.user)));
    const editorBlocked = new Set((editorUser?.blocked || []).map(idStr));
    const targets = users.filter((u) => !done.has(idStr(u)) && !editorBlocked.has(idStr(u)) && !(editor && (u.blocked || []).some((b) => idStr(b) === editor)));
    for (let i = 0; i < targets.length; i += CHUNK) {
      await Promise.all(targets.slice(i, i + CHUNK).map((u) => notify({ ...u, settings: u.settings ?? {} }, type, { title, body, link })));
    }
    return { sent: targets.length };
  } catch (err) {
    console.error(`[savedNotify] ${type} failed:`, err.message);
    return { sent: 0 };
  }
}

/** The hours or details of a saved spot changed. */
export const notifySavedSpotChanged = (spot, { editorId, what = 'hours' } = {}) =>
  notifySavers(spot, 'saved_spot_changed', { editorId, title: `${spot.name} updated its ${what}`, body: 'You saved this spot.', throttleMs: DAY });

/** A saved spot was hidden or removed. */
export const notifySavedSpotClosed = (spot, { editorId } = {}) =>
  notifySavers(spot, 'saved_spot_closed', { editorId, title: `${spot.name} is no longer available`, body: 'It was removed from the map. It stays in your saved items until you remove it.' });
