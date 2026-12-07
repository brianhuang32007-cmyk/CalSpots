import { useEffect, useState } from 'react';
import { api, cached } from './api.js';
import { CATEGORY_KEYS, COMPUTED_LABELS, FEATURE_LABELS, openState, toggleFeature } from '@shared/taxonomy.js';

export const DOE_LIBRARY = { lat: 37.87228, lng: -122.25925 };

// Categories, features and hours come from one shared file (shared/taxonomy.js), used by the server too.
export {
  CATEGORIES, FEATURES, CATEGORY_LABELS, FEATURE_LABELS, CATEGORY_OTHER_MAX, CATEGORY_OTHER_PROMPT, COMPUTED_LABELS,
  CONFLICTS, DISCOVER_CHIPS, categoryLabel, findConflict, toggleFeature, matchesFilters, spotSearchText, openState,
  weekRows, formatDay, hasHours, emptyHours, validateHours, DAYS, DAY_LABELS, DAY_NAMES, HOUR_MODES, HOUR_MODE_LABELS,
  ACCESS_NOTES_MAX, MAX_RANGES,
} from '@shared/taxonomy.js';

/** Display order for category filters and the map legend. */
export const CATEGORY_ORDER = CATEGORY_KEYS;

/**
 * A spot's open state right now: from its structured hours when the spot carries them (/api/spots, /api/me/saved),
 * else what the server computed (Discover cards, chat cards: spot.open). Shape: shared openState().
 */
export function spotOpenState(spot, now = new Date()) {
  if (spot?.hours && typeof spot.hours === 'object') return openState(spot.hours, now);
  const o = spot?.open;
  if (o?.status) {
    return {
      status: o.status, label: o.label, openNow: o.status === 'open', closesSoon: !!o.closesSoon, openLate: !!o.openLate,
      open24h: !!o.open24h, labels: o.labels || [], closesAt: null,
    };
  }
  return openState(null, now);
}

/** Computed hours tags to show on a card or details page: "Closes soon", "Open late", "Open 24 hours". */
export const hoursTags = (state) => (state?.labels || []).map((k) => ({ key: k, label: COMPUTED_LABELS[k] })).filter((t) => t.label);

/**
 * Feature chips with the conflict rule: given the old and new selection from a multi-select, picking Silent turns
 * Talking allowed off and the other way round.
 */
export function pickFeatures(prev, next) {
  const added = next.find((f) => !prev.includes(f));
  return added ? toggleFeature(prev, added) : next;
}

export function milesBetween(a, b) {
  const R = 3958.8;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export const formatMiles = (mi) => (mi < 0.1 ? '< 0.1 mi' : `${mi.toFixed(1)} mi`);

/** "Silent, outlets, Wi-Fi, Cal ID required": feature labels as one line. */
export function featureSentence(features = []) {
  const labels = (features || []).map((f) => FEATURE_LABELS[f]).filter(Boolean);
  if (!labels.length) return '';
  return labels.map((l, i) => (i === 0 || /^(Wi-Fi|Cal ID)/.test(l) ? l : l[0].toLowerCase() + l.slice(1))).join(', ');
}

export function relativeDay(iso) {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.round(days / 7)} weeks ago`;
  return `${Math.round(days / 30)} months ago`;
}

/** Loads all spots once. status: 'loading' | 'ready' | 'error'. */
export function useSpots() {
  // Coming back to a page shows the last list right away while a fresh copy loads.
  const [state, setState] = useState(() =>
    cached('/spots') ? { status: 'ready', spots: cached('/spots').spots, error: '' } : { status: 'loading', spots: [], error: '' }
  );
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    if (!cached('/spots')) setState((s) => ({ ...s, status: 'loading' }));
    api('/spots', { signal: ctrl.signal })
      .then((d) => setState({ status: 'ready', spots: d.spots, error: '' }))
      .catch((err) => {
        if (err.name !== 'AbortError' && !cached('/spots')) setState({ status: 'error', spots: [], error: err.message });
      });
    return () => ctrl.abort();
  }, [attempt]);
  return { ...state, retry: () => setAttempt((n) => n + 1) };
}
