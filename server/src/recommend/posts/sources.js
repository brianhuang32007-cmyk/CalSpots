/**
 * Candidate sources for the Discussion For You pipeline, run in parallel (like home-mixer/sources: thunder =
 * in-network, phoenix = out-of-network retrieval). Each returns candidates { id, post, sources: [{ name, strength,
 * via }] }; the pipeline merges the same post from several sources into one candidate (mergeCandidates).
 *
 *   in-network      tables (joined Tables), friends, follows, friend_activity (friends commented / upvoted / saved)
 *   out-of-network  similar_tables (member overlap), spots (linked to saved / rated spots), class_tags,
 *                   popular (hottest across visible Tables), fresh (new posts still looking for a first audience)
 *
 * Every query is limited to posts the viewer may see (active, in a visible Table and in no hidden one, not named
 * posts by a blocked author: anonymous posts always pass), at most WINDOWS.maxAgeDays old and created before the snapshot. Filters check again.
 */
import mongoose from 'mongoose';
import { Post } from '../../models/Post.js';
import { Event } from '../../models/Discover.js';
import { SOURCES, WINDOWS } from './params.js';
import { DAY_MS, idOf } from '../util.js';

const oid = (id) => new mongoose.Types.ObjectId(String(id));
const HOUR_MS = 60 * 60 * 1000;
/** Everything a post card needs; edit history never leaves the database. */
export const POST_PROJECTION = { editHistory: 0 };

/** The visibility + age bounds every source shares. */
export function baseMatch(query) {
  return {
    status: 'active',
    ...(query.visibleSpots ? { $nor: [{ type: 'new_spot', spot: { $nin: query.visibleSpots.map(oid) } }] }
      : query.inactiveSpots?.length ? { $nor: [{ type: 'new_spot', spot: { $in: query.inactiveSpots.map(oid) } }] } : {}),
    createdAt: { $gte: new Date(query.now.getTime() - WINDOWS.maxAgeDays * DAY_MS), $lte: query.snapshotAt },
    tables: { $in: [...query.tables.keys()].map(oid), $nin: [...query.hiddenTables].map(oid) },
    ...(query.blockedIds?.size ? { $or: [{ isAnonymous: true }, { author: { $nin: [...query.blockedIds].map(oid) } }] } : {}),
  };
}

export const candidate = (post, name, strength = 1, via = null) => ({ id: idOf(post), post, sources: [{ name, strength, via }] });

/** Same post from several sources: one candidate listing every source. */
export function mergeCandidates(a, b) {
  return { ...a, sources: [...a.sources, ...b.sources] };
}
export const candidateKey = (c) => c.id;

const find = (query, extra, sort, limit) => Post.find({ ...baseMatch(query), ...extra }, POST_PROJECTION).sort(sort).limit(limit).lean();

/** Recent posts from Tables the viewer joined, hottest first. */
export const tablesSource = {
  name: 'tables',
  enabled: (q) => q.joined.size > 0,
  async fetch(query) {
    const ids = [...query.joined].filter((id) => query.tables.has(id)).map(oid);
    if (!ids.length) return [];
    const posts = await find(query, { tables: { ...baseMatch(query).tables, $in: ids } }, { hotScore: -1, _id: -1 }, SOURCES.tables.maxResults);
    return posts.map((p) => candidate(p, 'tables', 1, idOf((p.tables || []).find((t) => query.joined.has(idOf(t))))));
  },
};

/** Named (not anonymous) posts by friends. */
export const friendsSource = {
  name: 'friends',
  enabled: (q) => q.friends.size > 0,
  async fetch(query) {
    const ids = [...query.friends].filter((id) => !query.blockedIds.has(id)).map(oid);
    const posts = await find(query, { author: { $in: ids }, isAnonymous: { $ne: true } }, { createdAt: -1, _id: -1 }, SOURCES.friends.maxResults);
    return posts.map((p) => candidate(p, 'friends', 1, idOf(p.author)));
  },
};

/** Named posts by people the viewer follows. */
export const followsSource = {
  name: 'follows',
  enabled: (q) => q.follows.size > 0,
  async fetch(query) {
    const ids = [...query.follows].filter((id) => !query.blockedIds.has(id)).map(oid);
    const posts = await find(query, { author: { $in: ids }, isAnonymous: { $ne: true } }, { createdAt: -1, _id: -1 }, SOURCES.follows.maxResults);
    return posts.map((p) => candidate(p, 'follows', 1, idOf(p.author)));
  },
};

