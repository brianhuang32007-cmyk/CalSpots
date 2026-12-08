/**
 * Candidate hydration: everything a spot card and the scorer need, written to `candidate.hyd`.
 * All data was loaded by the query hydrators, so these only compute.
 */
import { openStatus } from '../lib/hours.js';
import { buildingKey, coverFirst, idOf, milesBetween, publicPhoto, spotPoint } from './util.js';
import { isNewSpot } from './sources.js';

const hyd = (c) => (c.hyd ||= {});
const each = (name, fn) => ({ name, hydrate(query, candidates) { candidates.forEach((c) => fn(query, c, hyd(c))); return candidates; } });

/** Photos from spot.photos (public fields only), cover first; the first is the card photo. */
export const photosHydrator = each('photos', (q, c, h) => {
  h.photos = coverFirst(c.spot.photos || []).map(publicPhoto);
  h.photo = h.photos[0] || null;
});

/** Average rating (1 decimal), count, and the shrunk rating the scorer uses. */
export const ratingsHydrator = each('ratings', (q, c, h) => {
  const r = q.stats.rating.get(c.id);
  h.avgRating = r ? Math.round(r.avg * 10) / 10 : null;
  h.ratingCount = r ? r.n : 0;
  h.bayes = r ? r.bayes : q.stats.mean;
});

/**
 * Open now, closes soon, open late, open 24 hours: computed from the spot's hours (structured first, the old
 * hours text as a fallback) at the request's clock. Never from tags.
 */
export const openStatusHydrator = each('open_status', (q, c, h) => {
  const s = openStatus(c.spot, q.now);
  h.openState = s;
  h.open = { status: s.status, label: s.label, closesSoon: s.closesSoon, openLate: s.openLate, open24h: s.open24h, labels: s.labels };
  h.openLate = s.openLate;
});

/** Distance from the viewer in miles (null without a location). */
export const distanceHydrator = each('distance', (q, c, h) => {
  h.miles = q.location ? milesBetween(q.location, spotPoint(c.spot)) : null;
  h.distanceMi = h.miles == null ? null : Math.max(0.1, Math.round(h.miles * 10) / 10);
});

/** The viewer's own relationship with the spot. */
export const viewerStateHydrator = each('viewer_state', (q, c, h) => {
  h.saved = q.history.saved.has(c.id);
  h.myRating = q.history.ratings.get(c.id)?.rating ?? null;
  h.opens = q.history.opens.get(c.id) || 0;
  h.impressions = q.history.impressions.get(c.id) || 0;
  h.interacted = q.history.interactedRecent.has(c.id);
});

/** Friends' visible activity on the spot. */
export const friendActivityHydrator = each('friend_activity', (q, c, h) => {
  const f = q.friends;
  if (!f?.ids?.size) { h.friendActivity = { count: 0, users: [], best: null }; return; }
  // Friends who rated it 4+ or saved it (a friend's low rating isn't a recommendation).
  const users = new Set();
  let best = null;
  for (const r of f.reviews) {
    if (idOf(r.spot) !== c.id || r.rating < 4) continue;
    users.add(idOf(r.user));
    if (!best || r.rating > best.rating) best = { userId: idOf(r.user), rating: r.rating };
  }
  const savers = new Set();
  for (const s of f.saves) if (idOf(s.spot) === c.id) { users.add(idOf(s.user)); savers.add(idOf(s.user)); }
  h.friendSaves = savers.size;
  h.friendActivity = { count: users.size, users: [...users], best };
});

/** New spot, campus-wide impressions (for the new-spot boost), building key (for diversity). */
export const contextHydrator = each('context', (q, c, h) => {
  h.isNew = isNewSpot(c.spot, q.now);
  h.globalImpressions = q.stats.trend.get(c.id)?.impressions || 0;
  h.trend = q.stats.trend.get(c.id)?.score || 0;
  h.building = buildingKey(c.spot);
  h.groupHere = (q.groups?.mine || []).some((g) => idOf(g.spot) === c.id);
});

export const CANDIDATE_HYDRATORS = [photosHydrator, ratingsHydrator, openStatusHydrator, distanceHydrator, viewerStateHydrator, friendActivityHydrator, contextHydrator];
