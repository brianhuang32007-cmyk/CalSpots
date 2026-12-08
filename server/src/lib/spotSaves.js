import mongoose from 'mongoose';
import { Save } from '../models/Save.js';
import { Spot } from '../models/Spot.js';
import { savedIdSet, friendsSavedMap, idStr, isId } from './saves.js';

/*
 * Saved connections for lists (docs/saved-plan.md 3.3). Reads only; lib/saves.js stays the only writer.
 *
 * decorateSpots(viewer, spots): adds to every spot object of a page, in place, with a fixed number of queries
 * (saves of the viewer, saveCount, friends who saved; never one per spot):
 *   isSaved       the viewer saved it (and `saved`, the older name, when the object already had one)
 *   saveCount     how many people saved it (Spot.saveCount)
 *   friendsSaved  { names: [<= 2 first names], count } | null  (only friends whose privacy.showSaved is on, not blocked)
 * Signed-out viewers get isSaved false, saveCount, friendsSaved null.
 */

const oid = (id) => new mongoose.Types.ObjectId(String(id));

export async function decorateSpots(viewer, spots, { idOf = (s) => s?.id } = {}) {
  const list = (spots || []).filter((s) => s && isId(idStr(idOf(s))));
  if (!list.length) return spots;
  const ids = [...new Set(list.map((s) => idStr(idOf(s))))];
  const vid = viewer?._id ? viewer._id : null;
  const [saved, counts, friends] = await Promise.all([
    vid ? savedIdSet(vid, 'spot', ids) : new Set(),
    Spot.find({ _id: { $in: ids.map(oid) } }, { saveCount: 1 }).lean(),
    vid ? friendsSavedMap(viewer, ids) : new Map(),
  ]);
  const countOf = new Map(counts.map((s) => [idStr(s), s.saveCount || 0]));
  for (const s of list) {
    const id = idStr(idOf(s));
    s.isSaved = saved.has(id);
    if ('saved' in s) s.saved = s.isSaved;
    s.saveCount = countOf.get(id) || 0;
    s.friendsSaved = friends.get(id) || null;
  }
  return spots;
}

/** ObjectIds of everything of `type` the viewer saved (up to 2000), for "Saved by me" filters. */
export async function savedTargetIds(viewer, type) {
  if (!viewer?._id) return [];
  const rows = await Save.find({ user: viewer._id, targetType: type }, { target: 1 }).sort({ createdAt: -1 }).limit(2000).lean();
  return rows.map((r) => r.target);
}
