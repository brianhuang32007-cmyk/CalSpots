/*
 * Saved migration (December 2026, docs/saved-plan.md 1.4): the old save collections → `saves`.
 *
 *   savedspots   { user, spot, isDemo, createdAt }    → Save { targetType: 'spot', target: spot }
 *   savedthreads { user, thread, isDemo, createdAt }  → Save { targetType: 'post', target: thread }
 *   Spot.saveCount                                   ← number of spot saves (backfilled for every spot)
 *
 * createdAt and isDemo are kept (createdAt from the ObjectId when an old row has none). Idempotent: upserts on
 * the unique { user, targetType, target } key with $setOnInsert, so a save already in the new collection is never
 * overwritten, and each old row is stamped `migratedAt` once copied, so a later run never copies it again (an
 * unsave in the new API stays unsaved after the next server start). The old collections are otherwise left in
 * place (nothing reads them afterwards); a later cleanup can drop them. Raw collection access, no old model.
 *
 * Run with `npm run migrate` (server/), and once per server process from lib/migrations.js.
 */
import mongoose from 'mongoose';

export const LEGACY_SAVED_SPOTS = 'savedspots';
export const LEGACY_SAVED_THREADS = 'savedthreads';

const chunked = async (ops, write, size = 500) => {
  for (let i = 0; i < ops.length; i += size) await write(ops.slice(i, i + size));
};

async function exists(db, name) {
  return (await db.listCollections({ name }, { nameOnly: true }).toArray()).length > 0;
}

/** Copies one legacy collection into saves. Returns how many saves were created. */
async function copyLegacy(db, from, field, targetType) {
  if (!(await exists(db, from))) return 0;
  const rows = await db.collection(from).find(
    { user: { $type: 'objectId' }, [field]: { $type: 'objectId' }, migratedAt: { $exists: false } },
    { projection: { user: 1, [field]: 1, isDemo: 1, createdAt: 1, updatedAt: 1 } }
  ).toArray();
  if (!rows.length) return 0;
  const saves = db.collection('saves');
  let created = 0;
  const ops = rows.map((r) => {
    const createdAt = r.createdAt || r._id.getTimestamp();
    return {
      updateOne: {
        filter: { user: r.user, targetType, target: r[field] },
        update: {
          $setOnInsert: {
            user: r.user, targetType, target: r[field], note: '', collections: [], isDemo: !!r.isDemo,
            createdAt, updatedAt: r.updatedAt || createdAt, __v: 0,
          },
        },
        upsert: true,
      },
    };
  });
  await chunked(ops, async (part) => {
    try {
      const res = await saves.bulkWrite(part, { ordered: false });
      created += res.upsertedCount || 0;
    } catch (err) {
      // A parallel start inserted some of the same saves: only duplicate-key errors are expected.
      if (err?.code !== 11000 && !err?.writeErrors?.every?.((e) => e.code === 11000)) throw err;
      created += err?.result?.upsertedCount || 0;
    }
  });
  const now = new Date();
  await chunked(rows.map((r) => r._id), (ids) => db.collection(from).updateMany({ _id: { $in: ids } }, { $set: { migratedAt: now } }));
  return created;
}

/** Spot.saveCount for every spot from the saves (only the spots whose count is wrong are written). */
export async function backfillSaveCounts(db = mongoose.connection.db) {
  const agg = await db.collection('saves').aggregate([{ $match: { targetType: 'spot' } }, { $group: { _id: '$target', n: { $sum: 1 } } }]).toArray();
  const counts = new Map(agg.map((r) => [String(r._id), r.n]));
  const spots = await db.collection('spots').find({}, { projection: { saveCount: 1 } }).toArray();
  const ops = spots
    .filter((s) => s.saveCount !== (counts.get(String(s._id)) || 0))
    .map((s) => ({ updateOne: { filter: { _id: s._id }, update: { $set: { saveCount: counts.get(String(s._id)) || 0 } } } }));
  await chunked(ops, (part) => db.collection('spots').bulkWrite(part, { ordered: false }));
  return ops.length;
}

/** Every step. Returns { spots, posts, saveCounts }: saves created from each old collection, spots whose count changed. */
export async function migrateSaves(db = mongoose.connection.db) {
  if (!db) return null;
  // The unique key the upserts rely on (the Save model builds it too; this makes the migration safe on its own).
  await db.collection('saves').createIndex({ user: 1, targetType: 1, target: 1 }, { unique: true });
  const spots = await copyLegacy(db, LEGACY_SAVED_SPOTS, 'spot', 'spot');
  const posts = await copyLegacy(db, LEGACY_SAVED_THREADS, 'thread', 'post');
  const saveCounts = await backfillSaveCounts(db);
  return { spots, posts, saveCounts };
}
