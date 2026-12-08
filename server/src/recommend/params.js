/**
 * Every tunable number in the Discover recommender, in one place (like home-mixer/params in
 * xai-org/x-algorithm). Change a value here, not in the stages.
 *
 * How the value model works (see scorers.js):
 *   1. For each action a viewer can take on a spot card (open it, save it, rate it, actually go there,
 *      hide it), a small logistic model predicts a probability from the candidate's signals:
 *        p(action) = sigmoid(bias + sum over signals of coef[signal] * signal)
 *      Every signal is in [0, 1] (see SIGNALS below), so a coefficient says roughly how many
 *      log-odds that signal is worth when it is fully on.
 *   2. The final score is a weighted sum of those probabilities:
 *        weighted = sum over actions of ACTION_WEIGHTS[action] * p(action)
 *      As in x-algorithm, the weights scale the viewer's *predicted probability* of each action,
 *      not raw counts: a hide weight of -6 does not mean "one hide cancels six opens".
 *   3. Multipliers follow: out-of-network discount, new-spot boost, search-name boost, a tiny
 *      per-viewer-per-day jitter, then diversity decay by category and building.
 *
 * Learning these later: every Discover impression, open, save, rate and hide is logged in the Event
 * collection (surface 'discover'). To fit the coefficients, join each impression with whether the same
 * viewer opened / saved / rated / hid that spot within a day, compute the signals below as they were
 * at impression time (the explain() output gives them per candidate), and fit one logistic regression
 * per action (label = did the action happen). Its intercept and coefficients drop straight into
 * MODEL[action].bias / MODEL[action].coef. ACTION_WEIGHTS are a product decision (how much an open is
 * worth versus a save versus a real visit), not something to learn from clicks alone; keep them
 * hand-set, or tune them with an A/B test on longer-term outcomes (return visits, saves kept).
 */

/** Time windows, in days. */
export const WINDOWS = {
  impressionDays: 14, // "seen recently" window for impressions (fatigue filter, ignored-spot penalty)
  historyDays: 180, // how far back the viewer's own opens and events count
  trendingDays: 7, // "this week" for popularity
  newSpotDays: 21, // a student-added spot counts as new for this long
  newThisWeekDays: 7, // reason text says "New this week" inside this window, "New on CalSpots" after
  friendSignalDays: 90, // friends' saves / ratings / reviews count for the friends source this long
  friendActivityDays: 30, // friend_activity cards only show things from this window
};

/** Candidate sources (sources.js). */
export const SOURCES = {
  // Which source decides a card's `source` and reason when a spot came from several: the highest
  // priority * (0.5 + 0.5 * strength) wins. So a strong "similar to what you saved" beats one friend's
  // 4-star rating, while two or three friends' ratings beat a weak similarity.
  priority: { groups: 1.0, friends: 0.9, similar: 0.85, nearby: 0.6, new: 0.5, popular: 0.4, backfill: 0 },
  friends: {
    minRating: 4, // a friend's rating counts as a recommendation from this many stars up
    perRating: { 5: 1.2, 4: 1.0 }, // how much one friend rating adds to the friends strength
    reviewText: 0.3, // extra when the friend also wrote something
    save: 0.8, // a friend's (visible) save
    saturation: 0.7, // strength = 1 - exp(-saturation * total)
    maxResults: 40,
  },
  similar: {
    maxAnchors: 10, // most recent saved / highly rated spots used as "because you liked X" anchors
    anchorMinRating: 4,
    weights: { category: 0.45, features: 0.35, distance: 0.2 }, // spot-to-spot similarity mix (sums to 1)
    // Count as half a category match. Each category is in at most one group.
    relatedCategories: [['cafe', 'boba', 'cafeteria'], ['lounge', 'office', 'residence'], ['library', 'study_room', 'classroom', 'lab'], ['outdoor', 'courtyard']],
    distanceScaleMi: 0.4, // distance part = exp(-miles / scale)
    minSimilarity: 0.5, // below this a spot isn't "similar"
    namedAnchorMin: 0.72, // at or above this the reason names the anchor ("Because you saved X")
    preferenceStrength: 0.45, // strength of a spot that only matches the viewer's stated study style
    maxResults: 30,
  },
  popular: {
    trendingResults: 12, // top spots by this week's activity
    topRatedResults: 12, // top spots by shrunk rating
    trendingMinScore: 5, // trend score needed before a reason may say "Popular on campus this week"
    topRatedMin: 4.2, // shrunk rating needed for "Highly rated by students"
    topRatedMinCount: 3,
    // Trend score = sum of distinct students doing each action at the spot this week, times these.
    trendWeights: { open: 1, dwell: 0.5, save: 3, review: 3 },
  },
  nearby: { radiusMi: 0.6, maxResults: 15 },
  new: {
    maxResults: 15,
    // Starter spots count too: seed.js spreads their createdAt over the last ~3 months so "recently
    // added" shows a mix. Set false once real students add spots and the starter set should never be new.
    includeSeed: true,
  },
  // Every remaining spot joins as a low-priority backfill until the feed has this many candidates.
  // At campus scale (50-500 spots) that means every eligible spot is reachable by scrolling.
  backfill: { minFeedSize: 600 },
};

