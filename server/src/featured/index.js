/*
 * Researched details for the featured (built-in) spots, keyed by the exact SEED_SPOTS name.
 * Each value: { hours, address, description, accessNotes, website, sources } — null where no official source
 * confirmed it (the seed's own OpenStreetMap values are kept then). Research done 2026-12-08.
 */
import libraries from './info-libraries.js';
import cafes from './info-cafes.js';
import places from './info-places.js';
import extra from './info-extra.js';
import downtown from './info-downtown.js';

// Spots renamed after the research (seed.js SEED_RENAMES): their researched entry moves to the new name,
// with the later lookups in info-extra.js filling in on top (null there never wipes a researched value).
const RENAMED = { 'Kresge Engineering Library': 'Engineering & Mathematical Sciences Library', 'Equator Coffee': 'Goldie’s Coffee' };
const EXTRA_KEYS = { 'Goldie\'s Coffee': 'Goldie’s Coffee' };

const merged = { ...libraries, ...cafes, ...places, ...downtown };
for (const [from, to] of Object.entries(RENAMED)) {
  if (merged[from]) merged[to] = merged[from];
  delete merged[from];
}
for (const [key, value] of Object.entries(extra)) {
  const name = EXTRA_KEYS[key] || key;
  const kept = Object.fromEntries(Object.entries(value).filter(([, v]) => v != null));
  merged[name] = { ...(merged[name] || {}), ...kept };
}
delete merged['Impact Hub Berkeley']; // closed (seed.js SEED_REMOVED)

export const FEATURED_INFO = merged;
export const FEATURED_CHECKED = new Date('2026-12-08T12:00:00Z');
