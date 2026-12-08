/*
 * Taxonomy migration (December 2026): the old spot keys → the shared lists in shared/taxonomy.js, and hours
 * text → structured hours. Idempotent: a second run changes nothing. Raw collection writes, so schema setters
 * and hooks don't run.
 *
 *   Spot.category  tea → boba, student_center → lounge, coworking → office
 *   Spot.features  quiet → silent, group → talking, late → removed (Open late now comes from the hours);
 *                  a spot that had both quiet and group keeps Silent only
 *   Spot.hours     text → hoursText (kept, read-only) + structured hours (starter spots use the seed's
 *                  conversion; unreadable text → null, "Hours not listed")
 *   Spot.note      → description (note removed)
 *   Spot.status    missing → 'active'
 *   User.study     spotTypes / lookFor mapped the same way
 *   User.settings.map.defaultFilters  quiet → silent, group → talking, late → open_late
 *
 * Run with `npm run migrate` (server/), and once per server process from lib/migrations.js.
 */
import { isOfficialSource } from '../../../shared/spotSource.js';
import mongoose from 'mongoose';
import { CONFLICTS, LEGACY_CATEGORY, LEGACY_FEATURE, LEGACY_FILTER, migrateCategory, migrateFeatures, migrateFilter } from '../../../shared/taxonomy.js';
import { hoursFromText } from '../lib/hours.js';
import { SEED_SPOTS, seedHours } from '../seed.js';

const OLD_CATEGORIES = Object.keys(LEGACY_CATEGORY);
const OLD_FEATURES = Object.keys(LEGACY_FEATURE);
const OLD_FILTERS = Object.keys(LEGACY_FILTER);

/** New feature list for a spot: renamed, late dropped, and the conflict rule applied (the first of a pair wins). */
export function migrateSpotFeatures(list = []) {
  let out = migrateFeatures(list);
  for (const [keep, drop] of CONFLICTS) if (out.includes(keep) && out.includes(drop)) out = out.filter((f) => f !== drop);
  return out;
}

const chunked = async (ops, write, size = 500) => {
  for (let i = 0; i < ops.length; i += size) await write(ops.slice(i, i + size));
};

export async function migrateSpots(db = mongoose.connection.db) {
  const col = db.collection('spots');
  const counts = { categories: 0, features: 0, hours: 0, descriptions: 0, statuses: 0 };

  for (const [from, to] of Object.entries(LEGACY_CATEGORY)) {
    const r = await col.updateMany({ category: from }, { $set: { category: to } });
    counts.categories += r.modifiedCount;
  }

  const withOldFeatures = await col.find({ features: { $in: OLD_FEATURES } }, { projection: { features: 1 } }).toArray();
  const featureOps = withOldFeatures.map((s) => ({ updateOne: { filter: { _id: s._id }, update: { $set: { features: migrateSpotFeatures(s.features) } } } }));
  await chunked(featureOps, (part) => col.bulkWrite(part, { ordered: false }));
  counts.features = featureOps.length;

  // Hours text → structured. Old documents have `hours` as a string (possibly empty).
  const seedByName = new Map(SEED_SPOTS.map((s) => [s.name, s]));
  const textHours = await col.find({ hours: { $type: 'string' } }, { projection: { hours: 1, hoursText: 1, name: 1, source: 1 } }).toArray();
  const hourOps = textHours.map((s) => {
    const text = s.hours.trim();
    const seed = isOfficialSource(s.source) ? seedByName.get(s.name) : null;
    const structured = seed && seed.hours === text ? seedHours(seed) : text ? hoursFromText(text) : null;
    return { updateOne: { filter: { _id: s._id }, update: { $set: { hours: structured, hoursText: s.hoursText || text } } } };
  });
  await chunked(hourOps, (part) => col.bulkWrite(part, { ordered: false }));
  counts.hours = hourOps.length;

  // note → description
  const notes = await col.find({ note: { $exists: true } }, { projection: { note: 1, description: 1 } }).toArray();
  const noteOps = notes.map((s) => {
    const set = {};
    if (!s.description && String(s.note || '').trim()) set.description = String(s.note).trim().slice(0, 500);
    return { updateOne: { filter: { _id: s._id }, update: { ...(Object.keys(set).length ? { $set: set } : {}), $unset: { note: '' } } } };
  });
  await chunked(noteOps, (part) => col.bulkWrite(part, { ordered: false }));
  counts.descriptions = noteOps.length;

  const r = await col.updateMany({ status: { $exists: false } }, { $set: { status: 'active' } });
  counts.statuses = r.modifiedCount;
  return counts;
}

export async function migrateUsers(db = mongoose.connection.db) {
  const col = db.collection('users');
  const rows = await col.find(
    { $or: [{ 'study.spotTypes': { $in: OLD_CATEGORIES } }, { 'study.lookFor': { $in: OLD_FEATURES } }, { 'settings.map.defaultFilters': { $in: OLD_FILTERS } }] },
    { projection: { 'study.spotTypes': 1, 'study.lookFor': 1, 'settings.map.defaultFilters': 1 } }
  ).toArray();
  const ops = rows.map((u) => {
    const set = {};
    if (Array.isArray(u.study?.spotTypes)) set['study.spotTypes'] = [...new Set(u.study.spotTypes.map(migrateCategory))];
    if (Array.isArray(u.study?.lookFor)) set['study.lookFor'] = migrateSpotFeatures(u.study.lookFor);
    if (Array.isArray(u.settings?.map?.defaultFilters)) set['settings.map.defaultFilters'] = [...new Set(u.settings.map.defaultFilters.map(migrateFilter))];
    return { updateOne: { filter: { _id: u._id }, update: { $set: set } } };
  });
  await chunked(ops, (part) => col.bulkWrite(part, { ordered: false }));
  return { users: ops.length };
}

/** Every step. Returns what changed: { spots: { categories, features, hours, descriptions, statuses }, users: { users } }. */
export async function migrateTaxonomy(db = mongoose.connection.db) {
  if (!db) return null;
  const spots = await migrateSpots(db);
  const users = await migrateUsers(db);
  return { spots, users };
}
