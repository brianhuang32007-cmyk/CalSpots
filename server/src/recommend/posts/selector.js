/**
 * Selection and paging (top_k_score_selector.rs + previously_served_posts_filter.rs).
 *
 * Every page re-runs the pipeline over the data snapshot page 1 used (the cursor carries `now`, `snapshotAt` and the
 * seed). Instead of an offset, the cursor carries a short hash of every post already served, so when a vote moves a
 * post up or down between pages nothing repeats and nothing is skipped: each page is the best posts not served yet.
 */
import { SELECT } from './params.js';
import { hash01 } from '../util.js';
import { byScore } from './scorers.js';

/** 6-character hash of a post id, for the served list in the cursor. */
export const servedHash = (id) => hash01(`served|${id}`).toString(36).slice(2, 8).padEnd(6, '0');

export const topKSelector = {
  name: 'top_k_score',
  select(query, candidates) {
    const sorted = [...candidates].sort(byScore).slice(0, SELECT.maxCandidates);
    const remaining = sorted.filter((c) => !query.served.has(servedHash(c.id)) && !query.history.hiddenLater.has(c.id));
    const selected = remaining.slice(0, query.limit);
    query.rest = remaining.slice(query.limit); // the blender picks the trending card from here
    return { selected, nonSelected: [...sorted.filter((c) => !selected.includes(c))] };
  },
};

// ---- Cursor -----------------------------------------------------------------------------------

const badCursor = () => Object.assign(new Error('That page expired. Refresh the feed.'), { code: 'bad_cursor', status: 400 });

export function encodeForYouCursor({ now, snapshotAt, seed, page, served }) {
  const payload = { v: 1, n: now.getTime(), t: snapshotAt.getTime(), s: seed, p: page, x: [...served].join('') };
  return Buffer.from(JSON.stringify(payload)).toString('base64url');
}

export function decodeForYouCursor(cursor) {
  let p;
  try { p = JSON.parse(Buffer.from(String(cursor), 'base64url').toString('utf8')); } catch { throw badCursor(); }
  const ok = p && p.v === 1 && Number.isFinite(p.n) && Number.isFinite(p.t) && typeof p.s === 'string' && Number.isInteger(p.p)
    && p.p >= 2 && p.p <= SELECT.maxPages && typeof p.x === 'string' && p.x.length % 6 === 0 && /^[0-9a-z]*$/.test(p.x);
  if (!ok) throw badCursor();
  const served = new Set();
  for (let i = 0; i < p.x.length; i += 6) served.add(p.x.slice(i, i + 6));
  return { now: new Date(p.n), snapshotAt: new Date(p.t), seed: p.s, page: p.p, served };
}
