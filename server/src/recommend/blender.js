/**
 * Blending (like x-algorithm's blending pipeline and blender_selector.rs): the ranked spot cards are
 * one stream; collections, friend activity and a study-group session are mixed in at set intervals
 * (BLEND in params.js), never two in a row, each at most once across all pages.
 * With filters or a search, only collections that match the active filters are blended.
 */
import { User } from '../models/User.js';
import { localClock } from '../lib/hours.js';
import { BLEND, WINDOWS } from './params.js';
import { DAY_MS, idOf, milesBetween, publicPhoto, publicUser, spotPoint } from './util.js';
import { matchesFilters } from './filters.js';
import { toSpotCard } from './selector.js';

export const COLLECTIONS = [
  { key: 'late_night', title: 'Open late', description: 'Places to keep working after 10pm.', filters: ['open_late'] },
  { key: 'group_study', title: 'Room for a group', description: 'Tables where you can talk through a problem set.', filters: ['talking'] },
  { key: 'finals', title: 'Finals week', description: 'Silent spots with outlets for long study days.', filters: ['silent', 'outlets'] },
];

/** Interleave extras into the spot cards: after `firstAfter` spots, then after each gap (cycled). */
export function interleave(spotCards, extras, params = BLEND) {
  const out = [];
  let next = params.firstAfter;
  let e = 0;
  let g = 0;
  spotCards.forEach((card, i) => {
    out.push(card);
    if (i + 1 === next && e < extras.length) {
      out.push(extras[e]);
      e += 1;
      next += params.gaps[g % params.gaps.length];
      g += 1;
    }
  });
  return out;
}

/** Collection card from the ranked candidates matching it; spots with photos first. Null if too few. */
export function buildCollection(def, ranked, params = BLEND) {
  const matching = ranked.filter((c) => matchesFilters(c, def.filters));
  if (matching.length < params.collectionMinSpots) return null;
  const withPhoto = matching.filter((c) => c.hyd?.photo);
  const chosen = [...withPhoto, ...matching.filter((c) => !c.hyd?.photo)].slice(0, params.collectionMaxSpots);
  return {
    type: 'collection',
    id: `collection:${def.key}`,
    collection: {
      key: def.key,
      title: def.title,
      description: def.description,
      filters: def.filters,
      spots: chosen.map((c) => ({ id: c.id, name: c.spot.name, category: c.spot.category, photo: c.hyd?.photo ?? null })),
    },
  };
}

/** May this spot show up in a blended card for this viewer (not hidden, not from a blocked author)? */
const eligibleSpot = (query, spotId) => {
  const s = query.spotsById.get(spotId);
  return !!s && !query.history.hidden.has(spotId) && !query.history.hiddenLater.has(spotId) && !(s.createdBy && query.blockedIds.has(idOf(s.createdBy)));
};

/** Friends' recent visible reviews, ratings and saves; one card per friend, newest first. */
export function buildFriendActivity(query, params = BLEND) {
  const f = query.friends;
  if (!f?.ids?.size) return [];
  const since = query.now.getTime() - WINDOWS.friendActivityDays * DAY_MS;
  const items = [
    ...f.reviews.map((r) => ({ id: idOf(r), userId: idOf(r.user), spotId: idOf(r.spot), kind: r.text?.trim() ? 'reviewed' : 'rated', rating: r.rating, text: r.text?.trim() || '', at: new Date(r.createdAt) })),
    ...f.saves.map((s) => ({ id: idOf(s), userId: idOf(s.user), spotId: idOf(s.spot), kind: 'saved', rating: null, text: '', at: new Date(s.createdAt) })),
  ]
    .filter((a) => a.at.getTime() >= since && eligibleSpot(query, a.spotId) && f.users.has(a.userId))
    .sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1));
  const seen = new Set();
  const cards = [];
  for (const a of items) {
    if (seen.has(a.userId)) continue;
    seen.add(a.userId);
    const spot = query.spotsById.get(a.spotId);
    const u = f.users.get(a.userId);
    cards.push({
      type: 'friend_activity',
      id: `activity:${a.id}`,
      activity: {
        kind: a.kind,
        user: publicUser(u.user, u.settings),
        spot: { id: a.spotId, name: spot.name, category: spot.category, photo: spot.photos?.[0] ? publicPhoto(spot.photos[0]) : null },
        rating: a.rating,
        text: a.text,
        at: a.at.toISOString(),
      },
    });
    if (cards.length >= params.maxFriendActivity) break;
  }
  return cards;
}

