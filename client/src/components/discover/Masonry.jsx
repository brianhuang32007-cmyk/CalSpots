import { useLayoutEffect, useRef, useState } from 'react';

/** Columns for a given grid width: 3 on desktop, 2 on tablets and phones, never more than 3. */
// Desktop means a desktop-sized window (1024px and up), not just a wide grid: a 768px tablet has a
// wider grid than a 1024px laptop with the sidebar open, and should still get 2.
export const columnsFor = (width) => (width >= 600 && window.innerWidth >= 1024 ? 3 : 2);
export const gapFor = (width) => (width >= 560 ? 20 : 12);

/**
 * Pinterest-style grid. Cards keep their own heights (photos reserve space with aspect-ratio), and
 * each card goes into whichever column is shortest at that point, so the feed reads roughly left to
 * right. Cards stay in feed order in the DOM (absolutely placed), so Tab and screen readers follow
 * the feed, not one column at a time.
 *
 * A card keeps its column once placed (until the grid width changes), so loading the next page or
 * collapsing a hidden card never reshuffles the cards above.
 *
 * items: [{ key, node }]
 */
export default function Masonry({ items, label }) {
  const boxRef = useRef(null);
  const nodes = useRef(new Map());
  const placed = useRef({ sig: '', cols: new Map() });
  const [width, setWidth] = useState(0);
  const [layout, setLayout] = useState({ pos: new Map(), height: 0 });
  const [, setTick] = useState(0);
  const itemObserver = useRef(null);

  useLayoutEffect(() => {
    const box = boxRef.current;
    setWidth(Math.floor(box.clientWidth));
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)));
    ro.observe(box);
    // Any card changing height (text size, a collapsed card, fonts arriving) re-stacks its column.
    itemObserver.current = new ResizeObserver(() => setTick((t) => t + 1));
    nodes.current.forEach((el) => itemObserver.current.observe(el));
    return () => { ro.disconnect(); itemObserver.current.disconnect(); };
  }, []);

  const cols = columnsFor(width);
  const gap = gapFor(width);
  const colW = width ? Math.floor((width - gap * (cols - 1)) / cols) : 0;

  // Measure, then place, before the browser paints.
  useLayoutEffect(() => {
    if (!colW) return;
    const sig = `${cols}:${colW}`;
    if (placed.current.sig !== sig) placed.current = { sig, cols: new Map() };
    const assigned = placed.current.cols;
    const bottoms = Array(cols).fill(0);
    const pos = new Map();
    for (const it of items) {
      const el = nodes.current.get(it.key);
      if (!el) break; // keep feed order: place nothing after a card that isn't measured yet
      let c = assigned.get(it.key);
      if (c == null) {
        c = bottoms.indexOf(Math.min(...bottoms));
        assigned.set(it.key, c);
      }
      pos.set(it.key, { x: c * (colW + gap), y: bottoms[c] });
      bottoms[c] += el.offsetHeight + gap;
    }
    const height = Math.max(0, Math.max(...bottoms) - gap);
    setLayout((prev) => (samePlaces(prev, pos, height) ? prev : { pos, height }));
  });

  // One stable ref callback per card, so React doesn't detach and re-attach them on every render.
  const refs = useRef(new Map());
  const register = (key) => {
    let fn = refs.current.get(key);
    if (!fn) {
      fn = (el) => {
        if (!el) return undefined;
        nodes.current.set(key, el);
        itemObserver.current?.observe(el);
        return () => {
          nodes.current.delete(key);
          refs.current.delete(key);
          itemObserver.current?.unobserve(el);
        };
      };
      refs.current.set(key, fn);
    }
    return fn;
  };

  return (
    <div ref={boxRef} className="masonry" role="feed" aria-label={label} style={{ height: layout.height }}>
      {colW > 0 && items.map((it, i) => {
        const p = layout.pos.get(it.key);
        return (
          <div
            key={it.key}
            ref={register(it.key)}
            className="masonry__item"
            role="article"
            aria-posinset={i + 1}
            aria-setsize={-1}
            style={{ width: colW, transform: p ? `translate(${p.x}px, ${p.y}px)` : undefined, visibility: p ? undefined : 'hidden' }}
          >
            {it.node}
          </div>
        );
      })}
    </div>
  );
}

function samePlaces(prev, pos, height) {
  if (prev.height !== height || prev.pos.size !== pos.size) return false;
  for (const [k, v] of pos) {
    const o = prev.pos.get(k);
    if (!o || o.x !== v.x || o.y !== v.y) return false;
  }
  return true;
}

/** Masonry-shaped loading placeholders: uneven heights in the same columns as the real grid. */
const SKELETON_RATIOS = [1.25, 0.8, 1.05, 0.7, 1.3, 0.95, 1.1, 0.75, 1.2];
export function MasonrySkeleton({ count = 9, label = 'Loading spots' }) {
  const boxRef = useRef(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const box = boxRef.current;
    setWidth(Math.floor(box.clientWidth));
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)));
    ro.observe(box);
    return () => ro.disconnect();
  }, []);
  const cols = columnsFor(width);
  const columns = Array.from({ length: cols }, () => []);
  for (let i = 0; i < count; i++) columns[i % cols].push(i);
  return (
    <div ref={boxRef} className="masonry-skeleton" style={{ gap: gapFor(width) }} aria-busy="true" aria-label={label} role="status">
      {width > 0 && columns.map((col, c) => (
        <div className="masonry-skeleton__col" key={c} style={{ gap: gapFor(width) }}>
          {col.map((i) => (
            <div className="masonry-skeleton__card" key={i}>
              <span className="skeleton masonry-skeleton__photo" style={{ aspectRatio: `1 / ${SKELETON_RATIOS[i % SKELETON_RATIOS.length]}` }} />
              <span className="skeleton skeleton--title" />
              <span className="skeleton skeleton--short" />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
