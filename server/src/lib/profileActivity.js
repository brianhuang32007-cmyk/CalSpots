import { hideInactiveNewSpots } from './showcaseFilter.js';
import { decorateSpots } from './spotSaves.js';
import { isOfficialSource } from '../../../shared/spotSource.js';
import mongoose from 'mongoose';
import { Post, Comment, Vote } from '../models/Post.js';
import { Save } from '../models/Save.js';
import { Spot } from '../models/Spot.js';
import { Review } from '../models/Activity.js';
import { Table, TableMember } from '../models/Table.js';
import { blockedEitherWay } from './friends.js';
import { hiddenTableIds, tableCards } from './tables.js';
import { postCards, commentItems, accessContext, extendContext, primeCards } from './discussPosts.js';
import { encodeCursor, decodeCursor } from '../discuss/contract.js';

/*
 * Profile activity (docs/discussion-plan.md 2.8, spec Part 11):
 * GET /api/users/:username/activity?type=&sort=&cursor= → { items: ActivityItem[], nextCursor, type, sort }
 *
 * Privacy rules, applied inside the queries (so pages stay full) and again after loading:
 *   - Anonymous posts and comments never show on a profile, not even your own Posts / Comments / Overview tabs.
 *     The author alone sees them under type=anonymous ("Posted anonymously"), each item marked postedAnonymously.
 *   - Posts in Tables the viewer may not see (private Tables they aren't in, banned, hidden or removed Tables:
 *     tables.js hiddenTableIds) never show, and neither do comments on those posts.
 *   - Moderator-removed and report-hidden content: only its author, who sees status 'removed' / 'hidden' on the card.
 *     Deleted content: nobody.
 *   - Items by people blocked either way (upvoted, saved) are left out. The profile itself 404s when blocked (route).
 *   - saved: only your own. upvoted: your own, or anyone's whose privacy.showUpvoted is on.
 *   - tables: public and restricted Tables only (never private, not even on your own profile), and only when
 *     privacy.showTables is on (always on your own). reviews: privacy.showReviews; anonymous reviews only under
 *     type=anonymous. Private groups are never part of activity.
 */
const { ObjectId } = mongoose.Types;
const idStr = (v) => (v == null ? null : String(v._id ?? v));

export const ACTIVITY_TYPES = ['overview', 'posts', 'comments', 'spots', 'reviews', 'tables', 'saved', 'upvoted', 'anonymous'];
export const ACTIVITY_SORTS = ['new', 'top', 'hot'];
export const ACTIVITY_PAGE_SIZE = 20;
const BATCH = 40; // rows read per round while filtering
const MAX_ROUNDS = 6;

/** Sorts each type supports; anything else falls back to the first. */
const SORTS_FOR = {
  overview: ['new'],
  posts: ['new', 'top', 'hot'],
  comments: ['new', 'top'],
  spots: ['new'],
  reviews: ['new'],
  tables: ['new'],
  saved: ['new'],
  upvoted: ['new'],
  anonymous: ['new'],
};

// ------------------------------------------------------------------ keys and keyset paging

/** A sort key [value, idHex]; larger first. */
const cmpKey = (a, b) => (a[0] !== b[0] ? (a[0] < b[0] ? -1 : 1) : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0);
const num = (v) => (v instanceof Date ? v.getTime() : typeof v === 'number' ? v : new Date(v).getTime() || 0);

/** Mongo filter for rows strictly below `after` in (field desc, _id desc) order. */
function below(field, after, isDate) {
  if (!after) return {};
  const v = isDate ? new Date(after[0]) : after[0];
  const id = new ObjectId(after[1]);
  return { $or: [{ [field]: { $lt: v } }, { [field]: v, _id: { $lt: id } }] };
}

/**
 * A source reads rows in key order and keeps the ones the viewer may see.
 *   fetch(after, n) → rows sorted by key desc, all below `after`
 *   key(row) → [value, idHex]
 *   accept(rows) → Promise<entries> ({ kind, at, key, ... }) for the visible rows, same order
 * collect() reads until it has n+1 visible entries or the rows run out (or MAX_ROUNDS, then `floor` marks how far
 * it got: nothing below the floor was looked at).
 */
