import { inactiveSpotIds, visibleSpotIds } from '../../lib/showcaseFilter.js';
import { showcaseOn } from '../../lib/showcase.js';
/**
 * Query hydration for the Discussion For You pipeline: everything about the viewer the later stages
 * need, loaded once per request (like home-mixer/query_hydrators). The first group runs in parallel; the
 * dependent ones run after it.
 *
 * Snapshot: reads of the viewer's own history (seen posts, events) and every candidate query are bounded
 * by `query.snapshotAt` (the time page 1 was built, carried in the cursor), so impressions logged while the
 * viewer scrolls page 1 don't reshuffle page 2. Hides made after the snapshot go to `hiddenLater` and are
 * dropped from later pages without moving anything else.
 */
import mongoose from 'mongoose';
import { User } from '../../models/User.js';
import { Table, TableMember } from '../../models/Table.js';
import { Post, Vote } from '../../models/Post.js';
import { Follow, PostHide, PostView } from '../../models/Social.js';
import { Event } from '../../models/Discover.js';
import { Review } from '../../models/Activity.js';
import { spotSaveRows } from '../../lib/saves.js';
import { friendIdsOf, blockedEitherWay } from '../../lib/friends.js';
import { hiddenTableIds, isBanActive } from '../../lib/tables.js';
import { POST_VIEW_TTL_DAYS } from '../../models/Social.js';
import { AFFINITY, SOURCES, WINDOWS } from './params.js';
import { DAY_MS, idOf } from '../util.js';

const oid = (id) => (mongoose.isValidObjectId(id) ? new mongoose.Types.ObjectId(String(id)) : null);
const TABLE_FIELDS = {
  handle: 1, handleLower: 1, displayName: 1, description: 1, icon: 1, type: 1, category: 1, memberCount: 1, onlineCount: 1,
  status: 1, lastPostAt: 1, weeklyGrowth: 1, isSystem: 1, homeSpot: 1, homeBuilding: 1,
};

/**
 * The viewer, blocks (both ways), Tables (joined / banned / hidden for them), friends and follows.
 * tables: Map id → lean Table for every active Table the viewer may see (public, restricted, joined private).
 */
export const accessHydrator = {
  name: 'access',
  async hydrate(query) {
    const vid = oid(query.viewerId);
    const user = vid ? await User.findById(vid).select('firstName lastName username displayName blocked createdAt').lean() : null;
    const [blocked, members, hidden, friends, follows, tables] = await Promise.all([
      user ? blockedEitherWay(user) : new Set(),
      vid ? TableMember.find({ user: vid, status: { $in: ['active', 'banned'] } }, { table: 1, status: 1, banUntil: 1, role: 1 }).lean() : [],
      hiddenTableIds(user),
      vid ? friendIdsOf(vid) : [],
      vid ? Follow.find({ follower: vid }, { following: 1 }).lean() : [],
      Table.find({ status: 'active' }, TABLE_FIELDS).limit(5000).lean(),
    ]);
    const hiddenTables = new Set(hidden.map(idOf));
    const joined = new Set(members.filter((m) => m.status === 'active').map((m) => idOf(m.table)));
    const banned = new Set(members.filter((m) => m.status === 'banned' && isBanActive(m)).map((m) => idOf(m.table)));
    const visible = new Map(tables.filter((t) => !hiddenTables.has(idOf(t)) && (t.type !== 'private' || joined.has(idOf(t)))).map((t) => [idOf(t), t]));
    const inactiveSpots = (await inactiveSpotIds()).map(idOf);
    const visibleSpots = showcaseOn() ? (await visibleSpotIds()).map(idOf) : null; // simple mode: deleted spots' posts disappear
    return {
      inactiveSpots,
      visibleSpots,
      viewer: { id: idOf(vid), exists: !!user, doc: user, createdAt: user?.createdAt || null },
      blockedIds: blocked,
      joined,
      banned,
      hiddenTables,
      tables: visible,
      friends: new Set(friends.map(idOf)),
      follows: new Set(follows.map((f) => idOf(f.following))),
    };
  },
};

