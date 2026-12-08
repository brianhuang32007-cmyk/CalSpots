import L from 'leaflet';
import { categoryIconSvg } from '../../lib/categoryIcons.jsx';
import { isOn } from '../../lib/features.js';

const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const CALENDAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/></svg>';
const escapeHtml = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** The classes a pin has: also used to tell when a marker's icon must be rebuilt. */
export const pinKey = (spot, { selected = false, closed = false, official = false } = {}) => `${spot.category}|${selected ? 's' : ''}${closed ? 'c' : ''}${official ? 'o' : ''}`;

/**
 * A spot's pin: its category icon in a navy circle. Featured spots carry a small gold check mark on the corner,
 * closed spots fade, the selected pin is larger and highlighted.
 */
export function pinIcon(spot, { selected = false, closed = false, official = false } = {}) {
  const cls = `pin pin--icon${selected ? ' is-selected' : ''}${closed && !selected ? ' is-closed' : ''}${official ? ' is-official' : ''}`;
  return L.divIcon({
    className: 'pin-icon',
    html: `<span class="${cls}">${categoryIconSvg(spot.category)}${official && isOn('pinFeaturedMark') ? `<span class="pin__mark">${CHECK}</span>` : ''}</span>`,
    iconSize: null,
  });
}

/** Upcoming group study session: a calendar icon; the time label shows at zoom 17+, on hover or focus, or when tapped. */
export const sessionIcon = (label) => L.divIcon({
  className: 'pin-icon',
  html: `<span class="pin--session">${CALENDAR}<span class="pin--session__label">${escapeHtml(label)}</span></span>`,
  iconSize: null,
});

/** The temporary pin for a tapped or right-clicked point. */
export const dropIcon = L.divIcon({
  className: 'pin-icon',
  html: '<span class="pin-drop"><span class="pin-drop__dot"></span></span>',
  iconSize: null,
});

export const clusterIcon = (count) => L.divIcon({
  className: 'pin-icon',
  html: `<span class="cluster cluster--${count < 10 ? 's' : count < 50 ? 'm' : 'l'}">${count}</span>`,
  iconSize: null,
});
