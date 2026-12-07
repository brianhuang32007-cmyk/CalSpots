/**
 * Scoring for the Discussion For You pipeline, in the shape of x-algorithm's value model:
 *   1. valueModelScorer: p(open, upvote, comment, save, share, hide, report, downvote) from the signals, then
 *      weighted = Σ ACTION_WEIGHTS[a] · p(a)  (negative actions carry negative weights).
 *   2. adjustmentsScorer: out-of-network discount, in-network freshness boost, new-author boost
 *      (author_cold_start.rs), small jitter.
 *   3. diversityScorer: repeated author / home Table decay (author diversity scorer), re-sorted.
 * Every step is written to candidate.breakdown for explainPosts().
 */
import { wilsonLowerBound } from '../../discuss/contract.js';
import { ACTION_WEIGHTS, AFFINITY, DIVERSITY, FRESHNESS_HOURS, MODEL, MULTIPLIERS } from './params.js';
import { berkeleyDate, hash01, idOf } from '../util.js';
import { isInNetwork } from './sources.js';
import { ANSWERABLE_LABELS } from '../../models/Table.js';

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const sigmoid = (x) => 1 / (1 + Math.exp(-x));
const saturate = (x, k) => 1 - Math.exp(-k * Math.max(0, x || 0));
const logScale = (x, max) => (max > 0 ? clamp01(Math.log1p(Math.max(0, x || 0)) / Math.log1p(max)) : 0);
const INTEREST_SOURCES = new Set(['spots', 'class_tags', 'similar_tables']);
/** Sources the viewer chose directly (their Tables, friends, follows): fresh posts from these get the boost. */
const FRESH_BOOST_SOURCES = new Set(['tables', 'friends', 'follows']);

/** Batch maxima the log-scaled signals are measured against (so the strongest candidate scores 1). */
export function batchStats(candidates) {
  let velocity = 0;
  let score = 0;
  let comments = 0;
  for (const c of candidates) {
    velocity = Math.max(velocity, c.hyd?.velocity || 0);
    score = Math.max(score, c.post.score || 0);
    comments = Math.max(comments, c.post.commentCount || 0);
  }
  return { velocity, score, comments };
}

/** The model's inputs for one candidate, each in [0, 1]. See SIGNALS in params.js. */
export function postSignals(query, c, stats = batchStats([c])) {
  const p = c.post;
  const h = c.hyd || {};
  const tables = h.tableIds || (p.tables || []).map(idOf);
  const named = !!p.author && !p.isAnonymous;
  const author = named ? idOf(p.author) : null;
  const sumOver = (map) => tables.reduce((s, t) => s + (map?.get(t) || 0), 0);
  const ageH = Math.max(0, (query.now.getTime() - new Date(p.createdAt).getTime()) / 3600000);
  const interest = Math.max(0, ...c.sources.filter((s) => INTEREST_SOURCES.has(s.name)).map((s) => s.strength ?? 1));
  const up = p.upvotes || 0;
  const down = p.downvotes || 0;
  return {
    member: tables.some((t) => query.joined.has(t)) ? 1 : 0,
    tableAffinity: saturate(sumOver(query.history.tableActions), AFFINITY.saturation),
    authorAffinity: author ? saturate(query.history.authorActions.get(author), AFFINITY.saturation) : 0,
    friendAuthor: author && query.friends.has(author) ? 1 : 0,
    followAuthor: author && query.follows.has(author) ? 1 : 0,
    friendActivity: saturate(h.friendEngaged, AFFINITY.friendActivitySaturation),
    interest: clamp01(interest),
    velocity: logScale(h.velocity, stats.velocity),
    popularity: logScale(p.score, stats.score),
    discussion: logScale(p.commentCount, stats.comments),
    quality: wilsonLowerBound(up, down),
    downvoted: clamp01(down / (up + down + AFFINITY.downvotePrior)),
    freshness: Math.exp(-ageH / FRESHNESS_HOURS),
    media: (p.photos?.length || 0) > 0 || p.type === 'new_spot' ? 1 : 0,
    openQuestion: ANSWERABLE_LABELS.includes(p.label) && !p.bestAnswer ? 1 : 0,
    negative: saturate(sumOver(query.history.tableNegative) + (author ? query.history.authorNegative.get(author) || 0 : 0), AFFINITY.negativeSaturation),
    seen: h.seen ? 1 : 0,
    // 1 for a post under 12 h old that came from the viewer's own Tables, friends or follows, easing to 0 at 24 h
    freshInNetwork: c.sources.some((s) => FRESH_BOOST_SOURCES.has(s.name)) ? freshInNetworkLevel(ageH) : 0,
  };
}

/** p(action) = sigmoid(bias + Σ coef · signal), for every action in MODEL. */
export function predictActions(signals, model = MODEL) {
  const out = {};
  for (const [action, { bias, coef }] of Object.entries(model)) {
    let z = bias;
    for (const [k, w] of Object.entries(coef)) z += w * (signals[k] || 0);
    out[action] = sigmoid(z);
  }
  return out;
}

