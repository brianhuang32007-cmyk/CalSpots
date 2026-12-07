import { useEffect, useState } from 'react';

/**
 * Page theme. Prefs: 'light' | 'berkeley' (Berkeley Blue frame, gold actions, light gray page) | 'system'.
 * 'berkeley' replaced the old 'dark' theme; a saved 'dark' is read as 'berkeley' and rewritten.
 * 'system' uses Berkeley when the device is set to dark, and light otherwise.
 */
const KEY = 'cs-theme';
const EVENT = 'cs-theme-change';
const DARK_QUERY = '(prefers-color-scheme: dark)';

export function getThemePref() {
  try {
    let t = localStorage.getItem(KEY);
    if (t === 'dark') {
      t = 'berkeley';
      localStorage.setItem(KEY, t);
    }
    return t === 'light' || t === 'berkeley' ? t : 'system';
  } catch {
    return 'system';
  }
}

export function setThemePref(input) {
  const pref = input === 'dark' ? 'berkeley' : input === 'light' || input === 'berkeley' ? input : 'system';
  try {
    if (pref === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, pref);
  } catch {
    /* private mode: theme just won't persist */
  }
  const root = document.documentElement;
  root.style.backgroundColor = ''; // the pre-paint color from index.html; the CSS takes over now
  if (pref === 'system') { delete root.dataset.theme; root.style.colorScheme = ''; }
  else { root.dataset.theme = pref; root.style.colorScheme = 'light'; } // Berkeley's page is light too
  // Browser toolbar color follows the chosen theme, not only the device setting.
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => {
    const dark = m.media.includes('dark');
    m.content = pref === 'system' ? (dark ? '#002676' : '#ffffff') : pref === 'berkeley' ? '#002676' : '#ffffff';
  });
  window.dispatchEvent(new Event(EVENT));
}

/** 'light' | 'berkeley': the saved choice, or the device setting when the choice is 'system'. */
const resolve = () => {
  const pref = getThemePref();
  if (pref !== 'system') return pref;
  return window.matchMedia(DARK_QUERY).matches ? 'berkeley' : 'light';
};

/** The theme actually on screen ('light' | 'berkeley'), updated live. */
export function useResolvedTheme() {
  const [theme, setTheme] = useState(resolve);
  useEffect(() => {
    const mq = window.matchMedia(DARK_QUERY);
    const update = () => setTheme(resolve());
    mq.addEventListener('change', update);
    window.addEventListener(EVENT, update);
    return () => {
      mq.removeEventListener('change', update);
      window.removeEventListener(EVENT, update);
    };
  }, []);
  return theme;
}
