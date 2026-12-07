/*
 * Spot form rules for POST / PATCH /api/spots and POST /api/spots/:id/edits: the zod schemas, the shared-list
 * checks (shared/taxonomy.js), photo resolution (uploads from POST /api/uploads?kind=spot), and the duplicate
 * check used by GET /api/spots/nearby.
 */
import { z } from 'zod';
import {
  CATEGORY_KEYS, FEATURE_KEYS, CATEGORY_OTHER_MAX, ACCESS_NOTES_MAX, LEGACY_CATEGORY, LEGACY_FEATURE,
  findConflict, migrateCategory, migrateFeatures, validateHours, FEATURE_LABELS, cleanFeatures,
} from '../../../shared/taxonomy.js';
import { PostMedia } from '../models/Post.js';
import { hoursFromText } from './hours.js';
import { HttpError } from './groups.js';

/** Spots have to be around Berkeley: campus, Southside, Northside, downtown, Elmwood, the Marina. */
export const AREA = { south: 37.835, north: 37.905, west: -122.32, east: -122.225 };
export const inArea = (lat, lng) => lat >= AREA.south && lat <= AREA.north && lng >= AREA.west && lng <= AREA.east;
export const OUTSIDE = 'That pin is outside Berkeley. Move it to where the spot is.';

export const LIMITS = {
  spotsPerDay: 5,
  editsPerDay: 40,
  photosPerSpot: 10, // on the form
  maxPhotos: 20, // with photos other students added
  photosPerEdit: 4,
  description: 500,
  reviewText: 1000,
  alsoShareTo: 5,
  duplicateMeters: 30, // GET /nearby: any spot this close
  similarNameMeters: 300, // ... or a very similar name this close
  similarName: 0.75, // name similarity (0–1) that counts as "very similar"
  exactNameMeters: 75, // POST refuses the same name this close (409)
};

/** '/api/media/<id>' → '<id>' (same rule as routes/uploads.js). */
const mediaIdFromUrl = (url) => (/^\/api\/media\/([a-f0-9]{24})$/i.exec(String(url || '')) || [])[1] || null;

const coord = (min, max) => z.coerce.number({ error: 'Set the spot’s location' }).finite().min(min).max(max);
const text = (max, label) => z.string().trim().max(max, `Keep ${label} under ${max} characters`);

/** Old keys from older pages map to the new ones before validation (tea → boba, quiet → silent, late dropped). */
const category = z.preprocess((v) => (typeof v === 'string' ? migrateCategory(v) : v), z.enum(CATEGORY_KEYS, { error: 'Pick what kind of place it is' }));
const features = z.preprocess(
  (v) => (Array.isArray(v) ? migrateFeatures(v) : v),
  z.array(z.enum(FEATURE_KEYS, { error: 'Pick features from the list' })).max(FEATURE_KEYS.length)
);
/** Structured hours, null, or (older pages) hours text, which is converted. */
const hours = z.union([z.null(), z.string().trim().max(120, 'Keep the hours under 120 characters'), z.record(z.string(), z.any())]);
const photoRef = z.union([z.string(), z.object({ url: z.string(), isCover: z.boolean().optional() }).strip()]);

const spotFields = {
  name: z.string({ error: 'Name the spot' }).trim().min(2, 'Name the spot (at least 2 characters)').max(80, 'Keep the name under 80 characters'),
  category,
  categoryOther: text(CATEGORY_OTHER_MAX, 'the kind of place').optional().default(''),
  features: features.optional().default([]),
  building: text(80, 'the building').optional().default(''),
  floorOrRoom: text(80, 'the floor or room').optional().default(''),
  description: text(LIMITS.description, 'the description').optional(),
  note: text(LIMITS.description, 'the description').optional(), // older pages
  hours: hours.optional().default(null),
  accessNotes: text(ACCESS_NOTES_MAX, 'the access notes').optional().default(''),
  photos: z.array(photoRef).max(LIMITS.photosPerSpot, `Add up to ${LIMITS.photosPerSpot} photos`).optional().default([]),
  accessible: z.union([z.boolean(), z.null()]).optional().default(null),
};

