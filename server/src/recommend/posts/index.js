/**
 * Discussion "For You" recommender (Home feed). A second pipeline on the same runner as Discover (../pipeline.js);
 * design inspired by xai-org/x-algorithm (Apache-2.0), see NOTICE. Entry point: forYouPosts() returns exactly the
 * GET /api/discuss/feed?feed=home&sort=for_you body.
 *
 *   query hydrators  access (Tables, blocks, friends, follows), history (seen, hidden, affinity), interests,
 *                    then class tags and similar Tables                                     (queryHydrators.js)
 *   sources          tables, friends, follows, friend_activity | similar_tables, spots,
 *                    class_tags, popular, fresh                                              (sources.js)
 *   hydrators        Tables, authors, engagement, friends' activity                         (candidateHydrators.js)
 *   filters          duplicates, age, own, hidden, blocked, Table access, status,
 *                    crossposts, previously seen                                             (filters.js)
 *   scorers          value model, adjustments, author / Table diversity                     (scorers.js)
 *   selector         top-K minus already-served posts, one page                              (selector.js)
 *   blender          "Tables you might like", trending post                                  (blender.js)
 *   finalize         PostCards (lib/discussPosts.js), reasons, cursor                        (here)
 */
import mongoose from 'mongoose';
import { User } from '../../models/User.js';
import { Spot } from '../../models/Spot.js';
import { runPipeline } from '../pipeline.js';
import { QUERY_HYDRATORS, DEPENDENT_QUERY_HYDRATORS } from './queryHydrators.js';
import { SOURCE_LIST, candidateKey, mergeCandidates, strongestSource } from './sources.js';
import { CANDIDATE_HYDRATORS } from './candidateHydrators.js';
import { FILTER_LIST } from './filters.js';
import { SCORERS, seedFor } from './scorers.js';
import { topKSelector, servedHash, encodeForYouCursor, decodeForYouCursor } from './selector.js';
import { blender } from './blender.js';
import { reasonForPost } from './reasons.js';
import { cardsForPosts } from './cards.js';
import { tableCards } from '../../lib/tables.js';
import { firstNameOf, idOf } from '../util.js';
import { SELECT } from './params.js';

export * as postParams from './params.js';
export * from './queryHydrators.js';
export * from './sources.js';
export * from './candidateHydrators.js';
export * from './filters.js';
export * from './scorers.js';
export * from './selector.js';
export * from './blender.js';
export * from './reasons.js';

/** First names for reasons (friends / follows), honoring showRealName via firstNameOf. */
async function namesFor(ids) {
  if (!ids.length) return new Map();
  const users = await User.find({ _id: { $in: ids.map((id) => new mongoose.Types.ObjectId(id)) }, deactivatedAt: null }, { firstName: 1, lastName: 1, displayName: 1, username: 1, settings: 1 }).lean();
  return new Map(users.map((u) => [idOf(u), firstNameOf(u, u.settings)]));
}

