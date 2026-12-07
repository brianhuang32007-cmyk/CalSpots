/**
 * Query hydration: everything about the viewer (and the campus) the later stages need, loaded once
 * per request. The first group runs in parallel; the dependent ones run after and only compute.
 *
 * Data snapshot: every query is bounded by `query.snapshotAt` (the time page 1 was built, carried in
 * the cursor), so page 2 ranks the same data page 1 did and paging never skips or repeats a spot.
 * Hides made after the snapshot are kept in `history.hiddenLater` and removed from the page output.
 */
import mongoose from 'mongoose';
import { User } from '../models/User.js';
import { Spot, ACTIVE } from '../models/Spot.js';
import { Review, SavedSpot } from '../models/Activity.js';
import { Event, HiddenSpot, Friendship } from '../models/Discover.js';
import { Group, GroupMember } from '../models/Group.js';
import { resolveSettings } from '../lib/settings.js';
import { isTest } from '../config.js';
import { WINDOWS, RATING, SOURCES, CACHE } from './params.js';
import { DAY_MS, idOf, shrunkRating } from './util.js';

const oid = (id) => (mongoose.isValidObjectId(id) ? new mongoose.Types.ObjectId(String(id)) : null);
const before = (snapshotAt) => ({ $lte: snapshotAt });

/** The viewer's profile, study style and blocks in both directions. */
export const viewerHydrator = {
  name: 'viewer',
  async hydrate(query) {
    const vid = oid(query.viewerId);
    const [user, blockers] = await Promise.all([
      vid ? User.findById(vid).select('firstName lastName username displayName study blocked').lean() : null,
      vid ? User.find({ blocked: vid }, { _id: 1 }).lean() : [],
    ]);
    const blockedIds = new Set([...(user?.blocked || []).map(idOf), ...blockers.map(idOf)]);
    return {
      viewer: {
        id: idOf(vid),
        exists: !!user,
        study: { spotTypes: user?.study?.spotTypes || [], lookFor: user?.study?.lookFor || [], times: user?.study?.times || [] },
      },
      blockedIds,
    };
  },
};

/** What the viewer has saved, rated, opened, been shown and hidden. */
export const historyHydrator = {
  name: 'history',
  async hydrate(query) {
    const vid = oid(query.viewerId);
    const empty = { saved: new Map(), ratings: new Map(), opens: new Map(), impressions: new Map(), interactedRecent: new Set(), hidden: new Set(), hiddenLater: new Set() };
    if (!vid) return { history: empty };
    const now = query.now.getTime();
    const since14 = new Date(now - WINDOWS.impressionDays * DAY_MS);
    const [saves, reviews, events, hides] = await Promise.all([
      SavedSpot.find({ user: vid, createdAt: before(query.snapshotAt) }, { spot: 1, createdAt: 1 }).lean(),
      Review.find({ user: vid, createdAt: before(query.snapshotAt) }, { spot: 1, rating: 1, text: 1, createdAt: 1 }).lean(),
      Event.aggregate([
        { $match: { user: vid, at: { $gte: new Date(now - WINDOWS.historyDays * DAY_MS), $lte: query.snapshotAt } } },
        { $group: { _id: { spot: '$spot', type: '$type' }, n: { $sum: 1 }, recent: { $sum: { $cond: [{ $gte: ['$at', since14] }, 1, 0] } } } },
      ]),
      HiddenSpot.find({ user: vid }, { spot: 1, createdAt: 1 }).lean(),
    ]);
    const h = empty;
    saves.forEach((s) => h.saved.set(idOf(s.spot), s.createdAt));
    reviews.forEach((r) => h.ratings.set(idOf(r.spot), { rating: r.rating, text: r.text, at: r.createdAt }));
    for (const e of events) {
      const spot = idOf(e._id.spot);
      if (e._id.type === 'open') h.opens.set(spot, e.n);
      if (e._id.type === 'impression') h.impressions.set(spot, e.recent);
      if (['open', 'save', 'rate', 'dwell'].includes(e._id.type) && e.recent > 0) h.interactedRecent.add(spot);
    }
    saves.forEach((s) => { if (s.createdAt >= since14) h.interactedRecent.add(idOf(s.spot)); });
    reviews.forEach((r) => { if (r.createdAt >= since14) h.interactedRecent.add(idOf(r.spot)); });
    hides.forEach((x) => (x.createdAt && x.createdAt > query.snapshotAt ? h.hiddenLater : h.hidden).add(idOf(x.spot)));
    return { history: h };
  },
};

