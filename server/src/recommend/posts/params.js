/**
 * Every tunable number in the Discussion "For You" recommender (Home feed), in one place, like
 * home-mixer/params in xai-org/x-algorithm and ../params.js for Discover. Change a value here, not in
 * the stages.
 *
 * How the value model works (scorers.js):
 *   1. For each action a viewer can take on a post card, a small logistic model predicts a probability
 *      from the candidate's signals (SIGNALS below, each in [0, 1]):
 *        p(action) = sigmoid(bias + sum over signals of coef[signal] * signal)
 *      Positive actions: open, upvote, comment, save, share. Negative: hide, report, downvote.
 *   2. weighted = sum over actions of ACTION_WEIGHTS[action] * p(action). Negative actions have negative
 *      weights, so the score is "expected good engagement minus expected bad engagement". As in
 *      x-algorithm, weights scale the predicted probability of each action, not raw counts.
 *   3. Multipliers: out-of-network discount, in-network freshness boost (new posts from the viewer's Tables,
 *      friends and follows), new-author boost, a small per-viewer-per-day jitter.
 *   4. Diversity decay: the n-th post of the same author / the same home Table is multiplied by
 *      (1 - floor) * decay^n + floor, then the list is re-sorted.
 *
 * Learning the weights from Events: every card shown, opened and read (post_impression, post_open,
 * post_dwell from POST /api/events) and every vote, comment, save, share, hide and report (post_* events
 * logged by the server) lands in the Event collection with the post and its home Table. To fit the
 * model, join each post_impression with whether the same viewer did each action on that post within a
 * day (label 1/0), recompute the signals as they were at impression time (explainPosts() prints them per
 * candidate; queries are bounded by snapshotAt so this is reproducible), and fit one logistic regression
 * per action. Its intercept and coefficients drop straight into MODEL[action].bias / .coef. Down-sample
 * impressions without any action so the classes balance, and keep a holdout week to check the fit.
 * ACTION_WEIGHTS are a product decision (how much a comment is worth against an open or a hide) and are
 * not learned from clicks; tune them with an A/B test on longer-term outcomes (return visits, posts and
 * comments written, hides per session).
 */

/** Time windows. */
export const WINDOWS = {
  maxAgeDays: 7, // For You never shows posts older than this (age filter)
  historyDays: 90, // the viewer's own votes / comments / saves / opens / hides count this long for affinity
  friendActivityDays: 7, // friends' comments / upvotes / saves on a post count this long
  velocityHours: 6, // "vote and comment speed" looks at this many recent hours
  freshHours: 24, // "new posts needing a first audience" are at most this old
};

/** Candidate sources (sources.js). maxResults caps each query; priority picks a card's reason. */
export const SOURCES = {
  // In-network: the viewer chose these (joined Tables, friends, people they follow, friends' activity).
  inNetwork: ['tables', 'friends', 'follows', 'friend_activity'],
  // Which source names a card's reason when a post came from several.
  priority: { friend_activity: 1.0, follows: 0.95, friends: 0.9, tables: 0.8, spots: 0.75, class_tags: 0.7, similar_tables: 0.6, fresh: 0.45, popular: 0.4 },
  tables: { maxResults: 150 },
  friends: { maxResults: 60 },
  follows: { maxResults: 60 },
  friendActivity: { maxResults: 60 },
  similarTables: {
    maxTables: 6, // the most-overlapping Tables the viewer hasn't joined
    minSharedMembers: 1, // at least this many of the viewer's Table-mates are in it
    maxResults: 60,
  },
  spots: { maxSpots: 40, maxResults: 40 }, // posts linked to spots the viewer saved or rated 4+
  classTags: { maxResults: 40 },
  popular: { maxResults: 80 },
  fresh: {
    maxResults: 30,
    maxImpressions: 10, // a post seen by fewer than this many students still needs a first audience
  },
};

/**
 * Signals (scorers.js#postSignals), each in [0, 1]:
 *  member          the post is in a Table the viewer joined
 *  tableAffinity   the viewer's past opens / votes / comments / saves in the post's Tables, saturating
 *  authorAffinity  the same with the post's author (never for anonymous posts)
 *  friendAuthor    the author is a friend (named posts only)
 *  followAuthor    the viewer follows the author (named posts only)
 *  friendActivity  friends commented on / upvoted / saved it in the last week, saturating
 *  interest        class tag, linked spot (saved / rated) or a Table similar to the viewer's
 *  velocity        votes + 2 x comments in the last 6 hours, log-scaled against the fastest candidate
 *  popularity      score, log-scaled against the top candidate
 *  discussion      comment count, log-scaled against the most-discussed candidate
 *  quality         Wilson lower bound of the upvote share
 *  downvoted       share of downvotes (with a prior of a few upvotes)
 *  freshness       exp(-age hours / FRESHNESS_HOURS)
 *  media           has photos or is a new_spot card
 *  openQuestion    a Questions / Looking post without a best answer yet
 *  negative        the viewer hid / downvoted / reported posts from this Table or author before
 *  seen            the viewer already scrolled past it (only kept when the feed would run dry)
 *  freshInNetwork  from the viewer's Tables, friends or follows and under 12 h old (easing to 0 at 24 h)
 */
export const FRESHNESS_HOURS = 36;
export const AFFINITY = {
  saturation: 0.35, // affinity = 1 - exp(-saturation * weighted actions)
  weights: { post_open: 1, post_dwell: 0.5, post_vote: 2, post_comment: 3, post_save: 3, post_share: 3 }, // per past action
  friendActivitySaturation: 0.7,
  negativeSaturation: 0.8,
  negativeWeights: { post_hide: 2, post_report: 3, downvote: 1 },
  downvotePrior: 3, // downvoted = down / (up + down + prior)
};

