import { Group, GroupMember, Message, StudySession, Poll } from '../models/Group.js';
import { Spot } from '../models/Spot.js';
import { User } from '../models/User.js';
import { notify } from './notify.js';
import { publishMessage } from './messages.js';

/*
 * Scheduled chat work, run by GET /api/cron/tick (a Vercel schedule) and every 60 s by the local dev server.
 * Safe to run on several instances at once: every change is claimed with a conditional update first.
 *
 *  - Study-session reminders: sessions starting within the next 60 minutes that haven't been reminded (on the Hobby
 *    plan the schedule runs every 15 minutes with up to 15 minutes of jitter, so runs can be ~30 minutes apart).
 *    Sent to everyone who said going or maybe and still has session reminders on for that group.
 *  - Live locations past their expiry get endedAt and a message:update.
 *  - Polls past closesAt get closedAt and a message:update.
 * Reads never depend on this: expiry and closing are also judged on every read and write.
 */
export const REMINDER_WINDOW_MS = 60 * 60 * 1000;
const BATCH = 200;

const timeLabel = (d) => new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles' }).format(d);

async function sendReminders(now) {
  const due = await StudySession.find({
    cancelledAt: null,
    remindedAt: null,
    startsAt: { $gt: now, $lte: new Date(now.getTime() + REMINDER_WINDOW_MS) },
  }).limit(BATCH).lean();
  let sent = 0;
  for (const s of due) {
    const claimed = await StudySession.updateOne({ _id: s._id, remindedAt: null }, { $set: { remindedAt: now } });
    if (!claimed.modifiedCount) continue; // another instance has it
    const wanted = (s.rsvps || []).filter((r) => r.status === 'going' || r.status === 'maybe').map((r) => r.user);
    if (!wanted.length) continue;
    const [group, spot, members] = await Promise.all([
      Group.findById(s.group, { name: 1, isDirect: 1 }).lean(),
      Spot.findById(s.spot, { name: 1 }).lean(),
      GroupMember.find({ group: s.group, user: { $in: wanted }, sessionReminders: { $ne: false } }, { user: 1 }).lean(),
    ]);
    if (!group || !members.length) continue;
    const users = await User.find({ _id: { $in: members.map((m) => m.user) }, deactivatedAt: null });
    const going = (s.rsvps || []).filter((r) => r.status === 'going').length;
    const where = spot?.name || 'your study spot';
    await Promise.all(users.map(async (u) => {
      await notify(u, 'group_session', {
        title: `Study session at ${where} starts at ${timeLabel(new Date(s.startsAt))}`,
        body: `${group.isDirect ? 'Your study session' : group.name}. ${going} going.${s.note ? ` ${s.note}` : ''}`,
        link: `/groups/${s.group}`,
      });
      sent += 1;
    }));
  }
  return sent;
}

async function endLiveLocations(now) {
  const expired = await Message.find({ type: 'live_location', 'live.endedAt': null, 'live.expiresAt': { $lte: now } }, { _id: 1, live: 1 }).limit(BATCH).lean();
  let ended = 0;
  for (const m of expired) {
    const updated = await Message.findOneAndUpdate(
      { _id: m._id, 'live.endedAt': null },
      { $set: { 'live.endedAt': m.live.expiresAt } },
      { returnDocument: 'after' }
    ).lean();
    if (!updated) continue;
    await publishMessage(updated, 'message:update');
    ended += 1;
  }
  return ended;
}

async function closePolls(now) {
  const due = await Poll.find({ closedAt: null, closesAt: { $ne: null, $lte: now } }, { _id: 1, closesAt: 1, message: 1 }).limit(BATCH).lean();
  let closed = 0;
  for (const p of due) {
    const res = await Poll.updateOne({ _id: p._id, closedAt: null }, { $set: { closedAt: p.closesAt } });
    if (!res.modifiedCount) continue;
    if (p.message) {
      const msg = await Message.findById(p.message).lean();
      if (msg) await publishMessage(msg, 'message:update');
    }
    closed += 1;
  }
  return closed;
}

/** Runs everything due at `now`. Returns { reminded, liveEnded, pollsClosed }. */
export async function runTick(now = new Date()) {
  const [reminded, liveEnded, pollsClosed] = await Promise.all([sendReminders(now), endLiveLocations(now), closePolls(now)]);
  return { reminded, liveEnded, pollsClosed };
}
