import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * A popover drawn in a portal on document.body (so a parent's overflow:hidden never clips it), placed
 * under `anchor` (or beside it for a narrow side strip), flipped and shifted to stay on screen.
 * `sheet` shows it as a bottom sheet with a backdrop instead (phones). Closes on Escape and outside press.
 */
export default function PopoverPortal({ anchor, onClose, width = 340, align = 'start', sheet = false, label, className = '', children, role = 'dialog' }) {
  const ref = useRef(null);
  const [pos, setPos] = useState(null);

  useLayoutEffect(() => {
    if (sheet || !anchor) return undefined;
    const place = () => {
      const a = anchor.getBoundingClientRect();
      const vw = document.documentElement.clientWidth;
      const vh = window.innerHeight;
      const w = Math.min(width, vw - 16);
      const side = !!anchor.closest('.map-strip'); // the collapsed strip: open to the right of the button
      let left = side ? a.right + 8 : align === 'end' ? a.right - w : a.left;
      left = Math.min(Math.max(8, left), vw - w - 8);
      const below = vh - (side ? a.top : a.bottom) - 16;
      const above = (side ? a.bottom : a.top) - 16;
      const flip = !side && below < 260 && above > below;
      const top = side ? a.top : flip ? undefined : a.bottom + 8;
      const bottom = flip ? vh - a.top + 8 : undefined;
      setPos({ left, width: w, top, bottom, maxHeight: Math.max(160, flip ? above - 8 : below - (side ? 0 : 8)) });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [anchor, width, align, sheet]);

  useEffect(() => {
    const el = ref.current;
    el?.querySelector(FOCUSABLE)?.focus({ preventScroll: true });
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(true); }
      if (e.key === 'Tab' && el) {
        const items = [...el.querySelectorAll(FOCUSABLE)];
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    const onDown = (e) => {
      if (el?.contains(e.target) || anchor?.contains(e.target)) return;
      onClose(false);
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onDown, true);
    return () => { document.removeEventListener('keydown', onKey, true); document.removeEventListener('pointerdown', onDown, true); };
  }, [anchor, onClose]);

  const style = sheet ? undefined : pos ? { left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, maxHeight: pos.maxHeight } : { visibility: 'hidden' };
  return createPortal(
    <>
      {sheet && <div className="map-pop__backdrop" aria-hidden="true" onClick={() => onClose(true)} />}
      <div ref={ref} className={`map-pop ${sheet ? 'map-pop--sheet' : ''} ${className}`} style={style} role={role} aria-label={label} aria-modal={sheet || undefined}>
        {children}
      </div>
    </>,
    document.body
  );
}
