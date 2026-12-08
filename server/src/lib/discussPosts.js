import { decorateSpots } from './spotSaves.js';
import { isOfficialSource } from '../../../shared/spotSource.js';
import mongoose from 'mongoose';
import { Thread, Comment, Vote, TOPIC_LABELS } from '../models/Post.js';
import { savedIdSet } from './saves.js';
import { Table, TableMember, DEFAULT_LABELS, ANSWERABLE_LABELS } from '../models/Table.js';
import { PostHide, PostFollow } from '../models/Social.js';
import { Spot } from '../models/Spot.js';
import { Review } from '../models/Activity.js';
import { User } from '../models/User.js';
import { Event } from '../models/Discover.js';
import {
  SYSTEM_AUTHOR, PLACEHOLDER_TEXT, MAX_VISIBLE_DEPTH, REPLIES_PER_NODE, COMMENT_PAGE_SIZE, COMMENT_SORTS,
  postView, commentView, tableRef, postUrl, bodyPreview, upvoteRatio, depthOfPath, ancestorIdsOf, wilsonLowerBound,
  controversy, encodeCursor, decodeCursor,
} from '../discuss/contract.js';
import { membershipsOf, canView, canComment, canModerate, isSiteAdmin } from './tables.js';
import { blockedSetFor, ANONYMOUS, notFound, snippet, notBlockedFilter, namedByBlocked } from './posts.js';
import { notify } from './notify.js';
import { personCard, personCards } from './friends.js';
import { openStatus } from './hours.js';
import { HttpError } from './groups.js';

/*
 * Discussion posts and comments as served: access rules (who may see / comment / vote), the PostCard,
 * PostDetail and CommentNode serializers (contract shapes in discuss/contract.js), event logging and the
 * post_removed notification. Agents 4 (feeds, search) and 5 (profiles) import postCards / commentItems from here.
 *
 * Rules applied in one place:
 *   - A post is visible when the viewer can view at least one of its Tables (lib/tables.js canView); private-Table
 *     posts answer exactly like missing posts (same 404 text) to everyone else.
 *   - Named content by someone blocked either way is invisible both ways. Anonymous content is NOT filtered by
 *     blocks anywhere (here, feeds, For You, search, Table pages, profiles, notifications): hiding it would tell
 *     the blocker who wrote it (the author is never revealed, not even by absence). lib/posts.js notBlockedFilter
 *     is the list-query form of the same rule.
 *   - Anonymous authors are never serialized (contract postView / commentView), not even to the author
 *     (they get the anonymous form plus isMine). Only the admin API can look them up.
 *   - hidden (3+ reports) and removed posts: only the author, the post's Table moderators and site admins.
 *   - Comments and votes: signed in, the post visible, and not banned from any of the post's Tables.
 */

const { ObjectId } = mongoose.Types;
export const idStr = (v) => (v == null ? null : String(v._id ?? v));
const oid = (v) => (v instanceof ObjectId ? v : new ObjectId(idStr(v)));
const uniqIds = (list) => [...new Set(list.filter(Boolean).map(idStr))];

export const POST_NOT_FOUND = 'This post isn’t available. It may have been deleted, or you don’t have access.';
export const COMMENT_NOT_FOUND = 'That comment isn’t available. It may have been deleted.';
export const LOCKED_MESSAGE = 'This post is locked. Comments stay visible, but no one can add new ones.';
export const SPOT_UNAVAILABLE = 'This spot is no longer available.';
export const DELETED_USER = Object.freeze({ anonymous: false, deleted: true, name: 'Deleted user' });

export const postNotFound = () => notFound(POST_NOT_FOUND);
export const commentNotFound = () => notFound(COMMENT_NOT_FOUND);

/** Levels of parents shown above a permalinked comment. */
export const PERMALINK_CONTEXT = 3;
/** Most comment nodes (placeholders included) in one comments response, besides the page's top-level ones. */
export const TREE_BUDGET = 400;
/** Most comments of one post loaded for a tree. */
export const MAX_TREE_COMMENTS = 5000;

const LABEL_NAMES = { ...TOPIC_LABELS, ...Object.fromEntries(DEFAULT_LABELS.map((l) => [l.key, l.name])) };

/** "/t/<handle>/posts/<postId>/comment/<commentId>" */
export const commentUrl = (handle, postId, commentId) => `${postUrl(handle, postId)}/comment/${idStr(commentId)}`;

// ------------------------------------------------------------------ access

/**
 * What the viewer may see for a set of posts: their Tables, the viewer's memberships, who is blocked either way,
 * and the Tables the viewer moderates. One context serves any number of posts (two or three queries in all).
 * opts.blocked: the viewer's blocked-either-way Set when the caller already has it (skips that query).
 * ctx.cards caches PersonCards by user id for everything serialized with this context (see primeCards).
 */
export async function accessContext(viewer, posts, { blocked: knownBlocked = null } = {}) {
  const tableIds = uniqIds(posts.flatMap((p) => p?.tables || []));
  const [tables, members, blocked] = await Promise.all([
    tableIds.length ? Table.find({ _id: { $in: tableIds.map(oid) } }).lean() : [],
    viewer?._id ? membershipsOf(viewer._id, tableIds) : new Map(),
    knownBlocked || blockedSetFor(viewer),
  ]);
  const ctx = {
    viewer: viewer?._id ? viewer : null,
    vid: viewer?._id ? idStr(viewer) : null,
    admin: isSiteAdmin(viewer),
    tables: new Map(tables.map((t) => [idStr(t), t])),
    members: members,
    blocked,
    modOf: new Set(),
    cards: new Map(), // user id → Promise<PersonCard | null>
  };
  for (const t of tables) if (canModerate(t, ctx.viewer, members.get(idStr(t)) || null)) ctx.modOf.add(idStr(t));
  return ctx;
}