/** Posts friends commented on, upvoted or saved this week (from the Event log). */
export const friendActivitySource = {
  name: 'friend_activity',
  enabled: (q) => q.friends.size > 0,
  async fetch(query) {
    const since = new Date(query.now.getTime() - WINDOWS.friendActivityDays * DAY_MS);
    const rows = await Event.aggregate([
      { $match: { user: { $in: [...query.friends].map(oid) }, type: { $in: ['post_comment', 'post_vote', 'post_save'] }, post: { $type: 'objectId' }, at: { $gte: since, $lte: query.snapshotAt } } },
      { $match: { $or: [{ type: { $ne: 'post_vote' } }, { value: 1 }] } },
      { $group: { _id: '$post', friends: { $addToSet: '$user' } } },
      { $sort: { _id: -1 } },
      { $limit: SOURCES.friendActivity.maxResults * 2 },
    ]);
    if (!rows.length) return [];
    const count = new Map(rows.map((r) => [idOf(r._id), r.friends.length]));
    const posts = await find(query, { _id: { $in: rows.map((r) => r._id) } }, { hotScore: -1, _id: -1 }, SOURCES.friendActivity.maxResults);
    return posts.map((p) => candidate(p, 'friend_activity', 1 - Math.exp(-0.7 * (count.get(idOf(p)) || 1))));
  },
};

/** Posts in Tables most like the viewer's (member overlap, from similarTablesHydrator). */
export const similarTablesSource = {
  name: 'similar_tables',
  enabled: (q) => (q.similarTables?.length || 0) > 0,
  async fetch(query) {
    const top = query.similarTables.slice(0, SOURCES.similarTables.maxTables);
    const strength = new Map(top.map((t) => [t.id, t.strength]));
    const posts = await find(query, { tables: { ...baseMatch(query).tables, $in: top.map((t) => oid(t.id)) } }, { hotScore: -1, _id: -1 }, SOURCES.similarTables.maxResults);
    return posts.map((p) => {
      const via = (p.tables || []).map(idOf).find((t) => strength.has(t));
      return candidate(p, 'similar_tables', strength.get(via) || 0.3, via);
    });
  },
};

/** Posts linked to spots the viewer saved or rated well (threads that link the spot, and its new_spot post). */
export const spotsSource = {
  name: 'spots',
  enabled: (q) => q.interests.spots.size > 0,
  async fetch(query) {
    const ids = [...query.interests.spots].map(oid);
    const posts = await find(query, { $or: [{ spots: { $in: ids } }, { spot: { $in: ids } }] }, { hotScore: -1, _id: -1 }, SOURCES.spots.maxResults);
    return posts.map((p) => candidate(p, 'spots', 1, idOf((p.spots || []).find((s) => query.interests.spots.has(idOf(s))) || p.spot)));
  },
};

/** Posts tagged with one of the viewer's classes. */
export const classTagsSource = {
  name: 'class_tags',
  enabled: (q) => q.classTags.size > 0,
  async fetch(query) {
    const posts = await find(query, { classTagKey: { $in: [...query.classTags] } }, { hotScore: -1, _id: -1 }, SOURCES.classTags.maxResults);
    return posts.map((p) => candidate(p, 'class_tags', 1, p.classTagKey));
  },
};

/** The hottest posts across every public / restricted Table (the shared out-of-network list). */
export const popularSource = {
  name: 'popular',
  async fetch(query) {
    const open = [...query.tables.values()].filter((t) => t.type !== 'private').map((t) => t._id);
    const posts = await find(query, { tables: { ...baseMatch(query).tables, $in: open } }, { hotScore: -1, _id: -1 }, SOURCES.popular.maxResults);
    return posts.map((p, i) => candidate(p, 'popular', 1 - i / (2 * Math.max(1, posts.length))));
  },
};

/** New posts (≤ 24 h) few students have seen yet, so every post gets a first audience. */
export const freshSource = {
  name: 'fresh',
  async fetch(query) {
    const since = new Date(query.now.getTime() - WINDOWS.freshHours * HOUR_MS);
    const posts = await find(query, { createdAt: { $gte: since, $lte: query.snapshotAt } }, { createdAt: -1, _id: -1 }, SOURCES.fresh.maxResults * 3);
    if (!posts.length) return [];
    const seen = await Event.aggregate([
      { $match: { post: { $in: posts.map((p) => p._id) }, type: 'post_impression' } },
      { $group: { _id: '$post', users: { $addToSet: '$user' } } },
      { $project: { n: { $size: '$users' } } },
    ]);
    const n = new Map(seen.map((r) => [idOf(r._id), r.n]));
    return posts
      .filter((p) => (n.get(idOf(p)) || 0) < SOURCES.fresh.maxImpressions)
      .slice(0, SOURCES.fresh.maxResults)
      .map((p) => candidate(p, 'fresh', 1 - (n.get(idOf(p)) || 0) / SOURCES.fresh.maxImpressions));
  },
};

export const SOURCE_LIST = [
  tablesSource, friendsSource, followsSource, friendActivitySource,
  similarTablesSource, spotsSource, classTagsSource, popularSource, freshSource,
];

/** True when the candidate came from at least one in-network source. */
export const isInNetwork = (c) => c.sources.some((s) => SOURCES.inNetwork.includes(s.name));

/** The source that names the card's reason: highest priority × (0.5 + 0.5 × strength). */
export function strongestSource(c) {
  let best = null;
  let bestValue = -1;
  for (const s of c.sources) {
    const v = (SOURCES.priority[s.name] ?? 0.1) * (0.5 + 0.5 * (s.strength ?? 1));
    if (v > bestValue) { best = s; bestValue = v; }
  }
  return best;
}
