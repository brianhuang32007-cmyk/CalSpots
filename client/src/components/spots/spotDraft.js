/*
 * The "Post a spot" form's data: the steps, an empty draft, per-step checks, the request body, and the draft saved
 * in localStorage (one per student, so a reload or a closed tab doesn't lose the work). Edit mode builds its
 * draft from the spot and never touches localStorage.
 */
import { isOn } from '../../lib/features.js';
import {
  CATEGORY_OTHER_MAX, ACCESS_NOTES_MAX, DAYS, DAY_NAMES, emptyHours, hasHours, validateHours, findConflict,
} from '../../lib/spots.js';

export const NAME_MAX = 80;
export const PLACE_MAX = 80; // building, floor or room
export const DESCRIPTION_MAX = 500;
export const REVIEW_MAX = 500;
export const MAX_PHOTOS = 8;
export const SHARE_MAX = 5;
export { CATEGORY_OTHER_MAX, ACCESS_NOTES_MAX };

// Same box the server checks (server/src/lib/spotForm.js AREA): campus and the neighborhoods around it.
const AREA = { south: 37.835, north: 37.905, west: -122.32, east: -122.225 };
export const inArea = (p) => !!p && p.lat >= AREA.south && p.lat <= AREA.north && p.lng >= AREA.west && p.lng <= AREA.east;

/** Steps of the new-spot form. Edit mode drops the review (reviews are written on the spot page). */
export const STEPS = [
  { key: 'location', label: 'Location' },
  { key: 'photos', label: 'Photos' },
  { key: 'details', label: 'Details' },
  { key: 'hours', label: 'Hours and access', optional: true },
  { key: 'review', label: 'Your review', optional: true },
  { key: 'preview', label: 'Preview and post' },
];
export const EDIT_STEPS = [
  { key: 'location', label: 'Location' },
  { key: 'photos', label: 'Photos' },
  { key: 'details', label: 'Details' },
  { key: 'hours', label: 'Hours and access', optional: true },
  { key: 'preview', label: 'Preview and save' },
];

/** Which step a server field error belongs to (server `fields` keys are the first path segment). */
const FIELD_STEP = {
  location: 'location', lat: 'location', lng: 'location', address: 'location', building: 'location', floorOrRoom: 'location',
  photos: 'photos',
  name: 'details', category: 'details', categoryOther: 'details', features: 'details', description: 'details', note: 'details',
  hours: 'hours', accessNotes: 'hours',
  review: 'review',
  alsoShareTo: 'preview', form: 'preview',
};
export const stepOfField = (field) => FIELD_STEP[field] || 'preview';
/** Server field names → the names this form shows errors under. */
export const normalizeFieldErrors = (fields = {}) => {
  const out = {};
  for (const [k, v] of Object.entries(fields)) {
    const key = k === 'note' ? 'description' : k === 'lat' || k === 'lng' ? 'location' : k;
    if (!out[key]) out[key] = v;
  }
  return out;
};

export const emptyDraft = () => ({
  pos: null, // { lat, lng }
  posSource: null, // 'gps' | 'search' | 'pin'
  address: '',
  placeName: '', // the name of a place picked in the search ("Doe Memorial Library"), for the name suggestion
  building: '',
  floorOrRoom: '',
  dupesCleared: [], // spot ids the student said are a different place
  photos: [], // [{ url, width, height }] uploaded, in order; the first is the cover
  name: '',
  category: '',
  categoryOther: '',
  features: [],
  description: '',
  hours: emptyHours(),
  hoursSkipped: false,
  accessNotes: '',
  rating: 0,
  reviewText: '',
  reviewSkipped: false,
  alsoShareTo: [], // Table ids
  furthest: 0, // the furthest step reached (steps before it can be opened from the progress bar)
});

/** A draft for editing an existing spot. */
export function draftFromSpot(spot) {
  const hours = spot.hours && typeof spot.hours === 'object' ? { ...emptyHours(), ...spot.hours } : emptyHours();
  return {
    ...emptyDraft(),
    pos: { lat: spot.lat, lng: spot.lng },
    posSource: 'pin',
    address: spot.address || '',
    building: spot.building || '',
    floorOrRoom: spot.floorOrRoom || '',
    photos: (spot.photos || []).map((p) => ({ url: p.url, width: p.width, height: p.height })),
    name: spot.name || '',
    category: spot.category || '',
    categoryOther: spot.categoryOther || '',
    features: [...(spot.features || [])],
    description: spot.description || spot.note || '',
    hours,
    accessNotes: spot.accessNotes || '',
    furthest: EDIT_STEPS.length - 1,
  };
}

