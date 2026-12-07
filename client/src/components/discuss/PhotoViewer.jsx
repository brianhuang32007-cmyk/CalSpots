import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';

/**
 * Full-screen photo viewer: arrow keys and swipes move between photos, Escape or the close button leaves,
 * focus stays inside and goes back to the photo that opened it. The page behind doesn't scroll.
 * photos: PhotoView[]; start: index; onClose().
 */
export default function PhotoViewer({ photos, start = 0, onClose, title = 'Photo' }) {
  const [i, setI] = useState(start);
  const [dx, setDx] = useState(0);
  const ref = useRef(null);
  const touch = useRef(null);
  const n = photos.length;
  const go = (d) => { if (n > 1) setI((x) => (x + d + n) % n); };

  useEffect(() => {
    const opener = document.activeElement;
    document.body.classList.add('modal-open');
    ref.current?.querySelector('.pv__close')?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
      else if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === 'Tab') {
        const f = [...ref.current.querySelectorAll('button')];
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); document.body.classList.remove('modal-open'); opener?.focus?.(); };
  }, [onClose, n]); // eslint-disable-line react-hooks/exhaustive-deps

  const p = photos[i];
  const onTouchStart = (e) => { if (e.touches.length === 1) touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; };
  const onTouchMove = (e) => {
    if (!touch.current) return;
    const ddx = e.touches[0].clientX - touch.current.x;
    if (Math.abs(ddx) > Math.abs(e.touches[0].clientY - touch.current.y)) setDx(ddx);
  };
  const onTouchEnd = () => {
    if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1);
    else if (dx === 0 && touch.current) { /* a tap */ }
    touch.current = null;
    setDx(0);
  };

  return createPortal(
    <div className="pv" role="dialog" aria-modal="true" aria-label={n > 1 ? `${title} ${i + 1} of ${n}` : title} ref={ref}
      onMouseDown={(e) => { if (e.target === e.currentTarget || e.target.classList.contains('pv__stage')) onClose(); }}>
      <div className="pv__bar">
        <span className="pv__count tabular" aria-live="polite">{n > 1 ? `${i + 1} of ${n}` : ''}</span>
        <button type="button" className="pv__btn pv__close" onClick={onClose} aria-label="Close photo"><X aria-hidden="true" /></button>
      </div>
      <div className="pv__stage" onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd}>
        <img key={p.url} src={p.url} alt="" width={p.width || undefined} height={p.height || undefined} className="pv__img"
          style={dx ? { transform: `translateX(${dx}px)`, transition: 'none' } : undefined} />
      </div>
      {n > 1 && (
        <>
          <button type="button" className="pv__btn pv__nav pv__nav--prev" onClick={() => go(-1)} aria-label="Previous photo"><ChevronLeft aria-hidden="true" /></button>
          <button type="button" className="pv__btn pv__nav pv__nav--next" onClick={() => go(1)} aria-label="Next photo"><ChevronRight aria-hidden="true" /></button>
          <div className="pv__dots" aria-hidden="true">{photos.map((x, k) => <span key={x.url} className={k === i ? 'is-on' : ''} />)}</div>
        </>
      )}
    </div>,
    document.body
  );
}
