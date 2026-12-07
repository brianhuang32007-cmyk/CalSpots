/*
 * CalSpots spot taxonomy and hours, shared by the client (Vite alias `@shared`) and the server
 * (relative import). Plain ESM, no dependencies, no DOM or Node APIs beyond Intl.
 *
 *  - CATEGORIES: what kind of place a spot is (exactly one; "other" needs a short description).
 *  - FEATURES: what a spot has (any number; Silent and Talking allowed can't both be picked).
 *  - Hours: structured per weekday. Open now, Closes soon, Open late and Open 24 hours are computed
 *    from them (openState). Nobody tags those by hand.
 *  - LEGACY_*: the old keys (tea, student_center, coworking; quiet, group, late) and what they became.
 */

// ------------------------------------------------------------------ Categories

/** Every kind of place, in display order. Labels are the exact words the UI shows. */
export const CATEGORIES = [
  { key: 'library', label: 'Library' },
  { key: 'cafe', label: 'Cafe' },
  { key: 'boba', label: 'Boba shop' },
  { key: 'lounge', label: 'Lounge' },
  { key: 'cafeteria', label: 'Cafeteria' },
  { key: 'office', label: 'Office space' },
  { key: 'study_room', label: 'Study room' },
  { key: 'residence', label: 'Residence hall' },
  { key: 'lab', label: 'Lab' },
  { key: 'classroom', label: 'Classroom' },
  { key: 'courtyard', label: 'Courtyard' },
  { key: 'outdoor', label: 'Outdoor' },
  { key: 'other', label: 'Other' },
];
export const CATEGORY_KEYS = CATEGORIES.map((c) => c.key);
export const CATEGORY_LABELS = Object.fromEntries(CATEGORIES.map((c) => [c.key, c.label]));
/** With category 'other': the short answer to "What kind of place is it?". */
export const CATEGORY_OTHER_MAX = 40;
export const CATEGORY_OTHER_PROMPT = 'What kind of place is it?';

/** "Library", or the student's own words for an Other spot ("Bookstore"). */
export function categoryLabel(category, categoryOther = '') {
  if (category === 'other' && String(categoryOther || '').trim()) return String(categoryOther).trim();
  return CATEGORY_LABELS[category] || 'Study spot';
}

// ------------------------------------------------------------------ Features

export const FEATURES = [
  { key: 'wifi', label: 'Wi-Fi' },
  { key: 'outlets', label: 'Outlets' },
  { key: 'food', label: 'Food allowed' },
  { key: 'silent', label: 'Silent' },
  { key: 'talking', label: 'Talking allowed' },
  { key: 'desks', label: 'Individual desks' },
  { key: 'couches', label: 'Couches' },
  { key: 'natural_light', label: 'Natural light' },
  { key: 'view', label: 'Scenic view' },
  { key: 'cal_id', label: 'Cal ID required' },
];
export const FEATURE_KEYS = FEATURES.map((f) => f.key);
export const FEATURE_LABELS = Object.fromEntries(FEATURES.map((f) => [f.key, f.label]));

/** Features that can't be on together. Picking one turns the other off; the server rejects both. */
export const CONFLICTS = [['silent', 'talking']];

/** The first conflicting pair in a feature list, or null. */
export function findConflict(features = []) {
  const set = new Set(features);
  return CONFLICTS.find(([a, b]) => set.has(a) && set.has(b)) || null;
}

/** Toggle one feature on or off. Turning one on turns off anything it conflicts with. */
export function toggleFeature(features = [], key) {
  if (features.includes(key)) return features.filter((f) => f !== key);
  const off = new Set(CONFLICTS.filter((pair) => pair.includes(key)).flatMap((pair) => pair.filter((f) => f !== key)));
  return [...features.filter((f) => !off.has(f)), key];
}

/** Known feature keys only, no repeats, in FEATURES order. */
export const cleanFeatures = (features = []) => FEATURE_KEYS.filter((k) => features.includes(k));

// ------------------------------------------------------------------ Computed labels (from hours, never tagged)

export const COMPUTED = [
  { key: 'open_now', label: 'Open now' },
  { key: 'closes_soon', label: 'Closes soon' },
  { key: 'open_late', label: 'Open late' },
  { key: 'open_24h', label: 'Open 24 hours' },
];
export const COMPUTED_LABELS = Object.fromEntries(COMPUTED.map((c) => [c.key, c.label]));
export const CLOSES_SOON_MINUTES = 60; // "Closes soon": closing within the next hour
export const OPEN_LATE_AFTER = 22 * 60; // "Open late": open past 10pm
export const NEW_SPOT_DAYS = 7;

