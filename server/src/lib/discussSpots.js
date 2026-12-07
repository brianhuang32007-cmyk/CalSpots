import mongoose from 'mongoose';
import { Spot } from '../models/Spot.js';
import { Thread, LIMITS } from '../models/Post.js';
import { Table } from '../models/Table.js';
import { PostFollow } from '../models/Social.js';
import { Review } from '../models/Activity.js';
import { hotScore } from '../discuss/contract.js';
import { buildingKey } from '../recommend/util.js';
import { ensureGeneralTable } from './migrations.js';
import { tableByHandle, membershipsOf, canPost } from './tables.js';
import { isId } from './posts.js';
import { idStr } from './discussPosts.js';
import { createCrosspost } from './discussWrites.js';

/*
 * Spot ↔ Discussion (docs/discussion-plan.md 2.9, spec Part 10). Every spot has exactly one new_spot post
 * (unique index { spot } for type new_spot). Its card is hydrated live from the Spot, so spot edits show by
 * themselves; a deleted or hidden spot turns the card into "This spot is no longer available". Comments on the
 * post and on Spot details are the same comments (GET /api/spots/:id/comments reads the post's).
 *
 *   createSpotWithPost(spotData, { user, review, alsoShareTo })  POST /api/spots (Posting Phase B) calls this
 *   ensureSpotPost(spot)        the spot's post, made on the fly for spots created before / without it
 *   onSpotDeleted(spotId)       call after deleting a spot
 *   onSpotHidden(spotId, { hidden })   call when a spot is hidden by moderation (or shown again)
 */

const { ObjectId } = mongoose.Types;
const oid = (v) => (v instanceof ObjectId ? v : new ObjectId(idStr(v)));

export const spotPostTitle = (name) => `New spot: ${String(name || '').trim()}`.slice(0, LIMITS.title);

/**
 * Tables a new spot's post goes to automatically: t/general plus PUBLIC / RESTRICTED Tables whose home spot or home
 * building matches. Never private ones: feeds and search drop any post that is in a Table the viewer can't see
 * (hiddenTableIds, $nin), so a private Table in `tables` would hide the spot's post from everyone else.
 */
export async function autoTablesFor(spot, general) {
  const building = buildingKey(spot);
  const homes = await Table.find(
    { status: 'active', type: { $in: ['public', 'restricted'] }, $or: [{ homeSpot: spot._id }, ...(building ? [{ homeBuilding: building }] : [])] },
    { _id: 1, homeSpot: 1, homeBuilding: 1 }
  ).lean();
  return [general._id, ...homes.map((t) => t._id)];
}

/**
 * alsoShareTo (ids or handles) → { ids: public / restricted Tables the user may post in (added to the post's
 * `tables`), privateIds: private Tables the user may post in (crossposted separately), skipped: the rest }.
 */
async function shareTables(user, refs = []) {
  const list = [...new Set((refs || []).map((r) => String(r).trim()).filter(Boolean))].slice(0, 5);
  if (!list.length || !user?._id) return { ids: [], privateIds: [], skipped: list };
  const tables = [];
  const skipped = [];
  for (const ref of list) {
    const t = isId(ref) ? await Table.findById(ref).lean() : await tableByHandle(ref);
    if (t) tables.push(t);
    else skipped.push(ref);
  }
  const members = await membershipsOf(user._id, tables.map((t) => t._id));
  const ids = [];
  const privateIds = [];
  for (const t of tables) {
    if (!canPost(t, user, members.get(idStr(t)) || null)) skipped.push(t.handle);
    else if (t.type === 'private') privateIds.push(t._id);
    else ids.push(t._id);
  }
  return { ids, privateIds, skipped };
}