/** Adds the Tables of more posts to a context (crosspost originals, posts serialized with a shared context). */
export async function extendContext(ctx, posts) {
  const missing = uniqIds(posts.flatMap((p) => p?.tables || [])).filter((id) => !ctx.tables.has(id));
  if (!missing.length) return ctx;
  const [tables, members] = await Promise.all([
    Table.find({ _id: { $in: missing.map(oid) } }).lean(),
    ctx.vid ? membershipsOf(ctx.vid, missing) : new Map(),
  ]);
  for (const t of tables) {
    ctx.tables.set(idStr(t), t);
    const m = members.get(idStr(t));
    if (m) ctx.members.set(idStr(t), m);
    if (canModerate(t, ctx.viewer, m || null)) ctx.modOf.add(idStr(t));
  }
  return ctx;
}

const memberOf = (ctx, table) => ctx.members.get(idStr(table)) || null;

/** The post's Tables (lean) the viewer may view, in the post's order (first = home). */
export function visibleTablesOf(post, ctx) {
  return (post.tables || []).map((id) => ctx.tables.get(idStr(id))).filter((t) => t && canView(t, ctx.viewer, memberOf(ctx, t)));
}

export const isMineFor = (post, ctx) => !!ctx.vid && idStr(post.author) === ctx.vid;
/** Moderator of one of the post's Tables. */
export const isPostModerator = (post, ctx) => (post.tables || []).some((t) => ctx.modOf.has(idStr(t)));

/** Named content by someone blocked either way (anonymous content is never filtered by blocks; see the top). */
const blockedAuthor = (doc, ctx) => namedByBlocked(doc, ctx.blocked, ctx.vid);

/** May the viewer open this post (card, page, comments)? */
export function canSeePost(post, ctx) {
  if (!post) return false;
  if (!visibleTablesOf(post, ctx).length) return false;
  if (blockedAuthor(post, ctx)) return false;
  if (post.status === 'active' || post.status === 'deleted') return true;
  return isMineFor(post, ctx) || isPostModerator(post, ctx) || ctx.admin; // hidden / removed
}

/**
 * May the viewer comment on / vote on this post? → { ok, status, code, message }. Checks sign-in, Table bans
 * (any of the post's Tables), post status and the lock (comments only: votes still count on locked posts).
 */
export function writeCheck(post, ctx, { action = 'comment' } = {}) {
  const no = (status, code, message) => ({ ok: false, status, code, message });
  if (!ctx.vid) return no(401, 'unauthorized', 'Sign in to continue.');
  if (!canSeePost(post, ctx)) return no(404, 'not_found', POST_NOT_FOUND);
  const tables = (post.tables || []).map((id) => ctx.tables.get(idStr(id))).filter(Boolean);
  const banned = tables.some((t) => !canComment(t, ctx.viewer, memberOf(ctx, t)) && canView(t, ctx.viewer, memberOf(ctx, t)));
  if (banned) {
    const verb = action === 'vote' ? 'vote' : action === 'post' ? 'post' : 'comment';
    return no(403, 'banned', `You’re banned from this Table, so you can’t ${verb} here.`);
  }
  if (post.status === 'deleted') return no(400, 'deleted', 'This post was deleted.');
  if (post.status !== 'active') return no(403, 'closed', 'This post is closed while moderators review it.');
  if (action === 'comment' && post.lockedAt) return no(403, 'locked', LOCKED_MESSAGE);
  return { ok: true };
}
/** writeCheck that throws the HttpError. */
export function assertCanWrite(post, ctx, opts) {
  const r = writeCheck(post, ctx, opts);
  if (!r.ok) throw new HttpError(r.status, r.message, { code: r.code });
}

/** Loads a post the viewer may see (lean) with its access context, or throws the 404. */
export async function loadVisiblePost(viewer, id) {
  if (!mongoose.isValidObjectId(id) || !/^[a-f0-9]{24}$/i.test(String(id))) throw postNotFound();
  const post = await Thread.findById(id).lean();
  if (!post) throw postNotFound();
  const ctx = await accessContext(viewer, [post]);
  if (!canSeePost(post, ctx)) throw postNotFound();
  return { post, ctx };
}

/**
 * True when anyone signed in may open the post: active, and every Table it's in is readable by everyone (not
 * private, not removed). Lets notification fan-out skip the per-recipient check (blocks are checked by notifyPerson).
 */
export async function visibleToEveryone(post) {
  if (!post || post.status !== 'active') return false;
  const ids = (post.tables || []).map(oid);
  if (!ids.length) return false;
  const closed = await Table.exists({ _id: { $in: ids }, $or: [{ type: 'private' }, { status: 'removed' }] });
  return !closed;
}

/** Could this user (a User doc or id) open the post? For notifications: never tell anyone about a post they can't see. */
export async function userCanSeePost(user, post) {
  const u = user?._id && user.blocked !== undefined ? user : await User.findById(idStr(user), { blocked: 1, role: 1 }).lean();
  if (!u) return false;
  const ctx = await accessContext(u, [post]);
  return canSeePost(post, ctx);
}

/** Mongo filter part for lists: posts whose author isn't blocked either way (anonymous posts always pass). */
export { notBlockedFilter };

// ------------------------------------------------------------------ small views

const photoView = (p) => (p ? { url: p.url, width: p.width ?? null, height: p.height ?? null } : null);
const spotRef = (s) => {
  if (!s) return null;
  const p = s.photos?.[0];
  return { id: idStr(s), name: s.name, category: s.category, isOfficial: isOfficialSource(s.source), photo: p ? photoView(p) : null };
};

/** A spot that is gone or hidden (Phase B may add Spot.status / hiddenAt; onSpotHidden sets hiddenAt). */
export const spotAvailable = (s) => !!s && !s.hiddenAt && !s.inactive && (!s.status || s.status === 'active');

