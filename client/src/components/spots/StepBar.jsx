import { useEffect } from 'react';

/**
 * The form's progress bar. One segment per step; finished steps (and, in edit mode, every step) are buttons that
 * jump back there. Labels show under the segments on wider screens; on phones the current step's name is the
 * heading below the bar.
 */
export default function StepBar({ steps, current, furthest, onJump, allOpen = false }) {
  return (
    <nav className="sf-bar" aria-label="Steps">
      <ol className="sf-bar__list" style={{ '--n': steps.length }}>
        {steps.map((s, i) => {
          const done = i < current || (allOpen && i !== current);
          const reachable = allOpen || i <= furthest;
          const state = i === current ? 'is-current' : i < current || i <= furthest ? 'is-done' : '';
          const label = `${i + 1}. ${s.label}${s.optional ? ' (optional)' : ''}`;
          return (
            <li key={s.key} className={`sf-bar__item ${state}`}>
              {reachable && i !== current ? (
                <button type="button" className="sf-bar__btn" onClick={() => onJump(i)} aria-label={`${label}${done ? ', go back to this step' : ''}`}>
                  <span className="sf-bar__seg" aria-hidden="true" />
                  <span className="sf-bar__label" aria-hidden="true">{s.label}</span>
                </button>
              ) : (
                <span className="sf-bar__btn" aria-current={i === current ? 'step' : undefined} aria-disabled={i !== current || undefined}>
                  <span className="sf-bar__seg" aria-hidden="true" />
                  <span className="sf-bar__label" aria-hidden={i !== current || undefined}>{s.label}</span>
                  {i !== current && <span className="visually-hidden">{label}, not reached yet</span>}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/**
 * Phones: keeps the form's action bar (Back / Next) above the on-screen keyboard and the field being typed into
 * visible above that bar. Uses the visual viewport, which shrinks when the keyboard opens (iOS and Android).
 * Sets --sf-kb (px of keyboard over the layout viewport) on the element.
 */
export function useKeyboardSafe(ref, barRef) {
  useEffect(() => {
    const vv = window.visualViewport;
    const el = ref.current;
    if (!vv || !el) return undefined;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const covered = Math.max(0, window.innerHeight - (vv.height + vv.offsetTop));
        el.style.setProperty('--sf-kb', `${covered > 80 ? Math.round(covered) : 0}px`);
        el.dataset.kb = covered > 80 ? 'open' : '';
      });
    };
    const reveal = (e) => {
      const t = e.target;
      if (!(t instanceof HTMLElement) || !t.matches('input, textarea, select, [contenteditable="true"]')) return;
      // After the keyboard has slid up: if the field sits under the action bar or the keyboard, bring it up.
      setTimeout(() => {
        const r = t.getBoundingClientRect();
        const bar = barRef.current?.getBoundingClientRect();
        const visibleBottom = Math.min(vv.height + vv.offsetTop, bar && bar.height ? bar.top : Infinity) - 12;
        if (r.bottom > visibleBottom || r.top < 64) t.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }, 320);
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    el.addEventListener('focusin', reveal);
    return () => {
      cancelAnimationFrame(frame);
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
      el.removeEventListener('focusin', reveal);
    };
  }, [ref, barRef]);
}
