import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const GAP = 4;
const EDGE = 8;

/**
 * A small action menu (role="menu") opened from a trigger button. It renders into <body>, so a parent
 * with overflow: hidden can't clip it, and it flips above the trigger or shifts sideways to stay on
 * screen. Arrow keys, Home and End move between items; Escape and Tab close it.
 *
 * trigger: (props) => <button {...props}>…</button>   items: [{ label, onSelect, danger }]
 */
export default function Menu({ trigger, items, label }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const focusFirst = useRef(true);
  const id = useId();

  const close = useCallback((refocus = true) => {
    setOpen(false);
    setPos(null);
    if (refocus) triggerRef.current?.focus();
  }, []);

  const place = useCallback(() => {
    const t = triggerRef.current;
    const m = menuRef.current;
    if (!t || !m) return;
    const r = t.getBoundingClientRect();
    const w = m.offsetWidth;
    const h = m.offsetHeight;
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    let left = r.right - w; // line up with the trigger's right edge
    left = Math.max(EDGE, Math.min(left, vw - w - EDGE));
    let top = r.bottom + GAP;
    if (top + h > vh - EDGE && r.top - GAP - h >= EDGE) top = r.top - GAP - h; // flip above
    setPos({ left, top, origin: top < r.top ? 'bottom' : 'top' });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    place();
  }, [open, place]);

  useEffect(() => {
    if (!open) return undefined;
    const items = () => [...(menuRef.current?.querySelectorAll('[role="menuitem"]') || [])];
    if (focusFirst.current) items()[0]?.focus();
    else menuRef.current?.focus();
    const onDown = (e) => {
      if (menuRef.current?.contains(e.target) || triggerRef.current?.contains(e.target)) return;
      close(false);
    };
    const onMove = () => place();
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
    };
  }, [open, close, place]);

  const onMenuKey = (e) => {
    const list = [...menuRef.current.querySelectorAll('[role="menuitem"]')];
    const i = list.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); list[(i + 1) % list.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); list[(i - 1 + list.length) % list.length]?.focus(); }
    else if (e.key === 'Home') { e.preventDefault(); list[0]?.focus(); }
    else if (e.key === 'End') { e.preventDefault(); list[list.length - 1]?.focus(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'Tab') { close(false); }
  };

  const triggerProps = {
    ref: triggerRef,
    type: 'button',
    'aria-haspopup': 'menu',
    'aria-expanded': open,
    'aria-controls': open ? id : undefined,
    onClick: (e) => {
      // A mouse click opens without moving focus onto the first item's ring; keyboard does move it.
      focusFirst.current = e.detail === 0;
      if (open) close(false); else setOpen(true);
    },
    onKeyDown: (e) => {
      if (e.key === 'ArrowDown' && !open) { e.preventDefault(); focusFirst.current = true; setOpen(true); }
    },
  };

  return (
    <>
      {trigger(triggerProps)}
      {open && createPortal(
        <div
          ref={menuRef}
          id={id}
          role="menu"
          aria-label={label}
          tabIndex={-1}
          className={`fr-menu ${pos ? 'is-placed' : ''} ${pos?.origin === 'bottom' ? 'fr-menu--up' : ''}`}
          style={pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0 }}
          onKeyDown={onMenuKey}
        >
          {items.filter(Boolean).map((it) => (
            <button
              key={it.label}
              type="button"
              role="menuitem"
              tabIndex={-1}
              className={`fr-menu__item ${it.danger ? 'fr-menu__item--danger' : ''}`}
              onClick={() => {
                // Focus goes back to the trigger first, so a dialog opened by the item returns focus there.
                close(true);
                it.onSelect();
              }}
            >
              {it.label}
            </button>
          ))}
        </div>,
        document.body
      )}
    </>
  );
}
