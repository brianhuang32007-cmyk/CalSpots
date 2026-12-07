import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const GAP = 6;
const EDGE = 8;

/**
 * A small panel anchored to an element. Rendered into <body> so no overflow: hidden parent clips it;
 * it opens below (or above when there's no room) and shifts sideways to stay on screen. Escape or a
 * click outside closes it and focus returns to the anchor.
 *
 * anchor: a DOM element. align: 'start' | 'end'. role: 'dialog' | 'menu' | 'listbox'.
 */
export default function Popover({ anchor, onClose, children, align = 'start', label, role = 'dialog', className = '', prefer = 'below', autoFocus = true }) {
  const ref = useRef(null);
  const [pos, setPos] = useState(null);

  const place = useCallback(() => {
    const el = ref.current;
    if (!el || !anchor?.isConnected) return;
    const r = anchor.getBoundingClientRect();
    const vv = window.visualViewport;
    const vw = document.documentElement.clientWidth;
    const vh = vv ? vv.height + vv.offsetTop : window.innerHeight;
    const top0 = vv ? vv.offsetTop : 0;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    let left = align === 'end' ? r.right - w : r.left;
    left = Math.max(EDGE, Math.min(left, vw - w - EDGE));
    const below = r.bottom + GAP;
    const above = r.top - GAP - h;
    const fitsBelow = below + h <= vh - EDGE;
    const fitsAbove = above >= top0 + EDGE;
    let top;
    if (prefer === 'above') top = fitsAbove || !fitsBelow ? above : below;
    else top = fitsBelow || !fitsAbove ? below : above;
    top = Math.max(top0 + EDGE, Math.min(top, vh - h - EDGE));
    setPos({ left, top, up: top < r.top });
  }, [anchor, align, prefer]);

  useLayoutEffect(() => { place(); }, [place, children]);

  useEffect(() => {
    const onDown = (e) => {
      if (ref.current?.contains(e.target) || anchor?.contains?.(e.target)) return;
      onClose?.(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose?.(true); }
    };
    const ro = new ResizeObserver(() => place());
    if (ref.current) ro.observe(ref.current);
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    window.visualViewport?.addEventListener('resize', place);
    return () => {
      ro.disconnect();
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      window.visualViewport?.removeEventListener('resize', place);
    };
  }, [anchor, onClose, place]);

  useEffect(() => {
    if (!autoFocus) return;
    const el = ref.current;
    const first = el?.querySelector('[data-autofocus], button:not(:disabled), [href], input, [tabindex]:not([tabindex="-1"])');
    (first || el)?.focus({ preventScroll: true });
  }, [autoFocus]);

  return createPortal(
    <div
      ref={ref}
      role={role}
      aria-label={label}
      tabIndex={-1}
      onKeyDown={role === 'menu' || role === 'group' ? (e) => {
        // Arrow keys move between the buttons, like a native menu.
        if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
        const list = [...ref.current.querySelectorAll('button:not(:disabled)')];
        if (!list.length) return;
        e.preventDefault();
        const i = list.indexOf(document.activeElement);
        const next = e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1
          : e.key === 'ArrowDown' || e.key === 'ArrowRight' ? (i + 1) % list.length : (i - 1 + list.length) % list.length;
        list[next].focus();
      } : undefined}
      className={`chat-pop ${pos ? 'is-placed' : ''} ${pos?.up ? 'chat-pop--up' : ''} ${className}`}
      style={pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0 }}
    >
      {children}
    </div>,
    document.body
  );
}
