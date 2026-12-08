import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { isOn } from '../../lib/features.js';

export const OFFICIAL_EXPLANATION = 'Featured spot: added and checked by the CalSpots team.';

/**
 * Small "Featured" pill. Renders nothing for community spots.
 * Hover or focus shows a tooltip; a tap or Enter toggles the same text as a popover (touch has no hover).
 * Pass showTip={false} where the badge sits inside another button or link (a plain label, no popover).
 */
export default function SpotBadge({ isOfficial, size = 'sm', showTip = true, className = '' }) {
  if (!isOfficial || !isOn('spotLabels')) return null;
  const cls = `spot-badge spot-badge--${size} ${className}`.trim();
  if (!showTip) return <span className={cls}>Featured</span>;
  return <TipBadge cls={cls} />;
}

function TipBadge({ cls }) {
  const btn = useRef(null);
  const pop = useRef(null);
  const id = useId();
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [pos, setPos] = useState(null);
  const open = hover || focus || pinned;

  const place = useCallback(() => {
    const b = btn.current?.getBoundingClientRect();
    const p = pop.current?.getBoundingClientRect();
    if (!b || !p) return;
    const margin = 8;
    const below = b.bottom + 6 + p.height <= window.innerHeight - margin;
    const top = below ? b.bottom + 6 : Math.max(margin, b.top - 6 - p.height);
    const left = Math.min(Math.max(margin, b.left + b.width / 2 - p.width / 2), window.innerWidth - p.width - margin);
    setPos({ top, left });
  }, []);

  useLayoutEffect(() => { if (open) place(); else setPos(null); }, [open, place]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') { setPinned(false); setHover(false); } };
    const onDown = (e) => {
      if (btn.current?.contains(e.target) || pop.current?.contains(e.target)) return;
      setPinned(false); setHover(false);
    };
    const close = () => { setPinned(false); setHover(false); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [open]);

  return (
    <>
      <button
        ref={btn}
        type="button"
        className={`${cls} spot-badge--tip`}
        aria-describedby={open ? id : undefined}
        aria-expanded={pinned}
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setPinned((v) => !v); }}
        onMouseEnter={(e) => { if (e.nativeEvent.pointerType !== 'touch') setHover(true); }}
        onMouseLeave={() => setHover(false)}
        onFocus={(e) => setFocus(e.target.matches(':focus-visible'))}
        onBlur={() => setFocus(false)}
      >
        Featured
      </button>
      {open && createPortal(
        <div
          ref={pop}
          id={id}
          role="tooltip"
          className="spot-badge__pop"
          style={pos ? { top: pos.top, left: pos.left } : { top: 0, left: 0, visibility: 'hidden' }}
        >
          {OFFICIAL_EXPLANATION}
        </div>,
        document.body,
      )}
    </>
  );
}

/**
 * A spot name with its Featured pill. The name truncates and the pill never wraps or shrinks.
 * Pass the name as `name`, or as children when it is a link. wrap: let the name wrap over lines (headings),
 * the pill then follows the last word.
 */
export function SpotName({ name, children, isOfficial, size = 'sm', showTip = true, wrap = false, className = '', textClassName = '' }) {
  return (
    <span className={`spot-name${wrap ? ' spot-name--wrap' : ''} ${className}`.trim()}>
      <span className={`spot-name__text${wrap ? '' : ' truncate'} ${textClassName}`.trim()}>{children ?? name}</span>
      <SpotBadge isOfficial={isOfficial} size={size} showTip={showTip} />
    </span>
  );
}