/**
 * What the viewer did with posts: hidden posts, seen posts (PostView, ≤ snapshot), and per-Table / per-author
 * affinity from their own Events, votes and saves in the last WINDOWS.historyDays.
 */
export const historyHydrator = {
  name: 'history',
  async hydrate(query) {
    const vid = oid(query.viewerId);
    const empty = {
      hidden: new Set(), hiddenLater: new Set(), seen: new Map(),
      tableActions: new Map(), authorActions: new Map(), tableNegative: new Map(), authorNegative: new Map(),
      ownClassTags: new Set(),
    };
    if (!vid) return { history: empty };
    const since = new Date(query.now.getTime() - WINDOWS.historyDays * DAY_MS);
    const seenSince = new Date(query.now.getTime() - POST_VIEW_TTL_DAYS * DAY_MS);
    const [hides, views, events, downvotes, own] = await Promise.all([
      PostHide.find({ user: vid }, { post: 1, createdAt: 1 }).lean(),
      PostView.find({ user: vid, seenAt: { $gte: seenSince } }, { post: 1, seenAt: 1, opened: 1 }).lean(),
      Event.find({ user: vid, post: { $ne: null }, at: { $gte: since, $lte: query.snapshotAt } }, { post: 1, type: 1, value: 1 }).sort({ at: -1 }).limit(2000).lean(),
      Vote.find({ user: vid, targetType: 'thread', value: -1, updatedAt: { $gte: since } }, { targetId: 1 }).limit(500).lean(),
      Post.find({ author: vid, createdAt: { $gte: since } }, { classTagKey: 1 }).limit(200).lean(),
    ]);
    const h = empty;
    for (const x of hides) (x.createdAt && x.createdAt > query.snapshotAt ? h.hiddenLater : h.hidden).add(idOf(x.post));
    // A view made after the snapshot (the viewer is scrolling page 1 right now) doesn't count for later pages.
    for (const v of views) {
      if (v.seenAt <= query.snapshotAt) h.seen.set(idOf(v.post), { opened: !!v.opened, seenAt: v.seenAt });
      else if (v.opened) h.seen.set(idOf(v.post), { opened: true, seenAt: v.seenAt });
    }
    for (const p of own) if (p.classTagKey) h.ownClassTags.add(p.classTagKey);

    // Affinity: weight each past action, attribute it to the post's Tables and (named) author.
    const postIds = [...new Set([...events.map((e) => idOf(e.post)), ...downvotes.map((v) => idOf(v.targetId)), ...hides.map((x) => idOf(x.post))])];
    if (postIds.length) {
      const posts = await Post.find({ _id: { $in: postIds.map(oid) } }, { tables: 1, author: 1, isAnonymous: 1 }).lean();
      const byId = new Map(posts.map((p) => [idOf(p), p]));
      const add = (map, key, w) => map.set(key, (map.get(key) || 0) + w);
      const attribute = (postId, w, tableMap, authorMap) => {
        const p = byId.get(postId);
        if (!p) return;
        for (const t of p.tables || []) add(tableMap, idOf(t), w);
        if (p.author && !p.isAnonymous) add(authorMap, idOf(p.author), w);
      };
      for (const e of events) {
        if (e.type === 'post_vote' && !(e.value > 0)) continue; // downvotes are counted from Vote below
        const pos = AFFINITY.weights[e.type];
        if (pos) attribute(idOf(e.post), pos, h.tableActions, h.authorActions);
        const neg = AFFINITY.negativeWeights[e.type];
        if (neg) attribute(idOf(e.post), neg, h.tableNegative, h.authorNegative);
      }
      // Hides are also rows in PostHide (the source of truth); count each hidden post once.
      const hiddenEvents = new Set(events.filter((e) => e.type === 'post_hide').map((e) => idOf(e.post)));
      for (const x of hides) if (!hiddenEvents.has(idOf(x.post))) attribute(idOf(x.post), AFFINITY.negativeWeights.post_hide, h.tableNegative, h.authorNegative);
      for (const v of downvotes) attribute(idOf(v.targetId), AFFINITY.negativeWeights.downvote, h.tableNegative, h.authorNegative);
    }
    return { history: h };
  },
};