/** Friends (accepted), with their recent reviews and saves. Privacy is applied in socialGraphHydrator. */
export const friendsHydrator = {
  name: 'friends',
  async hydrate(query) {
    const vid = oid(query.viewerId);
    if (!vid) return { friendsRaw: { users: [], reviews: [], saves: [] } };
    // One record per pair: the viewer may be either side.
    const links = await Friendship.find({ status: 'accepted', $or: [{ requester: vid }, { recipient: vid }] }, { requester: 1, recipient: 1 }).lean();
    const ids = links.map((l) => (l.requester.equals(vid) ? l.recipient : l.requester));
    if (!ids.length) return { friendsRaw: { users: [], reviews: [], saves: [] } };
    const since = new Date(query.now.getTime() - WINDOWS.friendSignalDays * DAY_MS);
    const window = { $gte: since, ...before(query.snapshotAt) };
    const [users, reviews, saves] = await Promise.all([
      User.find({ _id: { $in: ids }, deactivatedAt: null }).select('username firstName lastName displayName avatar settings').lean(),
      Review.find({ user: { $in: ids }, anonymous: { $ne: true }, createdAt: window }, { spot: 1, user: 1, rating: 1, text: 1, createdAt: 1 }).sort({ createdAt: -1 }).limit(1000).lean(),
      SavedSpot.find({ user: { $in: ids }, createdAt: window }, { spot: 1, user: 1, createdAt: 1 }).sort({ createdAt: -1 }).limit(1000).lean(),
    ]);
    return { friendsRaw: { users, reviews, saves } };
  },
};

/**
 * Groups that meet at a spot (homeSpot set; DMs never). All are loaded (a campus has few); the viewer's own are
 * split out. Private groups are kept only when the viewer is in them. Each is shaped for the sources / blender:
 * { _id, name, course (topic), spot (homeSpot), meets, privacy, visibility, memberCount, members: [user ids, oldest first] }.
 */
export const groupsHydrator = {
  name: 'groups',
  async hydrate(query) {
    const raw = await Group.find(
      { isDirect: { $ne: true }, homeSpot: { $ne: null }, createdAt: before(query.snapshotAt) },
      { name: 1, topic: 1, homeSpot: 1, meets: 1, privacy: 1, memberCount: 1 }
    ).limit(500).lean();
    const rows = raw.length
      ? await GroupMember.find({ group: { $in: raw.map((g) => g._id) } }, { group: 1, user: 1, joinedAt: 1 }).sort({ joinedAt: 1 }).lean()
      : [];
    const membersOf = new Map();
    for (const r of rows) {
      const k = idOf(r.group);
      if (!membersOf.has(k)) membersOf.set(k, []);
      membersOf.get(k).push(r.user);
    }
    const me = idOf(query.viewerId);
    const shaped = raw.map((g) => {
      const members = membersOf.get(idOf(g)) || [];
      return {
        _id: g._id, name: g.name, course: g.topic || '', spot: g.homeSpot, meets: g.meets || [], privacy: g.privacy,
        visibility: g.privacy === 'private' ? 'private' : 'public', memberCount: g.memberCount || members.length, members,
      };
    });
    const isMine = (g) => g.members.some((m) => idOf(m) === me);
    const all = shaped.filter((g) => g.privacy !== 'private' || isMine(g));
    return { groups: { all, mine: all.filter(isMine) } };
  },
};

/** Every spot, once. At campus scale (50-500) this is cheaper than many small queries. */
export const spotsHydrator = {
  name: 'spots',
  async hydrate(query) {
    const spots = await Spot.find({ createdAt: before(query.snapshotAt), ...ACTIVE }).select('-__v').lean();
    return { spots, spotsById: new Map(spots.map((s) => [idOf(s), s])) };
  },
};

// ---------------------------------------------------------------------------------------------
// Campus-wide aggregates: rating stats and this week's popularity. Cached in memory for CACHE.ttlMs.
// The cache key includes the newest review / save id and their counts, so a new review or save shows
// at once; opens and impressions (very frequent) only refresh with the TTL. Off in tests.

const cache = { key: null, at: 0, value: null };
let cacheEnabled = !isTest;
export function clearRecommendCache() { cache.key = null; cache.value = null; }
export function setRecommendCache(enabled) { cacheEnabled = !!enabled; clearRecommendCache(); }