/** The new_spot post document for a spot (not saved). */
function spotPostDoc(spot, { tables, author, at }) {
  return {
    type: 'new_spot',
    spot: spot._id,
    title: spotPostTitle(spot.name),
    body: String(spot.description || spot.note || '').slice(0, LIMITS.body),
    tables,
    label: 'general',
    topic: 'general',
    author: author || null,
    isAnonymous: false,
    hotScore: hotScore(0, 0, at),
    createdAt: at,
    lastActivityAt: at,
  };
}

const uniqObjectIds = (ids) => [...new Map(ids.map((x) => [idStr(x), oid(x)])).values()];

/** True when the error means "this MongoDB deployment can't run transactions" (a standalone server). */
export function transactionsUnsupported(err) {
  return err?.code === 20 || err?.codeName === 'IllegalOperation' || err?.originalError?.code === 20
    || /Transaction numbers are only allowed|replica set|does not support transactions|does not support retryable writes/i.test(err?.message || '');
}

/**
 * Creates a spot and its Discussion post together. On a replica set / Atlas this is ONE transaction
 * (session.withTransaction): the spot, the post, the poster's review, the Tables' post counts and the author's
 * post follow all commit or none do. On a standalone server (local tests) it falls back to sequential writes and
 * deletes what it wrote if a later step fails, so there is never a spot without a post or a post without a spot.
 *
 *   spotData:    fields for Spot.create (name, category, features, location, address, hours, note, accessible,
 *                photos, …); source / createdBy are set here from `user`.
 *   user:        the poster (User doc). Required.
 *   review:      optional { rating 1–5, text } — the poster's first review, shown on the post's card.
 *   alsoShareTo: optional Table ids / handles from the form's "Also share to…" step; Tables the poster can't post
 *                in are skipped (returned in `skippedTables`). Public / restricted ones join the post's `tables`;
 *                a private Table (poster is a member) gets a separate crosspost of the post, made after the spot
 *                is committed, so the original stays visible to everyone (returned in `crossposts`).
 * Returns { spot, post, review, skippedTables, crossposts, transactional } (lean docs; crossposts: post ids).
 */
export async function createSpotWithPost(spotData, { user, review = null, alsoShareTo = [] } = {}) {
  if (!user?._id) throw new Error('createSpotWithPost needs the posting user');
  const general = await ensureGeneralTable();
  const spotId = spotData._id ? oid(spotData._id) : new ObjectId();
  const at = new Date();
  const spotDoc = { ...spotData, _id: spotId, source: spotData.source || 'student', createdBy: user._id, createdAt: at, updatedAt: at };
  const [auto, shared] = await Promise.all([autoTablesFor({ ...spotDoc }, general), shareTables(user, alsoShareTo)]);
  const tables = uniqObjectIds([...auto, ...shared.ids]);
  const postDoc = spotPostDoc(spotDoc, { tables, author: user._id, at });
  const reviewDoc = review?.rating ? { spot: spotId, user: user._id, rating: review.rating, text: String(review.text || '').slice(0, 1000) } : null;

  const writeAll = async (session) => {
    const opts = session ? { session } : {};
    const [spot] = await Spot.create([spotDoc], opts);
    const [post] = await Thread.create([postDoc], opts);
    const made = reviewDoc ? (await Review.create([reviewDoc], opts))[0] : null;
    await Table.updateMany({ _id: { $in: tables } }, { $inc: { postCount: 1 }, $set: { lastPostAt: at } }, opts);
    await PostFollow.create([{ user: user._id, post: post._id }], opts);
    return { spot, post, review: made };
  };

  let result;
  let transactional = true;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      result = await writeAll(session);
    });
  } catch (err) {
    if (!transactionsUnsupported(err)) throw err;
    transactional = false;
  } finally {
    await session.endSession();
  }

  if (!transactional) {
    try {
      result = await writeAll(null);
    } catch (err) {
      // Compensate: nothing of this spot may stay behind.
      const made = await Thread.findOne({ type: 'new_spot', spot: spotId }, { _id: 1 }).lean();
      if (made) await PostFollow.deleteMany({ post: made._id });
      await Promise.allSettled([
        Spot.deleteOne({ _id: spotId }),
        Thread.deleteOne({ type: 'new_spot', spot: spotId }),
        Review.deleteMany({ spot: spotId, user: user._id }),
      ]);
      throw err;
    }
  }
  // Private "Also share to" Tables: a crosspost each (never in the original's `tables`). Not part of the spot's
  // transaction: a failed crosspost doesn't undo the spot; that Table is reported as skipped.
  const crossposts = [];
  const skippedTables = [...shared.skipped];
  for (const tid of shared.privateIds) {
    try {
      const x = await createCrosspost(user, result.post._id, { table: idStr(tid) });
      crossposts.push(idStr(x));
    } catch (err) {
      const t = await Table.findById(tid, { handle: 1 }).lean();
      skippedTables.push(t?.handle || idStr(tid));
    }
  }
  return {
    spot: result.spot.toObject(),
    post: result.post.toObject(),
    review: result.review ? result.review.toObject() : null,
    skippedTables,
    crossposts,
    transactional,
  };
}

