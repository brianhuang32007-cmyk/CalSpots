/**
 * Blending (x-algorithm's blender selector): cards that aren't ranked posts, mixed into the page.
 *   tables_suggestion  "Tables you might like": Tables like the viewer's (member overlap), then Tables friends are
 *                      in, then the biggest public Tables; never joined, private, hidden or banned ones.
 *   trending_post      the fastest-rising post (contract risingScore) among the candidates not on this page and not
 *                      served before; falls back to the hottest popular one.
 * Positions and rhythm are in params BLEND. Items here are still raw ({ kind: 'post', c } etc.); finalize serializes.
 */
import { BLEND } from './params.js';
import { risingScores } from '../../lib/discussFeed.js';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** Up to BLEND.tablesShown suggested Tables with a reason each: [{ table, reason }]. */
export function suggestTables(query, limit = BLEND.tablesShown) {
  const eligible = (t) => t && t.type !== 'private' && !query.joined.has(String(t._id)) && !query.banned.has(String(t._id));
  const out = [];
  const used = new Set();
  const push = (t, reason) => {
    if (out.length >= limit || !eligible(t) || used.has(String(t._id))) return;
    used.add(String(t._id));
    out.push({ table: t, reason });
  };
  const friendsIn = query.friendsInTable || new Map();
  for (const s of query.similarTables || []) {
    const t = query.tables.get(s.id);
    const f = friendsIn.get(s.id) || 0;
    push(t, f ? `${plural(f, 'friend is a member', 'friends are members')}` : 'Popular with people in your Tables');
  }
  const byFriends = [...friendsIn.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  for (const [id, n] of byFriends) push(query.tables.get(id), plural(n, 'friend is a member', 'friends are members'));
  const biggest = [...query.tables.values()].filter((t) => !t.isSystem).sort((a, b) => (b.memberCount || 0) - (a.memberCount || 0) || (String(a._id) < String(b._id) ? -1 : 1));
  for (const t of biggest) push(t, `${plural(t.memberCount || 0, 'member', 'members')}`);
  return out;
}

/** The trending post for this page from the not-yet-shown candidates, or null. Pure given the rising map. */
export function pickTrending(query, rest, rising) {
  const open = rest.filter((c) => {
    const home = query.tables.get(c.hyd?.homeTable);
    return home && home.type !== 'private' && !c.hyd?.seen;
  });
  let best = null;
  let bestScore = BLEND.trendingMinRising;
  for (const c of open) {
    const s = rising.get(c.id) || 0;
    if (s > bestScore || (s === bestScore && best && c.id < best.id)) { best = c; bestScore = s; }
  }
  if (best) return best;
  return open.filter((c) => c.sources.some((s) => s.name === 'popular'))
    .sort((a, b) => (b.post.hotScore || 0) - (a.post.hotScore || 0) || (a.id < b.id ? -1 : 1))[0] || null;
}

export const blender = {
  name: 'for_you_blender',
  async blend(query, selected) {
    const items = selected.map((c) => ({ kind: 'post', c }));
    if (!items.length) return items;
    const page = query.page;
    const rising = await risingScores({ now: query.now });
    const trending = pickTrending(query, query.rest || [], rising);
    if (trending) {
      query.rest = query.rest.filter((c) => c !== trending);
      const at = Math.min(BLEND.trendingAfter, items.length);
      items.splice(at, 0, { kind: 'trending_post', id: `trending_post:${page}`, title: 'Trending on CalSpots', c: trending });
    }
    if (page === 1 || (page - 1) % BLEND.tablesEveryPages === 0) {
      const tables = suggestTables(query);
      if (tables.length) {
        const at = Math.min(BLEND.tablesAfter, items.length);
        items.splice(at, 0, { kind: 'tables_suggestion', id: `tables_suggestion:${page}`, title: 'Tables you might like', tables });
      }
    }
    return items;
  },
};
