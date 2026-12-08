/**
 * Discover "For You" recommender. Pipeline design inspired by xai-org/x-algorithm (Apache-2.0); see
 * NOTICE. Entry point: forYou() returns exactly the GET /api/discover body.
 *
 *   query hydrators  viewer, history, friends, groups, spots, global stats   (queryHydrators.js)
 *   sources          friends, groups, similar, popular, nearby, new, backfill (sources.js)
 *   hydrators        photos, ratings, open status, distance, viewer state...  (candidateHydrators.js)
 *   filters          duplicates, hidden, blocked, chips, search, fatigue      (filters.js)
 *   scorers          value model, adjustments, diversity                       (scorers.js)
 *   selector         top-K + reasons                                           (selector.js, reasons.js)
 *   blender          collections, friend activity, group session               (blender.js)
 *   finalize         page from the cursor offset                               (selector.js#paginate)
 */
import { runPipeline } from './pipeline.js';
import { QUERY_HYDRATORS, DEPENDENT_QUERY_HYDRATORS } from './queryHydrators.js';
import { SOURCE_LIST, candidateKey, mergeCandidates } from './sources.js';
import { CANDIDATE_HYDRATORS } from './candidateHydrators.js';
import { FILTER_LIST, KNOWN_FILTERS } from './filters.js';
import { migrateFilter } from '../../../shared/taxonomy.js';
import { parseSourceFilter } from '../../../shared/spotSource.js';
import { SCORERS, seedFor } from './scorers.js';
import { topKSelector, decodeCursor, encodeCursor, paginate, requestKey } from './selector.js';
import { blender } from './blender.js';
import { SELECT } from './params.js';
import { friendsSavedMap } from '../lib/saves.js';
import { Spot } from '../models/Spot.js';

export * as params from './params.js';
export { runPipeline } from './pipeline.js';
export * from './queryHydrators.js';
export * from './sources.js';
export * from './candidateHydrators.js';
export * from './filters.js';
export * from './scorers.js';
export * from './selector.js';
export * from './reasons.js';
export * from './blender.js';

/** Drops spots hidden after the page-1 snapshot from later pages without moving anything else. */
async function finalize(query, items) {
  const { page, nextOffset } = paginate(items, query.offset, query.limit);
  const cards = page.filter((card) => card.type !== 'spot' || !query.history.hiddenLater.has(card.spot.id));
  // Saved (docs/saved-plan.md 3.3): isSaved comes from the history snapshot; saveCount and the privacy-checked
  // "friends saved" line are read once for the whole page (2 batch queries plus the friends lookups, never per card).
  const spotCards = cards.filter((c) => c.type === 'spot');
  if (spotCards.length) {
    const ids = spotCards.map((c) => c.spot.id);
    const [friends, counts] = await Promise.all([
      friendsSavedMap({ _id: query.viewerId }, ids),
      Spot.find({ _id: { $in: ids } }, { saveCount: 1 }).lean(),
    ]);
    const countOf = new Map(counts.map((s) => [String(s._id), s.saveCount || 0]));
    for (const c of spotCards) {
      c.spot.isSaved = !!c.spot.saved;
      c.spot.saveCount = countOf.get(c.spot.id) || 0;
      c.spot.friendsSaved = friends.get(c.spot.id) || null;
    }
  }
  const nextCursor = nextOffset == null
    ? null
    : encodeCursor({ offset: nextOffset, now: query.now, snapshotAt: query.snapshotAt, seed: query.seed, key: query.requestKey, location: query.location });
  return { cards, nextCursor };
}

export const FOR_YOU_PIPELINE = {
  name: 'discover_for_you',
  queryHydrators: QUERY_HYDRATORS,
  dependentQueryHydrators: DEPENDENT_QUERY_HYDRATORS,
  sources: SOURCE_LIST,
  key: candidateKey,
  merge: mergeCandidates,
  hydrators: CANDIDATE_HYDRATORS,
  filters: FILTER_LIST,
  scorers: SCORERS,
  selector: topKSelector,
  blender,
  finalize,
};