const DAY_LABEL = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function clockLabel(min) {
  const h = Math.floor(min / 60) % 24;
  const m = min % 60;
  if (h === 12 && m === 0) return 'noon';
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}`;
}

/**
 * Next weekly session after `now` (Berkeley time). meets: [{ day 0-6, time 'HH:MM' }].
 * Returns { startsAt: Date, label: 'Tue 7pm' } or null.
 */
export function nextSession(meets, now) {
  const { day, minutes } = localClock(now);
  const base = Math.floor(now.getTime() / 60000) * 60000;
  let best = null;
  for (const m of meets || []) {
    const match = /^(\d{1,2}):(\d{2})$/.exec(m.time || '');
    if (!match || !(m.day >= 0 && m.day <= 6)) continue;
    const at = Number(match[1]) * 60 + Number(match[2]);
    let days = (m.day - day + 7) % 7;
    if (days === 0 && at <= minutes) days = 7;
    let t = base + (days * 1440 + at - minutes) * 60000;
    // Daylight saving can move the wall clock by an hour between now and then: correct for it.
    const check = localClock(new Date(t));
    const drift = check.minutes - at;
    if (drift && Math.abs(drift) <= 60) t -= drift * 60000;
    if (!best || t < best.t) best = { t, day: m.day, at };
  }
  return best && { startsAt: new Date(best.t), label: `${DAY_LABEL[best.day]} ${clockLabel(best.at)}` };
}

/**
 * The viewer's next study-group session. Without groups of their own, the session of a group meeting
 * nearest to them (or the soonest one) is shown with isMember: false so the card can say so.
 */
export async function buildGroupSession(query, params = BLEND) {
  const mineIds = new Set((query.groups?.mine || []).map(idOf));
  // Private groups are only ever shown to their own members.
  const groups = (query.groups?.all || []).filter((g) => eligibleSpot(query, idOf(g.spot)) && (mineIds.has(idOf(g)) || (g.privacy || g.visibility) !== 'private'));
  const withNext = groups.map((g) => ({ g, next: nextSession(g.meets, query.now) })).filter((x) => x.next);
  const mine = withNext.filter((x) => mineIds.has(idOf(x.g))).sort((a, b) => a.next.startsAt - b.next.startsAt);
  let pick = mine[0];
  if (!pick) {
    const dist = (x) => (query.location ? milesBetween(query.location, spotPoint(query.spotsById.get(idOf(x.g.spot)))) : 0);
    pick = withNext.sort((a, b) => dist(a) - dist(b) || a.next.startsAt - b.next.startsAt || (idOf(a.g) < idOf(b.g) ? -1 : 1))[0];
  }
  if (!pick) return null;
  const { g, next } = pick;
  const memberIds = (g.members || []).map(idOf).filter((id) => !query.blockedIds.has(id) && id !== query.viewer.id);
  const users = memberIds.length
    ? await User.find({ _id: { $in: memberIds.slice(0, params.sessionMembersShown) }, deactivatedAt: null }).select('username firstName lastName displayName avatar settings').lean()
    : [];
  const order = new Map(memberIds.map((id, i) => [id, i]));
  users.sort((a, b) => order.get(idOf(a)) - order.get(idOf(b)));
  const spot = query.spotsById.get(idOf(g.spot));
  return {
    type: 'group_session',
    id: `group:${idOf(g)}`,
    session: {
      groupId: idOf(g),
      name: g.name,
      course: g.course || '',
      spot: { id: idOf(spot), name: spot.name },
      startsAt: next.startsAt.toISOString(),
      label: next.label,
      memberCount: g.memberCount || (g.members || []).length,
      members: users.map((u) => publicUser(u, u.settings)),
      isMember: mineIds.has(idOf(g)),
    },
  };
}

/** Everything to blend, in BLEND.order. */
export async function buildExtras(query, ranked, params = BLEND) {
  const narrowed = (query.filters?.length || 0) > 0 || !!query.q?.trim();
  if (query.q?.trim()) return []; // a search shows only what was searched for
  const collections = new Map();
  for (const def of COLLECTIONS) {
    if (narrowed && !query.filters.every((f) => def.filters.includes(f))) continue;
    const card = buildCollection(def, ranked, params);
    if (card) collections.set(def.key, card);
  }
  const activity = narrowed ? [] : buildFriendActivity(query, params);
  const session = narrowed ? null : await buildGroupSession(query, params);
  const out = [];
  let a = 0;
  for (const slot of params.order) {
    if (slot === 'group_session' && session) out.push(session);
    else if (slot === 'friend_activity' && a < activity.length) out.push(activity[a++]);
    else if (slot.startsWith('collection:') && collections.has(slot.slice(11))) out.push(collections.get(slot.slice(11)));
  }
  return out;
}

export const blender = {
  name: 'blender',
  async blend(query, selected) {
    const extras = await buildExtras(query, selected);
    return interleave(selected.map(toSpotCard), extras);
  },
};