async function statsFingerprint() {
  const parts = await Promise.all(
    [Review, SavedSpot].flatMap((m) => [m.findOne({}, { _id: 1 }).sort({ _id: -1 }).lean(), m.estimatedDocumentCount()])
  );
  return parts.map((p) => (p && typeof p === 'object' ? idOf(p) : String(p))).join(':');
}

export async function computeGlobalStats({ now, snapshotAt }) {
  const t = now.getTime();
  const since7 = new Date(t - WINDOWS.trendingDays * DAY_MS);
  const since14 = new Date(t - WINDOWS.impressionDays * DAY_MS);
  const recent = (field) => ({ $sum: { $cond: [{ $gte: [field, since7] }, 1, 0] } });
  const [reviews, saves, events] = await Promise.all([
    Review.aggregate([{ $match: { createdAt: before(snapshotAt) } }, { $group: { _id: '$spot', n: { $sum: 1 }, sum: { $sum: '$rating' }, recent: recent('$createdAt') } }]),
    SavedSpot.aggregate([{ $match: { createdAt: before(snapshotAt) } }, { $group: { _id: '$spot', n: { $sum: 1 }, recent: recent('$createdAt') } }]),
    Event.aggregate([
      { $match: { at: { $gte: since14, ...before(snapshotAt) }, type: { $in: ['impression', 'open', 'dwell', 'save'] } } },
      { $group: { _id: { spot: '$spot', type: '$type', user: '$user' }, n: { $sum: 1 }, recent: recent('$at') } },
      { $group: { _id: { spot: '$_id.spot', type: '$_id.type' }, users7: { $sum: { $cond: [{ $gt: ['$recent', 0] }, 1, 0] } }, n14: { $sum: '$n' } } },
    ]),
  ]);
  return buildGlobalStats({ reviews, saves, events });
}

/** Pure part of computeGlobalStats (unit-testable): aggregate rows -> per-spot stats. */
export function buildGlobalStats({ reviews = [], saves = [], events = [] }) {
  const totalN = reviews.reduce((s, r) => s + r.n, 0);
  const totalSum = reviews.reduce((s, r) => s + r.sum, 0);
  const mean = Math.min(RATING.maxPriorMean, totalN >= RATING.minReviewsForGlobalMean ? totalSum / totalN : RATING.fallbackMean);
  const rating = new Map();
  for (const r of reviews) {
    rating.set(idOf(r._id), { n: r.n, sum: r.sum, avg: r.sum / r.n, bayes: shrunkRating(r.sum, r.n, mean, RATING.priorWeight), recent: r.recent });
  }
  const per = new Map();
  const get = (id) => {
    if (!per.has(id)) per.set(id, { open: 0, dwell: 0, save: 0, review: 0, impressions: 0, saves: 0 });
    return per.get(id);
  };
  for (const e of events) {
    const row = get(idOf(e._id.spot));
    if (e._id.type === 'impression') row.impressions = e.n14;
    else row[e._id.type] = Math.max(row[e._id.type], e.users7);
  }
  for (const s of saves) { const row = get(idOf(s._id)); row.save = Math.max(row.save, s.recent); row.saves = s.n; }
  for (const r of reviews) get(idOf(r._id)).review = r.recent;
  const w = SOURCES.popular.trendWeights;
  const trend = new Map();
  let maxTrend = 0;
  for (const [id, row] of per) {
    const score = w.open * row.open + w.dwell * row.dwell + w.save * row.save + w.review * row.review;
    trend.set(id, { ...row, score });
    maxTrend = Math.max(maxTrend, score);
  }
  return { mean, rating, trend, maxTrend };
}

export const globalStatsHydrator = {
  name: 'global_stats',
  async hydrate(query) {
    if (!cacheEnabled) return { stats: await computeGlobalStats(query) };
    const key = `${Math.floor(query.now.getTime() / CACHE.ttlMs)}|${await statsFingerprint()}`;
    if (cache.key === key && Date.now() - cache.at < CACHE.ttlMs) return { stats: cache.value, statsCached: true };
    const value = await computeGlobalStats(query);
    Object.assign(cache, { key, at: Date.now(), value });
    return { stats: value };
  },
};

// ---------------------------------------------------------------------------------------------
// Dependent hydrators: pure computation over what was loaded above.

