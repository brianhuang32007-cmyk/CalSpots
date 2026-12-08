import { useEffect, useRef } from 'react';

/** End of a list: loads the next page when scrolled near, and keeps a plain button for keyboards and failures. */
export default function MoreSentinel({ next, more, onMore }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !next || more !== 'idle' || !('IntersectionObserver' in window)) return undefined;
    const io = new IntersectionObserver((e) => { if (e[0].isIntersecting) onMore(); }, { rootMargin: '600px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [next, more, onMore]);
  if (!next) return null;
  return (
    <div className="sav-more" ref={ref}>
      {more === 'error' && <p className="body-14 secondary">The next page didn’t load.</p>}
      <button type="button" className="btn btn--secondary" onClick={onMore} disabled={more === 'loading'} aria-busy={more === 'loading'}>
        {more === 'loading' ? 'Loading' : more === 'error' ? 'Try again' : 'Show more'}
      </button>
    </div>
  );
}
