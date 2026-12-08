import mongoose from 'mongoose';
import { isOfficialSource } from '../../../shared/spotSource.js';
import { Save, SAVE_TYPES, NOTE_MAX } from '../models/Save.js';
import { Collection, COLLECTION_LIMITS } from '../models/Collection.js';
import { Spot, ACTIVE, coverPhoto } from '../models/Spot.js';
import { Thread, Comment } from '../models/Post.js';
import { User } from '../models/User.js';
import { HttpError } from './groups.js';
import { logEvent } from './events.js';
import { friendIdsOf, blockedEitherWay, displayNameOf } from './friends.js';
import { resolveSettings } from './settings.js';
import { loadVisiblePost, logPostEvent, POST_NOT_FOUND, COMMENT_NOT_FOUND } from './discussPosts.js';
import { namedByBlocked } from './posts.js';

/*
 * Saved (docs/saved-plan.md sections 1-2): the ONLY writer of saves, collection membership and Spot.saveCount.
 *
 *   saveTarget / unsaveTarget / patchSave        one save (spot, post or comment), with note + collections for spots
 *   isSavedMap / savedIdSet / savesForList       batch "is it saved?" for a page (one query per page)
 *   friendsSavedMap                              "Maya and 2 friends saved this" (friends with privacy.showSaved)
 *   counts                                       { spots, posts, comments }
 *   spotSaveRows                                 read helper for the recommenders: [{ user, spot, createdAt }]
 *   createCollection / updateCollection / deleteCollection / setCollectionSpots / copyCollection
 *   loadCollection / collectionCards             reading collections with the privacy rules
 *   deleteSavesOf                                account deletion: every save and collection of a user
 *   recount                                      repairs Spot.saveCount and two-sided collection membership
 *
 * Collection membership is stored on both sides (Save.collections and Collection.spots). Every spot in a
 * collection is saved by its owner: adding a spot saves it, unsaving a spot takes it out of every collection,
 * deleting a collection never unsaves anything.
 *
 * Callers pass the signed-in user document (req.user: _id, blocked, role). Access checks follow
 * lib/discussPosts.js (posts / comments) and models/Spot.js ACTIVE (spots); private things answer 404.
 */

const { ObjectId } = mongoose.Types;
export { SAVE_TYPES, NOTE_MAX, COLLECTION_LIMITS };

export const SPOT_NOT_FOUND = 'That spot doesn’t exist.';
export const COLLECTION_NOT_FOUND = 'This collection isn’t available. It may be private, or it was deleted.';
export const NOT_SAVED = 'That isn’t in your saved items.';

export const idStr = (v) => (v == null ? null : String(v._id ?? v));
export const isId = (v) => (v instanceof ObjectId) || (typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v));
const oid = (v) => (v instanceof ObjectId ? v : new ObjectId(idStr(v)));
/** Valid ids, deduplicated, in order, as ObjectIds. */
const oids = (list) => [...new Set((Array.isArray(list) ? list : []).map(idStr).filter(isId))].map((s) => new ObjectId(s));

const bad = (message, extra = {}) => new HttpError(400, message, extra);
const notFound = (message, extra = {}) => new HttpError(404, message, { code: 'not_found', ...extra });

export function assertType(type) {
  if (!SAVE_TYPES.includes(type)) throw bad('Say what kind of thing to save: spot, post or comment.', { fields: { targetType: 'Pick spot, post or comment' } });
}

/** Strips control characters and trims; longer than 200 → 400. */
export function cleanNote(input) {
  if (input == null) return '';
  if (typeof input !== 'string') throw bad('Notes are text.', { fields: { note: 'Notes are text' } });
  // eslint-disable-next-line no-control-regex
  const text = input.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/\r\n?/g, '\n').trim();
  if (text.length > NOTE_MAX) throw bad(`Notes can be up to ${NOTE_MAX} characters.`, { fields: { note: `Keep it under ${NOTE_MAX} characters` } });
  return text;
}

/** SaveView: what POST / PATCH /api/saves answer. */
export const saveView = (s) => ({
  targetType: s.targetType,
  targetId: idStr(s.target),
  note: s.note || '',
  collectionIds: (s.collections || []).map(idStr),
  savedAt: s.createdAt,
  updatedAt: s.updatedAt,
});

// ------------------------------------------------------------------ access

/**
 * The target if the user may save it now (else 404 like the target's own page): spots active and not hidden;
 * posts visible to the user and active; comments active, on a visible active post, not by someone blocked.
 */
export async function assertSavable(user, type, targetId) {
  assertType(type);
  if (!isId(targetId)) throw notFound(type === 'spot' ? SPOT_NOT_FOUND : type === 'post' ? POST_NOT_FOUND : COMMENT_NOT_FOUND);
  if (type === 'spot') {
    const spot = await Spot.findOne({ _id: oid(targetId), ...ACTIVE }, { _id: 1, createdBy: 1 }).lean();
    if (!spot) throw notFound(SPOT_NOT_FOUND);
    return spot;
  }
  if (type === 'post') {
    const { post } = await loadVisiblePost(user, idStr(targetId));
    if (post.status !== 'active') throw bad('This post can’t be saved right now.', { code: 'closed' });
    return post;
  }
  const comment = await Comment.findById(oid(targetId), { post: 1, parentId: 1, parentType: 1, author: 1, isAnonymous: 1, status: 1 }).lean();
  if (!comment || comment.status !== 'active' || comment.parentType !== 'thread') throw notFound(COMMENT_NOT_FOUND);
  let ctx;
  try {
    ({ ctx } = await loadVisiblePost(user, idStr(comment.post || comment.parentId)));
  } catch (err) {
    if (err instanceof HttpError && err.status === 404) throw notFound(COMMENT_NOT_FOUND);
    throw err;
  }
  if (namedByBlocked(comment, ctx.blocked, ctx.vid)) throw notFound(COMMENT_NOT_FOUND);
  return comment;
}

