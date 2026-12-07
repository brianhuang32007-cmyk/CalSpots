import mongoose from 'mongoose';
import { Group, GroupMember, JoinRequest } from '../models/Group.js';
import { initialsOf } from './groups.js';

/*
 * One-off data migrations. Each is idempotent (safe to run on every start) and runs at most once per process.
 */

/** The old study groups collection (model StudyGroup, removed). Read raw so no model is needed. */
export const LEGACY_STUDY_GROUPS = 'studygroups';

/**
 * Old StudyGroup docs → Group + GroupMember (+ pending JoinRequest). Old 'private' meant "joining needs a member's
 * OK", which is now 'invite_only'. The first member becomes the owner. Demo study groups are skipped (the demo
 * seeder makes its own groups). Each new Group remembers its source in legacyStudyGroup, so reruns skip it.
 * Returns { migrated, skipped }.
 */
export async function migrateStudyGroups() {
  const db = mongoose.connection.db;
  if (!db) return { migrated: 0, skipped: 0 };
  const exists = await db.listCollections({ name: LEGACY_STUDY_GROUPS }, { nameOnly: true }).toArray();
  if (!exists.length) return { migrated: 0, skipped: 0 };
  const old = await db.collection(LEGACY_STUDY_GROUPS).find({ isDemo: { $ne: true } }).toArray();
  if (!old.length) return { migrated: 0, skipped: 0 };
  const done = new Set((await Group.find({ legacyStudyGroup: { $in: old.map((g) => g._id) } }, { legacyStudyGroup: 1 }).lean()).map((g) => String(g.legacyStudyGroup)));
  let migrated = 0;
  for (const sg of old) {
    if (done.has(String(sg._id))) continue;
    const members = [...new Map((sg.members || []).map((m) => [String(m), m])).values()];
    const name = String(sg.name || 'Study group').slice(0, 60);
    const createdAt = sg.createdAt || sg._id.getTimestamp();
    let group;
    try {
      group = await Group.create({
        name,
        topic: String(sg.course || '').slice(0, 40),
        homeSpot: sg.spot || null,
        privacy: sg.visibility === 'private' ? 'invite_only' : 'public',
        meets: (sg.meets || []).map((m) => ({ day: m.day, time: m.time, minutes: m.minutes || 120 })),
        photo: { color: 'blue', initials: initialsOf(name) },
        createdBy: members[0] || null,
        memberCount: members.length,
        legacyStudyGroup: sg._id,
        createdAt,
        updatedAt: sg.updatedAt || createdAt,
      });
    } catch (err) {
      if (err?.code === 11000) continue; // another instance migrated it at the same moment
      throw err;
    }
    if (members.length) {
      await GroupMember.bulkWrite(members.map((user, i) => ({
        updateOne: {
          filter: { group: group._id, user },
          update: { $setOnInsert: { group: group._id, user, role: i === 0 ? 'owner' : 'member', joinedAt: createdAt, lastReadAt: new Date(), notify: 'all', pinned: false, sessionReminders: true } },
          upsert: true,
        },
      })), { ordered: false });
    }
    const memberSet = new Set(members.map(String));
    const requests = [...new Set((sg.joinRequests || []).map(String))].filter((u) => !memberSet.has(u));
    for (const user of requests) {
      await JoinRequest.updateOne({ group: group._id, user, status: 'pending' }, { $setOnInsert: { at: new Date() } }, { upsert: true }).catch(() => {});
    }
    migrated += 1;
  }
  return { migrated, skipped: old.length - migrated };
}

let once = null;
/** Runs every migration once per process. A failure is logged and retried on the next call. */
export function runMigrationsOnce() {
  if (mongoose.connection.readyState !== 1) return Promise.resolve(null); // not connected yet: try on a later request
  if (!once) {
    once = migrateStudyGroups()
      .then((r) => {
        if (r.migrated) console.log(`[migrations] study groups → groups: ${r.migrated} migrated`);
        return r;
      })
      .catch((err) => {
        console.error('[migrations] study groups failed:', err.message);
        once = null;
      });
  }
  return once;
}
/** Tests: forget that migrations ran. */
export const resetMigrations = () => { once = null; };