/**
 * The spot's new_spot post, created when missing (spots added before Discussion, or by the old POST /api/spots).
 * Idempotent and safe in parallel: upsert with $setOnInsert on the unique { type, spot } key. Returns the lean
 * post, or null when the spot doesn't exist.
 */
export async function ensureSpotPost(spotOrId) {
  const spot = spotOrId?.name ? spotOrId : await Spot.findById(idStr(spotOrId)).lean();
  if (!spot) {
    // A deleted spot may still have its post ("no longer available").
    return Thread.findOne({ type: 'new_spot', spot: oid(idStr(spotOrId)) }).lean();
  }
  const found = await Thread.findOne({ type: 'new_spot', spot: spot._id }).lean();
  if (found) return found;
  const general = await ensureGeneralTable();
  const at = spot.createdAt || spot._id.getTimestamp();
  const doc = spotPostDoc(spot, { tables: uniqObjectIds(await autoTablesFor(spot, general)), author: spot.createdBy || null, at });
  const full = {
    ...doc, classTag: '', classTagKey: '', spots: [], photos: [], location: null, crosspostOf: null, pinnedIn: [], lockedAt: null,
    lockedBy: null, bestAnswer: null, score: 0, upvotes: 0, downvotes: 0, risingScore: 0, commentCount: 0, shareCount: 0,
    crosspostCount: 0, status: 'active', removed: null, reportCount: 0, editedAt: null, editHistory: [], isDemo: false, updatedAt: at,
  };
  try {
    await Thread.collection.updateOne({ type: 'new_spot', spot: spot._id }, { $setOnInsert: full }, { upsert: true });
  } catch (err) {
    if (err?.code !== 11000) throw err; // made by a parallel request just now
  }
  return Thread.findOne({ type: 'new_spot', spot: spot._id }).lean();
}

/**
 * After a spot is deleted: its post and comments stay (the card shows "This spot is no longer available"), the post
 * keeps the spot's name in its title, and threads stop linking the spot. Returns the post id or null.
 */
export async function onSpotDeleted(spotId) {
  const id = oid(spotId);
  await Thread.updateMany({ spots: id }, { $pull: { spots: id } });
  const post = await Thread.findOne({ type: 'new_spot', spot: id }, { _id: 1 }).lean();
  return post ? idStr(post) : null;
}

/**
 * A spot hidden by moderation (hidden: true) or shown again (false). Stores Spot.hiddenAt (raw write, so it works
 * before Phase B adds the field to the schema); cards read it and show "This spot is no longer available".
 */
export async function onSpotHidden(spotId, { hidden = true } = {}) {
  const id = oid(spotId);
  await Spot.collection.updateOne({ _id: id }, hidden ? { $set: { hiddenAt: new Date() } } : { $unset: { hiddenAt: '' } });
  const post = await Thread.findOne({ type: 'new_spot', spot: id }, { _id: 1 }).lean();
  return post ? idStr(post) : null;
}
