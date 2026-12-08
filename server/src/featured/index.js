/*
 * Researched details for the featured (built-in) spots, keyed by the exact SEED_SPOTS name.
 * Each value: { hours, address, description, accessNotes, website, sources } — null where no official source
 * confirmed it (the seed's own OpenStreetMap values are kept then). Research done 2026-12-08.
 */
import libraries from './info-libraries.js';
import cafes from './info-cafes.js';
import places from './info-places.js';

export const FEATURED_INFO = { ...libraries, ...cafes, ...places };
export const FEATURED_CHECKED = new Date('2026-12-08T12:00:00Z');
