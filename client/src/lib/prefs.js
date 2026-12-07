import { setThemePref } from './theme.js';

const KEY = 'cs-display';

/**
 * Applies a student's appearance and accessibility settings to the whole page through attributes on
 * <html> (styles in app.css read them). Also cached in localStorage so the next load doesn't flash.
 */
export function applyPreferences(settings) {
  const a = settings?.appearance || {};
  const x = settings?.accessibility || {};
  const root = document.documentElement;
  if (a.theme) setThemePref(a.theme);
  const set = (name, on, value = '') => (on ? root.setAttribute(name, value) : root.removeAttribute(name));
  set('data-text-size', a.textSize && a.textSize !== 'default', a.textSize);
  set('data-compact', !!a.compact);
  set('data-reduce-motion', !!x.reduceMotion);
  set('data-high-contrast', !!x.highContrast);
  set('data-underline-links', !!x.underlineLinks);
  try {
    localStorage.setItem(KEY, JSON.stringify({ textSize: a.textSize, compact: a.compact, reduceMotion: x.reduceMotion, highContrast: x.highContrast, underlineLinks: x.underlineLinks }));
  } catch { /* private mode */ }
}

/** Signed out: drop account-level display settings (theme stays, it's a device choice too). */
export function clearPreferences() {
  ['data-text-size', 'data-compact', 'data-reduce-motion', 'data-high-contrast', 'data-underline-links'].forEach((a) => document.documentElement.removeAttribute(a));
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}

export const prefersReducedMotion = () =>
  document.documentElement.hasAttribute('data-reduce-motion') || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