/** Friends after blocks and their privacy settings: only what they let others see is used. */
export const socialGraphHydrator = {
  name: 'social_graph',
  hydrate(query) {
    return { friends: buildSocialGraph(query.friendsRaw || { users: [], reviews: [], saves: [] }, query.blockedIds || new Set()) };
  },
};

export function buildSocialGraph(raw, blockedIds) {
  const users = new Map();
  for (const u of raw.users) {
    const id = idOf(u);
    if (blockedIds.has(id)) continue;
    const settings = resolveSettings(u.settings || {});
    if (settings.privacy.profileVisibility === 'only_me') continue;
    users.set(id, { user: u, settings });
  }
  const visible = (uid, flag) => users.has(uid) && users.get(uid).settings.privacy[flag] !== false;
  const reviews = raw.reviews.filter((r) => visible(idOf(r.user), 'showReviews'));
  const saves = raw.saves.filter((s) => visible(idOf(s.user), 'showSaved'));
  return { ids: new Set(users.keys()), users, reviews, saves };
}

const RELATED = new Map(SOURCES.similar.relatedCategories.flatMap((group) => group.map((c) => [c, group])));
export const relatedCategory = (a, b) => a !== b && RELATED.has(a) && RELATED.get(a).includes(b);

/**
 * The viewer's taste, from stated study style (User.study) and history:
 *  categories / features: Map -> affinity in [0, 1] (stated = 1, learned up to 0.8, related = half)
 *  learnedFeatures: features they keep choosing (for "Quiet like the spots you like")
 *  likesLate: they study late at night (Open late itself comes from hours, never from tags)
 */
export function derivePreferences(viewer, history, spotsById) {
  const study = viewer?.study || { spotTypes: [], lookFor: [], times: [] };
  const catHist = new Map();
  const featHist = new Map();
  const bump = (map, k, v) => map.set(k, (map.get(k) || 0) + v);
  const learn = (spotId, w) => {
    const s = spotsById.get(spotId);
    if (!s) return;
    bump(catHist, s.category, w);
    (s.features || []).forEach((f) => bump(featHist, f, w));
  };
  history.saved.forEach((_, id) => learn(id, 1));
  history.ratings.forEach((r, id) => learn(id, r.rating >= 4 ? 1 : r.rating <= 2 ? -1 : 0));
  history.opens.forEach((n, id) => learn(id, Math.min(n, 3) * 0.3));
  history.hidden.forEach((id) => learn(id, -0.5));

  const scale = (map) => {
    const max = Math.max(0, ...map.values());
    return new Map([...map].map(([k, v]) => [k, max > 0 ? Math.max(0, v / max) * 0.8 : 0]));
  };
  const catLearned = scale(catHist);
  const featLearned = scale(featHist);
  const categories = new Map(catLearned);
  for (const c of study.spotTypes) categories.set(c, 1);
  for (const c of study.spotTypes) for (const r of RELATED.get(c) || []) if (!categories.has(r) || categories.get(r) < 0.5) categories.set(r, 0.5);
  const features = new Map(featLearned);
  for (const f of study.lookFor) features.set(f, 1);
  const learnedFeatures = new Set([...featHist].filter(([f, v]) => v >= 2 && featLearned.get(f) >= 0.5).map(([f]) => f));
  const learnedCategories = new Set([...catHist].filter(([c, v]) => v >= 2 && catLearned.get(c) >= 0.5).map(([c]) => c));
  const hasHistory = history.saved.size + history.ratings.size + history.opens.size + history.hidden.size > 0;
  return {
    categories,
    features,
    learnedFeatures,
    learnedCategories,
    statedTypes: new Set(study.spotTypes),
    statedFeatures: new Set(study.lookFor),
    likesLate: study.times.includes('late_night'),
    hasHistory,
  };
}

export const preferencesHydrator = {
  name: 'preferences',
  hydrate(query) {
    const prefs = derivePreferences(query.viewer, query.history, query.spotsById);
    return { prefs, isNewViewer: !prefs.hasHistory && query.viewer.study.spotTypes.length === 0 };
  },
};

export const QUERY_HYDRATORS = [viewerHydrator, historyHydrator, friendsHydrator, groupsHydrator, spotsHydrator, globalStatsHydrator];
export const DEPENDENT_QUERY_HYDRATORS = [socialGraphHydrator, preferencesHydrator];