const locationNeeded = () => Object.assign(new Error('Turn on location to see spots near you.'), { code: 'location_needed', status: 400 });

/** Validates the request and builds the pipeline query (page 1, or page N from its cursor). */
export function buildRequest({ viewerId, cursor = null, filters = [], q = '', source = 'all', location = null, limit = SELECT.defaultLimit, now = new Date() }) {
  const src = parseSourceFilter(source);
  // Old filter names (quiet, group, late) map to silent, talking, open_late.
  const applied = [...new Set((Array.isArray(filters) ? filters : String(filters).split(',')).map((f) => migrateFilter(String(f).trim())).filter((f) => KNOWN_FILTERS.includes(f)))];
  const search = String(q || '').trim();
  const lim = Math.min(SELECT.maxLimit, Math.max(1, Math.floor(Number(limit)) || SELECT.defaultLimit));
  const key = requestKey(applied, search, src);
  const validLoc = location && Number.isFinite(Number(location.lat)) && Number.isFinite(Number(location.lng)) ? { lat: Number(location.lat), lng: Number(location.lng) } : null;
  let req;
  if (cursor) {
    const c = decodeCursor(cursor, key);
    req = { offset: c.offset, now: c.now, snapshotAt: c.snapshotAt, seed: c.seed, location: c.location ?? validLoc };
  } else {
    const t = now instanceof Date ? now : new Date(now);
    req = { offset: 0, now: t, snapshotAt: new Date(Math.max(Date.now(), t.getTime())), seed: seedFor(String(viewerId), t), location: validLoc };
  }
  if (applied.includes('near_me') && !req.location) throw locationNeeded();
  return { ...req, viewerId: String(viewerId), filters: applied, q: search, source: src, limit: lim, requestKey: key };
}

/** Runs the pipeline. Returns { body, run } (run = the full pipeline result, for explain). */
export async function runForYou(opts) {
  const request = buildRequest(opts);
  const run = await runPipeline(FOR_YOU_PIPELINE, request);
  const { query } = run;
  const body = {
    cards: run.result.cards,
    nextCursor: run.result.nextCursor,
    viewer: { isNew: !!query.isNewViewer, hasLocation: !!query.location, spotTypes: query.viewer.study.spotTypes },
    appliedFilters: query.filters,
    source: query.source || 'all',
  };
  return { body, run };
}

/**
 * GET /api/discover body: { cards, nextCursor, viewer: { isNew, hasLocation, spotTypes }, appliedFilters }.
 * Throws an Error with code 'location_needed' (near_me without location) or 'bad_cursor'.
 * Pass debug: true to also get `debug` (pipeline summary + per-candidate scores); not for public use.
 */
export async function forYou(opts) {
  const { body, run } = await runForYou(opts);
  return opts?.debug ? { ...body, debug: debugInfo(run) } : body;
}

/** forYou plus the pipeline summary and every candidate's score breakdown, for tuning. */
export async function explain(opts) {
  return forYou({ ...opts, debug: true });
}

function debugInfo(run) {
  const r4 = (x) => (typeof x === 'number' ? Math.round(x * 10000) / 10000 : x);
  const roundAll = (o) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, r4(v)]));
  return {
    summary: run.summary,
    viewer: { isNew: run.query.isNewViewer, likes: { categories: Object.fromEntries(run.query.prefs.categories), features: Object.fromEntries(run.query.prefs.features) } },
    ranked: run.selected.map((c, i) => ({
      rank: i + 1,
      id: c.id,
      name: c.spot.name,
      category: c.spot.category,
      score: r4(c.score),
      source: c.source,
      via: c.via,
      reason: c.reason,
      sources: c.sources.map((s) => `${s.name}:${r4(s.strength)}`),
      signals: roundAll(c.breakdown?.signals),
      p: roundAll(c.breakdown?.p),
      weighted: r4(c.breakdown?.weighted),
      multipliers: roundAll(c.breakdown?.multipliers),
      diversity: r4(c.breakdown?.diversity),
      building: c.breakdown?.building,
    })),
    removed: run.removed.map(({ candidate, filter }) => ({ id: candidate.id, name: candidate.spot.name, filter })),
  };
}