/** Ratings: Bayesian shrinkage so one 5-star review doesn't beat 4.6 from 80 reviews. */
export const RATING = {
  priorWeight: 8, // C: the prior counts as this many reviews at the campus-wide mean
  fallbackMean: 3.8, // m when there are too few reviews to trust the campus-wide mean
  minReviewsForGlobalMean: 20,
  // The prior never sits above this, so a spot with one glowing review has to earn its place even
  // when the campus-wide mean is high (one 5-star must not beat 4.6 from 80 reviews).
  maxPriorMean: 4.0,
};

/**
 * Signals fed to the value model, each in [0, 1]. Computed in scorers.js#signalsFor.
 *  category   how much the viewer likes this kind of place (stated spot types + saves/ratings/opens)
 *  features   overlap between the spot's features and the ones the viewer likes
 *  mismatch   1 when the viewer picked spot types and this category isn't one of them
 *  proximity  exp(-miles / proximityScaleMi); PROXIMITY.unknown when we don't know where they are
 *  quality    shrunk rating mapped from 1..5 to 0..1
 *  popular    this week's trend score, log-scaled against the top spot
 *  friends    friends' visible saves / good ratings, saturating
 *  openNow    1 open, OPEN_UNKNOWN when hours aren't listed, 0 closed
 *  timeFit    1 when they study late and the spot is open late
 *  group      1 when one of the viewer's study groups meets here
 *  ignored    impressions in the last 14 days without an open/save/rate, / ignoredFull
 *  saved      the viewer already saved it
 *  friendSaves  friends who (visibly) saved it, saturating: a small extra on top of `friends`, which already counts saves
 *  popularSaves   Spot.saveCount, log-scaled and capped at POPULAR_SAVES_FULL saves (campus-wide interest; recommendCount is skipped)
 *  rated      the viewer already rated it
 *  opened     viewer's opens, / openedFull
 */
export const PROXIMITY = { scaleMi: 0.5, unknown: 0.3 };
export const OPEN_UNKNOWN = 0.4;
export const IGNORED_FULL = 6; // this many unanswered impressions = ignored signal 1.0
export const OPENED_FULL = 3;
export const POPULAR_SAVES_FULL = 25; // this many saves = popularSaves signal 1.0

