import { Spot } from '../models/Spot.js';

/** Ids of spots hidden by showcase mode (Spot.inactive), cached for a few seconds outside tests. */
let cache = { at: 0, ids: [] };
export function resetInactiveCache() { cache = { at: 0, ids: [] }; }

export async function inactiveSpotIds() {
  if (process.env.VITEST || process.env.NODE_ENV === 'test') return (await Spot.find({ inactive: true }, { _id: 1 }).lean()).map((s) => s._id);
  if (Date.now() - cache.at < 15 * 1000) return cache.ids;
  const ids = (await Spot.find({ inactive: true }, { _id: 1 }).lean()).map((s) => s._id);
  cache = { at: Date.now(), ids };
  return ids;
}

/** A Post query clause that drops 'New spot' posts of inactive spots; {} when none are inactive. */
export const excludeClause = (ids) => (ids.length ? { $nor: [{ type: 'new_spot', spot: { $in: ids } }] } : null);
export async function hideInactiveNewSpots() { return excludeClause(await inactiveSpotIds()); }