/** Per-action logistic models. bias = log-odds with every signal at 0. */
export const MODEL = {
  open: {
    bias: -2.0,
    coef: { member: 0.8, tableAffinity: 1.0, authorAffinity: 0.8, friendAuthor: 0.6, followAuthor: 0.8, friendActivity: 1.2, interest: 0.9, velocity: 0.8, popularity: 0.6, discussion: 0.6, freshness: 0.5, freshInNetwork: 1.5, media: 0.3, openQuestion: 0.2, negative: -1.5, seen: -1.2 },
  },
  upvote: {
    bias: -3.0,
    coef: { member: 0.5, tableAffinity: 0.8, authorAffinity: 1.0, friendAuthor: 0.8, followAuthor: 0.6, friendActivity: 0.8, interest: 0.5, quality: 1.2, popularity: 0.6, velocity: 0.4, freshInNetwork: 0.8, downvoted: -1.5, negative: -1.2 },
  },
  comment: {
    bias: -3.8,
    coef: { member: 0.7, tableAffinity: 0.9, authorAffinity: 0.6, friendAuthor: 0.8, friendActivity: 1.0, discussion: 0.6, openQuestion: 1.2, freshness: 0.6, freshInNetwork: 1.0, interest: 0.5, negative: -1.0 },
  },
  save: {
    bias: -4.2,
    coef: { interest: 1.2, quality: 0.8, media: 0.5, tableAffinity: 0.5, openQuestion: -0.3, negative: -1.0 },
  },
  share: {
    bias: -4.8,
    coef: { friendActivity: 0.9, popularity: 0.8, quality: 0.6, media: 0.4, interest: 0.4, negative: -1.0 },
  },
  hide: {
    bias: -4.0,
    coef: { negative: 2.5, downvoted: 1.2, seen: 0.8, member: -0.8, friendAuthor: -0.6, interest: -0.4 },
  },
  report: {
    bias: -6.5,
    coef: { downvoted: 2.0, negative: 1.0, quality: -0.8 },
  },
  downvote: {
    bias: -4.0,
    coef: { downvoted: 2.5, negative: 1.0, quality: -1.0, member: -0.3 },
  },
};

/**
 * Value of each predicted action. A comment or a save is a stronger sign the post was worth showing than
 * an open; a report is the strongest sign it wasn't. Negative actions have negative weights.
 */
export const ACTION_WEIGHTS = { open: 1.0, upvote: 2.0, comment: 3.0, save: 3.0, share: 4.0, hide: -8.0, report: -20.0, downvote: -3.0 };

/** Multipliers after the weighted sum. */
export const MULTIPLIERS = {
  // Out-of-network discount (x-algorithm's OON scorer): a post that reached the viewer only through
  // out-of-network sources is worth less than one from their Tables, friends or follows.
  outOfNetwork: 0.8, // personal out-of-network (similar Tables, linked spots, class tags)
  popularOnly: 0.7, // only from the shared popular / fresh lists
  // New-author boost (like author_cold_start.rs): a student who has posted little (a newcomer, or a
  // long-time reader posting for the first time) gets a lift while the post looks for its first audience.
  newAuthor: 1.25,
  newAuthorMaxPosts: 3, // at most this many posts in total (this one included)
  newAuthorMaxImpressions: 50, // the boost stops once this many students have seen the post
  jitter: 0.03, // +-3% deterministic per viewer + post + Berkeley day, for day-to-day freshness
  // In-network freshness: a brand-new post from a joined Table, a friend or someone the viewer follows has had no
  // time to collect votes or comments, so the value model alone ranks it under days-old popular posts. Two parts:
  // the freshInNetwork signal (1 under `fullHours`, easing to 0 at `goneHours`) raises p(open / comment / upvote)
  // in MODEL, and the score is multiplied by up to `boost` on the same curve. Together they put it on page 1.
  freshInNetwork: { boost: 2, fullHours: 12, goneHours: 24 },
};

/** Diversity decay (like x-algorithm's author diversity scorer), by author and by home Table. */
export const DIVERSITY = {
  authorDecay: 0.55,
  authorFloor: 0.2,
  tableDecay: 0.75,
  tableFloor: 0.3,
};

/** Filters (filters.js). */
export const FILTERS = {
  heavilyReported: 3, // reportCount at or above this: out of For You (posts at 3+ reports are hidden anyway)
  // Previously-seen filter (and its backup, like previously_seen_posts_backup_filter.rs): posts the viewer
  // scrolled past are removed, but when fewer than seenMinKeep candidates remain, the seen-but-never-
  // opened ones come back (least recently seen first) with the `seen` signal on. Opened posts never return.
  seenMinKeep: 30,
};

/** Selection and paging. */
export const SELECT = {
  maxCandidates: 400, // top-K kept after scoring
  pageSize: 25, // posts per page (FEED_PAGE_SIZE)
  maxPages: 12, // the cursor remembers served posts for this many pages, then the feed ends
};

/**
 * Blending (blender.js): cards mixed into the post list (x-algorithm's blender selector).
 * tables_suggestion ("Tables you might like") goes after `tablesAfter` posts on page 1 and then on every
 * `tablesEveryPages`-th page; a trending_post card after `trendingAfter` posts on every page.
 */
export const BLEND = {
  tablesAfter: 4,
  tablesEveryPages: 3,
  tablesShown: 3,
  trendingAfter: 12,
  trendingMinRising: 0.05, // below this rising score the trending card falls back to the hottest post
};

/** Shared aggregates (Table list, rising scores) are cached in memory this long. */
export const CACHE = { ttlMs: 60 * 1000 };
