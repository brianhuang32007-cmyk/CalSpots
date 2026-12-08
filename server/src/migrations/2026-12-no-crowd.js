/*
 * Crowd removal migration (December 2026, docs/map-plan.md 1.4): CalSpots no longer has check-ins or crowd alerts.
 *
 *   users.settings.privacy.showCheckIns            → unset (the settings schemas are strict, so a stored unknown key would fail validation)
 *   users.settings.notifications.types.crowd_alerts → unset
 *   notifications of type crowd_alerts              → deleted
 *   Table labels with key `crowd`                   → `spot_update` ("Spot update"; dropped when the Table already has one)
 *   Post (Thread) label `crowd`                     → `spot_update`
 *
 * Idempotent: every step matches only data that still has the old key. Raw collection access, no models.
 * Run with `npm run migrate` (server/), and once per server process from lib/migrations.js.
 */
import mongoose from 'mongoose';

export const OLD_LABEL = 'crowd';
export const NEW_LABEL = 'spot_update';
export const NEW_LABEL_NAME = 'Spot update';

/** Returns { users, notifications, tables, posts }: how many documents each step changed. */
export async function migrateNoCrowd() {
  const db = mongoose.connection.db;
  const out = { users: 0, notifications: 0, tables: 0, posts: 0 };
  if (!db) return out;
  const has = async (name) => (await db.listCollections({ name }, { nameOnly: true }).toArray()).length > 0;

  if (await has('users')) {
    const r = await db.collection('users').updateMany(
      { $or: [{ 'settings.privacy.showCheckIns': { $exists: true } }, { 'settings.notifications.types.crowd_alerts': { $exists: true } }] },
      { $unset: { 'settings.privacy.showCheckIns': '', 'settings.notifications.types.crowd_alerts': '' } }
    );
    out.users = r.modifiedCount;
  }
  if (await has('notifications')) {
    out.notifications = (await db.collection('notifications').deleteMany({ type: 'crowd_alerts' })).deletedCount;
  }
  if (await has('tables')) {
    const tables = db.collection('tables');
    // Tables that already have spot_update: just drop the crowd label. Others: rename it in place.
    const a = await tables.updateMany(
      { 'labels.key': OLD_LABEL, labels: { $elemMatch: { key: NEW_LABEL } } },
      { $pull: { labels: { key: OLD_LABEL } } }
    );
    const b = await tables.updateMany(
      { 'labels.key': OLD_LABEL },
      { $set: { 'labels.$[l].key': NEW_LABEL, 'labels.$[l].name': NEW_LABEL_NAME } },
      { arrayFilters: [{ 'l.key': OLD_LABEL }] }
    );
    out.tables = a.modifiedCount + b.modifiedCount;
  }
  if (await has('threads')) {
    out.posts = (await db.collection('threads').updateMany({ label: OLD_LABEL }, { $set: { label: NEW_LABEL } })).modifiedCount;
  }
  return out;
}