async function collect(source, after, n) {
  const entries = [];
  let cursor = after;
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const rows = await source.fetch(cursor, BATCH);
    if (!rows.length) return { entries, done: true };
    entries.push(...(await source.accept(rows)));
    cursor = source.key(rows[rows.length - 1]);
    if (entries.length > n) return { entries, done: false };
    if (rows.length < BATCH) return { entries, done: true };
  }
  return { entries, done: false, floor: cursor };
}

/** Merges sources into one page of `limit`, newest / highest first. Returns { entries, next: key|null }. */
async function mergedPage(sources, after, limit) {
  const results = await Promise.all(sources.map((s) => collect(s, after, limit)));
  const floors = results.filter((r) => r.floor).map((r) => r.floor);
  const floor = floors.length ? floors.reduce((a, b) => (cmpKey(a, b) > 0 ? a : b)) : null; // the highest floor
  let all = results.flatMap((r) => r.entries).sort((a, b) => cmpKey(b.key, a.key));
  if (floor) all = all.filter((e) => cmpKey(e.key, floor) >= 0);
  const more = results.some((r) => !r.done) || all.length > limit;
  const page = all.slice(0, limit);
  let next = null;
  if (more) next = page.length ? page[page.length - 1].key : floor;
  return { entries: page, next };
}

// ------------------------------------------------------------------ visibility

/**
 * Everything the filters need about the viewer, read once per request.
 * hidden: ObjectIds of Tables whose posts the viewer may not see. blocked: id strings blocked either way.
 * Those two load in the background: `await ctx.ready` before reading them, so sources that don't need them in
 * their query (comments, spots, ...) start at once instead of waiting a round trip.
 */
function viewerContext(viewer, owner) {
  const vid = viewer?._id ? idStr(viewer) : null;
  const ctx = { viewer, vid, owner, isSelf: !!vid && vid === idStr(owner), hidden: [], hiddenSet: new Set(), blocked: new Set() };
  ctx.ready = Promise.all([hiddenTableIds(viewer), viewer?._id ? blockedEitherWay(viewer) : new Set()]).then(([hidden, blocked]) => {
    Object.assign(ctx, { hidden, hiddenSet: new Set(hidden.map(idStr)), blocked });
    return ctx;
  });
  ctx.ready.catch(() => {}); // awaited (and thrown) by whoever reads it
  return ctx;
}

/** source.accept that waits for the viewer context first. */
const afterReady = (ctx, fn) => async (rows) => { await ctx.ready; return fn(rows); };

/** May the viewer see this post (any author) in a profile list? */
function postVisible(ctx, post) {
  if (!post) return false;
  if ((post.tables || []).some((t) => ctx.hiddenSet.has(idStr(t)))) return false;
  const mine = !!ctx.vid && idStr(post.author) === ctx.vid;
  if (!mine && post.author && !post.isAnonymous && ctx.blocked.has(idStr(post.author))) return false;
  if (post.status === 'active' && !post.removed) return true;
  return mine && ['hidden', 'removed'].includes(post.status);
}

/** A comment's post is open for profile lists: visible and active (discussPosts.commentItems drops the rest). */
const parentPostOpen = (ctx, post) => !!post && post.status === 'active' && postVisible(ctx, post);

function commentVisible(ctx, comment, post) {
  if (!comment || !parentPostOpen(ctx, post)) return false;
  const mine = !!ctx.vid && idStr(comment.author) === ctx.vid;
  if (!mine && !comment.isAnonymous && ctx.blocked.has(idStr(comment.author))) return false;
  if (comment.status === 'active' && !comment.removed) return true;
  return mine && ['hidden', 'removed'].includes(comment.status);
}

/** Query part for the owner's own posts / comments: statuses the viewer may see. */
const ownStatus = (ctx) => (ctx.isSelf ? { status: { $in: ['active', 'hidden', 'removed'] } } : { status: 'active', removed: null });

async function postsById(ids) {
  const uniq = [...new Set(ids.filter(Boolean).map(idStr))];
  if (!uniq.length) return new Map();
  const rows = await Post.find({ _id: { $in: uniq } }).lean();
  return new Map(rows.map((p) => [idStr(p), p]));
}

// ------------------------------------------------------------------ sources

const SORT_FIELD = { new: 'createdAt', top: 'score', hot: 'hotScore' };

