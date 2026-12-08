import { hideInactiveNewSpots } from './showcaseFilter.js';
import mongoose from 'mongoose';
import { User, foldText } from '../models/User.js';
import { Table, TableMember } from '../models/Table.js';
import { Post, Comment } from '../models/Post.js';
import { PostHide } from '../models/Social.js';
import { friendIdsOf, blockedEitherWay } from './friends.js';
import { hiddenTableIds, joinedTableIds, tableByHandle, tableCards, notFoundTable } from './tables.js';
import { searchUsers, closeSpelling } from './userSearch.js';
import { tableRef, timeWindowStart } from '../discuss/contract.js';
import { cardsForPosts } from '../recommend/posts/cards.js';
import { commentItems, notBlockedFilter } from './discussPosts.js';
import { savedTargetIds } from './spotSaves.js';
import { Spot } from '../models/Spot.js';
import { parseSourceFilter, sourceCondition } from '../../../shared/spotSource.js';

/*
 * Discussion search (docs/discussion-plan.md 2.7 and 4): Tables, posts, comments and people.
 *
 * Query text: "t/econ" searches Tables only, "@maya" people only (lib/userSearch.js searchUsers, the same search as
 * Friends). Case and accents are ignored (foldText).
 *
 * Tables, by tier (lower first), then boosts:
 *   1 exact handle or display name ("econ101a", "ECON 101A")
 *   2 handle or display name starts with the text
 *   3 every word starts a word of the handle / display name
 *   4 words found by the text index (handle 10, displayName 8, description 3, about 1) or name contains the text
 *   5 close spelling of the handle or a name word ("econ10a" → t/Econ101A): userSearch's edit distance
 *   boosts inside a tier: members (popularity), last post (recent activity), joined (membership), friends in it
 * Posts: text index (title 5, body 1) + title "starts with" regex + exact class tag; relevance = text score + title
 *   match + class tag + popularity (votes, comments) + recency + joined Table + friends in the Table. Sort
 *   relevance | new | top, time window like feeds.
 * Comments: comment text index; the comment with its post's title and Table.
 * Privacy: private Tables, their posts and comments never appear for non-members (hiddenTableIds, inside the query);
 * removed / hidden content never; blocked-either-way people and their named content never (anonymous posts and
 * comments always show: hiding them would tell who wrote them); posts the viewer hid never.
 */

const { ObjectId } = mongoose.Types;
const idStr = (v) => String(v?._id ?? v);
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const clamp01 = (x) => Math.max(0, Math.min(1, x));

export const SEARCH_TYPES = ['tables', 'posts', 'comments', 'people'];
export const SEARCH_SORTS = ['relevance', 'new', 'top'];
export const SEARCH_PAGE_SIZE = 20;
export const SUGGEST_SIZE = 3;
export const RECENT_SEARCHES = 10;
const MAX_QUERY = 80;
const RESULT_CAP = 200; // ranked results kept for paging (10 pages)
const CANDIDATE_CAP = 200;

/** Weights of the ranking boosts (all in [0, 1] before weighting). */
export const SEARCH_BOOSTS = {
  tables: { popularity: 0.4, activity: 0.2, member: 0.25, friends: 0.3, text: 0.3, activityDays: 14 },
  posts: { text: 1.0, titlePrefix: 0.6, titleWord: 0.3, classTag: 0.5, popularity: 0.3, comments: 0.1, recency: 0.2, recencyDays: 30, member: 0.2, friends: 0.15 },
  comments: { text: 1.0, popularity: 0.2, recency: 0.2, recencyDays: 30 },
};

// ------------------------------------------------------------------ parsing (pure)

/**
 * Parses the box text. mode: 'tables' for "t/…", 'people' for "@…", else null (any type).
 * text: folded words; compact: letters / digits / _ only ("ECON 101A" → "econ101a"); tooShort: nothing to search yet.
 */