/** Serializes the blended page and builds the next cursor. */
async function finalize(query, items) {
  const postItems = items.filter((i) => i.kind === 'post' || i.kind === 'trending_post');
  const cs = postItems.map((i) => i.c);
  // Names and spots the reasons mention.
  const nameIds = new Set();
  const spotIds = new Set();
  for (const c of cs) {
    const s = strongestSource(c);
    if (s?.name === 'friend_activity') (c.hyd?.friendCommenters || []).slice(0, 2).forEach((id) => nameIds.add(id));
    if (s?.name === 'follows' && c.post.author) nameIds.add(idOf(c.post.author));
    if (s?.name === 'spots' && s.via) spotIds.add(String(s.via));
  }
  const [names, spots, cards] = await Promise.all([
    namesFor([...nameIds]),
    spotIds.size ? Spot.find({ _id: { $in: [...spotIds].map((id) => new mongoose.Types.ObjectId(id)) } }, { name: 1 }).lean().then((r) => new Map(r.map((s) => [idOf(s), s.name]))) : new Map(),
    cardsForPosts(query.viewerUser, cs.map((c) => c.post)),
  ]);
  const cardOf = new Map(cards.map((card) => [card.id, card])); // postCards drops posts the viewer can't see
  const withReason = (c) => {
    const card = cardOf.get(c.id);
    if (!card) return null;
    const reason = reasonForPost(query, c, { names, spots });
    return reason ? { ...card, reason } : card;
  };

  const out = [];
  for (const item of items) {
    if (item.kind === 'post') {
      const card = withReason(item.c);
      if (card) out.push(card);
    } else if (item.kind === 'trending_post') {
      const card = withReason(item.c);
      if (card) out.push({ kind: 'trending_post', id: item.id, title: item.title, post: card });
    } else if (item.kind === 'tables_suggestion') {
      const reasons = new Map(item.tables.map((t) => [idOf(t.table), t.reason]));
      const tables = await tableCards(query.viewerUser, item.tables.map((t) => t.table), { reasons });
      if (tables.length) out.push({ kind: 'tables_suggestion', id: item.id, title: item.title, tables });
    }
  }

  const served = new Set(query.served);
  cs.forEach((c) => served.add(servedHash(c.id)));
  const more = (query.rest?.length || 0) > 0 && query.page < SELECT.maxPages;
  const nextCursor = more ? encodeForYouCursor({ now: query.now, snapshotAt: query.snapshotAt, seed: query.seed, page: query.page + 1, served }) : null;
  return { items: out, nextCursor, newSince: query.now.toISOString() };
}

export const POSTS_FOR_YOU_PIPELINE = {
  name: 'discuss_for_you',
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

/** Builds the pipeline request: page 1, or page N from its cursor (throws { code: 'bad_cursor' }). */
export function buildPostsRequest({ viewer, cursor = null, now = new Date(), limit = SELECT.pageSize }) {
  const viewerId = idOf(viewer);
  const lim = Math.min(SELECT.pageSize, Math.max(1, Math.floor(Number(limit)) || SELECT.pageSize));
  if (cursor) {
    const c = decodeForYouCursor(cursor);
    return { viewerId, viewerUser: viewer, now: c.now, snapshotAt: c.snapshotAt, seed: c.seed, page: c.page, served: c.served, limit: lim };
  }
  const t = now instanceof Date ? now : new Date(now);
  return { viewerId, viewerUser: viewer, now: t, snapshotAt: new Date(Math.max(Date.now(), t.getTime())), seed: seedFor(viewerId, t), page: 1, served: new Set(), limit: lim };
}

/** Runs the pipeline. Returns { body, run } (run = the full pipeline result, for explain). */
export async function runPostsForYou(opts) {
  const run = await runPipeline(POSTS_FOR_YOU_PIPELINE, buildPostsRequest(opts));
  return { body: run.result, run };
}

/**
 * Home For You page: { items: (PostCard | BlendCard)[], nextCursor, newSince }. viewer: the signed-in user doc.
 * Pass debug: true to also get `debug` (pipeline summary + per-candidate scores); not for public use.
 */
export async function forYouPosts(opts) {
  const { body, run } = await runPostsForYou(opts);
  return opts?.debug ? { ...body, debug: debugInfo(run) } : body;
}

/** forYouPosts plus the stage summary and every candidate's score breakdown, for tuning. */
export const explainPosts = (opts) => forYouPosts({ ...opts, debug: true });

function debugInfo(run) {
  const r4 = (x) => (typeof x === 'number' ? Math.round(x * 10000) / 10000 : x);
  const roundAll = (o) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, r4(v)]));
  return {
    summary: run.summary,
    ranked: run.selected.map((c, i) => ({
      rank: i + 1,
      id: c.id,
      title: c.post.title,
      table: run.query.tables.get(c.hyd?.homeTable)?.handle || null,
      score: r4(c.score),
      sources: c.sources.map((s) => `${s.name}:${r4(s.strength)}`),
      signals: roundAll(c.breakdown?.signals),
      p: roundAll(c.breakdown?.p),
      weighted: r4(c.breakdown?.weighted),
      multipliers: roundAll(c.breakdown?.multipliers),
      diversity: r4(c.breakdown?.diversity),
    })),
    removed: run.removed.map(({ candidate, filter }) => ({ id: candidate.id, title: candidate.post.title, filter })),
  };
}
