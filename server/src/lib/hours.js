/**
 * Spot hours on the server. Structured hours (Spot.hours, shared/taxonomy.js) come first; the legacy hours
 * text (Spot.hoursText: "Daily 6am–9pm", "Weekdays noon–5pm", "Mon 12–8pm, Tue 10am–8pm, Wed–Sat 10am–6pm",
 * "Open until 1am", "Open 24 hours", "8 AM – 10 PM") is the fallback, and hoursFromText() turns it into
 * structured hours for the seed and the migration. Times are Berkeley time. Blank or unreadable hours give
 * status 'unknown' ("Hours not listed"); nothing is guessed, except one documented rule: text that only gives
 * a closing time ("Open until 11pm", "Closes 6pm") counts as opening at 7am.
 */
import { DAYS as DAY_KEYS, emptyHours, fromMinutes, hasHours, openState, validateHours } from '../../../shared/taxonomy.js';

const TZ = 'America/Los_Angeles';
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const DAY_LABEL = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ASSUMED_OPEN = 7 * 60;

/** Berkeley-local weekday (0 = Sunday) and minutes since midnight. */
export function localClock(now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(now)
      .map((p) => [p.type, p.value])
  );
  return { day: DAYS.indexOf(parts.weekday.slice(0, 3).toLowerCase()), minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

const TIME = String.raw`(noon|midnight|\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?)`;

function toMinutes(raw, meridiemHint) {
  const t = raw.trim().toLowerCase().replace(/\./g, '');
  if (t === 'noon') return 12 * 60;
  if (t === 'midnight') return 24 * 60;
  const m = t.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] || 0);
  const mer = m[3] || meridiemHint;
  if (h > 24 || min > 59) return null;
  if (mer === 'am' && h === 12) h = 0;
  else if (mer === 'pm' && h !== 12) h += 12;
  else if (!mer && h === 12) h = 12; // "12–8pm": noon
  return h * 60 + min;
}
const meridiemOf = (raw) => (raw.toLowerCase().match(/(a|p)\.?m/) || [])[1]?.concat('m') || null;

/** "Mon", "Wed–Sat", "Weekdays", "Daily" → list of weekday numbers. */
function parseDays(text) {
  const t = text.trim().toLowerCase();
  if (!t || t === 'daily' || t === 'every day') return [0, 1, 2, 3, 4, 5, 6];
  if (t === 'weekdays') return [1, 2, 3, 4, 5];
  if (t === 'weekends') return [0, 6];
  const range = t.match(/^([a-z]{3})[a-z]*\s*[–-]\s*([a-z]{3})[a-z]*$/);
  if (range) {
    const a = DAYS.indexOf(range[1]);
    const b = DAYS.indexOf(range[2]);
    if (a < 0 || b < 0) return null;
    const out = [];
    for (let d = a; ; d = (d + 1) % 7) { out.push(d); if (d === b) break; }
    return out;
  }
  const one = DAYS.indexOf(t.slice(0, 3));
  return one >= 0 && /^[a-z]+$/.test(t) ? [one] : null;
}

/**
 * Parses hours text into weekly windows: [{ day, open, close }] in minutes (close may exceed 1440 for
 * past-midnight closing). Returns { always: true } for 24-hour places and null when unreadable.
 */
export function parseHours(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  if (/24\s*hours|24\/7/i.test(t)) return { always: true, windows: [] };

  const closeOnly = t.match(new RegExp(String.raw`^(?:open\s+until|closes(?:\s+at)?)\s+${TIME}`, 'i'));
  if (closeOnly) {
    let close = toMinutes(closeOnly[1]);
    if (close == null) return null;
    if (close <= ASSUMED_OPEN) close += 24 * 60; // "until 1am" means after midnight
    return { always: false, closeOnly: true, windows: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, open: ASSUMED_OPEN, close })) };
  }

  const windows = [];
  for (const seg of t.split(/[,;]/)) {
    const m = seg.match(new RegExp(String.raw`^\s*([A-Za-z][A-Za-z\s–-]*?)?\s*${TIME}\s*[–-]\s*${TIME}\s*$`, 'i'));
    if (!m) continue;
    const days = parseDays(m[1] || '');
    if (!days) continue;
    const close = toMinutes(m[3]);
    const open = toMinutes(m[2], meridiemOf(m[2]) ? null : meridiemOf(m[3]));
    if (open == null || close == null) continue;
    let c = close;
    if (c <= open) c += 24 * 60;
    days.forEach((day) => windows.push({ day, open, close: c }));
  }
  return windows.length ? { always: false, windows } : null;
}