/** contract SpotCardRef for a new_spot post, live from the Spot doc. review: the poster's own review, if any. */
export function spotCardRef(post, spot, review = null, rating = null) {
  if (!spotAvailable(spot)) {
    return {
      id: idStr(post.spot), name: String(post.title || '').replace(/^New spot:\s*/, ''), category: null, isOfficial: false, photo: null,
      features: [], lat: null, lng: null, address: '', hours: '', open: null, available: false, unavailableText: SPOT_UNAVAILABLE, review: null,
      avgRating: null, ratingCount: 0, myRating: null,
    };
  }
  const [lng, lat] = spot.location?.coordinates || [null, null];
  const open = openStatus(spot.hours ?? spot.hoursText ?? '') || { status: 'unknown', label: '' };
  const hoursText = typeof spot.hours === 'string' ? spot.hours : spot.hoursText || '';
  return {
    ...spotRef(spot),
    features: spot.features || [],
    lat,
    lng,
    address: spot.address || '',
    hours: hoursText,
    open: { status: open.status, label: open.label },
    available: true,
    unavailableText: null,
    review: review ? { rating: review.rating, text: review.text || '' } : null,
    avgRating: rating?.avg ?? null, // live average of the spot's reviews (one decimal), null when unrated
    ratingCount: rating?.n || 0,
    myRating: rating?.mine ?? null, // the viewer's own star rating, null when signed out or not rated
  };
}

function labelOf(table, key) {
  if (!key) return null;
  const fromTable = (table?.labels || []).find((l) => l.key === key);
  const name = fromTable?.name || LABEL_NAMES[key];
  return name ? { key, name } : { key, name: key };
}

const CARD_FIELDS = { username: 1, firstName: 1, lastName: 1, displayName: 1, avatar: 1, major: 1, gradYear: 1, settings: 1, deactivatedAt: 1 };

/** PersonCards by id (deactivated or missing users left out). */
async function loadCards(viewer, ids) {
  const uniq = uniqIds(ids);
  if (!uniq.length) return new Map();
  const users = await User.find({ _id: { $in: uniq.map(oid) }, deactivatedAt: null }, CARD_FIELDS).lean();
  const cards = viewer?._id ? await personCards(viewer._id, users) : users.map((u) => personCard(u));
  return new Map(cards.map((c) => [c.id, c]));
}

/** Puts a batch of card loads into ctx.cards, one promise per id (so parallel serializers share one load). */
function cacheCards(ctx, ids, load) {
  const all = load.catch(() => new Map());
  for (const id of ids) ctx.cards.set(id, all.then((m) => m.get(id) || null));
}

/**
 * PersonCards for users already loaded (full or CARD_FIELDS docs), e.g. the profile owner: later serializers with
 * this context reuse them instead of querying. Deactivated users get no card (Deleted user), like cardsById.
 */
export function primeCards(ctx, users) {
  const live = users.filter((u) => u && !u.deactivatedAt && !ctx.cards.has(idStr(u)));
  if (!live.length) return;
  const load = (async () => {
    const cards = ctx.viewer ? await personCards(ctx.viewer._id, live) : live.map((u) => personCard(u));
    return new Map(cards.map((c) => [c.id, c]));
  })();
  cacheCards(ctx, live.map(idStr), load);
}

/** PersonCards by user id (deactivated or missing users are left out). With a context, cached in ctx.cards. */
async function cardsById(viewer, ids, ctx = null) {
  const uniq = uniqIds(ids);
  if (!uniq.length) return new Map();
  if (!ctx?.cards) return loadCards(viewer, uniq);
  const missing = uniq.filter((id) => !ctx.cards.has(id));
  if (missing.length) cacheCards(ctx, missing, loadCards(viewer, missing));
  const cards = await Promise.all(uniq.map((id) => ctx.cards.get(id)));
  return new Map(cards.filter(Boolean).map((c) => [c.id, c]));
}

/** contract AuthorView for a post or comment already run through postView / commentView. */
function authorViewOf(doc, viewed, cards, { system = false } = {}) {
  if (doc.status === 'deleted') return { ...DELETED_USER };
  if (doc.isAnonymous) return { ...ANONYMOUS };
  if (!doc.author) return system ? { ...SYSTEM_AUTHOR } : { ...DELETED_USER };
  if (!viewed.author) return { ...DELETED_USER };
  return cards.get(idStr(doc.author)) || { ...DELETED_USER };
}

async function myVotes(viewer, targetType, ids) {
  if (!viewer?._id || !ids.length) return new Map();
  const rows = await Vote.find({ user: viewer._id, targetType, targetId: { $in: ids.map(oid) } }, { targetId: 1, value: 1 }).lean();
  return new Map(rows.map((v) => [idStr(v.targetId), v.value]));
}

async function idSet(Model, filter, field) {
  const rows = await Model.find(filter, { [field]: 1 }).lean();
  return new Set(rows.map((r) => idStr(r[field])));
}

// ------------------------------------------------------------------ PostCard / PostDetail

const POST_LIST_FIELDS = { editHistory: 0, __v: 0 };

/**
 * contract PostCard[] for the viewer (null = signed out), same order as `posts`, dropping posts the viewer may not
 * see. Posts: lean Thread docs (any type). Batch hydration: Tables, authors, linked spots, the live spot of new_spot
 * posts (with the poster's review), crosspost originals, my vote / save / hide / follow.
 * opts: { viewTable: Table id being viewed (home Table + pinned), reasons: Map postId → For You reason, ctx }.
 */
export async function postCards(posts, viewer, opts = {}) {
  const list = (posts || []).filter(Boolean);
  if (!list.length) return [];
  // The authors' PersonCards (two round trips: users, then relationships) start loading now, alongside the access
  // context, instead of after it; hydrate() picks them up from ctx.cards. Cards of posts that turn out hidden are
  // simply never used.
  const authorIds = uniqIds(list.filter((p) => !p.isAnonymous && p.author && p.status !== 'deleted').map((p) => p.author));
  const early = !opts.ctx && authorIds.length ? loadCards(viewer, authorIds) : null;
  early?.catch(() => {});
  const ctx = opts.ctx || (await accessContext(viewer, list));
  if (early) cacheCards(ctx, authorIds.filter((id) => !ctx.cards.has(id)), early);
  if (opts.ctx) await extendContext(ctx, list);
  const visible = list.filter((p) => canSeePost(p, ctx));
  if (!visible.length) return [];
  const h = await hydrate(visible, viewer, ctx);
  const out = visible.map((p) => buildCard(p, ctx, h, opts));
  // Saved (plan 3.3): the spots a card shows (its New spot card, linked spots) get isSaved / saveCount / friendsSaved,
  // read once for the whole page.
  await decorateSpots(viewer, out.flatMap((c) => [c.spot, ...(c.spots || [])]).filter((x) => x && x.available !== false));
  return out;
}