/** The owner's posts. anonymous: true → only anonymous ones (self only). types: post types to include. */
function ownPostsSource(ctx, { sort = 'new', anonymous = false, types = ['thread', 'crosspost', 'new_spot'] } = {}) {
  const field = SORT_FIELD[sort] || 'createdAt';
  const isDate = field === 'createdAt';
  const base = { author: ctx.owner._id, isAnonymous: anonymous, type: { $in: types }, ...ownStatus(ctx) };
  return {
    key: (p) => [num(p[field] ?? 0), idStr(p)],
    fetch: async (after, n) => {
      await ctx.ready; // the hidden Tables go into the query so pages stay full
      const noInactive = await hideInactiveNewSpots();
      const q = { ...base, ...(noInactive || {}), ...(ctx.hidden.length ? { tables: { $nin: ctx.hidden } } : {}), ...below(field, after, isDate) };
      return Post.find(q).sort({ [field]: -1, _id: -1 }).limit(n).lean();
    },
    accept: async (rows) => rows.filter((p) => postVisible(ctx, p)).map((p) => ({
      kind: 'post', id: idStr(p), at: p.createdAt, key: [num(p[field] ?? 0), idStr(p)], post: p, anonymous,
    })),
  };
}

/** The owner's comments on posts the viewer may open. */
function ownCommentsSource(ctx, { sort = 'new', anonymous = false } = {}) {
  const field = SORT_FIELD[sort] === 'score' ? 'score' : 'createdAt';
  const isDate = field === 'createdAt';
  const base = { author: ctx.owner._id, isAnonymous: anonymous, post: { $ne: null }, ...ownStatus(ctx) };
  return {
    key: (c) => [num(c[field] ?? 0), idStr(c)],
    fetch: (after, n) => Comment.find({ ...base, ...below(field, after, isDate) }).sort({ [field]: -1, _id: -1 }).limit(n).lean(),
    accept: afterReady(ctx, async (rows) => {
      const posts = await postsById(rows.map((c) => c.post));
      return rows
        .filter((c) => commentVisible(ctx, c, posts.get(idStr(c.post))))
        .map((c) => ({ kind: 'comment', id: idStr(c), at: c.createdAt, key: [num(c[field] ?? 0), idStr(c)], comment: c, parentPost: posts.get(idStr(c.post)), anonymous }));
    }),
  };
}

/** Spots the owner posted, each with its new_spot post when the viewer may see it. */
function ownSpotsSource(ctx) {
  return {
    key: (s) => [num(s.createdAt), idStr(s)],
    // Hidden or removed spots only show on the poster's own profile.
    fetch: (after, n) => Spot.find({ createdBy: ctx.owner._id, ...(ctx.isSelf ? {} : { status: { $nin: ['hidden', 'removed'] } }), ...below('createdAt', after, true) }).sort({ createdAt: -1, _id: -1 }).limit(n).lean(),
    accept: afterReady(ctx, async (rows) => {
      const posts = rows.length ? await Post.find({ type: 'new_spot', spot: { $in: rows.map((s) => s._id) } }).lean() : [];
      const bySpot = new Map(posts.filter((p) => postVisible(ctx, p) && !p.isAnonymous).map((p) => [idStr(p.spot), p]));
      return rows.map((s) => ({ kind: 'spot', id: idStr(s), at: s.createdAt, key: [num(s.createdAt), idStr(s)], spot: s, post: bySpot.get(idStr(s)) || null }));
    }),
  };
}

/** Reviews by the owner (anonymous: only the anonymous ones, for the author's own filter). */
function ownReviewsSource(ctx, { anonymous = false } = {}) {
  const base = { user: ctx.owner._id, anonymous };
  return {
    key: (r) => [num(r.createdAt), idStr(r)],
    fetch: (after, n) => Review.find({ ...base, ...below('createdAt', after, true) }).sort({ createdAt: -1, _id: -1 }).limit(n).populate('spot', 'name category source photos').lean(),
    accept: async (rows) => rows.filter((r) => r.spot).map((r) => ({
      kind: 'review', id: idStr(r), at: r.createdAt, key: [num(r.createdAt), idStr(r)], review: r, anonymous,
    })),
  };
}

