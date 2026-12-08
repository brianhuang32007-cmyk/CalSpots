import mongoose from 'mongoose';
import { Post, Vote, Comment } from '../models/Post.js';
import { Table } from '../models/Table.js';
import { PostHide, Follow } from '../models/Social.js';
import { Event } from '../models/Discover.js';
import { isTest } from '../config.js';
import { friendIdsOf, blockedEitherWay } from './friends.js';
import { hiddenTableIds, joinedTableIds } from './tables.js';
import { notBlockedFilter } from './posts.js';
import {
  FEED_PAGE_SIZE, RISING_MAX_AGE_HOURS, RISING_WINDOW_HOURS, risingScore, timeWindowStart, encodeCursor, decodeCursor,
} from '../discuss/contract.js';
import { hideInactiveNewSpots } from './showcaseFilter.js';
import { cardsForPosts } from '../recommend/posts/cards.js';

/*
 * Discussion feeds by formula (docs/discussion-plan.md 2.1, 3): Hot, New, Top and Rising for Home, Popular and All.
 * For You (Home only) is the recommender in recommend/posts/; everything here is an indexed query.
 *
 * Scopes (who sees what):
 *   home     posts in Tables the viewer joined + named posts by friends and people they follow (signed in only)
 *   popular  posts in public Tables (type public), the best right now
 *   all      everything public (public and restricted Tables), unpersonalized
 * Always: active posts only; never a post in a Table the viewer may not see (private and not a member, banned,
 * hidden / removed Table — `$nin hiddenTableIds`, so a post that is also in a hidden Table stays out); never
 * named posts by someone blocked either way (anonymous posts always show: hiding them would tell who wrote them);
 * never posts the viewer hid.
 *
 * Sorts: hot (stored hotScore), new (createdAt), top (score inside the time window), rising (risingScore of posts
 * under 24 h, from the last 3 h of votes and comments, cached 60 s). Cursors are keyset (value + id) except rising.
 */

const { ObjectId } = mongoose.Types;
const idStr = (v) => String(v?._id ?? v);
const HOUR_MS = 3600 * 1000;
const SORT_FIELD = { hot: 'hotScore', new: 'createdAt', top: 'score' };
export const DEFAULT_SORT = { home: 'for_you', popular: 'hot', all: 'hot' };
const MAX_HIDDEN = 2000;

const badCursor = () => Object.assign(new Error('That page expired. Refresh the feed.'), { code: 'bad_cursor', status: 400 });

// ------------------------------------------------------------------ rising

let risingCache = { at: 0, scores: null };
/** Tests (and the cron) can drop the cached rising scores. */
export const resetRisingCache = () => { risingCache = { at: 0, scores: null }; };

/**
 * Rising scores of every active post under 24 h old: (votes + 2 · comments in the last 3 h) / (age_h + 2)^1.2
 * (contract risingScore). Activity is read from the Event log (post_vote with value ≠ 0, post_comment); the Vote and
 * Comment collections are read too and the larger count wins, so a missed event never hides a rising post and
 * nothing is counted twice. Cached for 60 s and written to Post.risingScore (Table pages sort by the stored value;
 * posts that aged out are reset to 0). Returns Map postId → score (only scores > 0).
 */
export async function risingScores({ now = new Date(), force = false } = {}) {
  if (!force && !isTest && risingCache.scores && Date.now() - risingCache.at < 60 * 1000) return risingCache.scores;
  const born = new Date(now.getTime() - RISING_MAX_AGE_HOURS * HOUR_MS);
  const since = new Date(now.getTime() - RISING_WINDOW_HOURS * HOUR_MS);
  const posts = await Post.find({ status: 'active', createdAt: { $gte: born, $lte: now } }, { createdAt: 1, risingScore: 1 }).limit(5000).lean();
  const scores = new Map();
  if (posts.length) {
    const ids = posts.map((p) => p._id);
    const [events, votes, comments] = await Promise.all([
      Event.aggregate([
        { $match: { post: { $in: ids }, type: { $in: ['post_vote', 'post_comment'] }, at: { $gte: since, $lte: now } } },
        { $group: { _id: '$post', votes: { $sum: { $cond: [{ $and: [{ $eq: ['$type', 'post_vote'] }, { $ne: ['$value', 0] }] }, 1, 0] } }, comments: { $sum: { $cond: [{ $eq: ['$type', 'post_comment'] }, 1, 0] } } } },
      ]),
      Vote.aggregate([{ $match: { targetType: 'thread', targetId: { $in: ids }, updatedAt: { $gte: since, $lte: now } } }, { $group: { _id: '$targetId', n: { $sum: 1 } } }]),
      Comment.aggregate([{ $match: { post: { $in: ids }, status: 'active', createdAt: { $gte: since, $lte: now } } }, { $group: { _id: '$post', n: { $sum: 1 } } }]),
    ]);
    const ev = new Map(events.map((r) => [idStr(r._id), r]));
    const vt = new Map(votes.map((r) => [idStr(r._id), r.n]));
    const cm = new Map(comments.map((r) => [idStr(r._id), r.n]));
    const writes = [];
    for (const p of posts) {
      const id = idStr(p);
      const recentVotes = Math.max(ev.get(id)?.votes || 0, vt.get(id) || 0);
      const recentComments = Math.max(ev.get(id)?.comments || 0, cm.get(id) || 0);
      const s = risingScore({ recentVotes, recentComments, createdAt: p.createdAt, now });
      if (s > 0) scores.set(id, s);
      if (Math.abs((p.risingScore || 0) - s) > 1e-9) writes.push({ updateOne: { filter: { _id: p._id }, update: { $set: { risingScore: s } } } });
    }
    if (writes.length) await Post.bulkWrite(writes, { ordered: false });
  }
  await Post.updateMany({ risingScore: { $gt: 0 }, createdAt: { $lt: born } }, { $set: { risingScore: 0 } });
  risingCache = { at: Date.now(), scores };
  return scores;
}

