import mongoose from 'mongoose';
import { SOURCE_COMMUNITY } from '../../../shared/spotSource.js';
import { User } from '../models/User.js';
import { Spot } from '../models/Spot.js';
import { Review } from '../models/Activity.js';
import { Event, HiddenSpot } from '../models/Discover.js';
import { Save } from '../models/Save.js';
import { Collection, COLLECTION_LIMITS } from '../models/Collection.js';
import { Thread, Comment, Vote, Report, SpotEdit } from '../models/Post.js';
import { Table } from '../models/Table.js';
import { PostFollow, PostView, PostHide } from '../models/Social.js';
import { createSpotWithPost } from '../lib/discussSpots.js';
import { insertSaves, deleteSavesWhere } from '../lib/saves.js';
import { recountPost } from '../lib/migrations.js';
import { hotScore, childPath, depthOfPath, wilsonLowerBound } from '../discuss/contract.js';

/*
 * Demo COMMUNITY spots (docs/map-plan.md 1.1-1.2): about a dozen places "posted by students" so the map's Community
 * filter, Discussion's New spot posts and Discover have something to show until real students post. Official spots
 * (the built-in seed) are never touched. Everything here is isDemo: true and removed by clearCommunitySpots(), which
 * clearDemo() calls (`npm run clear:demo`).
 *
 * No opening hours are set (nobody told us any). Coordinates sit on or next to the named building.
 * Each spot is created with createSpotWithPost (the same helper real posting uses), so the spot, its "New spot"
 * post, the poster's review and the Table counts are written together; timestamps are then spread over ~60 days.
 */

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;

function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    pick: (list) => list[Math.floor(next() * list.length)],
    chance: (p) => next() < p,
    shuffle: (list) => {
      const out = [...list];
      for (let i = out.length - 1; i > 0; i -= 1) {
        const j = Math.floor(next() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    },
  };
}

/**
 * The demo community spots. by: first name of the demo student who "posted" it. daysAgo: when. buzz: how much
 * attention it gets (reviews, saves, events scale with it). Coordinates are the official seed spot / building next to it
 * plus a small offset (seed.js), or the building's known position.
 */
export const COMMUNITY_SPOTS = [
  { name: 'Moffitt 5th floor window desks', category: 'library', features: ['silent', 'outlets', 'wifi', 'desks', 'natural_light'], lat: 37.87284, lng: -122.26072, building: 'Moffitt Library', floorOrRoom: '5th floor', by: 'Jordan', daysAgo: 58, buzz: 3, description: 'The row of single desks along the windows. Quieter than 4th floor and people leave around dinner.' },
  { name: 'Heyns Reading Room (Doe)', category: 'library', features: ['silent', 'desks', 'natural_light', 'cal_id'], lat: 37.87251, lng: -122.25938, building: 'Doe Library', floorOrRoom: 'Heyns Reading Room', by: 'Aaliyah', daysAgo: 52, buzz: 3, description: 'Smaller and calmer than the North Reading Room. Go in the morning for a seat.' },
  { name: 'Wheeler Hall front steps and benches', category: 'outdoor', features: ['talking', 'natural_light'], lat: 37.87103, lng: -122.25891, building: 'Wheeler Hall', floorOrRoom: '', by: 'Sofia', daysAgo: 47, buzz: 1, description: 'Good for reading between lectures when it is sunny. No outlets, so charge first.' },
  { name: 'Wurster courtyard', category: 'courtyard', features: ['talking', 'natural_light', 'wifi'], lat: 37.87066, lng: -122.25478, building: 'Wurster Hall', floorOrRoom: '', by: 'Hana', daysAgo: 41, buzz: 2, description: 'Concrete benches and some tables outside the architecture building. Studio people sketch here.' },
  { name: 'Sutardja Dai atrium corner couches', category: 'lounge', features: ['couches', 'outlets', 'wifi', 'talking'], lat: 37.87493, lng: -122.25826, building: 'Sutardja Dai Hall', floorOrRoom: '', by: 'Priya', daysAgo: 36, buzz: 2, description: 'A few couches in the corner of the atrium by the windows. Good for a group project, a bit echoey.' },
  { name: 'Wozniak Lounge', category: 'lounge', features: ['couches', 'outlets', 'wifi', 'talking'], lat: 37.87571, lng: -122.25879, building: 'Soda Hall', floorOrRoom: 'Wozniak Lounge', by: 'Ethan', daysAgo: 31, buzz: 3, description: 'CS lounge in Soda with couches and tables. Gets busy before project deadlines.' },
  { name: 'Law school courtyard benches', category: 'courtyard', features: ['natural_light', 'wifi', 'talking'], lat: 37.86984, lng: -122.25346, building: 'Berkeley Law', floorOrRoom: '', by: 'Fatima', daysAgo: 26, buzz: 1, description: 'Benches in the middle of Berkeley Law. Quiet in the afternoon, a lot fewer people than Sproul.' },
  { name: 'Cafe Milano (Telegraph and Bancroft)', category: 'cafe', features: ['wifi', 'talking', 'food'], lat: 37.86855, lng: -122.25876, building: '', floorOrRoom: '', by: 'Mateo', daysAgo: 21, buzz: 3, description: 'Corner cafe with long tables. Fine for a couple of hours with a laptop, loud at lunch.' },
  { name: 'Peet’s on Walnut and Vine', category: 'cafe', features: ['wifi', 'outlets', 'food'], lat: 37.8801, lng: -122.2692, building: '', floorOrRoom: '', by: 'Chloe', daysAgo: 16, buzz: 2, description: 'Window bar seats with outlets, a short walk from Northside. Fills up on weekend mornings.' },
  { name: 'Bench row by Strawberry Creek at Sather Gate', category: 'outdoor', features: ['view', 'natural_light', 'talking'], lat: 37.87044, lng: -122.25957, building: '', floorOrRoom: '', by: 'Isabella', daysAgo: 11, buzz: 1, description: 'Shady benches along the creek, a few steps off Sproul. Nice for readings when it is not foggy.' },
  { name: 'VLSB atrium tables', category: 'lounge', features: ['wifi', 'talking', 'natural_light'], lat: 37.87142, lng: -122.26262, building: 'Valley Life Sciences Building', floorOrRoom: '', by: 'Maya', daysAgo: 6, buzz: 2, description: 'Tables near the entrance under the dinosaur skeleton. Good for bio problem sets with a friend.' },
  { name: 'I-House lobby couches', category: 'lounge', features: ['couches', 'wifi', 'talking'], lat: 37.86958, lng: -122.25232, building: 'International House', floorOrRoom: '', by: 'Daniel', daysAgo: 2, buzz: 1, description: 'Couches and a few tables in the lobby. Check at the front desk if you are not a resident.' },
];

