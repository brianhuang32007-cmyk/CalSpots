/**
 * The short, true sentence on each spot card ("Because you saved Doe Library", "Alex rated it 5
 * stars"), from the candidate's strongest source. Only says what the data shows.
 */
import { SOURCES, WINDOWS } from './params.js';
import { CATEGORY_LABEL, firstNameOf, shortName } from './util.js';
import { strongestSource } from './sources.js';

/** Features a viewer keeps choosing, as reason text. */
const LEARNED_FEATURE = {
  silent: 'Silent, like the spots you like',
  outlets: 'Has outlets, like your usual spots',
  wifi: 'Has Wi-Fi, like your usual spots',
  talking: 'Talking allowed, like your usual spots',
  food: 'Food allowed, like your usual spots',
  desks: 'Individual desks, like your usual spots',
  couches: 'Couches, like your usual spots',
  natural_light: 'Natural light, like your usual spots',
  view: 'A view, like your usual spots',
};

/** Card `source` values the API allows. The backfill shows as 'popular' (campus-wide, not personal). */
const CARD_SOURCE = { friends: 'friends', groups: 'groups', similar: 'similar', popular: 'popular', nearby: 'nearby', new: 'new', backfill: 'popular' };

/** Reasons longer than this fall back to a shorter wording. */
const MAX_REASON = 44;
/** A named anchor ("Because you saved X") is used for at most this many cards per feed. */
const ANCHOR_REPEATS = 2;

/**
 * { source, reason, via } for one candidate. `used` (shared across one feed) counts how often each
 * anchor spot has been named, so the feed doesn't say "Because you saved X" ten times.
 */
export function reasonFor(query, c, used = new Map()) {
  const s = strongestSource(c);
  const h = c.hyd || {};
  return { source: CARD_SOURCE[s.name] || 'popular', reason: reasonText(query, c, s, h, used), via: s.name };
}

function anchorReason(s, used) {
  const name = shortName(s.anchorName);
  const options = s.strength >= SOURCES.similar.namedAnchorMin
    ? [`Because you ${s.how === 'saved' ? 'saved' : 'liked'} ${name}`, `Similar to ${name}`]
    : [`Similar to ${name}`];
  if ((used.get(s.anchorId) || 0) >= ANCHOR_REPEATS) return null;
  const fit = options.find((o) => o.length <= MAX_REASON);
  if (fit) used.set(s.anchorId, (used.get(s.anchorId) || 0) + 1);
  return fit || null;
}

function reasonText(query, c, s, h, used) {
  switch (s.name) {
    case 'groups':
      return s.groupLabel ? `Your ${s.groupLabel} group meets here` : 'Your study group meets here';
    case 'friends': {
      if (s.friendIds.length >= 2) return 'Popular with your friends';
      const f = query.friends?.users?.get(s.lead.userId);
      const name = f ? firstNameOf(f.user, f.settings) : 'A friend';
      if (s.lead.kind === 'saved') return `${name} saved it`;
      return `${name} rated it ${s.lead.rating} stars`;
    }
    case 'similar': {
      const strongAnchor = s.kind === 'anchor' && s.strength >= SOURCES.similar.namedAnchorMin;
      if (strongAnchor) { const r = anchorReason(s, used); if (r) return r; }
      if (s.learnedFeature && LEARNED_FEATURE[s.learnedFeature]) return LEARNED_FEATURE[s.learnedFeature];
      if (s.kind === 'anchor') return anchorReason(s, used) || (s.how === 'saved' ? 'Similar to spots you saved' : 'Similar to spots you rated well');
      return s.stated ? 'Matches your study style' : 'Based on spots you’ve used';
    }
    case 'nearby':
      return 'Close to you';
    case 'new':
      return s.ageDays <= WINDOWS.newThisWeekDays ? 'New this week' : 'New on CalSpots';
    case 'popular':
      return s.kind === 'trending' ? 'Popular on campus this week' : 'Highly rated by students';
    default: {
      if (h.saved) return 'One of your saved spots';
      if ((h.bayes || 0) >= SOURCES.popular.topRatedMin && h.ratingCount >= SOURCES.popular.topRatedMinCount) return 'Highly rated by students';
      if (h.open?.status === 'open') return 'Open now';
      return `Another ${CATEGORY_LABEL[c.spot.category] || 'spot'} to try`;
    }
  }
}