async function hydrate(posts, viewer, ctx) {
  const vid = ctx.vid;
  const ids = posts.map((p) => p._id);
  const origIds = uniqIds(posts.map((p) => p.crosspostOf));
  const originals = origIds.length ? await Thread.find({ _id: { $in: origIds.map(oid) } }, POST_LIST_FIELDS).lean() : [];
  await extendContext(ctx, originals);
  const spotPosts = posts.filter((p) => p.type === 'new_spot' && p.spot);
  const authorIds = [...posts, ...originals].filter((p) => !p.isAnonymous && p.author && p.status !== 'deleted').map((p) => p.author);
  const spotOids = uniqIds(spotPosts.map((p) => p.spot)).map(oid);
  const [cards, linked, liveSpots, reviews, votes, saved, hidden, following, ratingAgg, myReviews] = await Promise.all([
    cardsById(viewer, authorIds, ctx),
    Spot.find({ _id: { $in: uniqIds(posts.flatMap((p) => p.spots || [])).map(oid) } }, { name: 1, category: 1, source: 1, photos: { $slice: 1 }, hiddenAt: 1, status: 1, inactive: 1 }).lean(),
    spotPosts.length ? Spot.find({ _id: { $in: uniqIds(spotPosts.map((p) => p.spot)).map(oid) } }, { name: 1, category: 1, source: 1, photos: { $slice: 1 }, features: 1, location: 1, address: 1, hours: 1, hoursText: 1, hiddenAt: 1, status: 1, inactive: 1 }).lean() : [],
    spotPosts.some((p) => p.author) ? Review.find({ $or: spotPosts.filter((p) => p.author).map((p) => ({ spot: p.spot, user: p.author })) }, { spot: 1, user: 1, rating: 1, text: 1, anonymous: 1 }).lean() : [],
    myVotes(viewer, 'thread', ids),
    vid ? savedIdSet(vid, 'post', ids) : new Set(),
    vid ? idSet(PostHide, { user: oid(vid), post: { $in: ids } }, 'post') : new Set(),
    vid ? idSet(PostFollow, { user: oid(vid), post: { $in: ids } }, 'post') : new Set(),
    spotOids.length ? Review.aggregate([{ $match: { spot: { $in: spotOids } } }, { $group: { _id: '$spot', n: { $sum: 1 }, sum: { $sum: '$rating' } } }]) : [],
    vid && spotOids.length ? Review.find({ spot: { $in: spotOids }, user: oid(vid) }, { spot: 1, rating: 1 }).lean() : [],
  ]);
  const ratings = new Map(ratingAgg.map((r) => [idStr(r._id), { n: r.n, avg: Math.round((r.sum / r.n) * 10) / 10, mine: null }]));
  for (const r of myReviews) { const x = ratings.get(idStr(r.spot)) || { n: 0, avg: null, mine: null }; x.mine = r.rating; ratings.set(idStr(r.spot), x); }
  return {
    cards,
    originals: new Map(originals.map((o) => [idStr(o), o])),
    linked: new Map(linked.filter(spotAvailable).map((s) => [idStr(s), spotRef(s)])),
    liveSpots: new Map(liveSpots.map((s) => [idStr(s), s])),
    ratings,
    reviews: new Map(reviews.filter((r) => !r.anonymous).map((r) => [`${idStr(r.spot)}:${idStr(r.user)}`, r])),
    votes,
    saved,
    hidden,
    following,
  };
}

function crosspostRef(post, ctx, h) {
  if (!post.crosspostOf) return null;
  const o = h.originals.get(idStr(post.crosspostOf));
  const gone = { id: idStr(post.crosspostOf), url: null, title: '', table: null, author: null, score: 0, commentCount: 0, createdAt: null, bodyPreview: '', photo: null, available: false };
  if (!o || o.status !== 'active' || !canSeePost(o, ctx)) return gone;
  const home = visibleTablesOf(o, ctx)[0];
  const { post: v } = postView(o, ctx.viewer, { moderatorOf: ctx.modOf });
  return {
    id: idStr(o),
    url: postUrl(home.handle, o._id),
    title: v.title,
    table: tableRef(home),
    author: authorViewOf(o, v, h.cards, { system: o.type === 'new_spot' }),
    score: o.score || 0,
    commentCount: o.commentCount || 0,
    createdAt: o.createdAt,
    bodyPreview: bodyPreview(v.body).text,
    photo: photoView(v.photos?.[0]),
    available: true,
  };
}