const REVIEW_TEXT = {
  high: ['Found a seat both times I went.', 'Quiet enough to get real work done.', 'Underrated. Going back this week.', 'Easy to find, rarely crowded.', 'Good spot between classes.', 'Better than the usual places.', 'Came here for a midterm and it worked.'],
  mid: ['Fine, nothing special.', 'Okay if the others are full.', 'Gets loud around noon.', 'Decent, but not many outlets.', 'Works for an hour or so.'],
  low: ['Too crowded when I went.', 'Hard to focus here.', 'Cold and not much seating.'],
};
const POST_COMMENTS = [
  'Thanks, I did not know about this one.',
  'Been here, can confirm.',
  'Is it usually crowded after 5?',
  'Going to try this tomorrow.',
  'Good find. Bringing my study group.',
  'Are there outlets?',
  'Saved. Close to my 2pm lecture.',
  'Nice, a lot quieter than the usual spots.',
];
const REPLIES = ['Not really, mostly empty after dinner.', 'A couple near the wall, not many.', 'Yes, go early.', 'Depends on the day, but usually fine.'];

const idOf = (v) => String(v._id ?? v);

/** Recomputes postCount / lastPostAt for Tables (after posts were added or removed). */
async function recountTables(tableIds) {
  for (const id of tableIds) {
    const [n, last] = await Promise.all([
      Thread.countDocuments({ tables: id, status: 'active' }),
      Thread.findOne({ tables: id, status: 'active' }, { createdAt: 1 }).sort({ createdAt: -1 }).lean(),
    ]);
    await Table.updateOne({ _id: id }, { $set: { postCount: n, lastPostAt: last?.createdAt || null } });
  }
}

/**
 * Creates the demo community spots and the activity on them: a New spot post each (comments, votes), reviews,
 * saves and Discover events. Needs the demo students. Returns counts.
 */