/** A spot added in the last 7 days. */
export const isNewSpot = (createdAt, now = new Date()) => !!createdAt && now - new Date(createdAt) < NEW_SPOT_DAYS * 86400000 && now - new Date(createdAt) >= -60000;

// ------------------------------------------------------------------ Old keys

export const LEGACY_CATEGORY = { tea: 'boba', student_center: 'lounge', coworking: 'office' };
/** null: removed ("late" became Open late, computed from hours). */
export const LEGACY_FEATURE = { quiet: 'silent', group: 'talking', late: null };

/** Old or new category key → new key (unknown keys pass through so validation can reject them). */
export const migrateCategory = (key) => (Object.hasOwn(LEGACY_CATEGORY, key) ? LEGACY_CATEGORY[key] : key);
/** Old or new feature keys → new keys: renamed, removed ones dropped, repeats removed. Order kept. */
export function migrateFeatures(list = []) {
  const out = [];
  for (const f of list) {
    const k = Object.hasOwn(LEGACY_FEATURE, f) ? LEGACY_FEATURE[f] : f;
    if (k && !out.includes(k)) out.push(k);
  }
  return out;
}

// ------------------------------------------------------------------ Discover / map chips

/**
 * Discover chips. "All" is no chip. Category chips are alternatives (Libraries OR Cafes); the others must all
 * hold (Silent AND Outlets). Cafes include boba shops; Outdoor includes courtyards.
 */
export const DISCOVER_CHIPS = [
  { id: 'library', label: 'Libraries' },
  { id: 'cafe', label: 'Cafes' },
  { id: 'outdoor', label: 'Outdoor' },
  { id: 'silent', label: 'Silent' },
  { id: 'outlets', label: 'Outlets' },
  { id: 'open_now', label: 'Open now' },
  { id: 'open_late', label: 'Open late' },
  { id: 'near_me', label: 'Near me' },
];
/** Chip id → the categories it shows. Any other category key works as an exact category filter. */
export const CATEGORY_CHIP_GROUPS = { library: ['library'], cafe: ['cafe', 'boba'], outdoor: ['outdoor', 'courtyard'] };
/** Every filter key the API accepts: categories, features, computed states, near_me. */
export const FILTER_KEYS = [...new Set([...CATEGORY_KEYS, ...FEATURE_KEYS, ...COMPUTED.map((c) => c.key), 'near_me'])];
/** Old filter names still sent by old pages or saved settings. */
export const LEGACY_FILTER = { quiet: 'silent', group: 'talking', late: 'open_late' };
export const migrateFilter = (key) => (Object.hasOwn(LEGACY_FILTER, key) ? LEGACY_FILTER[key] : key);

const isCategoryFilter = (f) => Object.hasOwn(CATEGORY_CHIP_GROUPS, f) || CATEGORY_KEYS.includes(f);
const categoriesOf = (f) => CATEGORY_CHIP_GROUPS[f] || [f];

/**
 * Does a spot pass the filters? `spot` needs category and features; `state` is its openState() (or anything
 * with openNow / openLate / closesSoon / open24h); `miles` its distance (null when unknown); nearMeMi the
 * "Near me" radius.
 */
export function matchesFilters(spot, filters = [], { state = null, miles = null, nearMeMi = 0.5 } = {}) {
  const list = filters.map(migrateFilter);
  const cats = list.filter(isCategoryFilter);
  if (cats.length && !cats.some((f) => categoriesOf(f).includes(spot.category))) return false;
  const features = spot.features || [];
  return list.filter((f) => !isCategoryFilter(f)).every((f) => {
    switch (f) {
      case 'open_now': return !!state?.openNow;
      case 'closes_soon': return !!state?.closesSoon;
      case 'open_late': return !!state?.openLate;
      case 'open_24h': return !!state?.open24h;
      case 'near_me': return miles != null && miles <= nearMeMi;
      default: return FEATURE_KEYS.includes(f) ? features.includes(f) : true;
    }
  });
}

/** Everything a text search looks at, labels included ("silent" and "boba" find the right spots). */
export function spotSearchText(spot) {
  return [
    spot.name, spot.building, spot.floorOrRoom, spot.address, spot.description ?? spot.note,
    spot.category, CATEGORY_LABELS[spot.category], spot.category === 'other' ? spot.categoryOther : '',
    ...(spot.features || []).map((f) => `${f} ${FEATURE_LABELS[f] || ''}`),
  ].filter(Boolean).join(' | ');
}

// ------------------------------------------------------------------ Hours

