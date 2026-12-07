/**
 * Filters, run in order after hydration (like home-mixer/filters). Each returns { kept, removed }.
 */
import { FILTERS } from './params.js';
import { CATEGORY_LABEL, FEATURE_LABEL, idOf, norm } from './util.js';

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

const CATEGORY_CHIPS = { library: ['library'], cafe: ['cafe', 'tea'], outdoor: ['outdoor'] };
export const KNOWN_FILTERS = ['library', 'cafe', 'outdoor', 'quiet', 'outlets', 'open_now', 'open_late', 'near_me', 'group'];

/** Does one candidate pass one (non-category) chip? */
export function matchesChip(c, chip) {
  const features = c.spot.features || [];
  switch (chip) {
    case 'quiet': case 'outlets': case 'group': return features.includes(chip);
    case 'open_now': return c.hyd?.open?.status === 'open';
    case 'open_late': return !!c.hyd?.openLate;
    case 'near_me': return c.hyd?.miles != null && c.hyd.miles <= FILTERS.nearMeMi;
    default: return CATEGORY_CHIPS[chip] ? CATEGORY_CHIPS[chip].includes(c.spot.category) : true;
  }
}

/**
 * Passes all chips? Category chips (library, cafe, outdoor) are alternatives (library OR cafe); the
 * others must all hold (quiet AND outlets). `cafe` includes tea & boba. `group` is not a chip in the
 * UI but the "Room for a group" collection opens with it.
 */
export function matchesFilters(c, filters) {
  const cats = filters.filter((f) => CATEGORY_CHIPS[f]);
  if (cats.length && !cats.some((f) => matchesChip(c, f))) return false;
  return filters.filter((f) => !CATEGORY_CHIPS[f]).every((f) => matchesChip(c, f));
}

export const chipsFilter = {
  name: 'chips',
  enabled: (q) => (q.filters?.length || 0) > 0,
  filter: (query, candidates) => split(candidates, (c) => matchesFilters(c, query.filters)),
};

/** Text a search matches: name, category label, features, address, note. Accents ignored. */
export function searchText(spot) {
  return norm([spot.name, spot.category, CATEGORY_LABEL[spot.category], ...(spot.features || []).map((f) => `${f} ${FEATURE_LABEL[f] || ''}`), spot.address, spot.note].join(' | '));
}
export const searchTokens = (q) => norm(q).split(/[^a-z0-9&'-]+/).filter(Boolean);

/** Every word of the search must appear somewhere ("quiet doe" finds Doe's quiet rooms). */
export function matchesSearch(spot, q) {
  const tokens = searchTokens(q);
  if (!tokens.length) return true;
  const text = searchText(spot);
  return tokens.every((t) => text.includes(t));
}

export const searchFilter = {
  name: 'search',
  enabled: (q) => !!q.q?.trim(),
  filter: (query, candidates) => split(candidates, (c) => matchesSearch(c.spot, query.q)),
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

export const FILTER_LIST = [duplicatesFilter, hiddenFilter, blockedAuthorFilter, chipsFilter, searchFilter, fatigueFilter];