/** The ids among `ids` that are collections of `userId` (ObjectIds, in the given order). Others are ignored. */
async function ownCollectionIds(userId, ids) {
  const want = oids(ids);
  if (!want.length) return [];
  const rows = await Collection.find({ _id: { $in: want }, user: oid(userId) }, { _id: 1 }).lean();
  const mine = new Set(rows.map(idStr));
  return want.filter((id) => mine.has(idStr(id)));
}

/** spotCount = spots.length for the given collections. */
async function fixCounts(colIds) {
  if (!colIds.length) return;
  await Collection.updateMany({ _id: { $in: colIds } }, [{ $set: { spotCount: { $size: '$spots' } } }], { updatePipeline: true });
}

/** Adds one spot to collections (both sides are the caller's job: this is the Collection side). */
async function addSpotToCollections(userId, spotId, colIds) {
  if (!colIds.length) return;
  const full = await Collection.exists({ _id: { $in: colIds }, user: oid(userId), spots: { $ne: oid(spotId) }, spotCount: { $gte: COLLECTION_LIMITS.spots } });
  if (full) throw bad(`A collection can hold up to ${COLLECTION_LIMITS.spots} spots.`, { code: 'collection_full' });
  await Collection.updateMany({ _id: { $in: colIds }, user: oid(userId) }, { $addToSet: { spots: oid(spotId) } });
  await fixCounts(colIds);
}

/** Takes spots out of collections (Collection side), clearing a cover that pointed at one of them. */
async function removeSpotsFromCollections(filter, spotIds) {
  const ids = spotIds.map(oid);
  const cols = await Collection.find({ ...filter, spots: { $in: ids } }, { _id: 1 }).lean();
  if (!cols.length) return 0;
  const colIds = cols.map((c) => c._id);
  await Collection.updateMany({ _id: { $in: colIds } }, { $pull: { spots: { $in: ids } } });
  await Collection.updateMany({ _id: { $in: colIds }, coverSpot: { $in: ids } }, { $set: { coverSpot: null } });
  await fixCounts(colIds);
  return colIds.length;
}

// ------------------------------------------------------------------ save / unsave / patch

/**
 * Saves a spot, post or comment for `user`. Saving again is a no-op for the save itself; `collectionIds` are
 * merged in and `note` (when given) replaces the old note. Notes and collections are for spots only.
 * collectionIds that aren't the user's own collections are ignored (the answer lists the real ones), so an Undo
 * after a collection was deleted still works.
 * opts.skipCheck: the caller already checked access (alias routes that loaded the target).
 * opts.surface: where it was saved from, for the Discussion event log.
 * Returns { save: SaveView, created }.
 */
export async function saveTarget(user, type, targetId, { collectionIds, note, skipCheck = false, surface = '', isDemo = false } = {}) {
  assertType(type);
  const hasCollections = Array.isArray(collectionIds) && collectionIds.length > 0;
  if (type !== 'spot' && (hasCollections || (note != null && note !== ''))) {
    throw bad('Notes and collections are only for saved spots.', { code: 'spots_only' });
  }
  if (collectionIds != null && !Array.isArray(collectionIds)) throw bad('collectionIds must be a list.', { fields: { collectionIds: 'Send a list of collection ids' } });
  const cleanedNote = note === undefined ? undefined : cleanNote(note);
  if (!isId(targetId)) await assertSavable(user, type, targetId); // throws the right 404
  const target = oid(targetId);
  const doc = skipCheck ? null : await assertSavable(user, type, target);
  const cols = hasCollections ? await ownCollectionIds(user._id, collectionIds) : [];

  const filter = { user: user._id, targetType: type, target };
  const update = { $setOnInsert: { user: user._id, targetType: type, target, isDemo: !!isDemo } };
  if (cleanedNote !== undefined) update.$set = { note: cleanedNote };
  else update.$setOnInsert.note = '';
  if (cols.length) update.$addToSet = { collections: { $each: cols } };
  else update.$setOnInsert.collections = [];

  if (cols.length && type === 'spot') {
    const full = await Collection.exists({ _id: { $in: cols }, spots: { $ne: target }, spotCount: { $gte: COLLECTION_LIMITS.spots } });
    if (full) throw bad(`A collection can hold up to ${COLLECTION_LIMITS.spots} spots.`, { code: 'collection_full' });
  }

  let before;
  try {
    before = await Save.findOneAndUpdate(filter, update, { upsert: true, returnDocument: 'before', setDefaultsOnInsert: false, runValidators: true }).lean();
  } catch (err) {
    if (err?.code !== 11000) throw err;
    before = await Save.findOneAndUpdate(filter, update, { returnDocument: 'before', runValidators: true }).lean(); // a parallel save just made it
  }
  const created = !before;
  if (type === 'spot') {
    if (created) await Spot.updateOne({ _id: target }, { $inc: { saveCount: 1 } });
    await addSpotToCollections(user._id, target, cols);
  }
  if (created && !isDemo) {
    if (type === 'spot') await logEvent(user._id, target, 'save');
    if (type === 'post') {
      const post = doc || (await Thread.findById(target, { tables: 1 }).lean());
      if (post) await logPostEvent(user._id, post, 'post_save', { value: 1, surface: String(surface || '').slice(0, 20) });
    }
  }
  const after = await Save.findOne(filter).lean();
  return { save: saveView(after), created };
}