/** Category / Other text / feature conflict / hours checks shared by create and edit. */
function refineSpot(v, ctx) {
  if (v.category === 'other' && !String(v.categoryOther || '').trim()) ctx.addIssue({ code: 'custom', path: ['categoryOther'], message: 'Say what kind of place it is' });
  if (v.features && findConflict(v.features)) ctx.addIssue({ code: 'custom', path: ['features'], message: `Pick ${FEATURE_LABELS.silent} or ${FEATURE_LABELS.talking}, not both` });
  if (v.hours && typeof v.hours === 'object') {
    const checked = validateHours(v.hours);
    if (!checked.ok) ctx.addIssue({ code: 'custom', path: ['hours'], message: checked.error });
  }
}

export const newSpotSchema = z
  .object({
    ...spotFields,
    lat: coord(-90, 90),
    lng: coord(-180, 180),
    address: text(160, 'the address').optional().default(''),
    review: z.union([
      z.null(),
      z.object({
        rating: z.coerce.number({ error: 'Pick a rating' }).int().min(1, 'Pick 1 to 5 stars').max(5, 'Pick 1 to 5 stars'),
        text: text(LIMITS.reviewText, 'the review').optional().default(''),
      }).strict(),
    ]).optional().default(null),
    alsoShareTo: z.array(z.string().trim().min(1).max(64)).max(LIMITS.alsoShareTo, `Share to at most ${LIMITS.alsoShareTo} Tables`).optional().default([]),
  })
  .strict()
  .superRefine((v, ctx) => {
    refineSpot(v, ctx);
    if (!inArea(v.lat, v.lng)) ctx.addIssue({ code: 'custom', path: ['location'], message: OUTSIDE });
    if (!v.photos.length) ctx.addIssue({ code: 'custom', path: ['photos'], message: 'Add at least one photo' });
  });

/** PATCH: any of the form's fields except the location (lat, lng, address). */
export const LOCATION_KEYS = ['lat', 'lng', 'location', 'address'];
export const editSpotSchema = z
  // Defaults are dropped here (P-Spot UI fix): with them, PATCH { name } also sent features [], hours null,
  // building '' and photos [] ("Keep at least one photo"), so any partial edit failed or wiped fields.
  .object(Object.fromEntries(Object.entries(spotFields).map(([k, s]) => [k, (s.def?.type === 'default' ? s.removeDefault() : s).optional()])))
  .strict()
  .superRefine((v, ctx) => {
    refineSpot(v, ctx);
    if (v.photos && !v.photos.length) ctx.addIssue({ code: 'custom', path: ['photos'], message: 'Keep at least one photo' });
  });

/** POST /:id/edits bodies. */
export const EDIT_FIELDS = ['hours', 'features', 'photos', 'closed', 'location'];
export const suggestionSchema = z.discriminatedUnion('field', [
  z.object({
    field: z.literal('hours'),
    value: z.union([
      z.object({ hours: hours.nullable(), accessNotes: text(ACCESS_NOTES_MAX, 'the access notes').optional() }).strict(),
      z.record(z.string(), z.any()), // the hours object itself
    ]),
  }).strict(),
  z.object({ field: z.literal('features'), value: features }).strict(),
  z.object({ field: z.literal('photos'), value: z.array(photoRef).min(1, 'Add a photo').max(LIMITS.photosPerEdit, `Add up to ${LIMITS.photosPerEdit} photos at a time`) }).strict(),
  z.object({ field: z.literal('closed'), value: z.union([z.literal(true), z.object({ note: text(200, 'the note').optional().default('') }).strict()]) }).strict(),
  z.object({ field: z.literal('location'), value: z.object({ lat: coord(-90, 90), lng: coord(-180, 180), note: text(200, 'the note').optional().default('') }).strict() }).strict(),
]);

