import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import SpotPhoto, { creditName } from '../discover/SpotPhoto.jsx';
import '../../styles/photo-carousel.css';
import { isOn } from '../../lib/features.js';

const SWIPE_MIN = 40; // px of finger travel that counts as a swipe

/** "Photo: Jane Doe · CC BY-SA" for the caption line; empty when there is nothing to credit. */
function creditLine(p) {
  return [p.credit ? `Photo: ${creditName(p.credit)}` : null, p.license || null].filter(Boolean).join(' · ');
}

/**
 * A fixed-size photo frame. The frame's shape comes from CSS (3:2 on desktop, 4:3 on phones, 2:1 for the map
 * card), never from the photo, so switching photos never moves anything on the page. Photos are cropped with
 * object-fit: cover. With 2+ photos: arrows fade in near the left/right side (always shown on keyboard focus and
 * on touch screens), a slide animation, finger swipe, ArrowLeft / ArrowRight when focused, and a "2 / 5" counter.
 * Stops at the ends (the arrow at an end is hidden). `caption` adds a credit line of fixed height under the frame.
 * `children` sit over the frame (e.g. an Edit button).
 */
export default function PhotoCarousel({ photos = [], category, variant = 'detail', caption = false, label = 'Photos', children }) {
  const count = photos.length;
  const [index, setIndex] = useState(0);
  const [drag, setDrag] = useState(0); // px the finger has dragged the track
  const [dragging, setDragging] = useState(false);
  const view = useRef(null);
  const prevBtn = useRef(null);
  const nextBtn = useRef(null);
  const start = useRef(null);

  const key = photos.map((p) => p.url).join('|');
  useEffect(() => { setIndex(0); setDrag(0); }, [key]);

  const at = Math.min(index, Math.max(count - 1, 0));
  const multi = count > 1;
  const go = (to) => {
    const a = document.activeElement;
    heldFocus.current = a === nextBtn.current ? 'next' : a === prevBtn.current ? 'prev' : null;
    setIndex(Math.min(Math.max(to, 0), count - 1));
  };
  const canPrev = at > 0;
  const canNext = at < count - 1;

  // An arrow that hides at the end must not take keyboard focus with it: focus moves to the other arrow.
  const heldFocus = useRef(null);
  useLayoutEffect(() => {
    const from = heldFocus.current;
    heldFocus.current = null;
    if (from === 'next' && !canNext) prevBtn.current?.focus();
    if (from === 'prev' && !canPrev) nextBtn.current?.focus();
  }, [canPrev, canNext]);
  const onKeyDown = (e) => {
    if (!multi) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); go(at - 1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); go(at + 1); }
  };

  const onPointerDown = (e) => {
    if (!multi || e.pointerType === 'mouse' || e.target.closest('button, a')) return;
    start.current = { id: e.pointerId, x: e.clientX, y: e.clientY, locked: false };
  };
  const onPointerMove = (e) => {
    const s = start.current;
    if (!s || s.id !== e.pointerId) return;
    const dx = e.clientX - s.x;
    if (!s.locked) {
      if (Math.abs(dx) < 8) return;
      if (Math.abs(e.clientY - s.y) > Math.abs(dx)) { start.current = null; return; } // a vertical scroll
      s.locked = true;
      setDragging(true);
      try { view.current?.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
    }
    // Resist at the ends so the first and last photo don't slide into empty space.
    const blocked = (dx > 0 && !canPrev) || (dx < 0 && !canNext);
    setDrag(blocked ? dx / 4 : dx);
  };
  const onPointerEnd = (e) => {
    const s = start.current;
    if (!s || s.id !== e.pointerId) return;
    start.current = null;
    if (s.locked) {
      const dx = e.clientX - s.x;
      const width = view.current?.clientWidth || 1;
      const min = Math.min(SWIPE_MIN, width / 4);
      if (e.type === 'pointerup' && Math.abs(dx) >= min) go(at + (dx < 0 ? 1 : -1));
    }
    setDragging(false);
    setDrag(0);
  };

  const cur = photos[at];
  const line = cur ? creditLine(cur) : '';

  return (
    <div className={`pcar pcar--${variant}`}>
      <div
        ref={view}
        className={`pcar__frame${dragging ? ' is-dragging' : ''}`}
        role="group"
        aria-roledescription={multi ? 'carousel' : undefined}
        aria-label={multi ? label : undefined}
        tabIndex={multi ? 0 : undefined}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
      >
        <div className="pcar__track" style={{ transform: `translate3d(calc(${-at * 100}% + ${drag}px), 0, 0)` }}>
          {(count ? photos : [null]).map((p, i) => (
            <div
              key={p?.url || 'none'}
              className="pcar__slide"
              role={multi ? 'group' : undefined}
              aria-roledescription={multi ? 'slide' : undefined}
              aria-label={multi ? `${i + 1} of ${count}` : undefined}
              aria-hidden={multi && i !== at ? true : undefined}
            >
              <SpotPhoto photo={p} category={category} className="pcar__photo" ratio={1} credit={false} eager={Math.abs(i - at) <= 1} />
            </div>
          ))}
        </div>
        {multi && (
          <>
            <div className="pcar__zone pcar__zone--prev">
              <button ref={prevBtn} type="button" className="pcar__arrow" aria-label="Previous photo" data-off={!canPrev || undefined} tabIndex={canPrev ? 0 : -1} onClick={() => go(at - 1)}>
                <ChevronLeft aria-hidden="true" />
              </button>
            </div>
            <div className="pcar__zone pcar__zone--next">
              <button ref={nextBtn} type="button" className="pcar__arrow" aria-label="Next photo" data-off={!canNext || undefined} tabIndex={canNext ? 0 : -1} onClick={() => go(at + 1)}>
                <ChevronRight aria-hidden="true" />
              </button>
            </div>
            <p className="pcar__count label-12" aria-live="polite" aria-atomic="true">
              <span className="visually-hidden">Photo </span>{at + 1} / {count}
            </p>
          </>
        )}
        {children}
      </div>
      {caption && isOn('photoCredits') && (
        <figcaption className="pcar__caption">
          <span className="pcar__caption-text" title={[cur?.isPlaceholder ? 'Photo of a similar place, not this exact spot.' : '', line].filter(Boolean).join(' ')}>
            {cur?.isPlaceholder && <span className="pcar__similar">Photo of a similar place, not this exact spot.</span>}
            {line}
          </span>
          {cur?.sourceUrl && <a className="pcar__source" href={cur.sourceUrl} target="_blank" rel="noreferrer noopener">Source</a>}
        </figcaption>
      )}
    </div>
  );
}
