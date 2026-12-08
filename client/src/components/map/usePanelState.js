import { useCallback, useEffect, useMemo, useState } from 'react';
import { isOn } from '../../lib/features.js';

/** Panel sizes (docs/map-plan.md 3.1). The map page uses the mobile bottom sheet at 768 px and below. */
export const PANEL = { MIN: 300, DEFAULT: 380, COLLAPSED: 56, STEP: 16, STEP_BIG: 48, CLOSE_AT: 240, SIDEBAR: 232, MOBILE_MAX: 768 };

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

/** Widest the list may be: half the window (at most 720), and the map keeps at least 240 px beside the sidebar. */
export function panelMax(vw = typeof window === 'undefined' ? 1280 : window.innerWidth) {
  const roomForMap = vw - (vw > PANEL.MOBILE_MAX ? PANEL.SIDEBAR : 0) - 240;
  return Math.max(PANEL.MIN, Math.floor(Math.min(vw * 0.5, 720, roomForMap)));
}

const keyFor = (userId) => `calspots.map.panel.${userId || 'anon'}`;

function load(userId) {
  try {
    const v = JSON.parse(localStorage.getItem(keyFor(userId)) || 'null');
    const mode = isOn('panelHide') && ['open', 'collapsed', 'closed'].includes(v?.mode) ? v.mode : 'open'; // a stored collapsed/closed state is ignored while hiding is off
    const width = Number.isFinite(v?.width) ? Math.max(PANEL.MIN, Math.round(v.width)) : PANEL.DEFAULT;
    return { mode, width };
  } catch {
    return { mode: 'open', width: PANEL.DEFAULT };
  }
}

/** True at 768 px and below (phones): no side panel, no drag handle. */
export function useIsMobile() {
  const q = `(max-width: ${PANEL.MOBILE_MAX}px)`;
  const [m, setM] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const on = () => setM(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [q]);
  return m;
}

/**
 * Left list panel state: mode (open | collapsed | closed) and width, remembered per user in localStorage.
 * `width` is the last open width, so "Show list" restores it; `effWidth` is it clamped to the current window.
 * Pressing collapse() when already collapsed closes the panel.
 */
export function usePanelState(userId) {
  const [state, setState] = useState(() => load(userId));
  const [max, setMax] = useState(() => panelMax());

  useEffect(() => {
    const on = () => setMax(panelMax());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);

  useEffect(() => {
    try { localStorage.setItem(keyFor(userId), JSON.stringify(state)); } catch { /* private mode */ }
  }, [state, userId]);

  const setWidth = useCallback((w) => setState((s) => ({ ...s, width: Math.max(PANEL.MIN, Math.round(w)) })), []);
  const open = useCallback(() => setState((s) => ({ ...s, mode: 'open' })), []);
  const canHide = isOn('panelHide');
  const close = useCallback(() => { if (canHide) setState((s) => ({ ...s, mode: 'closed' })); }, [canHide]);
  const collapse = useCallback(() => { if (canHide) setState((s) => ({ ...s, mode: s.mode === 'collapsed' ? 'closed' : 'collapsed' })); }, [canHide]);
  const toggle = useCallback(() => { if (canHide) setState((s) => ({ ...s, mode: s.mode === 'open' ? 'closed' : 'open' })); }, [canHide]);
  const reset = useCallback(() => setState((s) => ({ ...s, width: PANEL.DEFAULT })), []);

  const mode = canHide ? state.mode : 'open';
  const effWidth = clamp(state.width, PANEL.MIN, max);
  return useMemo(
    () => ({ mode, width: state.width, effWidth, max, setWidth, open, close, collapse, toggle, reset }),
    [mode, state.width, effWidth, max, setWidth, open, close, collapse, toggle, reset]
  );
}