export const TIME_ZONE = 'America/Los_Angeles';
/** Weekdays in the order the hours editor shows them. */
export const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
export const DAY_LABELS = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };
export const DAY_NAMES = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
/** hours: regular ranges; all_day: Open 24 hours; closed: Closed; unknown: Not sure. */
export const HOUR_MODES = ['hours', 'all_day', 'closed', 'unknown'];
export const HOUR_MODE_LABELS = { hours: 'Open', all_day: 'Open 24 hours', closed: 'Closed', unknown: 'Not sure' };
export const MAX_RANGES = 2;
export const ACCESS_NOTES_MAX = 200;
const WEEK = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']; // Date#getDay order
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const toMinutes = (hhmm) => { const m = HHMM.exec(String(hhmm || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
export const fromMinutes = (min) => { const m = ((Math.round(min) % 1440) + 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };

/** Seven days of "Not sure": the starting point of the hours editor. */
export const emptyHours = () => Object.fromEntries(DAYS.map((d) => [d, { mode: 'unknown', ranges: [] }]));

/** True when at least one day says something (open, 24 hours or closed). */
export const hasHours = (hours) => !!hours && DAYS.some((d) => hours[d] && hours[d].mode !== 'unknown');

/**
 * Checks and cleans structured hours. Accepts null (no hours). Missing days become "Not sure".
 * Each 'hours' day needs 1–2 ranges { open: 'HH:MM', close: 'HH:MM' }; a close at or before the open time
 * means past midnight (6pm–2am). Two ranges on one day can't overlap.
 * Returns { ok: true, value } or { ok: false, error, day }.
 */
export function validateHours(input) {
  if (input == null) return { ok: true, value: null };
  if (typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'Hours don’t look right.' };
  const extra = Object.keys(input).filter((k) => !DAYS.includes(k));
  if (extra.length) return { ok: false, error: 'Hours have an unknown day.', day: extra[0] };
  const value = {};
  for (const d of DAYS) {
    const day = input[d] ?? { mode: 'unknown', ranges: [] };
    const name = DAY_NAMES[d];
    if (!day || typeof day !== 'object' || !HOUR_MODES.includes(day.mode)) return { ok: false, error: `Pick open, closed, 24 hours or not sure for ${name}.`, day: d };
    if (day.mode !== 'hours') { value[d] = { mode: day.mode, ranges: [] }; continue; }
    const ranges = Array.isArray(day.ranges) ? day.ranges : [];
    if (!ranges.length) return { ok: false, error: `Add opening hours for ${name}.`, day: d };
    if (ranges.length > MAX_RANGES) return { ok: false, error: `${name} can have at most two time ranges.`, day: d };
    const clean = [];
    for (const r of ranges) {
      const open = toMinutes(r?.open);
      const close = toMinutes(r?.close);
      if (open == null || close == null) return { ok: false, error: `Use times like 08:00 for ${name}.`, day: d };
      if (open === close) return { ok: false, error: `${name} opens and closes at the same time. Pick Open 24 hours instead.`, day: d };
      clean.push({ open: fromMinutes(open), close: fromMinutes(close) });
    }
    clean.sort((x, y) => toMinutes(x.open) - toMinutes(y.open));
    if (clean.length === 2) {
      const [a, b] = clean.map(span);
      if (b[0] < a[1]) return { ok: false, error: `The two time ranges on ${name} overlap.`, day: d };
    }
    value[d] = { mode: 'hours', ranges: clean };
  }
  return { ok: true, value };
}
/** [open, close] in minutes from that day's midnight; close > 1440 when it runs past midnight. */
function span(r) {
  const o = toMinutes(r.open);
  let c = toMinutes(r.close);
  if (c <= o) c += 1440;
  return [o, c];
}

/** Weekday key ('mon') and minutes since midnight at `now` in `tz`. */
export function localClock(now = new Date(), tz = TIME_ZONE) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(now)
      .map((p) => [p.type, p.value])
  );
  return { day: parts.weekday.slice(0, 3).toLowerCase(), minutes: (Number(parts.hour) % 24) * 60 + Number(parts.minute) };
}
const prevDay = (d) => WEEK[(WEEK.indexOf(d) + 6) % 7];
const nextDay = (d, n = 1) => WEEK[(WEEK.indexOf(d) + n) % 7];

/** "8am", "9:30pm", "noon", "midnight". */
export function formatTime(hhmmOrMinutes) {
  const min = typeof hhmmOrMinutes === 'number' ? ((hhmmOrMinutes % 1440) + 1440) % 1440 : toMinutes(hhmmOrMinutes);
  if (min == null) return '';
  if (min === 0) return 'midnight';
  if (min === 720) return 'noon';
  const h = Math.floor(min / 60);
  const mm = min % 60;
  return `${h % 12 || 12}${mm ? `:${String(mm).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}`;
}

/** One day as text: "8am–10pm", "8am–noon, 1pm–5pm", "Open 24 hours", "Closed", "Not sure". */
export function formatDay(day) {
  if (!day || day.mode === 'unknown') return 'Not sure';
  if (day.mode === 'closed') return 'Closed';
  if (day.mode === 'all_day') return 'Open 24 hours';
  return (day.ranges || []).map((r) => `${formatTime(r.open)}–${formatTime(r.close)}`).join(', ');
}

/** Rows for a weekly hours table: [{ day: 'mon', label: 'Mon', text, isToday }]. Days in a row with the same hours are not merged. */
export function weekRows(hours, now = new Date(), tz = TIME_ZONE) {
  const today = localClock(now, tz).day;
  return DAYS.map((d) => ({ day: d, label: DAY_LABELS[d], text: formatDay(hours?.[d]), isToday: d === today }));
}

/**
 * What a spot's hours mean right now:
 * { status: 'open'|'closed'|'unknown', label, openNow, closesSoon, openLate, open24h, closesAt, labels }
 *  - label: "Open until 10pm", "Open 24 hours", "Closed · opens 8am", "Closed · opens tomorrow 8am",
 *    "Closed · opens Mon 8am", "Closed today", "Hours not listed".
 *  - closesAt: minutes from today's midnight when open (may be > 1440), else null.
 *  - openLate: open past 10pm today (or open right now after midnight on a late night).
 *  - labels: computed keys to show as tags, at most one of closes_soon / open_24h, then open_late.
 */
export function openState(hours, now = new Date(), tz = TIME_ZONE) {
  const none = { status: 'unknown', label: 'Hours not listed', openNow: false, closesSoon: false, openLate: false, open24h: false, closesAt: null, labels: [] };
  if (!hasHours(hours)) return none;
  const { day, minutes } = localClock(now, tz);
  const dayOf = (d) => hours[d] || { mode: 'unknown', ranges: [] };
  const today = dayOf(day);
  const yesterday = dayOf(prevDay(day));
  const tomorrow = dayOf(nextDay(day));
  const spans = (d) => (d.mode === 'hours' ? (d.ranges || []).map(span) : d.mode === 'all_day' ? [[0, 1440]] : []);

  const fromYesterday = yesterday.mode === 'hours' ? spans(yesterday).find(([, c]) => c > 1440 && minutes < c - 1440) : null;
  const fromToday = spans(today).find(([o, c]) => minutes >= o && minutes < c);
  const open24h = today.mode === 'all_day';
  const lateToday = today.mode === 'all_day' || spans(today).some(([, c]) => c > OPEN_LATE_AFTER);
  let closesAt = null;
  if (fromToday) closesAt = fromToday[1];
  else if (fromYesterday) closesAt = fromYesterday[1] - 1440;
  // Running on into tomorrow: 24 hours today and tomorrow, or closing at midnight when tomorrow opens at midnight.
  let continuous = false;
  if (closesAt === 1440) {
    if (tomorrow.mode === 'all_day') continuous = true;
    else {
      const next = spans(tomorrow).find(([o]) => o === 0);
      if (next) closesAt = 1440 + next[1];
    }
  }
  const openNow = closesAt != null;
  const openLate = lateToday || !!fromYesterday;
  if (openNow) {
    const closesSoon = !continuous && closesAt - minutes <= CLOSES_SOON_MINUTES;
    const label = open24h && continuous ? 'Open 24 hours' : `Open until ${formatTime(closesAt)}`;
    const labels = [closesSoon ? 'closes_soon' : open24h ? 'open_24h' : null, openLate && !open24h ? 'open_late' : null].filter(Boolean);
    return { status: 'open', label, openNow: true, closesSoon, openLate, open24h, closesAt, labels };
  }
  const base = { status: 'closed', openNow: false, closesSoon: false, openLate, open24h: false, closesAt: null, labels: openLate ? ['open_late'] : [] };
  if (today.mode === 'unknown' && !fromYesterday) return { ...none, status: 'unknown', label: 'Hours not listed for today', openLate };
  const later = spans(today).filter(([o]) => o > minutes).sort((a, b) => a[0] - b[0])[0];
  if (later) return { ...base, label: `Closed · opens ${formatTime(later[0])}` };
  for (let i = 1; i <= 7; i += 1) {
    const d = dayOf(nextDay(day, i));
    if (d.mode === 'unknown') return { ...base, label: today.mode === 'closed' ? 'Closed today' : 'Closed for today' };
    const first = spans(d).sort((a, b) => a[0] - b[0])[0];
    if (first) return { ...base, label: `Closed · opens ${i === 1 ? 'tomorrow' : DAY_LABELS[nextDay(day, i)]} ${formatTime(first[0])}` };
  }
  return { ...base, label: 'Closed' };
}