/**
 * Removes a save. Unsaving a spot takes it out of every collection of the user. The answer lets the client offer
 * Undo with the same collections and note: { removed, collectionIds, note, collectionsRemovedFrom, savedAt }.
 * Works when the target is gone (removing a placeholder).
 */
export async function unsaveTarget(user, type, targetId) {
  assertType(type);
  const none = { removed: false, collectionIds: [], note: '', collectionsRemovedFrom: 0, savedAt: null };
  if (!isId(targetId)) return none;
  const target = oid(targetId);
  const prev = await Save.findOneAndDelete({ user: user._id, targetType: type, target }).lean();
  if (!prev) return none;
  let collectionsRemovedFrom = 0;
  if (type === 'spot') {
    await Spot.updateOne({ _id: target, saveCount: { $gt: 0 } }, { $inc: { saveCount: -1 } });
    collectionsRemovedFrom = await removeSpotsFromCollections({ user: user._id }, [target]);
    if (!prev.isDemo) await logEvent(user._id, target, 'unsave');
  }
  if (type === 'post' && !prev.isDemo) {
    const post = await Thread.findById(target, { tables: 1 }).lean();
    if (post) await logPostEvent(user._id, post, 'post_save', { value: 0 });
  }
  return { removed: true, collectionIds: (prev.collections || []).map(idStr), note: prev.note || '', collectionsRemovedFrom, savedAt: prev.createdAt };
}

/**
 * Changes a save's note and/or its collections (collectionIds replaces the set; ids that aren't the user's
 * collections are ignored). 404 when it isn't saved. Returns SaveView.
 */
export async function patchSave(user, type, targetId, { note, collectionIds } = {}) {
  assertType(type);
  if (!isId(targetId)) throw notFound(NOT_SAVED, { code: 'not_saved' });
  const filter = { user: user._id, targetType: type, target: oid(targetId) };
  const existing = await Save.findOne(filter).lean();
  if (!existing) throw notFound(NOT_SAVED, { code: 'not_saved' });
  if (type !== 'spot' && ((note != null && note !== '') || (Array.isArray(collectionIds) && collectionIds.length))) {
    throw bad('Notes and collections are only for saved spots.', { code: 'spots_only' });
  }
  if (collectionIds != null && !Array.isArray(collectionIds)) throw bad('collectionIds must be a list.', { fields: { collectionIds: 'Send a list of collection ids' } });
  const set = {};
  if (note !== undefined) set.note = cleanNote(note);
  if (Array.isArray(collectionIds) && type === 'spot') {
    const want = await ownCollectionIds(user._id, collectionIds);
    const had = new Set((existing.collections || []).map(idStr));
    const wantSet = new Set(want.map(idStr));
    const added = want.filter((id) => !had.has(idStr(id)));
    const removed = [...had].filter((id) => !wantSet.has(id)).map(oid);
    await addSpotToCollections(user._id, existing.target, added);
    if (removed.length) await removeSpotsFromCollections({ _id: { $in: removed }, user: user._id }, [existing.target]);
    set.collections = want;
  }
  const after = Object.keys(set).length
    ? await Save.findOneAndUpdate(filter, { $set: set }, { returnDocument: 'after', runValidators: true }).lean()
    : existing;
  return saveView(after);
}

// ------------------------------------------------------------------ batch reads

/** Map targetId → { note, collectionIds, savedAt } for the ids the viewer saved. One query. */
export async function isSavedMap(viewerId, type, ids) {
  const out = new Map();
  const vid = idStr(viewerId);
  const list = oids(ids);
  if (!vid || !isId(vid) || !list.length) return out;
  const rows = await Save.find({ user: oid(vid), targetType: type, target: { $in: list } }, { target: 1, note: 1, collections: 1, createdAt: 1 }).lean();
  for (const r of rows) out.set(idStr(r.target), { note: r.note || '', collectionIds: (r.collections || []).map(idStr), savedAt: r.createdAt });
  return out;
}

/** Set of target ids (strings) the viewer saved. One query. */
export async function savedIdSet(viewerId, type, ids) {
  return new Set((await isSavedMap(viewerId, type, ids)).keys());
}

/**
 * Sets `isSaved` (and the older `saved` alias) on each item of a page, in place, with one query.
 * opts.type: 'spot' | 'post' | 'comment'; opts.idOf: item → target id (default item.id).
 */
export async function savesForList(viewer, items, { type = 'spot', idOf = (x) => x?.id } = {}) {
  const list = (items || []).filter(Boolean);
  const set = viewer?._id || isId(idStr(viewer)) ? await savedIdSet(viewer?._id || viewer, type, list.map(idOf)) : new Set();
  for (const item of list) {
    const on = set.has(idStr(idOf(item)));
    item.isSaved = on;
    item.saved = on;
  }
  return items;
}

