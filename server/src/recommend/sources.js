/**
 * Candidate sources. Each returns spots with the source's name, a strength in [0, 1] and the signal
 * behind it (used for the reason text). The pipeline runs them in parallel and merges by spot, keeping
 * every source a spot came from; the strongest (SOURCES.priority, then strength) decides the card's
 * `source` and reason.
 *
 * In x-algorithm terms: friends and groups are in-network, similar is the viewer's own taste,
 * popular is the shared out-of-network list, nearby and new are context, backfill makes sure every
 * spot is reachable even for a viewer with no history.
 */
import { SOURCES, WINDOWS } from './params.js';
import { isOfficialSource } from '../../../shared/spotSource.js';
import { DAY_MS, idOf, milesBetween, spotPoint } from './util.js';
import { relatedCategory } from './queryHydrators.js';

/** A candidate: one spot plus where it came from. Later stages add `hyd`, `signals`, `score`. */
export const candidate = (spot, name, strength, signal = {}) => ({ id: idOf(spot), spot, sources: [{ name, strength, ...signal }] });
export const candidateKey = (c) => c.id;
export const mergeCandidates = (a, b) => ({ ...a, sources: [...a.sources, ...b.sources] });

const top = (list, n) => list.sort((a, b) => b.sources[0].strength - a.sources[0].strength || (a.id < b.id ? -1 : 1)).slice(0, n);

/** Spots friends rated well, reviewed or saved (only what their privacy settings let others see). */
export const friendsSource = {
  name: 'friends',
  enabled: (q) => (q.friends?.ids?.size || 0) > 0,
  fetch(query) {
    const P = SOURCES.friends;
    const per = new Map();
    const add = (spotId, userId, weight, entry) => {
      if (!per.has(spotId)) per.set(spotId, { total: 0, friends: new Set(), entries: [] });
      const row = per.get(spotId);
      row.total += weight;
      row.friends.add(userId);
      row.entries.push(entry);
    };
    for (const r of query.friends.reviews) {
      if (r.rating < P.minRating) continue;
      const w = (P.perRating[r.rating] ?? 1) + (r.text?.trim() ? P.reviewText : 0);
      add(idOf(r.spot), idOf(r.user), w, { userId: idOf(r.user), kind: r.text?.trim() ? 'reviewed' : 'rated', rating: r.rating, at: r.createdAt });
    }
    for (const s of query.friends.saves) add(idOf(s.spot), idOf(s.user), P.save, { userId: idOf(s.user), kind: 'saved', rating: null, at: s.createdAt });
    const out = [];
    for (const [spotId, row] of per) {
      const spot = query.spotsById.get(spotId);
      if (!spot) continue;
      // The entry a reason will mention: highest rating first, then most recent.
      const lead = row.entries.sort((a, b) => (b.rating || 0) - (a.rating || 0) || b.at - a.at)[0];
      out.push(candidate(spot, 'friends', 1 - Math.exp(-P.saturation * row.total), { friendIds: [...row.friends], lead }));
    }
    return top(out, P.maxResults);
  },
};

/** Where the viewer's study groups meet. */
export const groupsSource = {
  name: 'groups',
  enabled: (q) => (q.groups?.mine?.length || 0) > 0,
  fetch(query) {
    return query.groups.mine
      .map((g) => query.spotsById.get(idOf(g.spot)) && candidate(query.spotsById.get(idOf(g.spot)), 'groups', 1, { groupId: idOf(g), groupLabel: g.course || '', groupName: g.name }))
      .filter(Boolean);
  },
};

/** Spot-to-spot similarity in [0, 1]: category, shared features, and how close they are. */
export function spotSimilarity(a, b) {
  const W = SOURCES.similar.weights;
  const cat = a.category === b.category ? 1 : relatedCategory(a.category, b.category) ? 0.5 : 0;
  const fa = new Set(a.features || []);
  const fb = new Set(b.features || []);
  const union = new Set([...fa, ...fb]).size;
  const feat = union ? [...fa].filter((f) => fb.has(f)).length / union : 0;
  const dist = Math.exp(-milesBetween(spotPoint(a), spotPoint(b)) / SOURCES.similar.distanceScaleMi);
  return W.category * cat + W.features * feat + W.distance * dist;
}

/** Share of the viewer's liked features that the spot has, weighted by how much they like each. */
export function featureMatch(spot, prefs) {
  let total = 0;
  let hit = 0;
  for (const [f, w] of prefs.features) {
    if (w <= 0) continue;
    total += w;
    if ((spot.features || []).includes(f)) hit += w;
  }
  return total ? hit / total : 0;
}