/** The structured hours to send: null when skipped or nothing was filled in. */
export function hoursValue(draft) {
  if (draft.hoursSkipped || !hasHours(draft.hours)) return null;
  const checked = validateHours(draft.hours);
  return checked.ok ? checked.value : draft.hours;
}

/** "Doe Library" from what the student already gave: the building, the place they searched, or the address. */
export function suggestedName(draft) {
  const building = draft.building.trim();
  if (building) return building.slice(0, NAME_MAX);
  if (draft.placeName.trim()) return draft.placeName.trim().slice(0, NAME_MAX);
  const first = (draft.address || '').split(',')[0].trim();
  // A street address ("2495 Bancroft Way") makes a poor spot name.
  return first && !/^\d/.test(first) ? first.slice(0, NAME_MAX) : '';
}

/**
 * Checks one step. Returns { field: message }; empty when the step is fine.
 * ctx: { photoState: { busy, failed, count }, dupesOpen, edit }
 */
export function checkStep(key, draft, ctx = {}) {
  const e = {};
  if (key === 'location' && !ctx.edit) {
    if (!draft.pos) e.location = isOn('dropPin') ? 'Set where the spot is: use your location, search for the address, or tap the map.' : 'Set where the spot is: use your current location or search for the address.';
    else if (!inArea(draft.pos)) e.location = isOn('dropPin') ? 'That pin is outside Berkeley. Move it to where the spot is.' : 'That location is outside Berkeley. Search for the address or use your current location.';
    else if (ctx.dupesOpen) e.dupes = 'Tell us whether one of these is the same place first.';
  }
  if (key === 'location') {
    if (draft.building.length > PLACE_MAX) e.building = `Keep the building under ${PLACE_MAX} characters.`;
    if (draft.floorOrRoom.length > PLACE_MAX) e.floorOrRoom = `Keep the floor or room under ${PLACE_MAX} characters.`;
  }
  if (key === 'photos') {
    const p = ctx.photoState || { busy: false, failed: false, count: draft.photos.length };
    if (p.busy) e.photos = 'Wait for the photos to finish uploading.';
    else if (p.failed) e.photos = 'A photo didn’t upload. Retry it or remove it.';
    else if (!p.count) e.photos = 'Add at least one photo.';
  }
  if (key === 'details') {
    const name = draft.name.trim();
    if (name.length < 2) e.name = 'Name the spot (at least 2 characters).';
    else if (name.length > NAME_MAX) e.name = `Keep the name under ${NAME_MAX} characters.`;
    if (!draft.category) e.category = 'Pick what kind of place it is.';
    else if (draft.category === 'other' && !draft.categoryOther.trim()) e.categoryOther = 'Say what kind of place it is.';
    if (findConflict(draft.features)) e.features = 'Pick Silent or Talking allowed, not both.';
    if (draft.description.length > DESCRIPTION_MAX) e.description = `Keep the description under ${DESCRIPTION_MAX} characters.`;
  }
  if (key === 'hours' && !draft.hoursSkipped) {
    const checked = validateHours(draft.hours);
    if (!checked.ok) { e.hours = checked.error; if (checked.day) e.hoursDay = checked.day; }
    if (draft.accessNotes.length > ACCESS_NOTES_MAX) e.accessNotes = `Keep the access notes under ${ACCESS_NOTES_MAX} characters.`;
  }
  if (key === 'review' && !draft.reviewSkipped) {
    if (draft.reviewText.trim() && !draft.rating) e.review = 'Pick a star rating to go with your review, or clear the text.';
    if (draft.reviewText.length > REVIEW_MAX) e.review = `Keep the review under ${REVIEW_MAX} characters.`;
  }
  return e;
}