/** First name as shown in short lines ("Maya saved this"): display name's first word, or username when real names are hidden. */
function shortName(u) {
  if (u.displayName) return u.displayName.split(/\s+/)[0];
  return resolveSettings(u.settings || {}).privacy.showRealName === false ? u.username : u.firstName || u.username;
}

/**
 * "Maya and 2 friends saved this": Map spotId → { names: [≤ 2 first names, newest first], count } for spots at
 * least one friend saved. Only friends whose privacy.showSaved is on (and whose profile isn't "only me"), not
 * blocked either way, not deactivated. count is every such friend who saved it (names included).
 */
export async function friendsSavedMap(viewer, spotIds) {
  const out = new Map();
  const ids = oids(spotIds);
  if (!viewer?._id || !ids.length) return out;
  const friends = await friendIdsOf(viewer._id);
  if (!friends.length) return out;
  const me = viewer.blocked !== undefined ? viewer : await User.findById(viewer._id, { blocked: 1 }).lean();
  const blocked = await blockedEitherWay(me);
  const candidates = friends.filter((f) => !blocked.has(f));
  if (!candidates.length) return out;
  const users = await User.find(
    { _id: { $in: candidates.map(oid) }, deactivatedAt: null, 'settings.privacy.showSaved': true },
    { username: 1, firstName: 1, displayName: 1, settings: 1 }
  ).lean();
  const allowed = new Map(users.filter((u) => resolveSettings(u.settings || {}).privacy.profileVisibility !== 'only_me').map((u) => [idStr(u), u]));
  if (!allowed.size) return out;
  const rows = await Save.find({ targetType: 'spot', target: { $in: ids }, user: { $in: [...allowed.keys()].map(oid) } }, { target: 1, user: 1, createdAt: 1 })
    .sort({ createdAt: -1 }).lean();
  for (const r of rows) {
    const key = idStr(r.target);
    const entry = out.get(key) || { names: [], count: 0 };
    entry.count += 1;
    if (entry.names.length < 2) entry.names.push(shortName(allowed.get(idStr(r.user))));
    out.set(key, entry);
  }
  return out;
}

/** { spots, posts, comments }: how many of each the user saved (placeholders included). */
export async function counts(userId) {
  const out = { spots: 0, posts: 0, comments: 0 };
  if (!isId(idStr(userId))) return out;
  const rows = await Save.aggregate([{ $match: { user: oid(userId) } }, { $group: { _id: '$targetType', n: { $sum: 1 } } }]);
  for (const r of rows) out[`${r._id}s`] = r.n;
  return out;
}

/**
 * Spot saves as the recommenders read them: [{ _id, user, spot, createdAt }]. filter uses Save fields with
 * `spot` meaning target (e.g. { user: id, createdAt: { $lte: t } } or { user: { $in: ids } }).
 * opts: { sort, limit }.
 */
export async function spotSaveRows(filter = {}, { sort = { createdAt: -1 }, limit = 0 } = {}) {
  const { spot, ...rest } = filter;
  const q = Save.find({ ...rest, targetType: 'spot', ...(spot !== undefined ? { target: spot } : {}) }, { user: 1, target: 1, createdAt: 1 }).sort(sort);
  if (limit) q.limit(limit);
  const rows = await q.lean();
  return rows.map((r) => ({ _id: r._id, user: r.user, spot: r.target, createdAt: r.createdAt }));
}

// ------------------------------------------------------------------ collections

const cleanName = (input) => String(input ?? '').replace(/\s+/g, ' ').trim();

function checkCollectionFields(d, { creating = false } = {}) {
  const fields = {};
  const out = {};
  if (d.name !== undefined || creating) {
    const name = cleanName(d.name);
    if (!name) fields.name = 'Give the collection a name';
    else if (name.length > COLLECTION_LIMITS.name) fields.name = `Keep it under ${COLLECTION_LIMITS.name} characters`;
    out.name = name;
  }
  if (d.description !== undefined) {
    const description = d.description == null ? '' : String(d.description).trim();
    if (description.length > COLLECTION_LIMITS.description) fields.description = `Keep it under ${COLLECTION_LIMITS.description} characters`;
    out.description = description;
  }
  if (d.isPublic !== undefined) {
    if (typeof d.isPublic !== 'boolean') fields.isPublic = 'Choose public or private';
    out.isPublic = d.isPublic;
  }
  if (Object.keys(fields).length) throw bad('Check the highlighted fields.', { fields });
  return out;
}

/** The user's own collection (lean) or 404. */
export async function ownCollection(user, id) {
  if (!isId(idStr(id))) throw notFound(COLLECTION_NOT_FOUND);
  const col = await Collection.findOne({ _id: oid(id), user: user._id }).lean();
  if (!col) throw notFound(COLLECTION_NOT_FOUND);
  return col;
}

/**
 * A collection the viewer may open (lean) or 404: their own, or a public one whose owner is active and not
 * blocked either way. Private collections answer exactly like missing ones.
 */