/** Similar to what the viewer saved or rated highly, or matching their stated study style. */
export const similarSource = {
  name: 'similar',
  fetch(query) {
    const P = SOURCES.similar;
    const { history, prefs, spotsById } = query;
    const anchors = [
      ...[...history.saved].map(([id, at]) => ({ id, at, how: 'saved' })),
      ...[...history.ratings].filter(([, r]) => r.rating >= P.anchorMinRating).map(([id, r]) => ({ id, at: r.at, how: 'rated' })),
    ]
      .filter((a) => spotsById.has(a.id))
      .sort((a, b) => b.at - a.at)
      .filter((a, i, list) => list.findIndex((x) => x.id === a.id) === i)
      .slice(0, P.maxAnchors);
    const anchorIds = new Set(anchors.map((a) => a.id));
    const out = [];
    for (const spot of query.spots) {
      const id = idOf(spot);
      if (anchorIds.has(id)) continue;
      let best = null;
      for (const a of anchors) {
        const sim = spotSimilarity(spotsById.get(a.id), spot);
        if (!best || sim > best.sim) best = { sim, anchor: a };
      }
      const learned = (spot.features || []).find((f) => prefs.learnedFeatures.has(f)) || null;
      if (best && best.sim >= P.minSimilarity) {
        const anchorSpot = spotsById.get(best.anchor.id);
        out.push(candidate(spot, 'similar', best.sim, { kind: 'anchor', anchorId: best.anchor.id, anchorName: anchorSpot.name, how: best.anchor.how, learnedFeature: learned }));
        continue;
      }
      // Stated study style (spot types and "look for"), for viewers with little history.
      const pref = 0.5 * (prefs.categories.get(spot.category) || 0) + 0.5 * featureMatch(spot, prefs);
      if (pref >= 0.5) {
        const stated = prefs.statedTypes.has(spot.category) || (spot.features || []).some((f) => prefs.statedFeatures.has(f));
        out.push(candidate(spot, 'similar', P.preferenceStrength * pref, { kind: 'preference', learnedFeature: learned, stated }));
      }
    }
    return top(out, P.maxResults);
  },
};

/** Trending this week and top rated (shrunk), campus-wide. Same list for everyone. */
export const popularSource = {
  name: 'popular',
  fetch(query) {
    const P = SOURCES.popular;
    const { stats, spotsById } = query;
    const trending = [...stats.trend]
      .filter(([id, t]) => spotsById.has(id) && t.score >= P.trendingMinScore)
      .map(([id, t]) => candidate(spotsById.get(id), 'popular', stats.maxTrend ? t.score / stats.maxTrend : 0, { kind: 'trending', trend: t.score }));
    const topRated = [...stats.rating]
      .filter(([id, r]) => spotsById.has(id) && r.bayes >= P.topRatedMin && r.n >= P.topRatedMinCount)
      .map(([id, r]) => candidate(spotsById.get(id), 'popular', Math.min(1, (r.bayes - 3) / 2), { kind: 'top_rated', bayes: r.bayes }));
    return [...top(trending, P.trendingResults), ...top(topRated, P.topRatedResults)];
  },
};

/** Closest spots to the viewer, when we know where they are. */
export const nearbySource = {
  name: 'nearby',
  enabled: (q) => !!q.location,
  fetch(query) {
    const P = SOURCES.nearby;
    const out = [];
    for (const spot of query.spots) {
      const mi = milesBetween(query.location, spotPoint(spot));
      if (mi <= P.radiusMi) out.push(candidate(spot, 'nearby', 1 - mi / P.radiusMi, { miles: mi }));
    }
    return top(out, P.maxResults);
  },
};

/** Recently added spots (student-added; the starter set isn't "new"). */
export const newSource = {
  name: 'new',
  fetch(query) {
    const P = SOURCES.new;
    const now = query.now.getTime();
    const out = [];
    for (const spot of query.spots) {
      if (!isNewSpot(spot, query.now)) continue;
      const ageDays = Math.max(0, (now - new Date(spot.createdAt).getTime()) / DAY_MS);
      out.push(candidate(spot, 'new', 1 - ageDays / WINDOWS.newSpotDays, { ageDays }));
    }
    return top(out, P.maxResults);
  },
};

export function isNewSpot(spot, now) {
  if (!spot.createdAt) return false;
  if (!SOURCES.new.includeSeed && isOfficialSource(spot.source)) return false;
  const age = now.getTime() - new Date(spot.createdAt).getTime();
  return age >= 0 && age <= WINDOWS.newSpotDays * DAY_MS;
}

/** Every spot, lowest priority, so a viewer with no history (or a deep scroll) still gets a full feed. */
export const backfillSource = {
  name: 'backfill',
  fetch(query) {
    const n = SOURCES.backfill.minFeedSize;
    const list = query.spots.length <= n
      ? query.spots
      : [...query.spots].sort((a, b) => (query.stats.rating.get(idOf(b))?.bayes || 0) - (query.stats.rating.get(idOf(a))?.bayes || 0)).slice(0, n);
    return list.map((spot) => candidate(spot, 'backfill', 0, { kind: 'backfill' }));
  },
};

export const SOURCE_LIST = [friendsSource, groupsSource, similarSource, popularSource, nearbySource, newSource, backfillSource];

/** The source entry that decides the card's source and reason (see SOURCES.priority). */
export function strongestSource(c) {
  const order = Object.keys(SOURCES.priority);
  const eff = (x) => (SOURCES.priority[x.name] ?? 0) * (0.5 + 0.5 * x.strength);
  return [...c.sources].sort((a, b) => eff(b) - eff(a) || order.indexOf(a.name) - order.indexOf(b.name))[0];
}