// ------------------------------------------------------------------ scope

/**
 * The Mongo filter for a feed's scope (see the header). Returns null when the feed is empty by definition
 * (Home for someone with no Tables, friends or follows).
 */
export async function feedScope(viewer, feed) {
  const vid = viewer?._id ? viewer._id : null;
  const [hiddenTables, blocked, hiddenPosts] = await Promise.all([
    hiddenTableIds(viewer),
    vid ? blockedEitherWay(viewer) : new Set(),
    vid ? PostHide.find({ user: vid }, { post: 1 }).sort({ createdAt: -1 }).limit(MAX_HIDDEN).lean() : [],
  ]);
  const and = [{ status: 'active' }, { tables: { $nin: hiddenTables } }];
  const noInactive = await hideInactiveNewSpots();
  if (noInactive) and.push(noInactive);
  if (blocked.size) and.push(notBlockedFilter(blocked));
  if (hiddenPosts.length) and.push({ _id: { $nin: hiddenPosts.map((h) => h.post) } });

  if (feed === 'home') {
    if (!vid) return null;
    const [joined, friends, follows] = await Promise.all([
      joinedTableIds(vid),
      friendIdsOf(vid),
      Follow.find({ follower: vid }, { following: 1 }).lean(),
    ]);
    const people = [...new Set([...friends, ...follows.map((f) => idStr(f.following))])].filter((id) => !blocked.has(id)).map((id) => new ObjectId(id));
    const or = [];
    if (joined.length) or.push({ tables: { $in: joined } });
    if (people.length) or.push({ author: { $in: people }, isAnonymous: { $ne: true } });
    if (!or.length) return null;
    and.push({ $or: or });
  } else {
    const types = feed === 'popular' ? ['public'] : ['public', 'restricted'];
    const open = await Table.find({ type: { $in: types }, status: 'active' }, { _id: 1 }).lean();
    and.push({ tables: { $in: open.map((t) => t._id) } });
  }
  return { $and: and };
}

// ------------------------------------------------------------------ pages

/**
 * One page of a formula feed. viewer: user doc or null; feed: home | popular | all; sort: hot | new | top | rising.
 * Returns { items: PostCard[], nextCursor, newSince }. Throws { code: 'bad_cursor' } for a cursor from another feed.
 */
export async function formulaFeed({ viewer, feed, sort, time = 'all', cursor = null, now = new Date(), limit = FEED_PAGE_SIZE }) {
  const key = `${feed}|${sort}|${sort === 'top' ? time : ''}`;
  let c = null;
  if (cursor) {
    c = decodeCursor(cursor);
    if (!c || c.k !== key) throw badCursor();
  }
  const newSince = c?.ns ? new Date(c.ns) : now;
  const empty = { items: [], nextCursor: null, newSince: newSince.toISOString() };
  const scope = await feedScope(viewer, feed);
  if (!scope) return empty;

  let page;
  let next = null;
  if (sort === 'rising') {
    const scores = await risingScores({ now });
    if (!scores.size) return empty;
    const rows = await Post.find({ ...scope, _id: { $in: [...scores.keys()].map((id) => new ObjectId(id)) } }, { editHistory: 0 }).lean();
    rows.sort((a, b) => scores.get(idStr(b)) - scores.get(idStr(a)) || (idStr(a) < idStr(b) ? 1 : -1));
    const offset = Number.isInteger(c?.o) && c.o >= 0 ? c.o : 0;
    page = rows.slice(offset, offset + limit);
    if (offset + limit < rows.length) next = { k: key, ns: newSince.getTime(), o: offset + limit };
  } else {
    const field = SORT_FIELD[sort];
    const and = [...scope.$and];
    if (sort === 'top') {
      const start = timeWindowStart(time, now);
      if (start) and.push({ createdAt: { $gte: start } });
    }
    if (c && c.id && ObjectId.isValid(c.id) && c.v !== undefined) {
      const v = field === 'createdAt' ? new Date(c.v) : Number(c.v);
      and.push({ $or: [{ [field]: { $lt: v } }, { [field]: v, _id: { $lt: new ObjectId(c.id) } }] });
    }
    const rows = await Post.find({ $and: and }, { editHistory: 0 }).sort({ [field]: -1, _id: -1 }).limit(limit + 1).lean();
    page = rows.slice(0, limit);
    const last = page[page.length - 1];
    if (rows.length > limit && last) {
      next = { k: key, ns: newSince.getTime(), v: field === 'createdAt' ? new Date(last.createdAt).getTime() : last[field] ?? 0, id: idStr(last) };
    }
  }
  const items = await cardsForPosts(viewer, page);
  return { items, nextCursor: next ? encodeCursor(next) : null, newSince: newSince.toISOString() };
}

/**
 * How many posts arrived in a feed's scope after `since` (the "New posts" pill). The viewer's own posts don't count.
 * Capped at 99 (the pill shows "99+").
 */
export async function newPostCount({ viewer, feed = 'home', since }) {
  const scope = await feedScope(viewer, feed);
  if (!scope) return 0;
  const and = [...scope.$and, { createdAt: { $gt: since } }];
  if (viewer?._id) and.push({ author: { $ne: viewer._id } });
  return Post.countDocuments({ $and: and }, { limit: 99 });
}