/** Spots the viewer saved or rated 4+ (for the linked-spots source). */
export const interestsHydrator = {
  name: 'interests',
  async hydrate(query) {
    const vid = oid(query.viewerId);
    if (!vid) return { interests: { spots: new Set() } };
    const [saves, reviews] = await Promise.all([
      spotSaveRows({ user: vid }, { limit: SOURCES.spots.maxSpots }),
      Review.find({ user: vid, rating: { $gte: 4 } }, { spot: 1 }).sort({ createdAt: -1 }).limit(SOURCES.spots.maxSpots).lean(),
    ]);
    return { interests: { spots: new Set([...saves, ...reviews].map((r) => idOf(r.spot))) } };
  },
};

export const QUERY_HYDRATORS = [accessHydrator, historyHydrator, interestsHydrator];

/**
 * Class tags the viewer cares about: the tags of their own recent posts plus the handles of class Tables they
 * joined ("t/Econ101A" ↔ class tag "ECON 101A", key "econ101a").
 */
export const classTagsHydrator = {
  name: 'class_tags',
  hydrate(query) {
    const tags = new Set(query.history.ownClassTags);
    for (const id of query.joined) {
      const t = query.tables.get(id);
      if (t?.category === 'class') tags.add(t.handleLower.replace(/[^a-z0-9]/g, ''));
    }
    return { classTags: tags };
  },
};

/**
 * Tables like the viewer's (x-algorithm's "similar" retrieval, done with member overlap): for the people who share
 * a Table with the viewer, count their other Tables. strength = shared members / sqrt(tablemates * Table size), so a
 * small Table most of your Table-mates joined beats a huge one a few of them did. Also counts friends per Table
 * (blender reasons: "3 friends are members"). Only Tables the viewer may see and hasn't joined.
 */
export const similarTablesHydrator = {
  name: 'similar_tables',
  async hydrate(query) {
    const vid = oid(query.viewerId);
    const joinedIds = [...query.joined].map(oid);
    const [mates, friendRows] = await Promise.all([
      joinedIds.length
        ? TableMember.distinct('user', { table: { $in: joinedIds }, status: 'active', user: { $ne: vid } })
        : [],
      query.friends.size ? TableMember.find({ user: { $in: [...query.friends].map(oid) }, status: 'active' }, { table: 1 }).limit(5000).lean() : [],
    ]);
    const friendsIn = new Map();
    for (const r of friendRows) friendsIn.set(idOf(r.table), (friendsIn.get(idOf(r.table)) || 0) + 1);
    const shared = new Map();
    if (mates.length) {
      const rows = await TableMember.aggregate([
        { $match: { user: { $in: mates.slice(0, 5000) }, status: 'active', table: { $nin: joinedIds } } },
        { $group: { _id: '$table', n: { $sum: 1 } } },
      ]);
      rows.forEach((r) => shared.set(idOf(r._id), r.n));
    }
    const out = [];
    for (const [id, n] of shared) {
      const t = query.tables.get(id);
      if (!t || t.type === 'private' || query.joined.has(id) || query.banned.has(id) || n < SOURCES.similarTables.minSharedMembers) continue;
      out.push({ id, shared: n, strength: Math.min(1, n / Math.sqrt(Math.max(1, mates.length) * Math.max(1, t.memberCount || n))) });
    }
    out.sort((a, b) => b.strength - a.strength || b.shared - a.shared || (a.id < b.id ? -1 : 1));
    return { similarTables: out, friendsInTable: friendsIn };
  },
};

export const DEPENDENT_QUERY_HYDRATORS = [classTagsHydrator, similarTablesHydrator];
