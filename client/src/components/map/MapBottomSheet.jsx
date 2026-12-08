import { useEffect, useRef, useState } from 'react';

export const SNAPS = ['peek', 'half', 'full'];
const PEEK_PX = 96;
const NAMES = { peek: 'minimized', half: 'half height', full: 'full height' };

/**
 * Phone list: a sheet over the bottom of the map with three snap heights, peek (96 px, shows the title),
 * half (50% of the map) and full. Drag the top handle (pointer events with velocity), or use the keyboard on the
 * handle: Up and Down change the height, Enter or Space steps through. Swiping down to peek gives a full map.
 * The body is inert at peek and scrolls only at half and full.
 *
 *   <MapBottomSheet snap onSnap title onHeight>{content}</MapBottomSheet>
 *
 * `onHeight(px)` reports the settled height so the map can keep its pins, controls and attribution clear of it.
 */
export default function MapBottomSheet({ snap, onSnap, title, onHeight, children }) {
  const ref = useRef(null);
  const [avail, setAvail] = useState(0); // height of the map area the sheet lives in
  const drag = useRef(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const parent = ref.current?.parentElement;
    if (!parent) return undefined;
    const set = () => setAvail(parent.clientHeight);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(parent);
    return () => ro.disconnect();
  }, []);

  const heights = { peek: PEEK_PX, half: Math.round(avail * 0.5), full: avail };
  const px = heights[snap] || PEEK_PX;
  useEffect(() => { if (avail) onHeight?.(px); }, [px, avail]); // eslint-disable-line react-hooks/exhaustive-deps

  const setLive = (h) => {
    const el = ref.current;
    if (!el) return;
    el.style.height = `${h}px`;
    el.parentElement?.style.setProperty('--sheet-h', `${h}px`);
  };

  const onDown = (e) => {
    if (e.button > 0) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    drag.current = { y: e.clientY, h: px, last: e.clientY, t: performance.now(), v: 0, moved: false };
  };
  const onMove = (e) => {
    const d = drag.current;
    if (!d) return;
    if (!d.moved && Math.abs(e.clientY - d.y) < 6) return;
    if (!d.moved) { d.moved = true; setDragging(true); }
    const now = performance.now();
    d.v = (e.clientY - d.last) / Math.max(1, now - d.t); // px per ms, down is positive
    d.last = e.clientY;
    d.t = now;
    const h = Math.min(heights.full, Math.max(PEEK_PX, d.h + (d.y - e.clientY)));
    requestAnimationFrame(() => setLive(h));
    d.cur = h;
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    setDragging(false);
    if (!d.moved) { onSnap(snap === 'peek' ? 'half' : snap === 'half' ? 'full' : 'half'); return; }
    const projected = (d.cur ?? d.h) - d.v * 160;
    let best = 'peek';
    SNAPS.forEach((n) => { if (Math.abs(heights[n] - projected) < Math.abs(heights[best] - projected)) best = n; });
    const el = ref.current;
    if (el) { el.style.height = ''; }
    el?.parentElement?.style.setProperty('--sheet-h', `${heights[best]}px`);
    onSnap(best);
  };
  const onKey = (e) => {
    const i = SNAPS.indexOf(snap);
    if (e.key === 'ArrowUp') { e.preventDefault(); onSnap(SNAPS[Math.min(2, i + 1)]); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); onSnap(SNAPS[Math.max(0, i - 1)]); }
    else if (e.key === 'Home') { e.preventDefault(); onSnap('peek'); }
    else if (e.key === 'End') { e.preventDefault(); onSnap('full'); }
  };

  return (
    <div ref={ref} className={`map-sheet${dragging ? ' is-dragging' : ''}`} data-snap={snap} style={avail ? { height: px } : undefined}>
      <button
        type="button"
        className="map-sheet__handle"
        aria-label={`Spot list, ${NAMES[snap]}. Drag, or press Up or Down to resize.`}
        aria-expanded={snap !== 'peek'}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onKeyDown={onKey}
        onClick={(e) => { if (e.detail === 0) onSnap(snap === 'peek' ? 'half' : snap === 'half' ? 'full' : 'half'); }}
      >
        <span className="map-sheet__grip" aria-hidden="true" />
        <span className="map-sheet__title" aria-live="polite">{title}</span>
      </button>
      <div className="map-sheet__body" inert={snap === 'peek' || undefined}>{children}</div>
    </div>
  );
}