export async function loadCollection(viewer, id) {
  if (!isId(idStr(id))) throw notFound(COLLECTION_NOT_FOUND);
  const col = await Collection.findById(oid(id)).lean();
  if (!col) throw notFound(COLLECTION_NOT_FOUND);
  if (viewer?._id && idStr(col.user) === idStr(viewer._id)) return col;
  if (!col.isPublic) throw notFound(COLLECTION_NOT_FOUND);
  const owner = await User.findById(col.user, { blocked: 1, deactivatedAt: 1 }).lean();
  if (!owner || owner.deactivatedAt) throw notFound(COLLECTION_NOT_FOUND);
  if (viewer?._id) {
    const blocked = await blockedEitherWay(viewer.blocked !== undefined ? viewer : await User.findById(viewer._id, { blocked: 1 }).lean());
    if (blocked.has(idStr(col.user))) throw notFound(COLLECTION_NOT_FOUND);
  }
  return col;
}

/**
 * Saves spots for the user (skipping unavailable ones) and adds them to one collection, in the given order,
 * appended after what's there. Batched: a fixed number of queries for any number of spots.
 * Returns { added: [spotId strings], skipped: [spotId strings] }.
 */
async function addSpotsToCollection(user, col, spotIds, { strict = true } = {}) {
  const want = oids(spotIds);
  if (!want.length) return { added: [], skipped: [] };
  const available = new Set((await Spot.find({ _id: { $in: want }, ...ACTIVE }, { _id: 1 }).lean()).map(idStr));
  const skipped = want.filter((id) => !available.has(idStr(id))).map(idStr);
  if (strict && skipped.length) throw notFound(SPOT_NOT_FOUND, { spotIds: skipped });
  const ids = want.filter((id) => available.has(idStr(id)));
  const inCol = new Set((col.spots || []).map(idStr));
  const newToCol = ids.filter((id) => !inCol.has(idStr(id)));
  if ((col.spots || []).length + newToCol.length > COLLECTION_LIMITS.spots) {
    throw bad(`A collection can hold up to ${COLLECTION_LIMITS.spots} spots.`, { code: 'collection_full' });
  }
  if (!ids.length) return { added: [], skipped };

  const res = await Save.bulkWrite(ids.map((target) => ({
    updateOne: {
      filter: { user: user._id, targetType: 'spot', target },
      update: { $setOnInsert: { user: user._id, targetType: 'spot', target, note: '', isDemo: false }, $addToSet: { collections: col._id } },
      upsert: true,
    },
  })), { ordered: false });
  const upserted = Object.keys(res.upsertedIds || {}).map((i) => ids[Number(i)]);
  if (upserted.length) {
    await Spot.updateMany({ _id: { $in: upserted } }, { $inc: { saveCount: 1 } });
    await Promise.all(upserted.map((id) => logEvent(user._id, id, 'save')));
  }
  if (newToCol.length) await Collection.updateOne({ _id: col._id }, { $addToSet: { spots: { $each: newToCol } } });
  await fixCounts([col._id]);
  return { added: newToCol.map(idStr), skipped };
}

/** Creates a collection (≤ 100 per user). spotIds are saved and added in order. Returns the lean collection. */
export async function createCollection(user, d = {}, { isDemo = false } = {}) {
  const f = checkCollectionFields({ name: d.name, description: d.description ?? '', isPublic: d.isPublic ?? false }, { creating: true });
  if (d.spotIds != null && !Array.isArray(d.spotIds)) throw bad('spotIds must be a list.', { fields: { spotIds: 'Send a list of spot ids' } });
  if ((await Collection.countDocuments({ user: user._id })) >= COLLECTION_LIMITS.perUser) {
    throw bad(`You can have up to ${COLLECTION_LIMITS.perUser} collections. Delete one to make another.`, { code: 'too_many_collections' });
  }
  if (d.spotIds?.length) {
    // Check the spots before creating anything, so a bad id doesn't leave an empty collection behind.
    const want = oids(d.spotIds);
    const ok = await Spot.countDocuments({ _id: { $in: want }, ...ACTIVE });
    if (ok !== want.length) throw notFound(SPOT_NOT_FOUND);
  }
  const col = await Collection.create({ user: user._id, ...f, isDemo: !!isDemo });
  if (d.spotIds?.length) await addSpotsToCollection(user, col.toObject(), d.spotIds);
  return Collection.findById(col._id).lean();
}

/** Renames, describes, changes the cover (a spot in the collection, or null) or privacy. Returns the lean collection. */
export async function updateCollection(user, id, d = {}) {
  const col = await ownCollection(user, id);
  const set = checkCollectionFields({ name: d.name, description: d.description, isPublic: d.isPublic });
  if (d.coverSpotId !== undefined) {
    if (d.coverSpotId === null || d.coverSpotId === '') set.coverSpot = null;
    else if (!isId(String(d.coverSpotId)) || !(col.spots || []).some((s) => idStr(s) === String(d.coverSpotId))) {
      throw bad('Pick a cover from the spots in this collection.', { fields: { coverSpotId: 'Pick a spot in this collection' } });
    } else set.coverSpot = oid(d.coverSpotId);
  }
  if (!Object.keys(set).length) return col;
  return Collection.findOneAndUpdate({ _id: col._id }, { $set: set }, { returnDocument: 'after', runValidators: true }).lean();
}

/** Deletes a collection. Its spots stay saved. Returns { deleted: true, spotCount }. */
export async function deleteCollection(user, id) {
  const col = await ownCollection(user, id);
  await Save.updateMany({ user: user._id, collections: col._id }, { $pull: { collections: col._id } });
  await Collection.deleteOne({ _id: col._id });
  return { deleted: true, spotCount: (col.spots || []).length };
}

