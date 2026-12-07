import { useLayoutEffect } from 'react';

// Where each indicator last sat, so one that remounts with a new page (the main sidebar does)
// still slides from the old item to the new one instead of jumping.
const lastSpot = new Map();

/**
 * One highlight that slides to the selected item, instead of each item lighting up on its own.
 * The container gets class "slide-ind" (see app.css) and these CSS variables; `selector` finds the
 * selected item inside it. No selected item hides the highlight.
 */
export function useSlidingIndicator(ref, selector, deps, memoryKey) {
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return undefined;

    const place = (animate) => {
      const el = box.querySelector(selector);
      const spot = el && el.offsetWidth ? { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight } : null;
      box.classList.toggle('ind-instant', !animate);
      if (!spot) { box.style.setProperty('--ind-o', '0'); return; }
      box.style.setProperty('--ind-x', `${spot.x}px`);
      box.style.setProperty('--ind-y', `${spot.y}px`);
      box.style.setProperty('--ind-w', `${spot.w}px`);
      box.style.setProperty('--ind-h', `${spot.h}px`);
      box.style.setProperty('--ind-o', '1');
      if (memoryKey) lastSpot.set(memoryKey, spot);
    };

    // A fresh mount starts where this indicator was last seen (if anywhere), then slides.
    const prev = memoryKey && lastSpot.get(memoryKey);
    if (!box.dataset.indReady && prev) {
      box.classList.add('ind-instant');
      box.style.setProperty('--ind-x', `${prev.x}px`);
      box.style.setProperty('--ind-y', `${prev.y}px`);
      box.style.setProperty('--ind-w', `${prev.w}px`);
      box.style.setProperty('--ind-h', `${prev.h}px`);
      box.style.setProperty('--ind-o', '1');
      void box.offsetWidth; // commit the start position before sliding
      place(true);
    } else {
      place(!!box.dataset.indReady);
    }
    box.dataset.indReady = '1';

    // Window or text-size changes move items: follow them without animating. A ResizeObserver
    // reports once as soon as it starts watching; skip that, or it would cancel the slide above.
    let size = `${box.offsetWidth}x${box.offsetHeight}`;
    const ro = new ResizeObserver(() => {
      const now = `${box.offsetWidth}x${box.offsetHeight}`;
      if (now === size) return;
      size = now;
      place(false);
    });
    ro.observe(box);
    return () => ro.disconnect();
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
}
