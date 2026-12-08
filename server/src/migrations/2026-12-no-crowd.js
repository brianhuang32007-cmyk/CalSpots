/*
 * Crowd removal migration (December 2026, docs/map-plan.md 1.4): CalSpots no longer has check-ins or crowd alerts.
 *
 *   users.settings.privacy.showCheckIns            → unset (the settings schemas are strict, so a stored unknown key would fail validation)
 *   users.settings.notifications.types.crowd_alerts → unset
 *   notifications of type crowd_alerts              → deleted
 *   Table labels with key `crowd`                   → `spot_update` ("Spot update"; dropped when the Table already has one)
 *   Post (Thread) label `crowd`                     → `spot_update`
 *   Demo copy already in the database (exact old strings only, so edited text is never touched) → the new wording
 *
 * Idempotent: every step matches only data that still has the old key. Raw collection access, no models.
 * Run with `npm run migrate` (server/), and once per server process from lib/migrations.js.
 */
import mongoose from 'mongoose';

export const OLD_LABEL = 'crowd';
export const NEW_LABEL = 'spot_update';
export const NEW_LABEL_NAME = 'Spot update';

// Demo text that mentioned crowds, as first seeded. Matched exactly, so anything a person edited is left alone.
const DEMO_TABLE_TEXT = [
  { handleLower: 'spotupdates', field: 'description',
    from: 'Hours changes, closures and crowd reports from approved posters. Anyone can read.',
    to: 'Hours changes, closures and other spot updates from approved posters. Anyone can read.' },
  { handleLower: 'finals', field: 'description',
    from: 'RRR week and finals: extended hours, quiet spots, and checking in on each other.',
    to: 'RRR week and finals: extended hours, quiet spots, and looking out for each other.' },
];
const DEMO_RULE = { handleLower: 'bobaspots', from: 'Crowds change a lot by time of day.', to: 'Hours and menus change, so a date helps.' };
const DEMO_POST = {
  from: { title: 'MLK Union 2nd floor tables mostly empty right now', body: 'About 15 free tables as of 2:40pm.' },
  to: { title: 'MLK Union 2nd floor reopened after the repair', body: 'The south side tables are back in use and the outlets work again.' },
};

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
    for (const t of DEMO_TABLE_TEXT) {
      out.tables += (await tables.updateMany({ handleLower: t.handleLower, [t.field]: t.from }, { $set: { [t.field]: t.to } })).modifiedCount;
    }
    out.tables += (await tables.updateMany(
      { handleLower: DEMO_RULE.handleLower, 'rules.description': DEMO_RULE.from },
      { $set: { 'rules.$[r].description': DEMO_RULE.to } },
      { arrayFilters: [{ 'r.description': DEMO_RULE.from }] }
    )).modifiedCount;
  }
  if (await has('threads')) {
    const threads = db.collection('threads');
    out.posts = (await threads.updateMany({ label: OLD_LABEL }, { $set: { label: NEW_LABEL } })).modifiedCount;
    out.posts += (await threads.updateMany(
      { title: DEMO_POST.from.title, body: DEMO_POST.from.body },
      { $set: { title: DEMO_POST.to.title, body: DEMO_POST.to.body } }
    )).modifiedCount;
  }
  return out;
}