/**
 * PUT /api/collections/:id/spots { add?, remove?, order? }: add saves the spots (they must be available) and
 * appends them; remove takes spots out of the collection (they stay saved); order lists spot ids in the new
 * order (ids not in the collection are ignored; spots left out keep their relative order after the listed ones).
 * Applied in that order: add, remove, order. Returns the lean collection.
 */
export async function setCollectionSpots(user, id, { add, remove, order } = {}) {
  for (const [k, v] of Object.entries({ add, remove, order })) {
    if (v != null && !Array.isArray(v)) throw bad(`${k} must be a list of spot ids.`, { fields: { [k]: 'Send a list of spot ids' } });
  }
  let col = await ownCollection(user, id);
  if (add?.length) {
    await addSpotsToCollection(user, col, add);
    col = await ownCollection(user, id);
  }
  const rm = oids(remove);
  if (rm.length) {
    await removeSpotsFromCollections({ _id: col._id }, rm);
    await Save.updateMany({ user: user._id, targetType: 'spot', target: { $in: rm } }, { $pull: { collections: col._id } });
    col = await ownCollection(user, id);
  }
  if (order?.length) {
    const current = (col.spots || []).map(idStr);
    const have = new Set(current);
    const first = [...new Set(order.map(idStr))].filter((s) => have.has(s));
    const firstSet = new Set(first);
    const next = [...first, ...current.filter((s) => !firstSet.has(s))];
    // Only when nothing changed since the read (a parallel add / remove would be lost otherwise).
    const r = await Collection.updateOne({ _id: col._id, spots: col.spots }, { $set: { spots: next.map(oid) } });
    if (!r.matchedCount) throw new HttpError(409, 'This collection changed while you were reordering it. Reload and try again.', { code: 'conflict' });
    col = await ownCollection(user, id);
  }
  if (add?.length || rm.length || order?.length) await Collection.updateOne({ _id: col._id }, { $set: { updatedAt: new Date() } }, { timestamps: false });
  return Collection.findById(col._id).lean();
}

/**
 * Copies a public collection (or one of the user's own) into a new private collection of the user, saving its
 * available spots in the same order. Returns the new lean collection.
 */
export async function copyCollection(user, id) {
  const src = await loadCollection(user, id);
  if ((await Collection.countDocuments({ user: user._id })) >= COLLECTION_LIMITS.perUser) {
    throw bad(`You can have up to ${COLLECTION_LIMITS.perUser} collections. Delete one to make another.`, { code: 'too_many_collections' });
  }
  const col = await Collection.create({
    user: user._id, name: src.name, description: src.description || '', isPublic: false, copiedFrom: src._id,
  });
  await addSpotsToCollection(user, col.toObject(), src.spots || [], { strict: false });
  const fresh = await Collection.findById(col._id).lean();
  if (src.coverSpot && (fresh.spots || []).some((s) => idStr(s) === idStr(src.coverSpot))) {
    await Collection.updateOne({ _id: col._id }, { $set: { coverSpot: src.coverSpot } });
    return Collection.findById(col._id).lean();
  }
  return fresh;
}

const initialsOf = (name) => {
  const words = String(name || '').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  return (words.length === 1 ? words[0].slice(0, 1) : words[0][0] + words[words.length - 1][0]).toUpperCase();
};
const ownerView = (u, self) => {
  if (!u) return null;
  const name = displayNameOf(u, { self });
  return { username: u.username, name, avatar: { url: u.avatar?.imageId ? `/api/images/${u.avatar.imageId}` : null, color: u.avatar?.color || 'blue', initials: initialsOf(name) } };
};
const photoView = (p) => (p ? { url: p.url, width: p.width ?? null, height: p.height ?? null } : null);

/**
 * CollectionCard[] for lean collections, same order:
 *   { id, name, description, isPublic, spotCount, cover: { spotId, name, category, photo } | null, coverSpotId,
 *     owner: { username, name, avatar }, isMine, copiedFrom, createdAt, updatedAt }
 * cover: coverSpot when it's still available, else the first available spot (unavailable spots never show).
 * Batched: two queries for any number of collections.
 */
export async function collectionCards(viewer, cols) {
  const list = (cols || []).filter(Boolean);
  if (!list.length) return [];
  const coverIds = oids(list.flatMap((c) => [c.coverSpot, ...(c.spots || []).slice(0, 8)].filter(Boolean)));
  const [spots, owners] = await Promise.all([
    coverIds.length ? Spot.find({ _id: { $in: coverIds }, ...ACTIVE }, { name: 1, category: 1, source: 1, photos: 1 }).lean() : [],
    User.find({ _id: { $in: oids(list.map((c) => c.user)) } }, { username: 1, firstName: 1, lastName: 1, displayName: 1, avatar: 1, settings: 1 }).lean(),
  ]);
  const spotById = new Map(spots.map((s) => [idStr(s), s]));
  const ownerById = new Map(owners.map((u) => [idStr(u), u]));
  const vid = viewer?._id ? idStr(viewer._id) : null;
  return list.map((c) => {
    const candidates = [c.coverSpot, ...(c.spots || []).slice(0, 8)].filter(Boolean);
    const cover = candidates.map((s) => spotById.get(idStr(s))).find(Boolean) || null;
    const isMine = !!vid && idStr(c.user) === vid;
    return {
      id: idStr(c),
      name: c.name,
      description: c.description || '',
      isPublic: !!c.isPublic,
      spotCount: c.spotCount ?? (c.spots || []).length,
      cover: cover ? { spotId: idStr(cover), name: cover.name, category: cover.category, isOfficial: isOfficialSource(cover.source), photo: photoView(coverPhoto(cover.photos || [])) } : null,
      coverSpotId: c.coverSpot ? idStr(c.coverSpot) : null,
      owner: ownerView(ownerById.get(idStr(c.user)), isMine),
      isMine,
      copiedFrom: c.copiedFrom ? idStr(c.copiedFrom) : null,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
    };
  });
}

