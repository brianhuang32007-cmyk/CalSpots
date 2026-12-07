import { forwardRef, useId, useState } from 'react';
import { Check, Eye, EyeOff, X } from 'lucide-react';

/** Label + control + hint/error, wired up with ids for screen readers. */
export function Field({ label, hint, error, labelAside, children, id: givenId }) {
  const autoId = useId();
  const id = givenId || autoId;
  const hintId = `${id}-hint`;
  const describedBy = error || hint ? hintId : undefined;
  return (
    <div className="field">
      <div className="field__label-row">
        <label className="field__label" htmlFor={id}>{label}</label>
        {labelAside}
      </div>
      {children({ id, 'aria-describedby': describedBy, 'aria-invalid': error ? 'true' : undefined })}
      {(error || hint) && (
        <p id={hintId} className={`field__hint ${error ? 'field__hint--error' : ''}`}>
          {error || hint}
        </p>
      )}
    </div>
  );
}

export const TextInput = forwardRef(function TextInput(props, ref) {
  return <input ref={ref} className="input" {...props} />;
});

export const PasswordInput = forwardRef(function PasswordInput(props, ref) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="password">
      <input ref={ref} className="input" type={visible ? 'text' : 'password'} {...props} />
      <button
        type="button"
        className="password__toggle"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? 'Hide password' : 'Show password'}
        aria-pressed={visible}
      >
        {visible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
      </button>
    </div>
  );
});

export function PasswordChecklist({ checks }) {
  return (
    <ul className="checklist" aria-label="Password requirements">
      {checks.map((c) => (
        <li key={c.id} className={c.ok ? 'is-ok' : ''}>
          {c.ok ? <Check aria-hidden="true" /> : <X aria-hidden="true" />}
          <span>{c.label}</span>
          <span className="visually-hidden">{c.ok ? '(done)' : '(not yet)'}</span>
        </li>
      ))}
    </ul>
  );
}