/** POST /api/spots body. */
export function createBody(draft) {
  const review = !draft.reviewSkipped && draft.rating ? { rating: draft.rating, text: draft.reviewText.trim() } : null;
  return {
    name: draft.name.trim(),
    category: draft.category,
    categoryOther: draft.category === 'other' ? draft.categoryOther.trim() : '',
    features: draft.features,
    lat: draft.pos.lat,
    lng: draft.pos.lng,
    address: draft.address.trim().slice(0, 160),
    building: draft.building.trim(),
    floorOrRoom: draft.floorOrRoom.trim(),
    description: draft.description.trim(),
    photos: draft.photos.map((p, i) => ({ url: p.url, isCover: i === 0 })),
    hours: hoursValue(draft),
    accessNotes: hoursValue(draft) ? draft.accessNotes.trim() : draft.hoursSkipped ? '' : draft.accessNotes.trim(),
    review,
    alsoShareTo: draft.alsoShareTo.slice(0, SHARE_MAX),
  };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** PATCH /api/spots/:id body: only what changed, so untouched old hours text isn't wiped. Empty when nothing did. */
export function editBody(draft, original) {
  const was = draftFromSpot(original);
  const out = {};
  for (const k of ['name', 'building', 'floorOrRoom', 'description']) if (draft[k].trim() !== was[k].trim()) out[k] = draft[k].trim();
  if (draft.category !== was.category || (draft.category === 'other' && draft.categoryOther.trim() !== was.categoryOther.trim())) {
    out.category = draft.category;
    out.categoryOther = draft.category === 'other' ? draft.categoryOther.trim() : '';
  }
  if (!same([...draft.features].sort(), [...was.features].sort())) out.features = draft.features;
  if (!same(draft.photos.map((p) => p.url), was.photos.map((p) => p.url))) out.photos = draft.photos.map((p, i) => ({ url: p.url, isCover: i === 0 }));
  const nextHours = hoursValue(draft);
  const prevHours = hasHours(original.hours) ? validateHours(original.hours).value : null;
  if (!same(nextHours, prevHours)) out.hours = nextHours;
  if (draft.accessNotes.trim() !== was.accessNotes.trim()) out.accessNotes = draft.accessNotes.trim();
  return out;
}

/** A spot object for the previews (Discover card and Spot details), from the draft. */
export function previewSpot(draft, { original = null, me = null } = {}) {
  const photos = draft.photos.map((p, i) => ({ ...p, credit: '', license: '', sourceUrl: '', isPlaceholder: false, isCover: i === 0 }));
  const rated = !original && !draft.reviewSkipped && draft.rating > 0;
  return {
    ...(original || {}),
    id: original?.id || 'preview',
    name: draft.name.trim() || 'Your spot',
    category: draft.category || 'other',
    categoryOther: draft.category === 'other' ? draft.categoryOther.trim() : '',
    features: draft.features,
    lat: draft.pos?.lat,
    lng: draft.pos?.lng,
    address: draft.address,
    building: draft.building.trim(),
    floorOrRoom: draft.floorOrRoom.trim(),
    description: draft.description.trim(),
    note: draft.description.trim(),
    photos,
    photo: photos[0] || null,
    hours: hoursValue(draft),
    hoursText: original && !hoursValue(draft) ? original.hoursText || '' : '',
    accessNotes: hoursValue(draft) ? draft.accessNotes.trim() : '',
    hoursCheckedAt: hoursValue(draft) ? new Date().toISOString() : null,
    open: undefined,
    isNew: original ? original.isNew : true,
    avgRating: original ? original.avgRating : rated ? draft.rating : null,
    ratingCount: original ? original.ratingCount : rated ? 1 : 0,
    distanceMi: null,
    saved: false,
    reviews: original ? original.reviews : rated && me ? [{ id: 'mine', rating: draft.rating, text: draft.reviewText.trim(), at: new Date().toISOString(), user: me }] : [],
  };
}

// ---------------------------------------------------------------- Draft in localStorage

const KEY = (userId) => `cs-spot-draft:${userId}`;
const DRAFT_VERSION = 1;

/** The saved draft for this student, or null. Old or broken drafts are dropped. */
export function loadDraft(userId) {
  try {
    const raw = localStorage.getItem(KEY(userId));
    if (!raw) return null;
    const saved = JSON.parse(raw);
    if (saved?.v !== DRAFT_VERSION || !saved.draft) return null;
    const base = emptyDraft();
    const d = { ...base, ...saved.draft };
    d.hours = { ...emptyHours(), ...(saved.draft.hours || {}) };
    for (const day of DAYS) if (!d.hours[day]?.mode) d.hours[day] = { mode: 'unknown', ranges: [] };
    return { draft: d, step: Math.min(Number(saved.step) || 0, STEPS.length - 1), savedAt: saved.savedAt || null };
  } catch {
    return null;
  }
}

export function saveDraft(userId, draft, step) {
  try {
    localStorage.setItem(KEY(userId), JSON.stringify({ v: DRAFT_VERSION, draft, step, savedAt: new Date().toISOString() }));
    return true;
  } catch {
    return false; // storage full or blocked: the form still works, it just won't survive a reload
  }
}

export function clearDraft(userId) {
  try { localStorage.removeItem(KEY(userId)); } catch { /* nothing saved */ }
}

/** True when the student has put anything into the form. */
export function draftHasContent(d) {
  return !!(d.pos || d.photos.length || d.name.trim() || d.category || d.features.length || d.description.trim()
    || d.building.trim() || d.floorOrRoom.trim() || hasHours(d.hours) || d.accessNotes.trim() || d.rating || d.reviewText.trim());
}

export const dayName = (d) => DAY_NAMES[d];