function clock(min) {
  const m = ((min % 1440) + 1440) % 1440;
  if (m === 0) return 'midnight';
  if (m === 720) return 'noon';
  const h = Math.floor(m / 60);
  const mm = m % 60;
  const h12 = h % 12 || 12;
  return `${h12}${mm ? `:${String(mm).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}`;
}

/** Legacy: open state straight from hours text. */
function textStatus(hoursText, now) {
  const parsed = parseHours(hoursText);
  if (!parsed) return { status: 'unknown', label: 'Hours not listed', openLate: false };
  if (parsed.always) return { status: 'open', label: 'Open 24 hours', openLate: true };
  const { day, minutes } = localClock(now);
  const yesterday = (day + 6) % 7;
  // Open now: a window today, or one from yesterday that runs past midnight.
  const current =
    parsed.windows.find((w) => w.day === day && minutes >= w.open && minutes < w.close) ||
    parsed.windows.find((w) => w.day === yesterday && w.close > 1440 && minutes < w.close - 1440);
  const today = parsed.windows.filter((w) => w.day === day);
  const openLate = today.some((w) => w.close > 22 * 60);
  if (current) return { status: 'open', label: `Open until ${clock(current.close)}`, closesAt: current.close, openLate };
  const later = today.filter((w) => w.open > minutes).sort((a, b) => a.open - b.open)[0];
  if (later) return { status: 'closed', label: `Closed · opens ${clock(later.open)}`, openLate };
  for (let i = 1; i <= 7; i += 1) {
    const d = (day + i) % 7;
    const next = parsed.windows.filter((w) => w.day === d).sort((a, b) => a.open - b.open)[0];
    if (next) return { status: 'closed', label: `Closed · opens ${i === 1 ? 'tomorrow' : DAY_LABEL[d]} ${clock(next.open)}`, openLate };
  }
  return { status: 'closed', label: 'Closed', openLate };
}

/**
 * Hours text → structured hours ({ mon..sun: { mode, ranges } }), or null when the text can't be read.
 * Days the text doesn't mention are 'closed' (as the text-based status always treated them). A day with more
 * than two windows keeps the first two.
 */
export function hoursFromText(text) {
  const parsed = parseHours(text);
  if (!parsed) return null;
  const out = emptyHours();
  if (parsed.always) {
    for (const d of DAY_KEYS) out[d] = { mode: 'all_day', ranges: [] };
    return out;
  }
  for (const d of DAY_KEYS) {
    const day = DAYS.indexOf(d);
    const windows = parsed.windows.filter((w) => w.day === day).sort((a, b) => a.open - b.open).slice(0, 2);
    out[d] = windows.length
      ? windows.some((w) => w.open === 0 && w.close >= 1440) ? { mode: 'all_day', ranges: [] } : { mode: 'hours', ranges: windows.map((w) => ({ open: fromMinutes(w.open), close: fromMinutes(w.close) })) }
      : { mode: 'closed', ranges: [] };
  }
  const checked = validateHours(out);
  return checked.ok ? checked.value : null;
}

const isStructured = (v) => !!v && typeof v === 'object' && DAY_KEYS.some((d) => d in v);

/**
 * Open state for a spot (or its hours): pass the spot ({ hours, hoursText }), structured hours, or legacy
 * hours text. Returns shared openState()'s shape: { status: 'open'|'closed'|'unknown', label, openNow,
 * closesSoon, openLate, open24h, closesAt, labels }.
 */
export function openStatus(input, now = new Date()) {
  if (typeof input === 'string') return withFlags(textStatus(input, now));
  if (isStructured(input)) return openState(input, now);
  if (input && typeof input === 'object') {
    if (hasHours(input.hours)) return openState(input.hours, now);
    const text = typeof input.hours === 'string' ? input.hours : input.hoursText;
    if (text) return withFlags(textStatus(text, now));
  }
  return openState(null, now);
}

/** Legacy text status → the structured shape (no closes-soon from text). */
function withFlags(s) {
  const open24h = s.label === 'Open 24 hours';
  const openLate = !!s.openLate || open24h;
  return { ...s, openNow: s.status === 'open', closesSoon: false, open24h, openLate, closesAt: s.closesAt ?? null, labels: [open24h ? 'open_24h' : null, openLate && !open24h ? 'open_late' : null].filter(Boolean) };
}