function buildCard(p, ctx, h, opts = {}) {
  const { post: v, isMine } = postView(p, ctx.viewer, { moderatorOf: ctx.modOf });
  const tables = visibleTablesOf(p, ctx);
  const viewTable = opts.viewTable ? tables.find((t) => idStr(t) === idStr(opts.viewTable)) : null;
  const home = viewTable || tables[0];
  const id = idStr(p);
  const preview = bodyPreview(v.body);
  const answerable = ANSWERABLE_LABELS.includes(p.label);
  const pinned = !!viewTable && (p.pinnedIn || []).some((t) => idStr(t) === idStr(viewTable));
  const answered = !!p.bestAnswer && answerable;
  const badges = [];
  if (p.type === 'new_spot') badges.push({ key: 'new_spot', name: 'New spot' });
  if (pinned) badges.push({ key: 'pinned', name: 'Pinned' });
  if (p.lockedAt) badges.push({ key: 'locked', name: 'Locked' });
  if (p.editedAt) badges.push({ key: 'edited', name: 'Edited' });
  if (answered) badges.push({ key: 'answered', name: 'Answered' });
  if (p.type === 'crosspost') badges.push({ key: 'crosspost', name: 'Crosspost' });
  if (p.status === 'removed') badges.push({ key: 'removed', name: 'Removed' });
  const card = {
    kind: 'post',
    id,
    type: p.type || 'thread',
    url: postUrl(home.handle, id),
    table: tableRef(home),
    tables: tables.map(tableRef),
    label: labelOf(home, p.label),
    topic: p.topic || 'general',
    title: v.title,
    bodyPreview: preview.text,
    hasMoreBody: preview.more,
    classTag: v.status === 'deleted' ? '' : p.classTag || '',
    photos: (v.photos || []).map(photoView),
    spots: v.status === 'deleted' ? [] : (p.spots || []).map((s) => h.linked.get(idStr(s))).filter(Boolean),
    spot: p.type === 'new_spot' && p.spot ? spotCardRef(p, h.liveSpots.get(idStr(p.spot)), p.author ? h.reviews.get(`${idStr(p.spot)}:${idStr(p.author)}`) : null, h.ratings.get(idStr(p.spot))) : null,
    location: v.status !== 'deleted' && p.location?.lat != null ? { lat: p.location.lat, lng: p.location.lng, label: p.location.label || '' } : null,
    crosspostOf: crosspostRef(p, ctx, h),
    author: authorViewOf(p, v, h.cards, { system: p.type === 'new_spot' }),
    isAnonymous: !!p.isAnonymous,
    isMine,
    score: p.score || 0,
    commentCount: p.commentCount || 0,
    shareCount: p.shareCount || 0,
    crosspostCount: p.crosspostCount || 0,
    myVote: h.votes.get(id) || 0,
    saved: h.saved.has(id), // older clients; isSaved is the Saved contract name
    isSaved: h.saved.has(id),
    hidden: h.hidden.has(id),
    following: h.following.has(id),
    pinned,
    locked: !!p.lockedAt,
    answered,
    bestAnswerId: answered ? idStr(p.bestAnswer) : null,
    badges,
    status: p.status,
    edited: !!p.editedAt,
    editedAt: p.editedAt || null,
    createdAt: p.createdAt,
    lastActivityAt: p.lastActivityAt || p.createdAt,
  };
  if (opts.reasons?.get(id)) card.reason = opts.reasons.get(id);
  return card;
}

/**
 * contract PostDetail (GET /api/posts/:id): the PostCard plus body, ratio, lock and removal info, permissions,
 * the best answer as a CommentNode, and for new_spot posts the threads that link the spot (linkedDiscussions).
 * Call with a post the viewer may see (loadVisiblePost); returns null otherwise.
 */
export async function postDetail(post, viewer, { ctx: given, viewTable } = {}) {
  const ctx = given || (await accessContext(viewer, [post]));
  const [card] = await postCards([post], viewer, { ctx, viewTable });
  if (!card) return null;
  const { post: v, isMine } = postView(post, ctx.viewer, { moderatorOf: ctx.modOf });
  const mod = isPostModerator(post, ctx);
  const answerable = ANSWERABLE_LABELS.includes(post.label) && post.type === 'thread';
  const commentCheck = writeCheck(post, ctx, { action: 'comment' });
  const privateTables = (post.tables || []).some((t) => ctx.tables.get(idStr(t))?.type === 'private');
  const detail = {
    ...card,
    body: v.body || '',
    upvoteRatio: upvoteRatio(post.upvotes, post.downvotes),
    lockedAt: post.lockedAt || null,
    removed: v.removed ? { reason: v.removed.reason || '', at: v.removed.at || null } : null,
    permissions: {
      canEdit: isMine && ['active', 'hidden'].includes(post.status),
      canDelete: (isMine || ctx.admin) && post.status !== 'deleted' && post.type !== 'new_spot',
      canComment: commentCheck.ok,
      commentBlockedReason: commentCheck.ok ? null : commentCheck.code,
      canModerate: mod,
      canPickBestAnswer: isMine && answerable && post.status === 'active',
      canCrosspost: !!ctx.vid && post.status === 'active' && !privateTables,
    },
    bestAnswer: null,
  };
  if (card.answered) {
    const best = await Comment.findOne({ _id: post.bestAnswer, post: post._id }, { editHistory: 0 }).lean();
    if (best) {
      const nodes = await serializeFlat([best], post, ctx, { home: visibleTablesOf(post, ctx)[0] });
      detail.bestAnswer = nodes[0] && !nodes[0].placeholder ? nodes[0] : null;
    }
  }
  if (post.type === 'new_spot' && post.spot) {
    const { posts } = await linkedDiscussions(post.spot, viewer, { limit: 5 });
    detail.linkedDiscussions = posts;
  }
  return detail;
}

/** Threads that link a spot (Spot details "Discussions"), newest first. → { posts: PostCard[], nextCursor } */
export async function linkedDiscussions(spotId, viewer, { limit = 20, cursor } = {}) {
  const c = decodeCursor(cursor);
  const filter = { spots: oid(spotId), type: { $ne: 'new_spot' }, status: 'active' };
  if (c?.t && c?.id && /^[a-f0-9]{24}$/i.test(c.id)) {
    filter.$or = [{ createdAt: { $lt: new Date(c.t) } }, { createdAt: new Date(c.t), _id: { $lt: oid(c.id) } }];
  }
  const rows = await Thread.find(filter, POST_LIST_FIELDS).sort({ createdAt: -1, _id: -1 }).limit(limit * 3 + 1).lean();
  const cards = await postCards(rows.slice(0, limit * 3), viewer);
  const page = cards.slice(0, limit);
  const last = page.length ? rows.find((r) => idStr(r) === page[page.length - 1].id) : null;
  const more = cards.length > limit || rows.length > limit * 3;
  return { posts: page, nextCursor: more && last ? encodeCursor({ t: new Date(last.createdAt).getTime(), id: idStr(last) }) : null };
}

// ------------------------------------------------------------------ comments

const COMMENT_FIELDS = { editHistory: 0, __v: 0 };

/** Sort comparators for sibling comments. */
const byNewest = (a, b) => new Date(b.createdAt) - new Date(a.createdAt) || (idStr(b) > idStr(a) ? 1 : -1);
const byOldest = (a, b) => -byNewest(a, b);
export const COMMENT_SORTERS = {
  best: (a, b) => wilsonLowerBound(b.upvotes, b.downvotes) - wilsonLowerBound(a.upvotes, a.downvotes) || (b.score || 0) - (a.score || 0) || byOldest(a, b),
  top: (a, b) => (b.score || 0) - (a.score || 0) || byOldest(a, b),
  new: byNewest,
  old: byOldest,
  controversial: (a, b) => controversy(b.upvotes, b.downvotes) - controversy(a.upvotes, a.downvotes)
    || ((b.upvotes || 0) + (b.downvotes || 0)) - ((a.upvotes || 0) + (a.downvotes || 0)) || byNewest(a, b),
};

