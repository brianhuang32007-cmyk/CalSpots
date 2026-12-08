/** Small helpers shared by the recommender stages. No database access here. */
import { CATEGORY_LABELS, FEATURE_KEYS, FEATURE_LABELS } from '../../../shared/taxonomy.js';

export const DAY_MS = 24 * 60 * 60 * 1000;
export const idOf = (v) => (v == null ? null : String(v._id ?? v));

/** Great-circle distance in miles. a, b: { lat, lng }. */
export function milesBetween(a, b) {
  const R = 3958.8;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
export const MI_TO_M = 1609.344;

/** { lat, lng } of a lean spot. */
export const spotPoint = (spot) => ({ lat: spot.location.coordinates[1], lng: spot.location.coordinates[0] });

/** FNV-1a hash of a string to a number in [0, 1). Deterministic jitter and seeds. */
export function hash01(text) {
  let h = 0x811c9dc5;
  const s = String(text);
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h / 4294967296;
}

/** Berkeley calendar date, "2026-12-07", for the per-day jitter seed. */
export function berkeleyDate(now) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** Lowercase, accents removed, curly quotes straightened: "Café" and "cafe" match. */
export function norm(text) {
  return String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’‘]/g, "'").toLowerCase();
}

/** Category words for reason text ("Another boba shop to try"), from the shared labels. */
export const CATEGORY_LABEL = {
  ...Object.fromEntries(Object.entries(CATEGORY_LABELS).map(([k, v]) => [k, v.toLowerCase()])),
  outdoor: 'outdoor spot', other: 'spot',
};
/** Extra search words per feature, on top of the shared label ("quiet" still finds Silent spots). */
export const FEATURE_LABEL = Object.fromEntries(FEATURE_KEYS.map((k) => [k, FEATURE_LABELS[k].toLowerCase()]));
FEATURE_LABEL.wifi += ' wifi';
FEATURE_LABEL.silent += ' quiet';
FEATURE_LABEL.talking += ' group groups talk';

/** Name without the floor / room detail, for reasons: "Moffitt Library, 4th floor" -> "Moffitt Library". */
export function shortName(name) {
  const base = String(name).split(',')[0].replace(/\s*\([^)]*\)\s*$/, '').trim();
  return base || String(name);
}

/** What students see of another student: { username, name, avatar }, honoring showRealName. */
export function publicUser(u, settings) {
  const showReal = settings?.privacy?.showRealName !== false;
  const name = u.displayName || (showReal ? `${u.firstName} ${u.lastName}` : u.username);
  return {
    username: u.username,
    name,
    avatar: { url: u.avatar?.imageId ? `/api/images/${u.avatar.imageId}` : null, color: u.avatar?.color || 'blue', initials: `${u.firstName?.[0] || ''}${u.lastName?.[0] || ''}` },
  };
}

/** First name (or display name / username) for short reasons like "Alex rated it 5 stars". */
export function firstNameOf(u, settings) {
  if (u.displayName) return u.displayName.split(/\s+/)[0];
  return settings?.privacy?.showRealName === false ? u.username : u.firstName;
}

/** A spot photo as the API shows it (no isDemo). */
export const publicPhoto = (p) => ({ url: p.url, width: p.width, height: p.height, credit: p.credit || '', sourceUrl: p.sourceUrl || '', license: p.license || '', isPlaceholder: !!p.isPlaceholder });
/** A spot's photos with its cover (isCover, else the first) first. */
export const coverFirst = (photos = []) => {
  const cover = photos.find((p) => p.isCover) || photos[0];
  return cover ? [cover, ...photos.filter((p) => p !== cover)] : [];
};

/*
 * Building keys for diversity. Several spots sit in one building (Doe's reading rooms and Gardner's
 * stacks; the MLK Student Union and Goldie’s Coffee inside it). Known campus buildings are matched by
 * keyword in the name or note; otherwise "In Haviland Hall." style notes give the building; otherwise
 * the spot is its own building. diversity.js also joins spots within ~40 m of each other.
 */
const BUILDINGS = [
  ['doe', ['doe library', 'gardner', 'morrison library', 'inside doe', 'below doe', 'main stacks']],
  ['moffitt', ['moffitt']],
  ['mlk_union', ['mlk', 'martin luther king']],
  ['sutardja_dai', ['sutardja dai', 'citris']],
  ['haas', ['haas', 'chou hall']],
  ['berkeley_law', ['berkeley law', 'law library']],
  ['wurster', ['wurster', 'environmental design library']],
  ['bechtel', ['bechtel', 'kresge']],
  ['hildebrand', ['hildebrand', 'chemistry, astronomy']],
  ['mccone', ['mccone', 'earth sciences']],
  ['vlsb', ['valley life sciences', 'bioscience & natural']],
  ['haviland', ['haviland', 'social research library']],
  ['stephens', ['stephens hall', 'ethnic studies library']],
  ['soda', ['soda hall']],
  ['eshleman', ['eshleman']],
];
const NOTE_BUILDING = /\b(?:[Ii]n|[Ii]nside|[Aa]t)\s+(?:the\s+)?([A-Z][\w.&'’-]*(?:\s+(?:[A-Z][\w.&'’-]*|of|and|&))*)/;

export function buildingKey(spot) {
  const about = spot.description || spot.note || '';
  const text = norm(`${spot.name} | ${spot.building || ''} | ${about}`);
  for (const [key, words] of BUILDINGS) if (words.some((w) => text.includes(w))) return key;
  if (String(spot.building || '').trim()) return `b:${norm(spot.building).replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')}`;
  const m = String(about).match(NOTE_BUILDING);
  if (m && /\b(Hall|Building|Center|Union|Library|School|House)\b/.test(m[1])) return `b:${norm(m[1]).replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')}`;
  return `spot:${idOf(spot)}`;
}

/**
 * Bayesian (shrunk) rating: (C * m + sum) / (C + n). With C = 8 and m = 3.8, one 5-star review gives
 * 3.93 while 4.6 from 80 reviews gives 4.53, so the well-reviewed spot ranks higher.
 */
export function shrunkRating(sum, n, mean, priorWeight) {
  return (priorWeight * mean + sum) / (priorWeight + n);
}