export async function seedCommunitySpots({ now = new Date(), seed = 2026 } = {}) {
  const empty = { spots: 0, posts: 0, reviews: 0, saves: 0, comments: 0, votes: 0, events: 0 };
  const users = await User.find({ isDemo: true }).sort({ createdAt: 1, _id: 1 }).lean();
  if (users.length < 4) return empty;
  const r = rng(seed + 31);
  const byFirst = new Map();
  for (const u of users) if (!byFirst.has(u.firstName)) byFirst.set(u.firstName, u);
  const out = { ...empty };
  const events = [];
  const saveRows = [];
  const reviews = [];
  const comments = [];
  const votes = [];
  const tableIds = new Map();
  const postIds = [];

  for (let i = 0; i < COMMUNITY_SPOTS.length; i += 1) {
    const def = COMMUNITY_SPOTS[i];
    const poster = byFirst.get(def.by) || users[i % users.length];
    const createdAt = new Date(Math.min(now.getTime() - 30 * MINUTE, now.getTime() - def.daysAgo * DAY - r.int(0, 10) * HOUR));
    const others = r.shuffle(users.filter((u) => idOf(u) !== idOf(poster)));
    const at = (minHours, maxHours) => new Date(Math.min(now.getTime() - 5 * MINUTE, createdAt.getTime() + r.int(minHours * 60, maxHours * 60) * MINUTE));
    const ratingFor = () => {
      const x = r.next();
      return x < 0.06 ? 2 : x < 0.28 ? 3 : x < 0.62 ? 4 : 5;
    };
    const reviewText = (rating) => (r.chance(0.55) ? r.pick(REVIEW_TEXT[rating >= 4 ? 'high' : rating === 3 ? 'mid' : 'low']) : '');

    // The poster's own review (most people leave one when they add a spot).
    const posterRating = r.chance(0.7) ? r.int(4, 5) : 0;
    const created = await createSpotWithPost(
      {
        name: def.name, category: def.category, features: def.features, location: { type: 'Point', coordinates: [def.lng, def.lat] },
        building: def.building, floorOrRoom: def.floorOrRoom, description: def.description, isDemo: true,
      },
      { user: poster, review: posterRating ? { rating: posterRating, text: r.chance(0.6) ? r.pick(REVIEW_TEXT.high) : '' } : null }
    );
    const spotId = created.spot._id;
    const post = created.post;
    postIds.push(post._id);
    for (const t of post.tables || []) tableIds.set(idOf(t), t);
    out.spots += 1;
    out.posts += 1;

    // Reviews by others: 1-2 on a quiet spot, up to ~7 on a busy one.
    const reviewers = others.slice(0, r.int(def.buzz, def.buzz * 2 + 1));
    const ratings = posterRating ? [posterRating] : [];
    const posterReviewAt = at(0, 2);
    if (posterRating) {
      await Review.collection.updateMany({ spot: spotId, user: poster._id }, { $set: { isDemo: true, createdAt: posterReviewAt, updatedAt: posterReviewAt } });
      out.reviews += 1;
      events.push({ user: poster._id, spot: spotId, type: 'rate', at: posterReviewAt, isDemo: true, surface: 'details', ms: null });
    }
    for (const u of reviewers) {
      const rating = ratingFor();
      const when = at(2, 24 * Math.max(2, Math.min(def.daysAgo, 40)));
      reviews.push({ spot: spotId, user: u._id, rating, text: reviewText(rating), anonymous: false, isDemo: true, createdAt: when, updatedAt: when });
      ratings.push(rating);
      events.push({ user: u._id, spot: spotId, type: 'rate', at: when, isDemo: true, surface: 'details', ms: null });
    }

    // Saves: some reviewers, some who only looked.
    const savers = others.slice(0, Math.min(others.length, r.int(def.buzz, def.buzz * 2 + 2)));
    if (r.chance(0.5)) savers.push(poster);
    for (const u of new Set(savers)) {
      const when = at(1, 24 * 20);
      saveRows.push({ user: u._id, targetType: 'spot', target: spotId, isDemo: true, createdAt: when, updatedAt: when });
      events.push({ user: u._id, spot: spotId, type: 'open', at: new Date(when.getTime() - MINUTE), isDemo: true, surface: 'discover', ms: null });
      events.push({ user: u._id, spot: spotId, type: 'save', at: when, isDemo: true, surface: 'details', ms: null });
    }

    // Views: impressions and opens in Discover and on the map, more for busy spots.
    for (const u of others.slice(0, Math.min(others.length, 6 + def.buzz * 3))) {
      const when = at(1, 24 * 25);
      events.push({ user: u._id, spot: spotId, type: 'impression', at: when, isDemo: true, surface: 'discover', ms: null });
      if (r.chance(0.6)) {
        events.push({ user: u._id, spot: spotId, type: 'open', at: new Date(when.getTime() + 3000), isDemo: true, surface: r.chance(0.5) ? 'map' : 'discover', ms: null });
        if (r.chance(0.4)) events.push({ user: u._id, spot: spotId, type: 'dwell', at: new Date(when.getTime() + 30000), isDemo: true, surface: 'details', ms: r.int(8, 80) * 1000 });
      }
    }

    // The New spot post: a few comments (one with a reply from the poster) and votes.
    const talkers = r.shuffle(others);
    const topLevel = [];
    const nComments = r.int(0, Math.min(def.buzz + 1, 4));
    let clock = createdAt.getTime();
    const addComment = (author, text, parent) => {
      clock = Math.min(clock + r.int(10, 60 * 18) * MINUTE, now.getTime() - 2 * MINUTE);
      const id = new mongoose.Types.ObjectId();
      const path = childPath(parent?.path || '', id);
      const voters = r.shuffle(users.filter((u) => idOf(u) !== idOf(author))).slice(0, r.int(0, 4));
      const when = new Date(clock);
      voters.forEach((v) => votes.push({ user: v._id, targetType: 'comment', targetId: id, value: 1, isDemo: true, createdAt: when, updatedAt: when }));
      const doc = {
        _id: id, parentType: 'thread', parentId: post._id, post: post._id, replyTo: parent?._id || null, parent: parent?._id || null, path, depth: depthOfPath(path),
        author: author._id, isAnonymous: false, text, photo: null, spot: null, mentions: [],
        upvotes: voters.length, downvotes: 0, score: voters.length, bestScore: wilsonLowerBound(voters.length, 0), controversy: 0,
        status: 'active', removed: null, reportCount: 0, editedAt: null, editHistory: [], isDemo: true, createdAt: when, updatedAt: when,
      };
      comments.push(doc);
      return doc;
    };
    for (let k = 0; k < nComments; k += 1) {
      const text = POST_COMMENTS[(i + k * 3) % POST_COMMENTS.length];
      const c = addComment(talkers[k], text, null);
      topLevel.push({ c, text });
    }
    const question = topLevel.find((x) => /\?$/.test(x.text));
    if (question) addComment(poster, r.pick(REPLIES), question.c);

    const pool = others;
    const ups = Math.min(pool.length, r.int(def.buzz + 1, def.buzz * 3 + 3));
    const downs = r.chance(0.25) ? 1 : 0;
    pool.slice(0, ups).forEach((v) => votes.push({ user: v._id, targetType: 'thread', targetId: post._id, value: 1, isDemo: true, createdAt: at(0, 24), updatedAt: at(0, 24) }));
    pool.slice(ups, ups + downs).forEach((v) => votes.push({ user: v._id, targetType: 'thread', targetId: post._id, value: -1, isDemo: true, createdAt: at(0, 24), updatedAt: at(0, 24) }));
    const postComments = comments.filter((c) => idOf(c.post) === idOf(post._id));
    const lastActivity = postComments.reduce((m, c) => (c.createdAt > m ? c.createdAt : m), createdAt);
    await Thread.collection.updateOne({ _id: post._id }, { $set: {
      isDemo: true, createdAt, updatedAt: createdAt, lastActivityAt: lastActivity, upvotes: ups, downvotes: downs, score: ups - downs,
      hotScore: hotScore(ups, downs, createdAt), commentCount: postComments.length,
    } });
    await PostFollow.collection.updateMany({ post: post._id }, { $set: { isDemo: true } });

    // Rating summary on the spot (the app reads live reviews; these fields feed older code paths), and its dates.
    const avg = ratings.length ? Math.round((ratings.reduce((s, x) => s + x, 0) / ratings.length) * 10) / 10 : 0;
    await Spot.collection.updateOne({ _id: spotId }, { $set: { createdAt, updatedAt: createdAt, avgRating: avg, ratingCount: ratings.length } });
  }

  if (reviews.length) await Review.insertMany(reviews, { ordered: false });
  out.reviews += reviews.length;
  out.saves = await insertSaves(saveRows); // keeps Spot.saveCount right
  if (comments.length) await Comment.insertMany(comments, { ordered: false });
  for (let k = 0; k < votes.length; k += 1000) await Vote.insertMany(votes.slice(k, k + 1000), { ordered: false });
  for (const id of postIds) await recountPost(id);
  for (let k = 0; k < events.length; k += 1000) await Event.insertMany(events.slice(k, k + 1000), { ordered: false });
  await recountTables([...tableIds.values()]);
  out.comments = comments.length;
  out.votes = votes.length;
  out.events = events.length;
  return out;
}

