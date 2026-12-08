/**
 * Scoring, in the shape of x-algorithm's value model (home-mixer/scorers/value_model.rs):
 *   1. valueModelScorer: per-action probabilities p(open), p(save), p(rate), p(visit), p(hide) from
 *      simple signals, then weighted = sum of ACTION_WEIGHTS[a] * p(a).
 *   2. adjustmentsScorer: out-of-network discount, new-spot boost (like author_cold_start.rs),
 *      search-name boost, small deterministic jitter.
 *   3. diversityScorer: repeated-category / same-building decay (like author diversity), re-sorted.
 * Every step is written to candidate.breakdown for explain().
 */
import { ACTION_WEIGHTS, POPULAR_SAVES_FULL, DIVERSITY, IGNORED_FULL, MODEL, MULTIPLIERS, OPENED_FULL, OPEN_UNKNOWN, PROXIMITY } from './params.js';
import { berkeleyDate, hash01, MI_TO_M, milesBetween, norm, spotPoint } from './util.js';
import { featureMatch } from './sources.js';
import { searchTokens } from './filters.js';

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const sigmoid = (x) => 1 / (1 + Math.exp(-x));

/** The model's inputs for one candidate, each in [0, 1]. See SIGNALS in params.js. */
export function signalsFor(query, c) {
  const h = c.hyd || {};
  const prefs = query.prefs;
  const stated = prefs.statedTypes.size > 0;
  const ignoredCount = h.interacted || h.saved ? 0 : h.impressions || 0;
  return {
    category: clamp01(prefs.categories.get(c.spot.category) || 0),
    features: clamp01(featureMatch(c.spot, prefs)),
    mismatch: stated && !prefs.categories.get(c.spot.category) ? 1 : 0,
    proximity: h.miles == null ? PROXIMITY.unknown : Math.exp(-h.miles / PROXIMITY.scaleMi),
    quality: clamp01(((h.bayes ?? query.stats.mean) - 1) / 4),
    popular: query.stats.maxTrend > 0 ? clamp01(Math.log1p(h.trend || 0) / Math.log1p(query.stats.maxTrend)) : 0,
    friends: clamp01(1 - Math.exp(-0.8 * (h.friendActivity?.count || 0))),
    openNow: h.open?.status === 'open' ? 1 : h.open?.status === 'unknown' ? OPEN_UNKNOWN : 0,
    timeFit: prefs.likesLate && h.openLate ? 1 : 0,
    group: h.groupHere ? 1 : 0,
    ignored: clamp01(ignoredCount / IGNORED_FULL),
    saved: h.saved ? 1 : 0,
    friendSaves: clamp01(1 - Math.exp(-0.8 * (h.friendSaves || 0))),
    popularSaves: clamp01(Math.log1p(c.spot.saveCount || 0) / Math.log1p(POPULAR_SAVES_FULL)),
    rated: h.myRating != null ? 1 : 0,
    opened: clamp01((h.opens || 0) / OPENED_FULL),
  };
}

/** p(action) = sigmoid(bias + sum coef * signal), for every action in MODEL. */
export function predictActions(signals, model = MODEL) {
  const p = {};
  for (const [action, { bias, coef }] of Object.entries(model)) {
    let z = bias;
    for (const [k, w] of Object.entries(coef)) z += w * (signals[k] || 0);
    p[action] = sigmoid(z);
  }
  return p;
}

/** Final = sum of weight * p(action). */
export function weightedScore(p, weights = ACTION_WEIGHTS) {
  return Object.entries(weights).reduce((s, [a, w]) => s + w * (p[a] || 0), 0);
}

export const valueModelScorer = {
  name: 'value_model',
  score(query, candidates) {
    for (const c of candidates) {
      const signals = signalsFor(query, c);
      const p = predictActions(signals);
      const weighted = weightedScore(p);
      c.breakdown = { signals, p, weighted, multipliers: {} };
      c.score = weighted;
    }
    return candidates;
  },
};

