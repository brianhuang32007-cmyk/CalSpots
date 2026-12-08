import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { PANEL } from './usePanelState.js';
import { isOn } from '../../lib/features.js';

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

/**
 * The Map page's left column: open (resizable), collapsed (56 px strip) or closed (0 px).
 * It writes --panel-w (the column's width) and --panel-open-w (the open width) on its parent (.explore);
 * the map next to it is flex:1, so it grows and shrinks with the panel. `panel` comes from usePanelState.
 * children = the open content; strip = the collapsed strip content.
 */
export default function ResizablePanel({ panel, children, strip }) {
  const root = useRef(null);
  const handle = useRef(null);
  const drag = useRef(null);
  const frame = useRef(0);
  const { mode, effWidth, max } = panel;
  const canHide = isOn('panelHide');

  const write = useCallback((w, openW) => {
    const p = root.current?.parentElement;
    if (!p) return;
    p.style.setProperty('--panel-w', `${Math.max(0, Math.round(w))}px`);
    if (openW != null) p.style.setProperty('--panel-open-w', `${Math.round(openW)}px`);
  }, []);

  // The committed widths (state), before paint so there is no jump on load.
  useLayoutEffect(() => {
    write(mode === 'open' ? effWidth : mode === 'collapsed' ? PANEL.COLLAPSED : 0, effWidth);
  }, [mode, effWidth, write]);

  const finish = (commit) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    cancelAnimationFrame(frame.current);
    root.current?.parentElement?.classList.remove('is-dragging');
    document.body.classList.remove('is-resizing-panel');
    if (commit && !d.moved) return;
    if (!commit) { write(d.startW, d.startW); handle.current?.setAttribute('aria-valuenow', String(d.startW)); return; }
    if (canHide && d.raw < PANEL.CLOSE_AT) panel.close();
    else { write(d.live, d.live); panel.setWidth(d.live); }
  };

  const onPointerDown = (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, startW: effWidth, raw: effWidth, live: effWidth };
    root.current?.parentElement?.classList.add('is-dragging');
    document.body.classList.add('is-resizing-panel');
    handle.current?.focus({ preventScroll: true });
  };
  const onPointerMove = (e) => {
    const d = drag.current;
    if (!d) return;
    d.moved = true;
    d.raw = d.startW + (e.clientX - d.x);
    d.live = canHide && d.raw < PANEL.CLOSE_AT ? Math.max(0, d.raw) : clamp(d.raw, PANEL.MIN, max);
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      write(d.live, canHide && d.raw < PANEL.CLOSE_AT ? undefined : d.live);
      if (!canHide || d.raw >= PANEL.CLOSE_AT) handle.current?.setAttribute('aria-valuenow', String(Math.round(d.live)));
    });
  };
  const onPointerUp = () => finish(true);
  const onPointerCancel = () => finish(false);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && drag.current) { e.preventDefault(); finish(false); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const onKeyDown = (e) => {
    const step = e.shiftKey ? PANEL.STEP_BIG : PANEL.STEP;
    let next = null;
    if (e.key === 'ArrowLeft') next = effWidth - step;
    else if (e.key === 'ArrowRight') next = effWidth + step;
    else if (e.key === 'Home') next = PANEL.MIN;
    else if (e.key === 'End') next = max;
    if (next == null) return;
    e.preventDefault();
    panel.setWidth(clamp(next, PANEL.MIN, max));
  };

  return (
    <div className="map-panel" data-mode={mode} ref={root}>
      <div className="map-panel__clip">
        <div className="map-panel__body" inert={mode !== 'open' || undefined} aria-hidden={mode !== 'open' || undefined}>{children}</div>
        <div className="map-panel__strip" inert={mode !== 'collapsed' || undefined} aria-hidden={mode !== 'collapsed' || undefined}>{strip}</div>
      </div>
      {mode === 'open' && (
        <div
          ref={handle}
          className="map-handle"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize list"
          aria-valuemin={PANEL.MIN}
          aria-valuemax={max}
          aria-valuenow={effWidth}
          tabIndex={0}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          onDoubleClick={() => panel.reset()}
          onKeyDown={onKeyDown}
        >
          <span className="map-handle__grip" aria-hidden="true" />
        </div>
      )}
    </div>
  );
}