/** Per-action logistic models. bias = intercept (log-odds with every signal at 0). */
export const MODEL = {
  open: {
    bias: -2.2,
    coef: { category: 1.2, features: 0.9, mismatch: -0.8, proximity: 0.8, quality: 0.8, popular: 0.9, friends: 1.2, openNow: 0.3, group: 0.8, ignored: -1.6, opened: 0.4, friendSaves: 0.2, popularSaves: 0.2 },
  },
  save: {
    bias: -3.2,
    coef: { category: 1.3, features: 1.1, mismatch: -0.8, proximity: 0.5, quality: 1.2, popular: 0.6, friends: 1.0, group: 0.8, ignored: -1.2, saved: -4.0, friendSaves: 0.3, popularSaves: 0.3 },
  },
  rate: {
    bias: -3.6,
    coef: { quality: 0.4, friends: 0.6, opened: 1.2, saved: 1.2, rated: -3.0 },
  },
  visit: {
    bias: -2.4,
    coef: { category: 0.8, features: 0.6, mismatch: -0.6, proximity: 1.6, quality: 0.6, friends: 0.6, openNow: 0.8, timeFit: 0.6, group: 1.5, saved: 1.0, ignored: -0.8, friendSaves: 0.2, popularSaves: 0.15 },
  },
  hide: {
    bias: -4.0,
    coef: { ignored: 2.5, mismatch: 0.8, category: -0.6, friends: -0.8 },
  },
};

/** How much each predicted action is worth. Going there (visit) is the outcome Discover is for. */
export const ACTION_WEIGHTS = { open: 1.0, save: 3.0, rate: 2.0, visit: 4.0, hide: -6.0 };

/** Multipliers applied after the weighted sum. */
export const MULTIPLIERS = {
  // Out-of-network discount: a spot that only came from the shared popular list (nothing about this
  // viewer pointed to it) is worth less than one from friends / groups / similar. Like x-algorithm's
  // OON discount. nearby and new are neutral.
  popularOnly: 0.85,
  backfillOnly: 0.7, // reached only through the backfill
  // New-spot boost (like author_cold_start): a recently added spot with few impressions so far gets
  // a lift so it can collect the signals the model needs.
  newSpot: 1.2,
  newSpotMaxImpressions: 60, // campus-wide impressions (14 days) above which the boost stops
  searchName: 1.3, // the search text matches the spot's name (not just its note or address)
  jitter: 0.04, // +-4% deterministic per viewer + spot + Berkeley day, for day-to-day freshness
};

/**
 * Diversity (like x-algorithm's author diversity): walking the ranked list, the n-th spot (n = 0 for
 * the first) of a category is multiplied by (1 - floor) * decay^n + floor, and the same for spots in
 * the same building. Then the list is re-sorted.
 */
export const DIVERSITY = {
  categoryDecay: 0.7,
  categoryFloor: 0.35,
  buildingDecay: 0.5,
  buildingFloor: 0.25,
  sameBuildingMeters: 40, // spots this close together count as one building
};

/** Filters (filters.js). */
export const FILTERS = {
  fatigueImpressions: 6, // seen this many times in 14 days with no open / save / rate: drop it...
  fatigueMinKeep: 30, // ...but only while at least this many candidates stay in the feed
  nearMeMi: 0.5, // near_me chip
};

/** Selection and paging. */
export const SELECT = {
  maxCandidates: 500, // top-K kept after scoring (everything, at campus scale)
  defaultLimit: 18,
  maxLimit: 30,
};

/**
 * Blending (blender.js): non-spot cards mixed into the spot list, like x-algorithm's blending pipeline.
 * The first blended card goes after `firstAfter` spot cards, then one after every gap in `gaps`
 * (cycled). Gaps vary a little so the rhythm doesn't feel mechanical.
 */
export const BLEND = {
  firstAfter: 5,
  gaps: [8, 7, 9],
  // Order blended cards are used in. Missing kinds are skipped.
  order: ['group_session', 'collection:late_night', 'friend_activity', 'collection:finals', 'friend_activity', 'collection:group_study', 'friend_activity'],
  maxFriendActivity: 3,
  collectionMinSpots: 3,
  collectionMaxSpots: 4,
  sessionMembersShown: 5,
};

/** Global aggregates (rating stats, popularity) are cached in memory this long. */
export const CACHE = { ttlMs: 60 * 1000 };