const parentKey = (c) => idStr(c.parent || c.replyTo) || 'root';

/**
 * How a comment shows for the viewer: 'ok' (normal), or the placeholder kind 'blocked' | 'deleted' | 'removed'.
 * Placeholders are only kept while something visible hangs below them.
 */
function commentState(c, ctx, isMod) {
  const mine = !!ctx.vid && idStr(c.author) === ctx.vid;
  if (blockedAuthor(c, ctx)) return 'blocked';
  if (c.status === 'deleted') return 'deleted';
  if (c.status === 'removed') return mine || isMod || ctx.admin ? 'ok' : 'removed';
  if (c.status === 'hidden') return mine || isMod || ctx.admin ? 'ok' : 'removed';
  return 'ok';
}

/** The usernames, cards, spots and votes for the comments that will be shown. */
async function hydrateComments(live, ctx) {
  const [cards, spots, votes, mentioned] = await Promise.all([
    cardsById(ctx.viewer, live.filter((c) => !c.isAnonymous).map((c) => c.author), ctx),
    Spot.find({ _id: { $in: uniqIds(live.map((c) => c.spot)).map(oid) } }, { name: 1, category: 1, source: 1, photos: { $slice: 1 }, hiddenAt: 1, status: 1, inactive: 1 }).lean(),
    myVotes(ctx.viewer, 'comment', live.map((c) => c._id)),
    User.find({ _id: { $in: uniqIds(live.flatMap((c) => c.mentions || [])).map(oid) }, deactivatedAt: null }, { username: 1 }).lean(),
  ]);
  return {
    cards,
    spots: new Map(spots.filter(spotAvailable).map((s) => [idStr(s), spotRef(s)])),
    votes,
    usernames: new Map(mentioned.filter((u) => !ctx.blocked.has(idStr(u))).map((u) => [idStr(u), u.username])),
  };
}

/** Moderators (active owner/mods) of a Table, as a Set of id strings. */
async function modIdsOf(table) {
  if (!table) return new Set();
  const rows = await TableMember.find({ table: table._id, status: 'active', role: { $in: ['owner', 'moderator'] } }, { user: 1 }).lean();
  return new Set(rows.map((r) => idStr(r.user)));
}

/** Moderators of several Tables in one query: Map tableId → Set of user id strings. */
async function modIdsByTable(tables) {
  const ids = uniqIds(tables.filter(Boolean).map((t) => t._id));
  const out = new Map(ids.map((id) => [id, new Set()]));
  if (!ids.length) return out;
  const rows = await TableMember.find({ table: { $in: ids.map(oid) }, status: 'active', role: { $in: ['owner', 'moderator'] } }, { table: 1, user: 1 }).lean();
  for (const r of rows) out.get(idStr(r.table))?.add(idStr(r.user));
  return out;
}

/** One CommentNode without children. state: commentState(). */
function nodeOf(c, state, post, ctx, h, { mods, isMod }) {
  const base = {
    id: idStr(c),
    postId: idStr(post),
    parentId: idStr(c.parent || c.replyTo),
    path: c.path || '',
    depth: c.path ? depthOfPath(c.path) : c.depth || 0,
    createdAt: c.createdAt,
    replies: [],
    moreReplies: 0,
    continueAt: null,
  };
  if (state !== 'ok') {
    return {
      ...base, author: null, isAnonymous: false, isOP: false, isMine: false, isModerator: false, text: '', photo: null, spot: null,
      mentions: [], score: 0, myVote: 0, isBestAnswer: false, edited: false, editedAt: null,
      status: state === 'blocked' ? 'blocked' : c.status, placeholder: PLACEHOLDER_TEXT[state],
    };
  }
  const { comment: v, isMine } = commentView(c, ctx.viewer, { isModerator: isMod || ctx.admin });
  const author = c.isAnonymous ? { ...ANONYMOUS } : h.cards.get(idStr(c.author)) || { ...DELETED_USER };
  const isOPAuthor = !!post.author && idStr(c.author) === idStr(post.author);
  const node = {
    ...base,
    author,
    isAnonymous: !!c.isAnonymous,
    // In an anonymous post the OP label only goes on the OP's anonymous comments (a named one would unmask them).
    isOP: isOPAuthor && (!post.isAnonymous || !!c.isAnonymous),
    isMine,
    isModerator: !c.isAnonymous && mods.has(idStr(c.author)),
    text: v.text,
    photo: photoView(v.photo),
    spot: v.spot ? h.spots.get(idStr(v.spot)) || null : null,
    mentions: (v.mentions || []).map((m) => h.usernames.get(idStr(m))).filter(Boolean).map((username) => ({ username })),
    score: c.score || 0,
    myVote: h.votes.get(idStr(c)) || 0,
    isBestAnswer: !!post.bestAnswer && idStr(post.bestAnswer) === idStr(c) && ANSWERABLE_LABELS.includes(post.label),
    edited: !!c.editedAt,
    editedAt: c.editedAt || null,
    status: c.status,
    placeholder: null,
  };
  if (v.removed) node.removed = { reason: v.removed.reason || '', at: v.removed.at || null };
  return node;
}

/** CommentNodes (no children) for comments of one post, in the given order. Placeholders kept. */
async function serializeFlat(comments, post, ctx, { home } = {}) {
  const isMod = isPostModerator(post, ctx);
  const states = comments.map((c) => commentState(c, ctx, isMod));
  const [h, mods] = await Promise.all([hydrateComments(comments.filter((c, i) => states[i] === 'ok'), ctx), modIdsOf(home || ctx.tables.get(idStr(post.tables?.[0])))]);
  return comments.map((c, i) => nodeOf(c, states[i], post, ctx, h, { mods, isMod }));
}