/** Structured hours from the form's value: structured stays (validated, cleaned), text is converted, empty → null. */
export function normalizeHours(value) {
  if (value == null || value === '') return { hours: null, hoursText: '' };
  if (typeof value === 'string') return { hours: hoursFromText(value), hoursText: value };
  const checked = validateHours(value);
  if (!checked.ok) throw new HttpError(400, checked.error);
  return { hours: checked.value, hoursText: null };
}

/**
 * Photo refs → stored photos. A ref is a URL (or { url, isCover }) of either a photo the spot already has (kept
 * as is) or a spot upload by this user (POST /api/uploads?kind=spot). Exactly one photo ends up isCover (the one
 * marked, else the first). Throws 400 for anything else.
 */
export async function resolvePhotos(refs, { user, existing = [], requireCover = true } = {}) {
  const list = refs.map((r) => (typeof r === 'string' ? { url: r, isCover: false } : { url: r.url, isCover: !!r.isCover }));
  const urls = list.map((r) => r.url);
  if (new Set(urls).size !== urls.length) throw new HttpError(400, 'The same photo is in the list twice.');
  const have = new Map(existing.map((p) => [p.url, p]));
  const ids = list.filter((r) => !have.has(r.url)).map((r) => mediaIdFromUrl(r.url));
  if (ids.some((id) => !id)) throw new HttpError(400, 'Upload the photos first, then post the spot.');
  const media = ids.length ? await PostMedia.find({ _id: { $in: ids }, owner: user._id, kind: 'spot' }, { width: 1, height: 1 }).lean() : [];
  const byId = new Map(media.map((m) => [String(m._id), m]));
  const out = list.map((r) => {
    const old = have.get(r.url);
    if (old) return { ...(old.toObject ? old.toObject() : old), isCover: r.isCover };
    const m = byId.get(mediaIdFromUrl(r.url));
    if (!m) throw new HttpError(400, 'One of the photos wasn’t found. Upload it again.');
    return { url: r.url, width: m.width || 1200, height: m.height || 900, isCover: r.isCover, addedBy: user._id, credit: '', sourceUrl: '', license: '', isPlaceholder: false };
  });
  if (requireCover && out.length) {
    const cover = Math.max(0, out.findIndex((p) => p.isCover));
    out.forEach((p, i) => { p.isCover = i === cover; });
  }
  return out;
}

// ------------------------------------------------------------------ Duplicate check

const plain = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’‘]/g, "'").toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ').replace(/\b(the|a|an|and|of|at)\b/g, ' ').replace(/\s+/g, ' ').trim();
const bigrams = (s) => {
  const t = s.replace(/ /g, '');
  const out = new Map();
  for (let i = 0; i < t.length - 1; i += 1) out.set(t.slice(i, i + 2), (out.get(t.slice(i, i + 2)) || 0) + 1);
  return out;
};

/**
 * How alike two spot names are, 0–1: Dice coefficient on letter pairs, and 0.9 when one name is contained in the
 * other ("Moffitt" vs "Moffitt Library"). Case, accents, punctuation and little words (the, of) are ignored.
 */
export function nameSimilarity(a, b) {
  const x = plain(a);
  const y = plain(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const bx = bigrams(x);
  const by = bigrams(y);
  let both = 0;
  for (const [g, n] of bx) both += Math.min(n, by.get(g) || 0);
  const total = [...bx.values(), ...by.values()].reduce((s, n) => s + n, 0);
  const dice = total ? (2 * both) / total : 0;
  const contained = x.length >= 4 && y.length >= 4 && (` ${x} `.includes(` ${y} `) || ` ${y} `.includes(` ${x} `));
  return Math.round(Math.max(dice, contained ? 0.9 : 0) * 100) / 100;
}

/** Meters between two { lat, lng } points. */
export function metersBetween(a, b) {
  const R = 6371000;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export { LEGACY_CATEGORY, LEGACY_FEATURE, cleanFeatures };
