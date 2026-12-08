/*
 * Source migration (December 2026, docs/map-plan.md 1.2): Spot.source 'seed' -> 'official', 'student' -> 'community'.
 *
 *   built-in spots (source seed, or missing, with no createdBy) -> official
 *   everything else (student, community, missing, or a seed-named spot a user posted) -> community
 *
 * Idempotent: each step only matches old values. Raw collection access, so no schema hooks run.
 * Run with `npm run migrate` (server/), and once per server process from lib/migrations.js.
 */
import mongoose from 'mongoose';

/** Returns { official, community }: how many spots each step changed. */
export async function migrateSource() {
  const db = mongoose.connection.db;
  const out = { official: 0, community: 0 };
  if (!db) return out;
  const col = db.collection('spots');
  const noOwner = { $or: [{ createdBy: null }, { createdBy: { $exists: false } }] };
  // A spot an admin already made official keeps it: only old values are rewritten.
  out.official = (await col.updateMany({ source: { $in: ['seed', null] }, ...noOwner }, { $set: { source: 'official' } })).modifiedCount;
  out.community = (await col.updateMany({ $or: [{ source: { $in: ['student', 'seed', null] } }, { source: { $exists: false } }] }, { $set: { source: 'community' } })).modifiedCount;
  return out;
}
