/**
 * Selection (like top_k_score_selector.rs): sort by final score, keep the top K, and give each spot
 * its card `source` and reason. Paging happens after blending (paginate), over one fixed ranking:
 * the cursor carries the offset plus the clock and data snapshot page 1 used, so every page comes
 * from the same ranking and no spot repeats or goes missing.
 */
import { isOfficialSource } from '../../../shared/spotSource.js';
import { SELECT } from './params.js';
import { hash01, norm } from './util.js';
import { byScore } from './scorers.js';
import { reasonFor } from './reasons.js';

export const topKSelector = {
  name: 'top_k_score',
  select(query, candidates) {
    const sorted = [...candidates].sort(byScore);
    const selected = sorted.slice(0, SELECT.maxCandidates);
    const used = new Map();
    for (const c of selected) Object.assign(c, reasonFor(query, c, used));
    return { selected, nonSelected: sorted.slice(SELECT.maxCandidates) };
  },
};

/** The spot card exactly as the API returns it. */
export function toSpotCard(c) {
  const h = c.hyd || {};
  return {
    type: 'spot',
    id: `spot:${c.id}`,
    reason: c.reason,
    source: c.source,
    spot: {
      id: c.id,
      name: c.spot.name,
      category: c.spot.category,
      categoryOther: c.spot.categoryOther || '',
      features: c.spot.features || [],
      building: c.spot.building || '',
      isOfficial: isOfficialSource(c.spot.source),
      photo: h.photo ?? null,
      photos: h.photos || [],
      avgRating: h.avgRating ?? null,
      ratingCount: h.ratingCount || 0,
      distanceMi: h.distanceMi ?? null,
      open: h.open || { status: 'unknown', label: 'Hours not listed' },
      address: c.spot.address || '',
      saved: !!h.saved,
      isNew: !!h.isNew,
    },
  };
}

// ---- Cursor -----------------------------------------------------------------------------------

/** What a cursor is only valid for: the same filters and search. */
export const requestKey = (filters, q, source = 'all') => hash01(`${[...filters].sort().join(',')}|${norm(q).trim()}${source && source !== 'all' ? `|${source}` : ''}`).toString(36).slice(2, 10);

export function encodeCursor({ offset, now, snapshotAt, seed, key, location }) {
  const payload = { v: 1, o: offset, n: now.getTime(), t: snapshotAt.getTime(), s: seed, k: key };
  if (location) payload.l = [Math.round(location.lat * 1e5) / 1e5, Math.round(location.lng * 1e5) / 1e5];
  return Buffer.from(JSON.stringify(payload)).toString('base64url');
}

const badCursor = () => Object.assign(new Error('That page expired. Refresh Discover.'), { code: 'bad_cursor', status: 400 });

export function decodeCursor(cursor, expectedKey) {
  let p;
  try { p = JSON.parse(Buffer.from(String(cursor), 'base64url').toString('utf8')); } catch { throw badCursor(); }
  const ok = p && p.v === 1 && Number.isInteger(p.o) && p.o >= 0 && p.o < 100000 && Number.isFinite(p.n) && Number.isFinite(p.t) && typeof p.s === 'string';
  if (!ok || (expectedKey && p.k !== expectedKey)) throw badCursor();
  const l = Array.isArray(p.l) && p.l.length === 2 && p.l.every(Number.isFinite) ? { lat: p.l[0], lng: p.l[1] } : null;
  return { offset: p.o, now: new Date(p.n), snapshotAt: new Date(p.t), seed: p.s, key: p.k, location: l };
}

/** One page of the blended stream: items [offset, offset + limit), and the next offset or null. */
export function paginate(items, offset, limit) {
  const page = items.slice(offset, offset + limit);
  const next = offset + limit < items.length ? offset + limit : null;
  return { page, nextOffset: next };
}