/**
 * The comments of a post as a tree for the viewer: GET /api/posts/:id/comments.
 *   sort: best (default) | top | new | old | controversial — top level and replies.
 *   parent: comment id → that comment's replies are the page ("Continue this thread", "N more replies");
 *           the response adds `parent` (that comment as a node without replies).
 *   comment: comment id → permalink: the branch from up to 3 parents above it down to it (siblings left out and
 *           counted in moreReplies), then its replies as usual; adds `focus` (the id) and `contextFrom`.
 *   cursor / offset: paging of the page's top level (COMMENT_PAGE_SIZE per page; offset = how many you have).
 * Each node shows up to REPLIES_PER_NODE replies (best first by the sort), at most TREE_BUDGET nodes in all, down to
 * MAX_VISIBLE_DEPTH levels; a node on the last level that has replies gets continueAt = its id.
 * Deleted / removed / blocked comments become placeholders while visible replies hang below them, else vanish.
 * → { comments: CommentNode[], nextCursor, count, sort, parent?, focus?, contextFrom? }
 * `post` must be visible to the viewer (loadVisiblePost); ctx is its access context.
 */
export async function commentNodes(post, viewer, opts = {}) {
  const ctx = opts.ctx || (await accessContext(viewer, [post]));
  const sort = COMMENT_SORTS.includes(opts.sort) ? opts.sort : 'best';
  const limit = Math.max(1, Math.min(Number(opts.limit) || COMMENT_PAGE_SIZE, 200));
  const cmp = COMMENT_SORTERS[sort];
  const isMod = isPostModerator(post, ctx);
  const home = visibleTablesOf(post, ctx)[0] || ctx.tables.get(idStr(post.tables?.[0]));

  const all = await Comment.find({ post: post._id }, COMMENT_FIELDS).sort({ path: 1 }).limit(MAX_TREE_COMMENTS).lean();
  const byId = new Map(all.map((c) => [idStr(c), c]));
  const kids = new Map();
  for (const c of all) {
    const k = byId.has(parentKey(c)) ? parentKey(c) : 'root';
    if (!kids.has(k)) kids.set(k, []);
    kids.get(k).push(c);
  }
  const state = new Map(all.map((c) => [idStr(c), commentState(c, ctx, isMod)]));
  const below = new Map();
  const visibleBelow = (id) => {
    if (below.has(id)) return below.get(id);
    below.set(id, 0); // guards against cycles in bad data
    const n = (kids.get(id) || []).reduce((sum, k) => sum + (state.get(idStr(k)) === 'ok' ? 1 : 0) + visibleBelow(idStr(k)), 0);
    below.set(id, n);
    return n;
  };
  const shown = (c) => state.get(idStr(c)) === 'ok' || visibleBelow(idStr(c)) > 0;
  const shownKids = (key) => (kids.get(key) || []).filter(shown).sort(cmp);
  const count = all.reduce((n, c) => n + (state.get(idStr(c)) === 'ok' ? 1 : 0), 0);

  // Which comment's replies form the page, and (permalinks) the forced chain.
  let pageParent = null;
  let chain = null;
  let focus = null;
  if (opts.parent) {
    pageParent = byId.get(String(opts.parent));
    if (!pageParent || !shown(pageParent)) throw commentNotFound();
  } else if (opts.comment) {
    focus = byId.get(String(opts.comment));
    if (!focus || !shown(focus)) throw commentNotFound();
    const ancestors = ancestorIdsOf(focus.path || '').map((id) => byId.get(id)).filter(Boolean);
    const full = [...ancestors, focus];
    chain = full.slice(Math.max(0, full.length - 1 - PERMALINK_CONTEXT));
  }

  let offset = Math.max(0, Number(opts.offset) || 0);
  const cur = decodeCursor(opts.cursor);
  if (cur && Number.isInteger(cur.o) && cur.o >= 0) offset = cur.o;

  let roots;
  let nextCursor = null;
  if (chain) roots = [chain[0]];
  else {
    const level = shownKids(pageParent ? idStr(pageParent) : 'root');
    roots = level.slice(offset, offset + limit);
    if (level.length > offset + limit) nextCursor = encodeCursor({ o: offset + limit });
  }

  // Build the skeleton first (which comments show), then hydrate only those.
  const budget = { n: TREE_BUDGET };
  const chainIds = chain ? chain.map(idStr) : [];
  const build = (c, level) => {
    const id = idStr(c);
    const children = shownKids(id);
    const node = { c, level, replies: [], moreReplies: 0, continueAt: null };
    const onChain = chainIds.indexOf(id);
    if (onChain >= 0 && onChain < chainIds.length - 1) {
      const next = chain[onChain + 1];
      node.replies = [build(next, level + 1)];
      node.moreReplies = children.length - 1;
      return node;
    }
    if (level >= MAX_VISIBLE_DEPTH - 1) {
      node.moreReplies = children.length;
      node.continueAt = children.length ? id : null;
      return node;
    }
    for (const k of children) {
      if (node.replies.length >= REPLIES_PER_NODE || budget.n <= 0) break;
      budget.n -= 1;
      node.replies.push(build(k, level + 1));
    }
    node.moreReplies = children.length - node.replies.length;
    return node;
  };
  const skeleton = roots.map((c) => build(c, 0));

  const flat = [];
  const walk = (n) => { flat.push(n.c); n.replies.forEach(walk); };
  skeleton.forEach(walk);
  if (pageParent) flat.push(pageParent);
  const live = flat.filter((c) => state.get(idStr(c)) === 'ok');
  const [h, mods] = await Promise.all([hydrateComments(live, ctx), modIdsOf(home)]);
  const toNode = (n) => ({
    ...nodeOf(n.c, state.get(idStr(n.c)), post, ctx, h, { mods, isMod }),
    replies: n.replies.map(toNode),
    moreReplies: n.moreReplies,
    continueAt: n.continueAt,
  });
  const out = { comments: skeleton.map(toNode), nextCursor, count, sort };
  if (pageParent) out.parent = nodeOf(pageParent, state.get(idStr(pageParent)), post, ctx, h, { mods, isMod });
  if (focus) {
    out.focus = idStr(focus);
    out.contextFrom = idStr(chain[0]);
    out.hasMoreContext = !!focus.path && depthOfPath(focus.path) > PERMALINK_CONTEXT;
  }
  return out;
}

