import { useSyncExternalStore } from 'react';
import { api, cached } from '../../../lib/api.js';
import { DISCOVER_CHIPS, categoryLabel, matchesFilters, spotOpenState, spotSearchText } from '../../../lib/spots.js';

/**
 * One shape for spots from every source the picker reads (/api/discover cards, /api/spots,
 * /api/me/saved, MessageView.spot), so rows and cards don't care where a spot came from.
 * Open state comes from the spot's structured hours when it has them (shared/taxonomy.js), else from the
 * server's `open`.
 */
export function normalizeSpot(s) {
  if (!s) return null;
  const state = s.hours != null || s.open?.status ? spotOpenState(s) : null;
  return {
    id: s.id,
    name: s.name || 'Study spot',
    category: s.category,
    categoryOther: s.categoryOther || '',
    categoryLabel: categoryLabel(s.category, s.categoryOther),
    features: s.features || [],
    lat: s.lat,
    lng: s.lng,
    // Chat spot cards (spotLite) send the photo as a bare URL; everything else sends the photo object with its credit.
    photo: typeof s.photo === 'string' ? { url: s.photo } : s.photo || s.photos?.[0] || null,
    avgRating: s.avgRating ?? null,
    ratingCount: s.ratingCount ?? 0,
    open: state ? { status: state.status, label: state.label } : null,
    openState: state,
    openLate: !!state?.openLate,
    address: s.address || '',
    building: s.building || '',
    description: s.description || s.note || '',
    note: s.description || s.note || '',
  };
}

// Ratings only come with /api/discover and message spots. Remember any we've seen so rows from
// /api/spots and /api/me/saved can show them too.
const ratings = new Map();
export function learnRatings(list) {
  list.forEach((s) => { if (s?.id && s.ratingCount != null) ratings.set(s.id, { avgRating: s.avgRating, ratingCount: s.ratingCount }); });
}
export const withRating = (s) => (s && s.ratingCount == null && ratings.has(s.id) ? { ...s, ...ratings.get(s.id) } : s);

const norm = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Every word must appear in the name, building, address, kind of place, features or description. */
export function matchesQuery(spot, q) {
  const words = norm(q).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = norm(spotSearchText(spot));
  return words.every((w) => text.includes(w));
}

/** The Discover chips (shared/taxonomy.js) without Near me: the picker has its own Nearby tab. */
export const CHIPS = DISCOVER_CHIPS.filter((c) => c.id !== 'near_me');

/** Same meaning as the Discover chips on the server (shared matchesFilters). */
export function matchesChip(spot, chip) {
  return matchesFilters(spot, [chip], { state: spot.openState });
}

// ---------------------------------------------------------------- Saved spots (shared by every card)
let saved = new Set((cached('/me/saved')?.spots || []).map((s) => s.id));
let loadedAt = 0; // refreshed at most once a minute, so saves made on other pages show up
let loading = null;
const listeners = new Set();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l); };

export function loadSaved() {
  if (loading || Date.now() - loadedAt < 60000) return loading;
  loading = api('/me/saved')
    .then((d) => { saved = new Set(d.spots.map((s) => s.id)); loadedAt = Date.now(); emit(); })
    .catch(() => {})
    .finally(() => { loading = null; });
  return loading;
}
export const useSavedSet = () => useSyncExternalStore(subscribe, () => saved, () => saved);

/** Optimistic save / unsave. Resolves to the new state; puts things back and throws if it fails. */
export async function toggleSaved(spotId) {
  const was = saved.has(spotId);
  const flip = (on) => { const n = new Set(saved); if (on) n.add(spotId); else n.delete(spotId); saved = n; emit(); };
  flip(!was);
  try {
    await api(`/me/saved/${spotId}`, { method: was ? 'DELETE' : 'PUT' });
    return !was;
  } catch (err) {
    flip(was);
    throw err;
  }
}