/** Σ weight · p(action). */
export function weightedScore(p, weights = ACTION_WEIGHTS) {
  return Object.entries(weights).reduce((s, [a, w]) => s + w * (p[a] || 0), 0);
}

export const valueModelScorer = {
  name: 'value_model',
  score(query, candidates) {
    const stats = batchStats(candidates);
    for (const c of candidates) {
      const signals = postSignals(query, c, stats);
      const p = predictActions(signals);
      const weighted = weightedScore(p);
      c.breakdown = { signals, p, weighted, multipliers: {} };
      c.score = weighted;
    }
    return candidates;
  },
};

/** How fresh, for the in-network boost: 1 up to fullHours old, easing linearly to 0 at goneHours. */
export function freshInNetworkLevel(ageHours, p = MULTIPLIERS.freshInNetwork) {
  if (!p || !(ageHours >= 0) || ageHours >= p.goneHours) return 0;
  if (ageHours <= p.fullHours) return 1;
  return 1 - (ageHours - p.fullHours) / (p.goneHours - p.fullHours);
}

/** In-network freshness multiplier for a post this many hours old (MULTIPLIERS.freshInNetwork): boost → 1. */
export const freshInNetworkFactor = (ageHours, p = MULTIPLIERS.freshInNetwork) => 1 + ((p?.boost ?? 1) - 1) * freshInNetworkLevel(ageHours, p);

/** Multipliers after the weighted sum, for one candidate. */
export function adjustmentsFor(query, c) {
  const m = {};
  if (!isInNetwork(c)) {
    const shared = c.sources.every((s) => s.name === 'popular' || s.name === 'fresh');
    m.outOfNetwork = shared ? MULTIPLIERS.popularOnly : MULTIPLIERS.outOfNetwork;
  } else if (c.post?.createdAt && c.sources.some((s) => FRESH_BOOST_SOURCES.has(s.name))) {
    const ageH = (query.now.getTime() - new Date(c.post.createdAt).getTime()) / 3600000;
    const f = freshInNetworkFactor(ageH);
    if (f > 1) m.freshInNetwork = f;
  }
  if (c.hyd?.newAuthor && (c.hyd.impressions || 0) < MULTIPLIERS.newAuthorMaxImpressions) m.newAuthor = MULTIPLIERS.newAuthor;
  if (MULTIPLIERS.jitter) m.jitter = 1 + MULTIPLIERS.jitter * (2 * hash01(`${query.seed}|${c.id}`) - 1);
  return m;
}

/** Scales a score so a multiplier < 1 always makes it worse (negative scores are divided). */
const scale = (s, v) => (s >= 0 ? s * v : s / v);

export const adjustmentsScorer = {
  name: 'adjustments',
  score(query, candidates) {
    for (const c of candidates) {
      const m = adjustmentsFor(query, c);
      let s = c.score;
      for (const v of Object.values(m)) s = scale(s, v);
      Object.assign(c.breakdown.multipliers, m);
      c.breakdown.adjusted = s;
      c.score = s;
    }
    return candidates;
  },
};

/** n-th repeat multiplier: (1 - floor) · decay^n + floor (n = 0 for the first). */
export const decayFactor = (n, decay, floor) => (1 - floor) * decay ** n + floor;

/** Highest score first; ties by id so the order is stable. */
export const byScore = (a, b) => b.score - a.score || (a.id < b.id ? -1 : 1);

/**
 * Walks the ranked list; each further post by the same author (anonymous posts count by their real author, which
 * never leaves the server) and in the same home Table is multiplied by the decay factor. Then re-sorts.
 */
export function applyDiversity(candidates, params = DIVERSITY) {
  const sorted = [...candidates].sort(byScore);
  const byAuthor = new Map();
  const byTable = new Map();
  for (const c of sorted) {
    const a = idOf(c.post.author) || 'system';
    const t = c.hyd?.homeTable || idOf(c.post.tables?.[0]) || 'none';
    const an = byAuthor.get(a) || 0;
    const tn = byTable.get(t) || 0;
    const factor = decayFactor(an, params.authorDecay, params.authorFloor) * decayFactor(tn, params.tableDecay, params.tableFloor);
    byAuthor.set(a, an + 1);
    byTable.set(t, tn + 1);
    if (c.breakdown) c.breakdown.diversity = factor;
    c.score = scale(c.score, factor);
  }
  return sorted.sort(byScore);
}

export const diversityScorer = { name: 'diversity', score: (query, candidates) => applyDiversity(candidates) };

export const SCORERS = [valueModelScorer, adjustmentsScorer, diversityScorer];

/** Seed for the per-viewer, per-Berkeley-day jitter. */
export const seedFor = (viewerId, now) => `posts|${viewerId}|${berkeleyDate(now)}`;