/** Request query → commentNodes options (sort, parent, comment, cursor, offset, limit). */
export function commentQuery(q = {}) {
  const opt = (v) => (typeof v === 'string' && v ? v : undefined);
  const sort = COMMENT_SORTS.includes(q.sort) ? q.sort : 'best';
  return { sort, parent: opt(q.parent), comment: opt(q.comment), cursor: opt(q.cursor), offset: q.offset, limit: q.limit };
}

/**
 * Comments from any posts as contract ActivityItem comments / search results: CommentNode (replies: []) plus
 * { post: { id, url, title, table } }. Drops comments whose post the viewer can't see, placeholders (deleted,
 * removed, blocked) and — unless `includeAnonymous` (the owner's own "Posted anonymously" list) — anonymous ones.
 * `posts`: the comments' posts when the caller already loaded them (lean, full documents), to skip a query.
 * Batched: a fixed number of queries however many posts the comments are spread over.
 */
export async function commentItems(comments, viewer, { includeAnonymous = false, posts: given = null, ctx: givenCtx = null } = {}) {
  const list = (comments || []).filter(Boolean).filter((c) => includeAnonymous || !c.isAnonymous);
  if (!list.length) return [];
  const postIdOf = (c) => idStr(c.post || c.parentId);
  const known = new Map((given || []).filter(Boolean).map((p) => [idStr(p), p]));
  const missing = uniqIds(list.map(postIdOf)).filter((id) => !known.has(id));
  if (missing.length) for (const p of await Thread.find({ _id: { $in: missing.map(oid) } }, POST_LIST_FIELDS).lean()) known.set(idStr(p), p);
  const posts = uniqIds(list.map(postIdOf)).map((id) => known.get(id)).filter(Boolean);
  const ctx = givenCtx ? await extendContext(givenCtx, posts) : await accessContext(viewer, posts);
  const byPost = new Map(posts.filter((p) => canSeePost(p, ctx) && p.status === 'active').map((p) => [idStr(p), p]));
  const keep = list.filter((c) => byPost.has(postIdOf(c)));
  if (!keep.length) return [];
  const homeOf = new Map([...byPost].map(([id, p]) => [id, visibleTablesOf(p, ctx)[0]]));
  const states = keep.map((c) => {
    const post = byPost.get(postIdOf(c));
    return commentState(c, ctx, isPostModerator(post, ctx));
  });
  const [h, modsBy] = await Promise.all([
    hydrateComments(keep.filter((c, i) => states[i] === 'ok'), ctx),
    modIdsByTable([...homeOf.values()]),
  ]);
  const views = new Map();
  return keep.map((c, i) => {
    if (states[i] !== 'ok') return null;
    const pid = postIdOf(c);
    const post = byPost.get(pid);
    const home = homeOf.get(pid);
    const n = nodeOf(c, states[i], post, ctx, h, { mods: modsBy.get(idStr(home)) || new Set(), isMod: isPostModerator(post, ctx) });
    if (!views.has(pid)) views.set(pid, postView(post, ctx.viewer, { moderatorOf: ctx.modOf }).post);
    return { ...n, url: commentUrl(home.handle, pid, n.id), post: { id: pid, url: postUrl(home.handle, pid), title: views.get(pid).title, table: tableRef(home) } };
  }).filter(Boolean);
}

/** One comment of a post as a CommentNode (no replies), for create / edit answers. */
export async function commentNodeOf(comment, post, viewer, { ctx } = {}) {
  const nodes = await serializeFlat([comment], post, ctx || (await accessContext(viewer, [post])));
  return nodes[0];
}

// ------------------------------------------------------------------ events and notifications

/** Logs a post_* Event (never throws). table: the post's home Table. */
export async function logPostEvent(userId, post, type, extra = {}) {
  try {
    if (!userId || !post?._id) return;
    await Event.create({ user: userId, post: post._id, table: post.tables?.[0] || null, type, ...extra });
  } catch (err) {
    console.error('[events] post event not logged:', err.message);
  }
}

/** Home handle for links in notifications (any Table of the post; private ones are fine: only members are told). */
async function homeHandleOf(post) {
  const t = post.tables?.[0] ? await Table.findById(post.tables[0], { handle: 1 }).lean() : null;
  return t?.handle || 'general';
}

/**
 * Tells the author their post or comment was removed by a moderator (type post_removed, email on by default).
 * For Agent 2's mod "remove" action (and the admin API). Anonymous content: the author is told privately;
 * nothing names them. Never throws.
 *   notifyRemoved({ targetType: 'post' | 'comment', target: lean doc or id, reason, by })
 */
export async function notifyRemoved({ targetType, target, reason = '', by = null }) {
  try {
    const Model = targetType === 'comment' ? Comment : Thread;
    const doc = target?._id && target.author !== undefined ? target : await Model.findById(idStr(target)).lean();
    if (!doc?.author) return;
    const post = targetType === 'comment' ? await Thread.findById(doc.post || doc.parentId, { tables: 1, title: 1 }).lean() : doc;
    if (!post) return;
    const handle = await homeHandleOf(post);
    const what = targetType === 'comment' ? 'comment' : 'post';
    const why = String(reason || '').trim();
    if (by && idStr(by) === idStr(doc.author)) return;
    // Straight to notify(): a removal notice is delivered even when the author blocked the moderator.
    await notify(idStr(doc.author), 'post_removed', {
      title: `A moderator removed your ${what} in t/${handle}`,
      body: [`“${snippet(targetType === 'comment' ? doc.text : post.title, 80)}”`, why ? `Reason: ${snippet(why, 300)}` : 'No reason was given.'].join('\n'),
      link: targetType === 'comment' ? commentUrl(handle, post._id, doc._id) : postUrl(handle, post._id),
    });
  } catch (err) {
    console.error('[discuss] removal notification failed:', err.message);
  }
}

export { homeHandleOf };