/** Public and restricted Tables the owner is an active member of, newest join first. */
function ownTablesSource(ctx) {
  return {
    key: (m) => [num(m.joinedAt), idStr(m)],
    fetch: (after, n) => TableMember.find({ user: ctx.owner._id, status: 'active', ...below('joinedAt', after, true) }).sort({ joinedAt: -1, _id: -1 }).limit(n).lean(),
    accept: afterReady(ctx, async (rows) => {
      const tables = rows.length ? await Table.find({ _id: { $in: rows.map((m) => m.table) }, type: { $in: ['public', 'restricted'] }, status: 'active' }).lean() : [];
      const byId = new Map(tables.filter((t) => !ctx.hiddenSet.has(idStr(t))).map((t) => [idStr(t), t]));
      return rows.filter((m) => byId.has(idStr(m.table))).map((m) => ({
        kind: 'table', id: idStr(m.table), at: m.joinedAt, key: [num(m.joinedAt), idStr(m)], table: byId.get(idStr(m.table)), role: m.role,
      }));
    }),
  };
}

/** Posts the owner saved (self only). Saves: lib/saves.js (Save, targetType 'post'). */
function savedPostsSource(ctx) {
  return {
    key: (s) => [num(s.createdAt), idStr(s)],
    fetch: (after, n) => Save.find({ user: ctx.owner._id, targetType: 'post', ...below('createdAt', after, true) }).sort({ createdAt: -1, _id: -1 }).limit(n).lean(),
    accept: afterReady(ctx, async (rows) => {
      const posts = await postsById(rows.map((s) => s.target));
      return rows
        .filter((s) => postVisible(ctx, posts.get(idStr(s.target))))
        .map((s) => ({ kind: 'post', id: idStr(s.target), at: s.createdAt, key: [num(s.createdAt), idStr(s)], post: posts.get(idStr(s.target)) }));
    }),
  };
}

/** Spots the owner saved (self only). Saves: lib/saves.js (Save, targetType 'spot'). */
function savedSpotsSource(ctx) {
  return {
    key: (s) => [num(s.createdAt), idStr(s)],
    fetch: (after, n) => Save.find({ user: ctx.owner._id, targetType: 'spot', ...below('createdAt', after, true) }).sort({ createdAt: -1, _id: -1 }).limit(n).lean(),
    accept: async (rows) => {
      const spots = rows.length ? await Spot.find({ _id: { $in: rows.map((s) => s.target) } }).lean() : [];
      const byId = new Map(spots.map((s) => [idStr(s), s]));
      return rows.filter((s) => byId.has(idStr(s.target))).map((s) => ({
        kind: 'spot', id: idStr(s.target), at: s.createdAt, key: [num(s.createdAt), idStr(s)], spot: byId.get(idStr(s.target)), post: null, saved: true,
      }));
    },
  };
}

/**
 * Posts and comments the owner upvoted, newest vote first. For anyone but the owner, their own anonymous items are
 * left out (an upvote list must not hint at what they posted anonymously).
 */
function upvotedSource(ctx) {
  return {
    key: (v) => [num(v.updatedAt), idStr(v)],
    fetch: (after, n) => Vote.find({ user: ctx.owner._id, value: 1, ...below('updatedAt', after, true) }).sort({ updatedAt: -1, _id: -1 }).limit(n).lean(),
    accept: afterReady(ctx, async (rows) => {
      const postIds = rows.filter((v) => v.targetType === 'thread').map((v) => v.targetId);
      const commentIds = rows.filter((v) => v.targetType === 'comment').map((v) => v.targetId);
      const comments = commentIds.length ? await Comment.find({ _id: { $in: commentIds } }).lean() : [];
      const posts = await postsById([...postIds, ...comments.map((c) => c.post)]);
      const commentsById = new Map(comments.map((c) => [idStr(c), c]));
      const ownerId = idStr(ctx.owner);
      const hideOwnAnon = (doc) => !ctx.isSelf && doc.isAnonymous && idStr(doc.author) === ownerId;
      const out = [];
      for (const v of rows) {
        const key = [num(v.updatedAt), idStr(v)];
        if (v.targetType === 'thread') {
          const p = posts.get(idStr(v.targetId));
          if (p && postVisible(ctx, p) && !hideOwnAnon(p)) out.push({ kind: 'post', id: idStr(p), at: v.updatedAt, key, post: p });
        } else {
          const c = commentsById.get(idStr(v.targetId));
          const p = c && posts.get(idStr(c.post));
          if (c && commentVisible(ctx, c, p) && !hideOwnAnon(c)) out.push({ kind: 'comment', id: idStr(c), at: v.updatedAt, key, comment: c, parentPost: p });
        }
      }
      return out;
    }),
  };
}

