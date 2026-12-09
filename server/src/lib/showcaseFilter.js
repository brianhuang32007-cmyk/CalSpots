import { Spot, ACTIVE } from '../models/Spot.js';
import { showcaseOn } from './showcase.js';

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

/** Ids of spots people can see right now (not deleted, hidden, removed or inactive), cached like the list above. */
let vcache = { at: 0, ids: [] };
export function resetVisibleCache() { vcache = { at: 0, ids: [] }; }
export async function visibleSpotIds() {
  const load = async () => (await Spot.find(ACTIVE, { _id: 1 }).lean()).map((s) => s._id);
  if (process.env.VITEST || process.env.NODE_ENV === 'test') return load();
  if (Date.now() - vcache.at < 15 * 1000) return vcache.ids;
  const ids = await load();
  vcache = { at: Date.now(), ids };
  return ids;
}

/** A Post query clause that drops 'New spot' posts of inactive spots; {} when none are inactive. */
export const excludeClause = (ids) => (ids.length ? { $nor: [{ type: 'new_spot', spot: { $in: ids } }] } : null);
/** Simple mode (showcase on): keep a 'New spot' post only while its spot is visible, so deleted spots just disappear. */
export const onlyVisibleClause = (ids) => ({ $nor: [{ type: 'new_spot', spot: { $nin: ids } }] });
export async function hideInactiveNewSpots() {
  return showcaseOn() ? onlyVisibleClause(await visibleSpotIds()) : excludeClause(await inactiveSpotIds());
}
