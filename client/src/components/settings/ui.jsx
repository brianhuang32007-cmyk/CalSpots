import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { useSlidingIndicator } from '../../lib/useSlidingIndicator.js';
import { useBlocker } from 'react-router-dom';
import { Check } from 'lucide-react';
import { api } from '../../lib/api.js';
import { useAuth } from '../../auth/AuthContext.jsx';
import { useToast } from '../Toast.jsx';
import { ConfirmDialog } from '../Modal.jsx';

/** Section title + one-line description. */
export function SectionHeader({ title, children }) {
  return (
    <header className="settings__section-header">
      <h2 className="display-28">{title}</h2>
      {children && <p className="body-14 secondary">{children}</p>}
    </header>
  );
}

/** A group of rows under a small subheading. */
export function SettingGroup({ title, children, description }) {
  const id = useId();
  return (
    <section className="setting-group" aria-labelledby={id}>
      <h3 className="setting-group__title" id={id}>{title}</h3>
      {description && <p className="setting-group__desc">{description}</p>}
      <div className="setting-group__rows">{children}</div>
    </section>
  );
}

/**
 * One setting: label and optional description on the left, control on the right.
 * Pass `htmlFor` when the control is a single input so clicking the label focuses it.
 */
export function SettingRow({ label, description, htmlFor, labelId, children, stack = false }) {
  return (
    <div className={`setting-row ${stack ? 'setting-row--stack' : ''}`}>
      <div className="setting-row__text">
        {htmlFor ? (
          <label className="setting-row__label" htmlFor={htmlFor} id={labelId}>{label}</label>
        ) : (
          <span className="setting-row__label" id={labelId}>{label}</span>
        )}
        {description && <span className="setting-row__desc">{description}</span>}
      </div>
      <div className="setting-row__control">{children}</div>
    </div>
  );
}

/** On/off switch. */
export function Toggle({ checked, onChange, disabled, labelledBy, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={!!checked}
      aria-labelledby={labelledBy}
      aria-label={labelledBy ? undefined : label}
      className="toggle"
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span className="toggle__thumb" aria-hidden="true" />
    </button>
  );
}

/** Segmented control for 2–4 choices. */
export function Segmented({ name, value, options, onChange, labelledBy }) {
  const ref = useRef(null);
  useSlidingIndicator(ref, 'input:checked + label', [value]);
  return (
    <div className="segmented slide-ind slide-ind--pill" role="radiogroup" aria-labelledby={labelledBy} ref={ref}>
      {options.map((o) => (
        <span key={o.value}>
          <input type="radio" id={`${name}-${o.value}`} name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} />
          <label htmlFor={`${name}-${o.value}`}>{o.label}</label>
        </span>
      ))}
    </div>
  );
}

/** Multi-select chips (pressed = selected). */
export function ChipSelect({ options, value = [], onChange, labelledBy, max }) {
  const toggle = (v) => {
    if (value.includes(v)) onChange(value.filter((x) => x !== v));
    else if (!max || value.length < max) onChange([...value, v]);
  };
  return (
    <div className="pill-group" role="group" aria-labelledby={labelledBy}>
      {options.map((o) => (
        <button key={o.value} type="button" className="pill" aria-pressed={value.includes(o.value)} onClick={() => toggle(o.value)}>
          <Check className="pill__check" aria-hidden="true" />
          {o.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Saves one settings section as soon as something changes: updates the screen right away, PATCHes the
 * server, shows a small toast, and puts things back if the save fails.
 */
export function useSettingsSave(section) {
  const { user, updateUser } = useAuth();
  const toast = useToast();
  const timers = useRef({});
  const latest = useRef(0);
  const values = user.settings[section];

  const save = useCallback(
    (patch, { message = 'Saved', debounce = 0 } = {}) => {
      const before = user.settings;
      updateUser((u) => ({ ...u, settings: { ...u.settings, [section]: deepMerge(u.settings[section], patch) } }));
      const run = async () => {
        const seq = ++latest.current;
        try {
          const d = await api(`/me/settings/${section}`, { method: 'PATCH', body: patch });
          // Only the newest reply updates the screen, so an older reply can't undo a later change.
          if (seq === latest.current) updateUser((u) => ({ ...u, settings: d.settings }));
          if (message) toast(message);
        } catch (err) {
          updateUser((u) => ({ ...u, settings: before }));
          toast(err.message || 'That didn’t save. Try again.');
        }
      };
      const key = Object.keys(patch).join(',');
      clearTimeout(timers.current[key]);
      if (debounce) timers.current[key] = setTimeout(run, debounce);
      else run();
    },
    [section, updateUser, toast, user.settings]
  );
  return [values, save];
}

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
function deepMerge(a, b) {
  if (!isObj(a) || !isObj(b)) return b;
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = isObj(v) && isObj(a[k]) ? deepMerge(a[k], v) : v;
  return out;
}

// ---------------------------------------------------------------- Unsaved changes
const DirtyContext = createContext(() => {});

/**
 * Wraps the settings pages. Forms report unsaved edits with useUnsavedChanges(); leaving the page
 * (in-app link, back button, closing the tab) then asks first.
 */
export function UnsavedChangesProvider({ children }) {
  const [dirty, setDirty] = useState(() => new Set());
  const register = useCallback((id, isDirty) => {
    setDirty((d) => {
      if (isDirty === d.has(id)) return d;
      const next = new Set(d);
      if (isDirty) next.add(id); else next.delete(id);
      return next;
    });
  }, []);
  const hasDirty = dirty.size > 0;
  const blocker = useBlocker(({ currentLocation, nextLocation }) => hasDirty && currentLocation.pathname !== nextLocation.pathname);

  useEffect(() => {
    if (!hasDirty) return undefined;
    const onUnload = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [hasDirty]);

  return (
    <DirtyContext.Provider value={register}>
      {children}
      {blocker.state === 'blocked' && (
        <ConfirmDialog
          title="Leave without saving?"
          confirmLabel="Leave"
          cancelLabel="Keep editing"
          danger
          onConfirm={() => { setDirty(new Set()); blocker.proceed(); }}
          onCancel={() => blocker.reset()}
        >
          <p>You have changes that haven’t been saved. If you leave now, they’ll be lost.</p>
        </ConfirmDialog>
      )}
    </DirtyContext.Provider>
  );
}

export function useUnsavedChanges(isDirty) {
  const register = useContext(DirtyContext);
  const id = useId();
  useEffect(() => {
    register(id, isDirty);
    return () => register(id, false);
  }, [id, isDirty, register]);
}