// ------------------------------------------------------------------ bulk inserts (demo data, tests)

/**
 * Inserts many saves at once (demo seeding): rows { user, targetType, target, note?, isDemo?, createdAt?, updatedAt? }.
 * Duplicates (already saved) are skipped; Spot.saveCount goes up for each spot save inserted. collections are set
 * by insertCollections, never here. Returns how many were inserted.
 */
export async function insertSaves(rows) {
  const docs = (rows || []).filter((r) => SAVE_TYPES.includes(r.targetType) && isId(idStr(r.user)) && isId(idStr(r.target))).map((r) => ({
    user: oid(r.user), targetType: r.targetType, target: oid(r.target), note: r.targetType === 'spot' ? String(r.note || '').slice(0, NOTE_MAX) : '',
    collections: [], isDemo: !!r.isDemo, ...(r.createdAt ? { createdAt: r.createdAt, updatedAt: r.updatedAt || r.createdAt } : {}),
  }));
  if (!docs.length) return 0;
  let inserted = [];
  try {
    inserted = await Save.insertMany(docs, { ordered: false, timestamps: !docs.every((d) => d.createdAt) });
  } catch (err) {
    if (!err?.writeErrors?.every?.((e) => (e.code ?? e.err?.code) === 11000)) throw err;
    inserted = err.insertedDocs || [];
  }
  const bySpot = new Map();
  for (const d of inserted) if (d.targetType === 'spot') bySpot.set(idStr(d.target), (bySpot.get(idStr(d.target)) || 0) + 1);
  if (bySpot.size) await Spot.bulkWrite([...bySpot].map(([id, k]) => ({ updateOne: { filter: { _id: oid(id) }, update: { $inc: { saveCount: k } } } })), { ordered: false });
  return inserted.length;
}

/**
 * Inserts collections at once (demo seeding): { user, name, description?, isPublic?, spots: [ids], coverSpot?,
 * isDemo?, createdAt?, updatedAt? }. Spots the owner hasn't saved are dropped (every spot in a collection is saved),
 * and the owner's saves get the collection in Save.collections, so both sides match. Returns the lean collections.
 */
export async function insertCollections(cols) {
  const list = (cols || []).filter((c) => isId(idStr(c.user)) && cleanName(c.name));
  if (!list.length) return [];
  const owners = oids(list.map((c) => c.user));
  const saved = await Save.find({ user: { $in: owners }, targetType: 'spot' }, { user: 1, target: 1 }).lean();
  const savedKey = new Set(saved.map((s) => `${idStr(s.user)}:${idStr(s.target)}`));
  const docs = list.map((c) => {
    const spots = oids(c.spots).filter((s) => savedKey.has(`${idStr(c.user)}:${idStr(s)}`)).slice(0, COLLECTION_LIMITS.spots);
    const cover = c.coverSpot && spots.some((s) => idStr(s) === idStr(c.coverSpot)) ? oid(c.coverSpot) : null;
    return {
      user: oid(c.user), name: cleanName(c.name).slice(0, COLLECTION_LIMITS.name), description: String(c.description || '').trim().slice(0, COLLECTION_LIMITS.description),
      isPublic: !!c.isPublic, spots, spotCount: spots.length, coverSpot: cover, copiedFrom: null, isDemo: !!c.isDemo,
      ...(c.createdAt ? { createdAt: c.createdAt, updatedAt: c.updatedAt || c.createdAt } : {}),
    };
  });
  const inserted = await Collection.insertMany(docs, { ordered: true, timestamps: !docs.every((d) => d.createdAt) });
  const ops = inserted.flatMap((c) => c.spots.map((s) => ({
    updateOne: { filter: { user: c.user, targetType: 'spot', target: s }, update: { $addToSet: { collections: c._id } } },
  })));
  for (let i = 0; i < ops.length; i += 1000) await Save.bulkWrite(ops.slice(i, i + 1000), { ordered: false, timestamps: false });
  return inserted.map((c) => c.toObject());
}

/**
 * Removes saves matching a filter (demo cleanup: { isDemo: true }, { user: { $in: ids } }, or the saves of demo
 * posts), lowering Spot.saveCount and taking removed spots out of their owners' collections. Returns deletedCount.
 */