// ------------------------------------------------------------------ serializing

const spotRef = (s) => {
  if (!s) return null;
  const p = s.photos?.[0];
  return { id: idStr(s), name: s.name, category: s.category, isOfficial: isOfficialSource(s.source), photo: p ? { url: p.url, width: p.width ?? null, height: p.height ?? null } : null };
};

/** ActivityItem[] for the chosen entries (batched: one postCards call, one commentItems call). */
async function serialize(ctx, entries) {
  const viewer = ctx.viewer;
  const postDocs = new Map();
  for (const e of entries) if (e.post) postDocs.set(idStr(e.post), e.post);
  const commentEntries = entries.filter((e) => e.kind === 'comment');
  const comments = commentEntries.map((e) => e.comment);
  const parentPosts = commentEntries.map((e) => e.parentPost).filter(Boolean); // already loaded by the sources
  // One access context for every post on the page (cards and the comments' posts), sharing PersonCards; the
  // owner's card is already being made (profileActivity primes it).
  const access = await ctx.access([...postDocs.values(), ...parentPosts]);
  const [cards, commentList, tableCardList] = await Promise.all([
    postDocs.size ? postCards([...postDocs.values()], viewer, { ctx: access }) : [],
    // includeAnonymous: the sources already decided (anonymous ones only reach their author's own filter).
    comments.length ? commentItems(comments, viewer, { includeAnonymous: true, posts: parentPosts, ctx: access }) : [],
    tableCards(viewer, entries.filter((e) => e.kind === 'table').map((e) => e.table)),
  ]);
  const cardById = new Map(cards.map((c) => [c.id, c]));
  const commentById = new Map(commentList.map((c) => [c.id, c]));
  const tableCardById = new Map(tableCardList.map((t) => [t.id, t]));

  const items = [];
  for (const e of entries) {
    const base = { kind: e.kind, id: e.id, at: new Date(e.at).toISOString() };
    if (e.anonymous) base.postedAnonymously = true;
    if (e.kind === 'post') {
      const post = cardById.get(idStr(e.post));
      if (post) items.push({ ...base, post });
    } else if (e.kind === 'comment') {
      const comment = commentById.get(idStr(e.comment));
      if (comment) items.push({ ...base, comment });
    } else if (e.kind === 'spot') {
      const item = { ...base, spot: spotRef(e.spot) };
      if (e.post) {
        const post = cardById.get(idStr(e.post));
        if (post) item.post = post;
      }
      if (e.saved) { item.saved = true; item.isSaved = true; }
      items.push(item);
    } else if (e.kind === 'review') {
      const r = e.review;
      items.push({ ...base, review: { rating: r.rating, text: r.text || '', spot: spotRef(r.spot), helpfulVotes: (r.helpfulBy || []).length, anonymous: !!r.anonymous } });
    } else if (e.kind === 'table') {
      const table = tableCardById.get(idStr(e.table));
      if (table) items.push({ ...base, table, role: e.role });
    }
  }
  // Saved (plan 3.3): the spot refs on spot and review items get isSaved / saveCount / friendsSaved in one batch.
  await decorateSpots(viewer, items.flatMap((i) => [i.spot, i.review?.spot]).filter(Boolean));
  return items;
}

// ------------------------------------------------------------------ entry point

const forbidden = (error, code = 'hidden') => ({ status: 403, error, code });

/**
 * One page of a profile's activity for `viewer` (null when signed out).
 * access: routes/follows.js profileAccess() result (not blocked, not limited).
 */