/**
 * After the demo collections exist (seedDemoSaves): puts a few saved community spots into demo collections of the
 * students who saved them, the way a student files a new find. Returns how many were added.
 */
export async function addCommunitySpotsToDemoCollections({ seed = 2026 } = {}) {
  const r = rng(seed + 47);
  const spotIds = (await Spot.find({ isDemo: true, source: SOURCE_COMMUNITY }, { _id: 1 }).lean()).map((s) => s._id);
  if (!spotIds.length) return 0;
  const saves = await Save.find({ targetType: 'spot', target: { $in: spotIds }, isDemo: true }, { user: 1, target: 1, collections: 1 }).sort({ _id: 1 }).lean();
  let added = 0;
  const touched = new Set();
  for (const s of saves) {
    if (!r.chance(0.3)) continue;
    const cols = await Collection.find({ user: s.user, isDemo: true, _id: { $nin: s.collections || [] }, spotCount: { $lt: COLLECTION_LIMITS.spots } }, { _id: 1 }).sort({ _id: 1 }).lean();
    if (!cols.length) continue;
    const col = r.pick(cols);
    await Collection.updateOne({ _id: col._id }, { $addToSet: { spots: s.target } });
    await Save.updateOne({ _id: s._id }, { $addToSet: { collections: col._id } }, { timestamps: false });
    touched.add(col._id);
    added += 1;
  }
  if (touched.size) await Collection.updateMany({ _id: { $in: [...touched] } }, [{ $set: { spotCount: { $size: '$spots' } } }], { updatePipeline: true });
  return added;
}