/** Multipliers after the weighted sum. Pure on one candidate so it can be unit-tested. */
export function adjustmentsFor(query, c) {
  const m = {};
  const names = new Set(c.sources.map((s) => s.name));
  if ([...names].every((n) => n === 'backfill')) m.outOfNetwork = MULTIPLIERS.backfillOnly;
  else if ([...names].every((n) => n === 'popular' || n === 'backfill')) m.outOfNetwork = MULTIPLIERS.popularOnly;
  if (c.hyd?.isNew && (c.hyd.globalImpressions || 0) < MULTIPLIERS.newSpotMaxImpressions) m.newSpot = MULTIPLIERS.newSpot;
  if (query.q?.trim()) {
    const name = norm(c.spot.name);
    if (searchTokens(query.q).every((t) => name.includes(t))) m.searchName = MULTIPLIERS.searchName;
  }
  if (MULTIPLIERS.jitter) m.jitter = 1 + MULTIPLIERS.jitter * (2 * hash01(`${query.seed}|${c.id}`) - 1);
  return m;
}

export const adjustmentsScorer = {
  name: 'adjustments',
  score(query, candidates) {
    for (const c of candidates) {
      const m = adjustmentsFor(query, c);
      // Negative scores (likely hides) must still go down when discounted: apply to the distance from 0
      // in the right direction by scaling positive scores and dividing negative ones.
      let s = c.score;
      for (const v of Object.values(m)) s = s >= 0 ? s * v : s / v;
      Object.assign(c.breakdown.multipliers, m);
      c.breakdown.adjusted = s;
      c.score = s;
    }
    return candidates;
  },
};

/** n-th repeat multiplier: (1 - floor) * decay^n + floor (n = 0 for the first). */
export const decayFactor = (n, decay, floor) => (1 - floor) * decay ** n + floor;

/** Groups spots that are in the same building by key or within DIVERSITY.sameBuildingMeters. */
export function buildingGroups(candidates, meters = DIVERSITY.sameBuildingMeters) {
  const parent = new Map(candidates.map((c) => [c.id, c.id]));
  const find = (x) => (parent.get(x) === x ? x : (parent.set(x, find(parent.get(x))), parent.get(x)));
  const union = (a, b) => parent.set(find(a), find(b));
  const byKey = new Map();
  for (const c of candidates) {
    const key = c.hyd?.building;
    if (key && !key.startsWith('spot:')) {
      if (byKey.has(key)) union(c.id, byKey.get(key));
      else byKey.set(key, c.id);
    }
  }
  for (let i = 0; i < candidates.length; i += 1) {
    for (let j = i + 1; j < candidates.length; j += 1) {
      if (milesBetween(spotPoint(candidates[i].spot), spotPoint(candidates[j].spot)) * MI_TO_M <= meters) union(candidates[i].id, candidates[j].id);
    }
  }
  return new Map(candidates.map((c) => [c.id, find(c.id)]));
}

/** Sort by score, highest first; ties by id so the order is stable. */
export const byScore = (a, b) => b.score - a.score || (a.id < b.id ? -1 : 1);

/**
 * Walk the ranked list; each additional spot of a category (and of a building) is multiplied by the
 * decay factor. Then re-sort. Returns the candidates in their new order.
 */
export function applyDiversity(candidates, params = DIVERSITY) {
  const sorted = [...candidates].sort(byScore);
  const building = buildingGroups(sorted, params.sameBuildingMeters);
  const catSeen = new Map();
  const bldSeen = new Map();
  for (const c of sorted) {
    const cn = catSeen.get(c.spot.category) || 0;
    const b = building.get(c.id);
    const bn = bldSeen.get(b) || 0;
    const factor = decayFactor(cn, params.categoryDecay, params.categoryFloor) * decayFactor(bn, params.buildingDecay, params.buildingFloor);
    catSeen.set(c.spot.category, cn + 1);
    bldSeen.set(b, bn + 1);
    if (c.breakdown) Object.assign(c.breakdown, { diversity: factor, building: b });
    c.score = c.score >= 0 ? c.score * factor : c.score / factor;
  }
  return sorted.sort(byScore);
}

export const diversityScorer = { name: 'diversity', score: (query, candidates) => applyDiversity(candidates) };

export const SCORERS = [valueModelScorer, adjustmentsScorer, diversityScorer];

/** Seed for the per-viewer, per-Berkeley-day jitter. */
export const seedFor = (viewerId, now) => `${viewerId}|${berkeleyDate(now)}`;
