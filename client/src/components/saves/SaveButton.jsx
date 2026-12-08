import { useEffect, useRef } from 'react';
import { Bookmark, ChevronDown } from 'lucide-react';
import { isOn } from '../../lib/features.js';
import { ensureStatus, openSaveSheet, toggleSave, useSaved } from '../../lib/saves.js';

const LONG_PRESS_MS = 500;

/**
 * The one Save control (docs/saved-plan.md 3.1). State comes from lib/saves.js, so every button for the
 * same spot, post or comment changes together. Spots also get the "Save to" sheet: the small arrow
 * (variant "label", size "md"), a long press on touch screens, or the toast after saving.
 *
 *   <SaveButton type="spot|post|comment" id name initialSaved? size="sm|md" variant="icon|label|menuItem"
 *               placement? onChange? />
 *
 * Extras for placements that already have their own button look: `className` is added to the button and
 * `bare` drops the default pill styling (keeps the filled-bookmark state). `more` forces the arrow on or off.
 * `cta` makes the unsaved button the coral primary (Spot details).
 */
export default function SaveButton({
  type, id, name = '', initialSaved, size = 'md', variant = 'icon', placement, onChange, className = '', bare = false, more, cta = false,
}) {
  const { saved, busy } = useSaved(type, id, initialSaved);
  const timer = useRef(null);
  const longPressed = useRef(false);
  useEffect(() => () => clearTimeout(timer.current), []);

  if (!isOn('saved')) return null; // Saved is inactive (lib/features.js)

  const showMore = type === 'spot' && (more ?? (variant === 'label' && size === 'md'));
  const label = name
    ? (saved ? `Remove ${name} from saved` : `Save ${name}`)
    : (saved ? 'Remove from saved' : `Save this ${type}`);

  const click = async () => {
    if (longPressed.current) { longPressed.current = false; return; }
    const now = await toggleSave(type, id, { name });
    if (now !== saved) onChange?.(now);
  };

  // Long press (touch only) opens the sheet for spots.
  const press = type === 'spot' && variant !== 'menuItem' ? {
    onPointerDown: (e) => {
      if (e.pointerType === 'mouse') return;
      longPressed.current = false;
      clearTimeout(timer.current);
      timer.current = setTimeout(() => { longPressed.current = true; openSaveSheet(type, id, name); }, LONG_PRESS_MS);
    },
    onPointerUp: () => clearTimeout(timer.current),
    onPointerLeave: () => clearTimeout(timer.current),
    onPointerCancel: () => clearTimeout(timer.current),
    onContextMenu: (e) => { if (longPressed.current) e.preventDefault(); },
  } : {};

  const cls = [bare ? 'sv-mark' : `sv sv--${size} sv--${variant}`, saved ? 'is-saved' : '', cta ? 'sv--cta' : '', className].filter(Boolean).join(' ');
  const text = saved ? 'Saved' : 'Save';
  const button = (
    <button
      type="button"
      className={cls}
      role={variant === 'menuItem' ? 'menuitem' : undefined}
      aria-pressed={variant === 'menuItem' ? undefined : saved}
      aria-label={label}
      aria-busy={busy || undefined}
      data-placement={placement}
      onClick={click}
      {...press}
    >
      <Bookmark aria-hidden="true" />
      {variant === 'label' && <span className="sv__text">{text}</span>}
      {variant === 'menuItem' && <span className="sv__text">{saved ? 'Remove from saved' : 'Save'}</span>}
    </button>
  );
  if (!showMore) return button;
  return (
    <span className={`sv-group ${saved ? 'is-saved' : ''}`}>
      {button}
      <button
        type="button"
        className={`sv sv--${size} sv--more ${cta ? 'sv--cta' : ''}`}
        aria-label={name ? `Add ${name} to a collection or add a note` : 'Add to a collection or add a note'}
        aria-haspopup="dialog"
        onClick={() => openSaveSheet(type, id, name)}
      >
        <ChevronDown aria-hidden="true" />
      </button>
    </span>
  );
}

/**
 * For menus built from `items: [{ label, onSelect }]` (friends/Menu.jsx), where a button can't be dropped in:
 * `const saveItem = useSaveMenuItem('comment', c.id, 'comment', c.isSaved)`, put `saveItem` in the list, and call
 * `saveItem.warm()` from the trigger's onClick (the menu then asks the server once whether it is saved).
 */
export function useSaveMenuItem(type, id, name, initialSaved) {
  const { saved } = useSaved(type, id, initialSaved, { lazy: true });
  return {
    warm: () => ensureStatus(type, id), // call when the menu opens, so the label is right
    label: saved ? 'Remove from saved' : `Save ${type}`,
    onSelect: () => toggleSave(type, id, { name }),
  };
}