/**
 * Removes every demo community spot and everything attached to it: its New spot post, comments, votes, follows,
 * views, reports, reviews, saves (and the collection entries), Discover events, edit suggestions. Only spots that are
 * community AND isDemo (or posted by a demo student) go; official spots and real students' spots are never touched.
 * Run it before the demo users are deleted. Returns counts.
 */
export async function clearCommunitySpots(demoUserIds = []) {
  const spots = await Spot.find({ source: SOURCE_COMMUNITY, $or: [{ isDemo: true }, { createdBy: { $in: demoUserIds } }] }, { _id: 1 }).lean();
  const out = { spots: 0, posts: 0, comments: 0, votes: 0, reviews: 0, saves: 0, events: 0 };
  if (!spots.length) return out;
  const spotIds = spots.map((s) => s._id);
  const posts = await Thread.find({ type: 'new_spot', spot: { $in: spotIds } }, { _id: 1, tables: 1 }).lean();
  const postIds = posts.map((p) => p._id);
  const tableIds = [...new Map(posts.flatMap((p) => p.tables || []).map((t) => [idOf(t), t])).values()];
  const commentIds = (await Comment.find({ $or: [{ parentType: 'thread', parentId: { $in: postIds } }, { post: { $in: postIds } }, { parentType: 'spot', parentId: { $in: spotIds } }] }, { _id: 1 }).lean()).map((c) => c._id);

  // Saves first: they lower Spot.saveCount and take the spots out of collections. Post and comment saves go too.
  out.saves = await deleteSavesWhere({ $or: [
    { targetType: 'spot', target: { $in: spotIds } },
    { targetType: 'post', target: { $in: postIds } },
    { targetType: 'comment', target: { $in: commentIds } },
  ] });
  const [votes, comments, reviews, events] = await Promise.all([
    Vote.deleteMany({ $or: [{ targetType: 'thread', targetId: { $in: postIds } }, { targetType: 'comment', targetId: { $in: commentIds } }] }),
    Comment.deleteMany({ _id: { $in: commentIds } }),
    Review.deleteMany({ spot: { $in: spotIds } }),
    Event.deleteMany({ $or: [{ spot: { $in: spotIds } }, { post: { $in: postIds } }] }),
    Report.deleteMany({ $or: [{ targetType: 'spot', targetId: { $in: spotIds } }, { targetType: 'thread', targetId: { $in: postIds } }, { targetType: 'comment', targetId: { $in: commentIds } }] }),
    PostFollow.deleteMany({ post: { $in: postIds } }),
    PostView.deleteMany({ post: { $in: postIds } }),
    PostHide.deleteMany({ post: { $in: postIds } }),
    HiddenSpot.deleteMany({ spot: { $in: spotIds } }),
    SpotEdit.deleteMany({ spot: { $in: spotIds } }),
    Thread.updateMany({ spots: { $in: spotIds }, _id: { $nin: postIds } }, { $pull: { spots: { $in: spotIds } } }),
  ]);
  const threads = await Thread.deleteMany({ _id: { $in: postIds } });
  const gone = await Spot.deleteMany({ _id: { $in: spotIds }, source: SOURCE_COMMUNITY });
  await recountTables(tableIds);
  Object.assign(out, { spots: gone.deletedCount, posts: threads.deletedCount, comments: comments.deletedCount, votes: votes.deletedCount, reviews: reviews.deletedCount, events: events.deletedCount });
  return out;
}
