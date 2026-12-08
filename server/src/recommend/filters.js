/**
 * Filters, run in order after hydration (like home-mixer/filters). Each returns { kept, removed }.
 */
import { FILTERS } from './params.js';
import { isOfficialSource } from '../../../shared/spotSource.js';
import { FEATURE_LABEL, idOf, norm } from './util.js';
import { COMPUTED, FILTER_KEYS, matchesFilters as spotMatchesFilters, spotSearchText } from '../../../shared/taxonomy.js';

const split = (candidates, keep) => {
  const kept = [];
  const removed = [];
  candidates.forEach((c) => (keep(c) ? kept : removed).push(c));
  return { kept, removed };
};

/** The same spot twice (sources are merged earlier; this is the safety net). */
export const duplicatesFilter = {
  name: 'duplicates',
  filter(query, candidates) {
    const seen = new Set();
    return split(candidates, (c) => !seen.has(c.id) && seen.add(c.id));
  },
};

/** Spots the viewer marked "Not interested". */
export const hiddenFilter = {
  name: 'hidden',
  filter: (query, candidates) => split(candidates, (c) => !query.history.hidden.has(c.id)),
};

/** Spots posted by someone the viewer blocked, or who blocked the viewer. */
export const blockedAuthorFilter = {
  name: 'blocked_author',
  filter: (query, candidates) => split(candidates, (c) => !c.spot.createdBy || !query.blockedIds.has(idOf(c.spot.createdBy))),
};

// ---- Filter chips ---------------------------------------------------------------------------

/** Every filter the API takes (shared/taxonomy.js FILTER_KEYS): chips, any category, any feature, computed hours states. */
export const KNOWN_FILTERS = FILTER_KEYS;

/** The candidate's open state as the shared matcher wants it. */
const stateOf = (c) => c.hyd?.openState || { openNow: c.hyd?.open?.status === 'open', openLate: !!c.hyd?.openLate, closesSoon: false, open24h: false };

/** Does one candidate pass one chip? */
export const matchesChip = (c, chip) => matchesFilters(c, [chip]);

/**
 * Passes all chips? Category chips (Libraries, Cafes, Outdoor, or any category key) are alternatives (library OR
 * cafe); the others must all hold (silent AND outlets). Cafes include boba shops, Outdoor includes courtyards.
 * `talking` is not a Discover chip but the "Room for a group" collection opens with it. Same rules as the map
 * (shared matchesFilters).
 */
export function matchesFilters(c, filters) {
  return spotMatchesFilters(c.spot, filters, { state: stateOf(c), miles: c.hyd?.miles ?? null, nearMeMi: FILTERS.nearMeMi });
}

export const chipsFilter = {
  name: 'chips',
  enabled: (q) => (q.filters?.length || 0) > 0,
  filter: (query, candidates) => split(candidates, (c) => matchesFilters(c, query.filters)),
};

/** Text a search matches: name, building, room, address, description, category and feature labels. Accents ignored. */
export function searchText(spot) {
  return norm([spotSearchText(spot), ...(spot.features || []).map((f) => FEATURE_LABEL[f] || '')].join(' | '));
}
export const searchTokens = (q) => norm(q).split(/[^a-z0-9&'-]+/).filter(Boolean);

/**
 * Every word of the search must appear somewhere ("quiet doe" finds Doe's silent rooms). With the spot's open
 * state, its computed labels count too ("open late" finds spots open past 10pm today).
 */
export function matchesSearch(spot, q, state = null) {
  const tokens = searchTokens(q);
  if (!tokens.length) return true;
  const computed = state ? COMPUTED.filter((k) => state[FLAG[k.key]]).map((k) => k.label) : [];
  const text = `${searchText(spot)} | ${norm(computed.join(' | '))}`;
  return tokens.every((t) => text.includes(t));
}
const FLAG = { open_now: 'openNow', closes_soon: 'closesSoon', open_late: 'openLate', open_24h: 'open24h' };

export const searchFilter = {
  name: 'search',
  enabled: (q) => !!q.q?.trim(),
  filter: (query, candidates) => split(candidates, (c) => matchesSearch(c.spot, query.q, c.hyd?.openState)),
};

/**
 * Spots shown again and again (FILTERS.fatigueImpressions in 14 days) without an open, save or rating
 * are dropped, most-ignored first, but only while at least FILTERS.fatigueMinKeep candidates remain,
 * so a small or filtered feed never empties.
 */
export const fatigueFilter = {
  name: 'impression_fatigue',
  filter(query, candidates) {
    const minKeep = Math.max(FILTERS.fatigueMinKeep, query.limit || 0);
    const allowed = Math.max(0, candidates.length - minKeep);
    if (!allowed) return { kept: candidates, removed: [] };
    const tired = candidates
      .filter((c) => (c.hyd?.impressions || 0) >= FILTERS.fatigueImpressions && !c.hyd?.interacted && !c.hyd?.saved)
      .sort((a, b) => b.hyd.impressions - a.hyd.impressions || (a.id < b.id ? -1 : 1))
      .slice(0, allowed);
    const drop = new Set(tired.map((c) => c.id));
    return split(candidates, (c) => !drop.has(c.id));
  },
};

/** Official / community (docs/map-plan.md 2.5): `source` on the request, applied before scoring. */
export const sourceFilter = {
  name: 'source',
  enabled: (q) => !!q.source && q.source !== 'all',
  filter: (query, candidates) => split(candidates, (c) => isOfficialSource(c.spot.source) === (query.source === 'official')),
};

export const FILTER_LIST = [duplicatesFilter, hiddenFilter, blockedAuthorFilter, sourceFilter, chipsFilter, searchFilter, fatigueFilter];
