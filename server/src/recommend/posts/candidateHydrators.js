/**
 * Candidate hydration (like home-mixer/candidate_hydrators): facts about each post the filters and scorers
 * read, written to candidate.hyd. Post cards themselves (author, Table, counts, spots, my vote / save) are built
 * by the one post serializer (lib/discussPosts.js postCards) after selection, so nothing here is shown as is.
 */
import mongoose from 'mongoose';
import { User } from '../../models/User.js';
import { Post, Comment } from '../../models/Post.js';
import { Event } from '../../models/Discover.js';
import { MULTIPLIERS, WINDOWS } from './params.js';
import { DAY_MS, idOf } from '../util.js';

const HOUR_MS = 60 * 60 * 1000;
const ids = (candidates) => candidates.map((c) => c.post._id);
const ensure = (c) => (c.hyd ||= {});

/** Home Table (the first visible one) and every visible Table of the post. */
export const tablesHydrator = {
  name: 'tables',
  hydrate(query, candidates) {
    for (const c of candidates) {
      const h = ensure(c);
      const all = (c.post.tables || []).map(idOf);
      h.tableIds = all;
      h.homeTable = all.find((t) => query.tables.has(t)) || all[0] || null;
      h.inJoined = all.some((t) => query.joined.has(t));
    }
    return candidates;
  },
};

/** Authors: deactivated or not, and whether they're new (few posts) for the cold-start boost. */
export const authorsHydrator = {
  name: 'authors',
  async hydrate(query, candidates) {
    const authorIds = [...new Set(candidates.map((c) => idOf(c.post.author)).filter(Boolean))];
    if (!authorIds.length) return candidates;
    const oids = authorIds.map((id) => new mongoose.Types.ObjectId(id));
    const [users, counts] = await Promise.all([
      User.find({ _id: { $in: oids } }, { deactivatedAt: 1 }).lean(),
      Post.aggregate([{ $match: { author: { $in: oids }, status: { $ne: 'deleted' } } }, { $group: { _id: '$author', n: { $sum: 1 } } }]),
    ]);
    const byId = new Map(users.map((u) => [idOf(u), u]));
    const postCount = new Map(counts.map((r) => [idOf(r._id), r.n]));
    for (const c of candidates) {
      const h = ensure(c);
      const a = idOf(c.post.author);
      const u = a ? byId.get(a) : null;
      h.authorMissing = !!a && (!u || !!u.deactivatedAt);
      h.newAuthor = !!u && !c.post.isAnonymous && (postCount.get(a) || 0) <= MULTIPLIERS.newAuthorMaxPosts;
    }
    return candidates;
  },
};

/**
 * Engagement from the Event log: recent votes / comments (velocity, WINDOWS.velocityHours) and how many students
 * have been shown the post (impressions, for the new-author boost). Bounded by the snapshot.
 */
export const engagementHydrator = {
  name: 'engagement',
  async hydrate(query, candidates) {
    if (!candidates.length) return candidates;
    const since = new Date(query.now.getTime() - WINDOWS.velocityHours * HOUR_MS);
    const rows = await Event.aggregate([
      { $match: { post: { $in: ids(candidates) }, type: { $in: ['post_vote', 'post_comment', 'post_impression'] }, at: { $lte: query.snapshotAt } } },
      {
        $group: {
          _id: '$post',
          votes: { $sum: { $cond: [{ $and: [{ $eq: ['$type', 'post_vote'] }, { $ne: ['$value', 0] }, { $gte: ['$at', since] }] }, 1, 0] } },
          comments: { $sum: { $cond: [{ $and: [{ $eq: ['$type', 'post_comment'] }, { $gte: ['$at', since] }] }, 1, 0] } },
          viewers: { $addToSet: { $cond: [{ $eq: ['$type', 'post_impression'] }, '$user', '$$REMOVE'] } },
        },
      },
    ]);
    const byId = new Map(rows.map((r) => [idOf(r._id), r]));
    for (const c of candidates) {
      const r = byId.get(c.id);
      const h = ensure(c);
      h.recentVotes = r?.votes || 0;
      h.recentComments = r?.comments || 0;
      h.velocity = h.recentVotes + 2 * h.recentComments;
      h.impressions = r?.viewers?.length || 0;
    }
    return candidates;
  },
};

/**
 * Friends' activity on each post this week: how many friends commented / upvoted / saved (a signal), and which
 * friends wrote a named, visible comment (the only friend activity a reason may name: upvotes and saves are
 * private, and anonymous comments must never be tied to a person).
 */
export const socialHydrator = {
  name: 'social',
  enabled: (q) => q.friends.size > 0,
  async hydrate(query, candidates) {
    if (!candidates.length) return candidates;
    const friends = [...query.friends].filter((id) => !query.blockedIds.has(id)).map((id) => new mongoose.Types.ObjectId(id));
    const since = new Date(query.now.getTime() - WINDOWS.friendActivityDays * DAY_MS);
    const [events, comments] = await Promise.all([
      Event.aggregate([
        { $match: { post: { $in: ids(candidates) }, user: { $in: friends }, type: { $in: ['post_comment', 'post_vote', 'post_save'] }, at: { $gte: since, $lte: query.snapshotAt } } },
        { $match: { $or: [{ type: { $ne: 'post_vote' } }, { value: 1 }] } },
        { $group: { _id: '$post', users: { $addToSet: '$user' } } },
      ]),
      Comment.find({ post: { $in: ids(candidates) }, author: { $in: friends }, isAnonymous: { $ne: true }, status: 'active', createdAt: { $gte: since, $lte: query.snapshotAt } }, { post: 1, author: 1 })
        .sort({ createdAt: -1 }).limit(2000).lean(),
    ]);
    const counts = new Map(events.map((r) => [idOf(r._id), r.users.length]));
    const commenters = new Map();
    for (const cm of comments) {
      const k = idOf(cm.post);
      if (!commenters.has(k)) commenters.set(k, []);
      if (!commenters.get(k).includes(idOf(cm.author))) commenters.get(k).push(idOf(cm.author));
    }
    for (const c of candidates) {
      const h = ensure(c);
      h.friendCommenters = commenters.get(c.id) || [];
      h.friendEngaged = Math.max(counts.get(c.id) || 0, h.friendCommenters.length);
    }
    return candidates;
  },
};

export const CANDIDATE_HYDRATORS = [tablesHydrator, authorsHydrator, engagementHydrator, socialHydrator];
