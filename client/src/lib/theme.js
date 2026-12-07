import { useEffect, useState } from 'react';

/**
 * Page theme: 'light' or 'berkeley' (Berkeley Blue frame, gold actions, light gray page). Light is
 * the default. Old saved values still work: 'dark' reads as 'berkeley', and 'system' (the removed
 * "Match system" choice) reads as 'light'.
 */
const KEY = 'cs-theme';
const EVENT = 'cs-theme-change';

const normalize = (t) => (t === 'berkeley' || t === 'dark' ? 'berkeley' : 'light');

export function getThemePref() {
  try {
    const raw = localStorage.getItem(KEY);
    const t = normalize(raw);
    if (raw && raw !== t) localStorage.setItem(KEY, t);
    return t;
  } catch {
    return 'light';
  }
}

export function setThemePref(input) {
  const pref = normalize(input);
  try {
    localStorage.setItem(KEY, pref);
  } catch {
    /* private mode: theme just won't persist */
  }
  const root = document.documentElement;
  root.style.backgroundColor = ''; // the pre-paint color from index.html; the CSS takes over now
  root.dataset.theme = pref;
  root.style.colorScheme = 'light'; // both themes have a light page
  // The browser toolbar matches Berkeley's navy top bar.
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => { m.content = pref === 'berkeley' ? '#002676' : '#ffffff'; });
  window.dispatchEvent(new Event(EVENT));
}

/** The theme on screen ('light' | 'berkeley'), updated live. */
export function useResolvedTheme() {
  const [theme, setTheme] = useState(getThemePref);
  useEffect(() => {
    const update = () => setTheme(getThemePref());
    window.addEventListener(EVENT, update);
    return () => window.removeEventListener(EVENT, update);
  }, []);
  return theme;
}
