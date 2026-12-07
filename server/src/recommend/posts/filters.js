/**
 * Filters for the Discussion For You pipeline, run in order after hydration (like home-mixer/filters).
 * Each returns { kept, removed }; the runner records which filter removed what (explainPosts()).
 */
import { FILTERS, WINDOWS } from './params.js';
import { DAY_MS, idOf } from '../util.js';

const split = (candidates, keep) => {
  const kept = [];
  const removed = [];
  candidates.forEach((c) => (keep(c) ? kept : removed).push(c));
  return { kept, removed };
};

/** The same post twice (sources are merged by key earlier; this is the safety net). drop_duplicates_filter.rs */
export const duplicatesFilter = {
  name: 'duplicates',
  filter(query, candidates) {
    const seen = new Set();
    return split(candidates, (c) => !seen.has(c.id) && seen.add(c.id));
  },
};

/**
 * Crossposts (retweet_deduplication_filter.rs): one card per original. A crosspost is dropped when the viewer
 * already saw the original (or another crosspost of it), or when the original / an earlier crosspost of it is
 * already a candidate. Candidates come in source order, so the in-network copy usually wins.
 */
export const crosspostFilter = {
  name: 'crossposts',
  filter(query, candidates) {
    const root = (c) => idOf(c.post.crosspostOf) || c.id;
    const seenRoots = new Set();
    for (const [postId] of query.history.seen) seenRoots.add(postId);
    const originals = new Set(candidates.filter((c) => !c.post.crosspostOf).map((c) => c.id));
    const used = new Set();
    return split(candidates, (c) => {
      const r = root(c);
      if (c.post.crosspostOf) {
        if (seenRoots.has(r) || originals.has(r) || used.has(r)) return false;
      }
      used.add(r);
      return true;
    });
  },
};

/** Older than WINDOWS.maxAgeDays (age_filter.rs). */
export const ageFilter = {
  name: 'age',
  filter(query, candidates) {
    const oldest = query.now.getTime() - WINDOWS.maxAgeDays * DAY_MS;
    return split(candidates, (c) => new Date(c.post.createdAt).getTime() >= oldest);
  },
};

/** The viewer's own posts (self_tweet filter). */
export const ownPostsFilter = {
  name: 'own_posts',
  filter: (query, candidates) => split(candidates, (c) => !query.viewer.id || idOf(c.post.author) !== query.viewer.id),
};

/** Posts the viewer hid. */
export const hiddenFilter = {
  name: 'hidden',
  filter: (query, candidates) => split(candidates, (c) => !query.history.hidden.has(c.id)),
};

/**
 * Named posts by someone the viewer blocked or who blocked the viewer, and deactivated authors. Anonymous posts are
 * never filtered by blocks: leaving them out would tell the viewer who wrote them.
 */
export const blockedAuthorFilter = {
  name: 'blocked_author',
  filter: (query, candidates) => split(candidates, (c) => !(c.post.author && !c.post.isAnonymous && query.blockedIds.has(idOf(c.post.author))) && !c.hyd?.authorMissing),
};

/**
 * Table access: every Table of the post must be visible to the viewer (private ones they're in; not hidden /
 * removed; not one they're banned from), and at least one must be. A post in a private Table the viewer isn't
 * in never shows, even when it is also in a public one.
 */
export const tableAccessFilter = {
  name: 'table_access',
  filter: (query, candidates) => split(candidates, (c) => {
    const tables = (c.post.tables || []).map(idOf);
    return tables.length > 0 && tables.every((t) => query.tables.has(t) && !query.banned.has(t) && !query.hiddenTables.has(t));
  }),
};

/** Removed, deleted, hidden (waiting for review) or heavily reported posts. */
export const statusFilter = {
  name: 'status',
  filter: (query, candidates) => split(candidates, (c) => c.post.status === 'active' && !c.post.removed && (c.post.reportCount || 0) < FILTERS.heavilyReported),
};

/**
 * Previously seen (previously_seen_posts_filter.rs + its backup): posts the viewer opened never come back; posts
 * they only scrolled past are removed too, but when fewer than FILTERS.seenMinKeep candidates would remain, the
 * least recently seen of them return (marked hyd.seen, which lowers their score).
 */
export const seenFilter = {
  name: 'previously_seen',
  filter(query, candidates) {
    const seen = query.history.seen;
    const fresh = [];
    const opened = [];
    const scrolled = [];
    for (const c of candidates) {
      const s = seen.get(c.id);
      if (!s) fresh.push(c);
      else (s.opened ? opened : scrolled).push(c);
    }
    const room = Math.max(0, FILTERS.seenMinKeep - fresh.length);
    scrolled.sort((a, b) => seen.get(a.id).seenAt - seen.get(b.id).seenAt || (a.id < b.id ? -1 : 1));
    const back = scrolled.slice(0, room);
    back.forEach((c) => { c.hyd = { ...(c.hyd || {}), seen: true }; });
    return { kept: [...fresh, ...back], removed: [...opened, ...scrolled.slice(room)] };
  },
};

export const FILTER_LIST = [
  duplicatesFilter, ageFilter, ownPostsFilter, hiddenFilter, blockedAuthorFilter, tableAccessFilter, statusFilter, crosspostFilter, seenFilter,
];