export async function profileActivity(viewer, access, { type = 'overview', sort, cursor } = {}) {
  const { owner, privacy, isSelf } = access;
  const allowed = SORTS_FOR[type] || ['new'];
  const s = allowed.includes(sort) ? sort : allowed[0];

  if (type === 'saved' && !isSelf) return forbidden('Saved items are only visible to their owner.', 'self_only');
  if (type === 'anonymous' && !isSelf) return forbidden('Only the author can see what they posted anonymously.', 'self_only');
  if (type === 'upvoted' && !isSelf && !privacy.showUpvoted) return forbidden('Upvotes are hidden on this profile.');
  if (type === 'reviews' && !isSelf && !privacy.showReviews) return forbidden('Reviews are hidden on this profile.');
  if (type === 'tables' && !isSelf && !privacy.showTables) return forbidden('Tables are hidden on this profile.');

  const ctx = viewerContext(viewer, owner);
  // The access context for serializing starts now (no queries yet; Tables are added later) with the owner's
  // PersonCard, which most items on a profile need: it loads while the sources run instead of after them.
  const base = accessContext(viewer, [], { blocked: new Set() });
  base.then((a) => primeCards(a, [owner])).catch(() => {});
  ctx.access = async (posts) => {
    const [a] = await Promise.all([base, ctx.ready]);
    a.blocked = ctx.blocked;
    return extendContext(a, posts);
  };
  const sources = {
    overview: () => [ownPostsSource(ctx, { types: ['thread', 'crosspost'] }), ownCommentsSource(ctx), ownSpotsSource(ctx)],
    posts: () => [ownPostsSource(ctx, { sort: s })],
    comments: () => [ownCommentsSource(ctx, { sort: s })],
    spots: () => [ownSpotsSource(ctx)],
    reviews: () => [ownReviewsSource(ctx)],
    tables: () => [ownTablesSource(ctx)],
    saved: () => [savedPostsSource(ctx), savedSpotsSource(ctx)],
    upvoted: () => [upvotedSource(ctx)],
    anonymous: () => [ownPostsSource(ctx, { anonymous: true }), ownCommentsSource(ctx, { anonymous: true }), ownReviewsSource(ctx, { anonymous: true })],
  }[type]();

  const c = decodeCursor(cursor);
  const after = c && c.t === type && c.s === s && Array.isArray(c.k) && c.k.length === 2 && ObjectId.isValid(c.k[1]) && Number.isFinite(c.k[0]) ? c.k : null;
  const { entries, next } = await mergedPage(sources, after, ACTIVITY_PAGE_SIZE);
  const items = await serialize(ctx, entries);
  return { items, nextCursor: next ? encodeCursor({ t: type, s, k: next }) : null, type, sort: s };
}

// ------------------------------------------------------------------ profile stats

/**
 * Header stats for a profile, as this viewer may see them (private-Table content is never counted for
 * non-members; anonymous and removed content never counts):
 *   posts: every named post, New spot posts included (the same set the Posts tab lists) · comments · spots: spots
 *   posted · score: upvotes received on those posts and comments.
 */
export async function profileStats(viewer, owner) {
  const isSelf = !!viewer && String(viewer._id || viewer.id) === String(owner._id);
  const hidden = await hiddenTableIds(viewer);
  const postMatch = { author: owner._id, isAnonymous: false, status: 'active', removed: null, ...((await hideInactiveNewSpots()) || {}) };
  if (hidden.length) postMatch.tables = { $nin: hidden };
  const [postAgg, commentAgg, spots] = await Promise.all([
    Post.aggregate([
      { $match: postMatch },
      { $group: { _id: null, threads: { $sum: { $cond: [{ $in: ['$type', ['thread', 'crosspost', 'new_spot']] }, 1, 0] } }, upvotes: { $sum: { $ifNull: ['$upvotes', 0] } } } },
    ]),
    Comment.aggregate([
      { $match: { author: owner._id, isAnonymous: false, status: 'active', removed: null, post: { $ne: null } } },
      { $lookup: { from: Post.collection.name, localField: 'post', foreignField: '_id', as: 'p', pipeline: [{ $project: { tables: 1, status: 1 } }] } },
      { $unwind: '$p' },
      { $match: { 'p.status': 'active', ...(hidden.length ? { 'p.tables': { $nin: hidden } } : {}) } },
      { $group: { _id: null, count: { $sum: 1 }, upvotes: { $sum: { $ifNull: ['$upvotes', 0] } } } },
    ]),
    Spot.countDocuments({ createdBy: owner._id, ...(isSelf ? {} : { status: { $nin: ['hidden', 'removed'] } }) }),
  ]);
  const p = postAgg[0] || { threads: 0, upvotes: 0 };
  const c = commentAgg[0] || { count: 0, upvotes: 0 };
  return { posts: p.threads, comments: c.count, spots, score: p.upvotes + c.upvotes };
}
