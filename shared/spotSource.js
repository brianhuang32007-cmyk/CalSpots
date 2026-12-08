/*
 * Spot source (docs/map-plan.md 1.1): 'official' (built in by the CalSpots team) or 'community' (posted by a student).
 * Older stored values map across: 'seed' -> official, 'student' -> community. A missing value counts as community.
 */
export const SOURCES = ['official', 'community'];
export const SOURCE_ALIASES = { seed: 'official', student: 'community' };
/** Values the Mongoose enum accepts while old data may still exist. */
export const SOURCE_VALUES = ['official', 'community', 'seed', 'student'];

/** Any stored or sent value -> 'official' | 'community'. */
export function normalizeSource(v) {
  const s = String(v ?? '').toLowerCase();
  if (s === 'official' || s === 'seed') return 'official';
  return 'community';
}
export const isOfficialSource = (v) => normalizeSource(v) === 'official';

/** Mongo filters that match both old and new values. */
export const SOURCE_OFFICIAL = { $in: ['official', 'seed'] };
export const SOURCE_COMMUNITY = { $nin: ['official', 'seed'] };

/** Query value 'all' | 'official' | 'community' (also old 'seed' / 'student'; anything else = all) -> 'all' | 'official' | 'community'. */
export function parseSourceFilter(v) {
  const s = String(v ?? '').toLowerCase();
  if (s === 'official' || s === 'seed') return 'official';
  if (s === 'community' || s === 'student') return 'community';
  return 'all';
}
/** Mongo condition for a parsed source filter ({} for all). */
export const sourceCondition = (v) => {
  const f = parseSourceFilter(v);
  return f === 'official' ? { source: SOURCE_OFFICIAL } : f === 'community' ? { source: SOURCE_COMMUNITY } : {};
};