export async function deleteSavesWhere(filter) {
  const rows = await Save.find(filter, { user: 1, targetType: 1, target: 1 }).lean();
  if (!rows.length) return 0;
  const spotRows = rows.filter((r) => r.targetType === 'spot');
  const bySpot = new Map();
  for (const r of spotRows) bySpot.set(idStr(r.target), (bySpot.get(idStr(r.target)) || 0) + 1);
  if (bySpot.size) {
    await Spot.bulkWrite([...bySpot].map(([id, k]) => ({ updateOne: { filter: { _id: oid(id) }, update: { $inc: { saveCount: -k } } } })), { ordered: false });
    await Spot.updateMany({ _id: { $in: [...bySpot.keys()].map(oid) }, saveCount: { $lt: 0 } }, { $set: { saveCount: 0 } });
  }
  const byUser = new Map();
  for (const r of spotRows) {
    if (!byUser.has(idStr(r.user))) byUser.set(idStr(r.user), []);
    byUser.get(idStr(r.user)).push(r.target);
  }
  for (const [user, spots] of byUser) await removeSpotsFromCollections({ user: oid(user) }, spots);
  const res = await Save.deleteMany({ _id: { $in: rows.map((r) => r._id) } });
  return res.deletedCount;
}

// ------------------------------------------------------------------ account deletion, repair

/** Every save and collection of a user (account deletion). Spot.saveCount is lowered for their spot saves. */
export async function deleteSavesOf(userId) {
  const uid = oid(userId);
  const spotSaves = await Save.find({ user: uid, targetType: 'spot' }, { target: 1 }).lean();
  if (spotSaves.length) await Spot.updateMany({ _id: { $in: spotSaves.map((s) => s.target) }, saveCount: { $gt: 0 } }, { $inc: { saveCount: -1 } });
  const [saves, collections] = await Promise.all([Save.deleteMany({ user: uid }), Collection.deleteMany({ user: uid })]);
  return { saves: saves.deletedCount, collections: collections.deletedCount };
}

/**
 * Repairs drift: Spot.saveCount from the saves, and two-sided collection membership (a collection keeps only
 * spots its owner saved; each save lists exactly the owner's collections that hold it; spotCount = spots.length;
 * a cover that's no longer in the collection is cleared). Idempotent. Returns what changed.
 */
export async function recount() {
  const out = { spots: 0, collections: 0, saves: 0 };
  // Spot.saveCount
  const agg = await Save.aggregate([{ $match: { targetType: 'spot' } }, { $group: { _id: '$target', n: { $sum: 1 } } }]);
  const byId = new Map(agg.map((r) => [idStr(r._id), r.n]));
  const spotRows = await Spot.find({ $or: [{ _id: { $in: agg.map((r) => r._id) } }, { saveCount: { $gt: 0 } }] }, { saveCount: 1 }).lean();
  const spotOps = spotRows
    .filter((s) => (s.saveCount || 0) !== (byId.get(idStr(s)) || 0))
    .map((s) => ({ updateOne: { filter: { _id: s._id }, update: { $set: { saveCount: byId.get(idStr(s)) || 0 } } } }));
  if (spotOps.length) await Spot.bulkWrite(spotOps, { ordered: false });
  out.spots = spotOps.length;

  // Collections ⇄ saves, one owner at a time.
  const owners = await Collection.distinct('user');
  for (const owner of owners) {
    const cols = await Collection.find({ user: owner }).lean();
    const saved = await Save.find({ user: owner, targetType: 'spot' }, { target: 1, collections: 1 }).lean();
    const savedSet = new Set(saved.map((s) => idStr(s.target)));
    const holders = new Map(); // spot → Set(collection ids)
    const colOps = [];
    for (const c of cols) {
      const spots = [...new Map((c.spots || []).map((s) => [idStr(s), s])).values()].filter((s) => savedSet.has(idStr(s)));
      spots.forEach((s) => {
        if (!holders.has(idStr(s))) holders.set(idStr(s), new Set());
        holders.get(idStr(s)).add(idStr(c));
      });
      const cover = c.coverSpot && spots.some((s) => idStr(s) === idStr(c.coverSpot)) ? c.coverSpot : null;
      if (spots.length !== (c.spots || []).length || c.spotCount !== spots.length || idStr(cover) !== idStr(c.coverSpot ?? null)) {
        colOps.push({ updateOne: { filter: { _id: c._id }, update: { $set: { spots, spotCount: spots.length, coverSpot: cover } } } });
      }
    }
    if (colOps.length) await Collection.bulkWrite(colOps, { ordered: false, timestamps: false });
    out.collections += colOps.length;
    const saveOps = [];
    for (const s of saved) {
      const want = [...(holders.get(idStr(s.target)) || [])].sort();
      const have = [...new Set((s.collections || []).map(idStr))].sort();
      if (want.join() !== have.join()) saveOps.push({ updateOne: { filter: { _id: s._id }, update: { $set: { collections: want.map(oid) } } } });
    }
    if (saveOps.length) await Save.bulkWrite(saveOps, { ordered: false, timestamps: false });
    out.saves += saveOps.length;
  }
  // Saves pointing at collections that no longer exist (owner has no collections left).
  const strays = await Save.updateMany({ targetType: 'spot', collections: { $ne: [] }, user: { $nin: owners } }, { $set: { collections: [] } }, { timestamps: false });
  out.saves += strays.modifiedCount;
  // Non-spot saves never carry collections or notes.
  const others = await Save.updateMany({ targetType: { $ne: 'spot' }, $or: [{ collections: { $ne: [] } }, { note: { $ne: '' } }] }, { $set: { collections: [], note: '' } }, { timestamps: false });
  out.saves += others.modifiedCount;
  return out;
}