export function parseSearch(raw) {
  let q = String(raw ?? '').trim().slice(0, MAX_QUERY);
  let mode = null;
  if (/^t\//i.test(q)) { mode = 'tables'; q = q.slice(2); } else if (q.startsWith('@')) mode = 'people';
  const text = foldText(q.replace(/^@+/, '')).replace(/[^\p{L}\p{N}_\s'-]/gu, ' ').replace(/\s+/g, ' ').trim();
  const compact = text.replace(/[^a-z0-9_]/g, '');
  const tokens = text.split(' ').filter(Boolean);
  const tooShort = mode ? compact.length < 1 : compact.length < 2;
  return { raw: String(raw ?? '').trim().slice(0, MAX_QUERY), mode, text, compact, tokens, tooShort };
}

/** Tier 1–5 for how a Table matches (see header), or null. t: lean Table; q: parseSearch(); textHit: found by $text. */
export function rankTable(t, q, textHit = false) {
  const handle = t.handleLower || String(t.handle || '').toLowerCase();
  const name = foldText(t.displayName);
  const nameCompact = name.replace(/[^a-z0-9_]/g, '');
  const words = [...new Set(`${handle} ${name}`.split(/[\s_-]+/).filter(Boolean))];
  if (!q.compact) return null;
  if (handle === q.compact || nameCompact === q.compact || name === q.text) return 1;
  if (handle.startsWith(q.compact) || name.startsWith(q.text) || nameCompact.startsWith(q.compact)) return 2;
  if (q.tokens.length && q.tokens.every((tok) => words.some((w) => w.startsWith(tok)))) return 3;
  if (textHit || (q.text.length >= 2 && (name.includes(q.text) || handle.includes(q.compact)))) return 4;
  if (q.compact.length >= 3) {
    if (closeSpelling(q.compact, handle) || closeSpelling(q.compact, nameCompact)) return 5;
    const long = q.tokens.filter((tok) => tok.length >= 3);
    if (long.length && long.every((tok) => words.some((w) => w.startsWith(tok) || closeSpelling(tok, w)))) return 5;
  }
  return null;
}

/** Order: tier, then boost (higher first), then handle. */
export const byTierThenBoost = (a, b) => a.tier - b.tier || b.boost - a.boost || String(a.key).localeCompare(String(b.key));

// ------------------------------------------------------------------ viewer access

/** What every search needs about the viewer, in parallel. */
async function accessFor(viewer) {
  const vid = viewer?._id || null;
  const [hidden, blocked, joined, friends, hiddenPosts] = await Promise.all([
    hiddenTableIds(viewer),
    vid ? blockedEitherWay(viewer) : new Set(),
    vid ? joinedTableIds(vid) : [],
    vid ? friendIdsOf(vid) : [],
    vid ? PostHide.find({ user: vid }, { post: 1 }).sort({ createdAt: -1 }).limit(2000).lean() : [],
  ]);
  const friendsIn = new Map();
  const visibleFriends = friends.filter((f) => !blocked.has(f));
  if (visibleFriends.length) {
    const rows = await TableMember.aggregate([
      { $match: { user: { $in: visibleFriends.map((f) => new ObjectId(f)) }, status: 'active' } },
      { $group: { _id: '$table', n: { $sum: 1 } } },
    ]);
    rows.forEach((r) => friendsIn.set(idStr(r._id), r.n));
  }
  return {
    hidden,
    hiddenSet: new Set(hidden.map(idStr)),
    blocked,
    joined: new Set(joined.map(idStr)),
    friendsIn,
    hiddenPosts: hiddenPosts.map((h) => h.post),
    noInactive: await hideInactiveNewSpots(),
  };
}

/** The Table a scoped search runs in ("Search in t/econ101a"); 404 like a missing Table when the viewer can't see it. */
async function scopeTable(handle, access) {
  if (!handle) return null;
  const t = await tableByHandle(String(handle).replace(/^t\//i, '').slice(0, 30));
  if (!t || t.status !== 'active' || access.hiddenSet.has(idStr(t))) throw notFoundTable();
  return t;
}

// ------------------------------------------------------------------ Tables

/** Ranked Tables: [{ table, tier, boost }] (≤ RESULT_CAP). */
export async function rankTables(viewer, q, access, { limit = RESULT_CAP } = {}) {
  if (q.tooShort) return [];
  const base = { status: 'active', _id: { $nin: access.hidden } };
  const c = escapeRe(q.compact);
  const first = escapeRe(q.compact[0]);
  const prefixOr = [{ handleLower: new RegExp(`^${c}`) }, { nameSearch: new RegExp(`(^| )${escapeRe(q.text)}`) }];
  if (q.tokens[0]) prefixOr.push({ nameSearch: new RegExp(`(^| )${escapeRe(q.tokens[0])}`) });
  const fields = { handle: 1, handleLower: 1, displayName: 1, description: 1, icon: 1, type: 1, category: 1, memberCount: 1, onlineCount: 1, lastPostAt: 1, nameSearch: 1 };
  const [prefix, text, typo] = await Promise.all([
    Table.find({ ...base, $or: prefixOr }, fields).limit(CANDIDATE_CAP).lean(),
    Table.find({ ...base, $text: { $search: q.text } }, { ...fields, score: { $meta: 'textScore' } }).sort({ score: { $meta: 'textScore' } }).limit(CANDIDATE_CAP).lean(),
    q.compact.length >= 3 ? Table.find({ ...base, $or: [{ handleLower: new RegExp(`^${first}`) }, { nameSearch: new RegExp(`(^| )${first}`) }] }, fields).limit(500).lean() : [],
  ]);
  const textScore = new Map(text.map((t) => [idStr(t), t.score || 0]));
  const maxText = Math.max(1, ...text.map((t) => t.score || 0));
  const byId = new Map();
  for (const t of [...prefix, ...text, ...typo]) if (!byId.has(idStr(t))) byId.set(idStr(t), t);
  const all = [...byId.values()];
  const maxMembers = Math.max(1, ...all.map((t) => t.memberCount || 0));
  const now = Date.now();
  const W = SEARCH_BOOSTS.tables;
  const out = [];
  for (const t of all) {
    const id = idStr(t);
    const tier = rankTable(t, q, textScore.has(id));
    if (!tier) continue;
    const days = t.lastPostAt ? (now - new Date(t.lastPostAt).getTime()) / 86400000 : Infinity;
    const boost = W.popularity * clamp01(Math.log1p(t.memberCount || 0) / Math.log1p(maxMembers))
      + W.activity * (Number.isFinite(days) ? Math.exp(-Math.max(0, days) / W.activityDays) : 0)
      + W.member * (access.joined.has(id) ? 1 : 0)
      + W.friends * (1 - Math.exp(-0.5 * (access.friendsIn.get(id) || 0)))
      + W.text * clamp01((textScore.get(id) || 0) / maxText);
    out.push({ table: t, tier, boost, key: t.handleLower });
  }
  return out.sort(byTierThenBoost).slice(0, limit);
}

// ------------------------------------------------------------------ posts

/** The visibility part of every post query. */
function postBase(access, table) {
  const and = [{ status: 'active' }, { tables: { $nin: access.hidden } }];
  if (table) and.push({ tables: table._id });
  if (access.blocked.size) and.push(notBlockedFilter(access.blocked)); // named posts only; anonymous ones always show
  if (access.hiddenPosts.length) and.push({ _id: { $nin: access.hiddenPosts } });
  if (access.noInactive) and.push(access.noInactive);
  return and;
}

/** Ranked posts (lean, ≤ RESULT_CAP) for a query. */
export async function rankPosts(viewer, q, access, { table = null, sort = 'relevance', time = 'all', now = new Date(), limit = RESULT_CAP, only = null } = {}) {
  if (q.tooShort) return [];
  const and = postBase(access, table);
  if (only) and.push({ _id: { $in: only } }); // "Saved by me": only posts the viewer saved
  const start = timeWindowStart(time, now);
  if (start) and.push({ createdAt: { $gte: start } });
  const titleRe = new RegExp(`(^|[^a-z0-9])${escapeRe(q.text)}`, 'i'); // word start; accents are the text index's job
  const [text, titled, tagged] = await Promise.all([
    Post.find({ $and: [...and, { $text: { $search: q.text } }] }, { editHistory: 0, _ts: { $meta: 'textScore' } })
      .sort({ _ts: { $meta: 'textScore' } }).limit(CANDIDATE_CAP).lean(),
    Post.find({ $and: [...and, { title: titleRe }] }, { editHistory: 0 }).sort({ hotScore: -1 }).limit(CANDIDATE_CAP / 2).lean(),
    q.compact.length >= 3 ? Post.find({ $and: [...and, { classTagKey: q.compact }] }, { editHistory: 0 }).sort({ hotScore: -1 }).limit(CANDIDATE_CAP / 2).lean() : [],
  ]);
  const byId = new Map();
  for (const p of [...text, ...titled, ...tagged]) if (!byId.has(idStr(p))) byId.set(idStr(p), p);
  const posts = [...byId.values()];
  if (sort === 'new') return posts.sort((a, b) => b.createdAt - a.createdAt || (idStr(a) < idStr(b) ? 1 : -1)).slice(0, limit);
  if (sort === 'top') return posts.sort((a, b) => (b.score || 0) - (a.score || 0) || b.createdAt - a.createdAt).slice(0, limit);

  const W = SEARCH_BOOSTS.posts;
  const ts = new Map(text.map((p) => [idStr(p), p._ts || 0]));
  const maxTs = Math.max(1, ...text.map((p) => p._ts || 0));
  const maxScore = Math.max(1, ...posts.map((p) => p.score || 0));
  const maxComments = Math.max(1, ...posts.map((p) => p.commentCount || 0));
  const nowMs = now.getTime();
  const rel = new Map();
  for (const p of posts) {
    const title = foldText(p.title);
    const tables = (p.tables || []).map(idStr);
    const friends = Math.max(0, ...tables.map((t) => access.friendsIn.get(t) || 0));
    const r = W.text * clamp01((ts.get(idStr(p)) || 0) / maxTs)
      + (title.startsWith(q.text) ? W.titlePrefix : titleRe.test(p.title) ? W.titleWord : 0)
      + (p.classTagKey && p.classTagKey === q.compact ? W.classTag : 0)
      + W.popularity * clamp01(Math.log1p(Math.max(0, p.score || 0)) / Math.log1p(maxScore))
      + W.comments * clamp01(Math.log1p(p.commentCount || 0) / Math.log1p(maxComments))
      + W.recency * Math.exp(-Math.max(0, nowMs - new Date(p.createdAt).getTime()) / 86400000 / W.recencyDays)
      + W.member * (tables.some((t) => access.joined.has(t)) ? 1 : 0)
      + W.friends * (1 - Math.exp(-0.5 * friends));
    rel.set(idStr(p), r);
  }
  return posts.sort((a, b) => rel.get(idStr(b)) - rel.get(idStr(a)) || (idStr(a) < idStr(b) ? 1 : -1)).slice(0, limit);
}

// ------------------------------------------------------------------ comments

/** Ranked comments with their (visible) posts: [{ comment, post }] (≤ RESULT_CAP). */
export async function rankComments(viewer, q, access, { table = null, sort = 'relevance', time = 'all', now = new Date(), limit = RESULT_CAP, only = null } = {}) {
  if (q.tooShort) return [];
  const match = { status: 'active', post: { $ne: null }, $text: { $search: q.text }, ...notBlockedFilter(access.blocked) };
  if (only) match._id = { $in: only }; // "Saved by me": only comments the viewer saved
  const start = timeWindowStart(time, now);
  if (start) match.createdAt = { $gte: start };
  const comments = await Comment.find(match, { editHistory: 0, _ts: { $meta: 'textScore' } }).sort({ _ts: { $meta: 'textScore' } }).limit(CANDIDATE_CAP * 2).lean();
  if (!comments.length) return [];
  const posts = await Post.find({ $and: [...postBase(access, table), { _id: { $in: [...new Set(comments.map((c) => idStr(c.post)))].map((id) => new ObjectId(id)) } }] }, { editHistory: 0 }).lean();
  const postById = new Map(posts.map((p) => [idStr(p), p]));
  const rows = comments.filter((c) => postById.has(idStr(c.post))).map((c) => ({ comment: c, post: postById.get(idStr(c.post)) }));
  if (sort === 'new') return rows.sort((a, b) => b.comment.createdAt - a.comment.createdAt).slice(0, limit);
  if (sort === 'top') return rows.sort((a, b) => (b.comment.score || 0) - (a.comment.score || 0) || b.comment.createdAt - a.comment.createdAt).slice(0, limit);
  const W = SEARCH_BOOSTS.comments;
  const maxTs = Math.max(1, ...rows.map((r) => r.comment._ts || 0));
  const maxScore = Math.max(1, ...rows.map((r) => r.comment.score || 0));
  const rel = (r) => W.text * clamp01((r.comment._ts || 0) / maxTs)
    + W.popularity * clamp01(Math.log1p(Math.max(0, r.comment.score || 0)) / Math.log1p(maxScore))
    + W.recency * Math.exp(-Math.max(0, now.getTime() - new Date(r.comment.createdAt).getTime()) / 86400000 / W.recencyDays);
  rows.forEach((r) => { r.rel = rel(r); });
  return rows.sort((a, b) => b.rel - a.rel || (idStr(a.comment) < idStr(b.comment) ? 1 : -1)).slice(0, limit);
}

/**
 * Search results for comments: lib/discussPosts.js commentItems (CommentNode with replies [] plus { post: { id, url,
 * title, table } }), which applies commentView and drops anonymous comments and anything the viewer can't see.
 */
export const commentResults = (viewer, rows) => commentItems(rows.map((r) => r.comment), viewer);

// ------------------------------------------------------------------ cursor

const pageCursor = (key, offset) => Buffer.from(JSON.stringify({ k: key, o: offset })).toString('base64url');
function pageOffset(cursor, key) {
  if (!cursor) return 0;
  try {
    const c = JSON.parse(Buffer.from(String(cursor), 'base64url').toString('utf8'));
    return c.k === key && Number.isInteger(c.o) && c.o >= 0 && c.o < RESULT_CAP ? c.o : 0;
  } catch {
    return 0;
  }
}

// ------------------------------------------------------------------ entry points

/**
 * GET /api/discuss/search (saved: true = only posts / comments the viewer saved; Tables and people ignore it). Returns { q, type, table: TableRef|null, items, nextCursor }; items are TableCard[],
 * PostCard[], comment results (see commentResults) or PersonCard[] by type. "t/" forces tables, "@" forces people.
 */
export async function searchDiscuss({ viewer, q: raw, type, table: tableHandle = null, sort = 'relevance', time = 'all', cursor = null, now = new Date(), saved = false, source = 'all' }) {
  const q = parseSearch(raw);
  const sourceFilter = parseSourceFilter(source);
  const kind = q.mode || (SEARCH_TYPES.includes(type) ? type : 'posts');
  const sortBy = SEARCH_SORTS.includes(sort) ? sort : 'relevance';
  const base = { q: q.raw, type: kind, table: null, items: [], nextCursor: null };
  if (kind === 'people') {
    if (q.tooShort) return base;
    const { results, nextCursor } = await searchUsers(viewer, q.raw, cursor);
    return { ...base, items: results, nextCursor };
  }
  const access = await accessFor(viewer);
  const table = kind === 'tables' ? null : await scopeTable(tableHandle, access);
  if (table) base.table = tableRef(table);
  if (q.tooShort) return base;
  const key = `${kind}|${q.text}|${table ? idStr(table) : ''}|${sortBy}|${time}${saved ? '|saved' : ''}${sourceFilter !== 'all' ? `|${sourceFilter}` : ''}`;
  const offset = pageOffset(cursor, key);
  const next = (total) => (offset + SEARCH_PAGE_SIZE < total ? pageCursor(key, offset + SEARCH_PAGE_SIZE) : null);

  if (kind === 'tables') {
    const ranked = await rankTables(viewer, q, access);
    const page = ranked.slice(offset, offset + SEARCH_PAGE_SIZE);
    return { ...base, items: await tableCards(viewer, page.map((r) => r.table)), nextCursor: next(ranked.length) };
  }
  if (kind === 'comments') {
    const only = saved ? await savedTargetIds(viewer, 'comment') : null;
    const ranked = await rankComments(viewer, q, access, { table, sort: sortBy, time, now, only });
    return { ...base, items: await commentResults(viewer, ranked.slice(offset, offset + SEARCH_PAGE_SIZE)), nextCursor: next(ranked.length) };
  }
  let only = saved ? await savedTargetIds(viewer, 'post') : null;
  if (sourceFilter !== 'all') {
    // Source filter (docs/map-plan.md 2.5): only "New spot" posts about official / community spots.
    const spotIds = (await Spot.find(sourceCondition(sourceFilter), { _id: 1 }).lean()).map((x) => x._id);
    const bySource = (await Post.find({ type: 'new_spot', spot: { $in: spotIds } }, { _id: 1 }).lean()).map((x) => x._id);
    const keep = new Set(bySource.map(idStr));
    only = only ? only.filter((id) => keep.has(idStr(id))) : bySource;
  }
  const ranked = await rankPosts(viewer, q, access, { table, sort: sortBy, time, now, only });
  return { ...base, items: await cardsForPosts(viewer, ranked.slice(offset, offset + SEARCH_PAGE_SIZE)), nextCursor: next(ranked.length) };
}

/**
 * GET /api/discuss/search/suggest: the dropdown. { q, table: TableRef|null, tables: TableCard[≤3], posts: PostCard[≤3],
 * people: PersonCard[≤3], recent: { q, at }[] } — recent only when the box is empty (then the lists are empty).
 * table (handle, optional): the Table the search bar is in ("Search in t/x"): posts come only from that Table.
 * A Table the viewer can't see (or a missing one) is ignored rather than an error: the dropdown just isn't scoped.
 */
export async function suggestDiscuss({ viewer, q: raw, table: tableHandle = null }) {
  const q = parseSearch(raw);
  const out = { q: q.raw, table: null, tables: [], posts: [], people: [], recent: [] };
  if (!q.raw) return { ...out, recent: await recentSearches(viewer) };
  if (q.tooShort) return out;
  const wantTables = q.mode !== 'people';
  const wantPeople = q.mode !== 'tables';
  const wantPosts = !q.mode;
  const access = wantTables || wantPosts ? await accessFor(viewer) : null;
  const table = wantPosts && tableHandle ? await scopeTable(tableHandle, access).catch(() => null) : null;
  if (table) out.table = tableRef(table);
  const [tables, posts, people] = await Promise.all([
    wantTables ? rankTables(viewer, q, access, { limit: SUGGEST_SIZE }) : [],
    wantPosts ? rankPosts(viewer, q, access, { table, limit: SUGGEST_SIZE }) : [],
    wantPeople ? searchUsers(viewer, q.mode === 'people' ? q.raw : q.text, null).then((r) => r.results.slice(0, SUGGEST_SIZE)) : [],
  ]);
  const [tableCardsOut, postCards] = await Promise.all([
    tableCards(viewer, tables.map((r) => r.table)),
    cardsForPosts(viewer, posts),
  ]);
  return { ...out, tables: tableCardsOut, posts: postCards, people };
}

// ------------------------------------------------------------------ recent searches (User.discussSearches)

/** The viewer's recent searches, newest first: [{ q, at }]. */
export async function recentSearches(viewer) {
  if (!viewer?._id) return [];
  const u = await User.findById(viewer._id, { discussSearches: 1 }).lean();
  return (u?.discussSearches || []).slice(0, RECENT_SEARCHES).map((s) => ({ q: s.q, at: s.at }));
}

/** Puts a search at the top of the list (the same text, ignoring case, moves up), keeping the last 10. */
export async function recordSearch(userId, raw) {
  const q = String(raw ?? '').trim().slice(0, MAX_QUERY);
  if (!userId || !q) return;
  await User.updateOne({ _id: userId }, { $pull: { discussSearches: { q: new RegExp(`^${escapeRe(q)}$`, 'i') } } });
  await User.updateOne({ _id: userId }, { $push: { discussSearches: { $each: [{ q, at: new Date() }], $position: 0, $slice: RECENT_SEARCHES } } });
}

/** Clears every recent search, or just one when `q` is given. */
export async function clearRecentSearches(userId, raw = null) {
  const q = raw == null ? '' : String(raw).trim();
  if (q) await User.updateOne({ _id: userId }, { $pull: { discussSearches: { q: new RegExp(`^${escapeRe(q)}$`, 'i') } } });
  else await User.updateOne({ _id: userId }, { $set: { discussSearches: [] } });
}

