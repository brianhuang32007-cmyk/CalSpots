import { useId, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { ACCESS_NOTES_MAX, DAYS, DAY_NAMES, HOUR_MODES, HOUR_MODE_LABELS, MAX_RANGES, formatDay } from '../../lib/spots.js';
import { isOn } from '../../lib/features.js';

const DEFAULT_RANGE = { open: '08:00', close: '22:00' };
const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri'];
const toMin = (t) => { const [h, m] = String(t || '').split(':').map(Number); return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null; };
const fromMin = (n) => { const m = ((n % 1440) + 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
const copyDay = (day) => ({ mode: day.mode, ranges: (day.ranges || []).map((r) => ({ ...r })) });

/** A second range that starts an hour after the first one closes ("8am–noon, then 1pm–5pm"). */
function secondRange(first) {
  const close = toMin(first?.close) ?? 12 * 60;
  return { open: fromMin(close + 60), close: fromMin(close + 5 * 60) };
}

/**
 * The full weekly hours editor, used by the spot form (step 4), Edit spot, and "Add hours" / "Update hours" on
 * Spot details. A row per day with Open / Open 24 hours / Closed / Not sure, up to two time ranges a day (a close
 * at or before the open time runs past midnight: 7pm–2am), three shortcuts, and access notes.
 * Controlled: hours + onChange(hours), notes + onNotesChange(text). errors: { hours, hoursDay, accessNotes }.
 */
export default function HoursEditor({ hours, onChange, notes, onNotesChange, errors = {}, showNotes = true }) {
  const uid = useId();
  const [undo, setUndo] = useState(null); // { message, before }

  const setDay = (d, next) => { setUndo(null); onChange({ ...hours, [d]: { ...hours[d], ...next } }); };
  const setMode = (d, mode) => setDay(d, { mode, ranges: mode === 'hours' ? (hours[d].ranges?.length ? hours[d].ranges : [{ ...DEFAULT_RANGE }]) : [] });
  const setTime = (d, i, key, value) => setDay(d, { ranges: hours[d].ranges.map((r, j) => (j === i ? { ...r, [key]: value } : r)) });
  const addRange = (d) => setDay(d, { ranges: [...hours[d].ranges, secondRange(hours[d].ranges[hours[d].ranges.length - 1])] });
  const removeRange = (d, i) => {
    const ranges = hours[d].ranges.filter((_, j) => j !== i);
    setDay(d, ranges.length ? { ranges } : { mode: 'unknown', ranges: [] });
  };

  const apply = (message, fn) => {
    const before = hours;
    const next = { ...hours };
    fn(next);
    onChange(next);
    setUndo({ message, before });
  };
  const monKnown = hours.mon.mode !== 'unknown';
  const satKnown = hours.sat.mode !== 'unknown';
  const shortcuts = [
    {
      label: 'Same every day',
      disabled: !monKnown,
      run: () => apply(`Every day now has Monday’s hours (${formatDay(hours.mon)}).`, (h) => { DAYS.forEach((d) => { h[d] = copyDay(hours.mon); }); }),
    },
    {
      label: 'Weekdays / weekends',
      disabled: !monKnown || !satKnown,
      run: () => apply('Tuesday to Friday copy Monday, and Sunday copies Saturday.', (h) => {
        WEEKDAYS.forEach((d) => { h[d] = copyDay(hours.mon); });
        h.sun = copyDay(hours.sat);
      }),
    },
    {
      label: 'Copy Monday to all weekdays',
      disabled: !monKnown,
      run: () => apply('Tuesday to Friday now have Monday’s hours.', (h) => { WEEKDAYS.forEach((d) => { h[d] = copyDay(hours.mon); }); }),
    },
  ];

  return (
    <div className="hrs">
      {isOn('hoursShortcuts') && <div className="hrs__shortcuts">
        <p className="label-13 secondary" id={`${uid}-sc`}>Shortcuts</p>
        <div className="hrs__shortcut-row" role="group" aria-labelledby={`${uid}-sc`}>
          {shortcuts.map((s) => (
            <button key={s.label} type="button" className="btn btn--secondary btn--sm" onClick={s.run} disabled={s.disabled}>{s.label}</button>
          ))}
        </div>
        {!monKnown && <p className="field__hint">Fill in Monday first{!satKnown ? ' (and Saturday for weekends)' : ''} to copy it to other days.</p>}
        {undo && (
          <p className="hrs__undo" role="status">
            <span>{undo.message}</span>
            <button type="button" className="link-button" onClick={() => { onChange(undo.before); setUndo(null); }}>Undo</button>
          </p>
        )}
      </div>}

      <ul className="hrs__days">
        {DAYS.map((d) => {
          const day = hours[d];
          const invalid = errors.hoursDay === d;
          const groupId = `${uid}-${d}`;
          return (
            <li key={d} className={`hrs__day ${invalid ? 'is-invalid' : ''}`} data-day={d}>
              <div className="hrs__day-head">
                <span className="hrs__name" id={`${groupId}-name`}>{DAY_NAMES[d]}</span>
                <div className="hrs__modes" role="radiogroup" aria-labelledby={`${groupId}-name`}>
                  {HOUR_MODES.map((m) => (
                    <label key={m} className="pill-choice">
                      <input type="radio" name={`${groupId}-mode`} value={m} checked={day.mode === m} onChange={() => setMode(d, m)} />
                      <span className="pill">{HOUR_MODE_LABELS[m]}</span>
                    </label>
                  ))}
                </div>
              </div>
              {day.mode === 'hours' && (
                <div className="hrs__ranges">
                  {day.ranges.map((r, i) => {
                    const overnight = toMin(r.close) != null && toMin(r.open) != null && toMin(r.close) <= toMin(r.open) && r.close !== r.open;
                    return (
                      <div key={i} className="hrs__range">
                        <label className="hrs__time">
                          <span className="label-12 secondary">Opens</span>
                          <input type="time" className="input" step={300} value={r.open} aria-label={`${DAY_NAMES[d]} opens${day.ranges.length > 1 ? ` (range ${i + 1})` : ''}`} aria-invalid={invalid || undefined} onChange={(e) => setTime(d, i, 'open', e.target.value)} />
                        </label>
                        <span className="hrs__to" aria-hidden="true">to</span>
                        <label className="hrs__time">
                          <span className="label-12 secondary">Closes</span>
                          <input type="time" className="input" step={300} value={r.close} aria-label={`${DAY_NAMES[d]} closes${day.ranges.length > 1 ? ` (range ${i + 1})` : ''}`} aria-invalid={invalid || undefined} onChange={(e) => setTime(d, i, 'close', e.target.value)} />
                        </label>
                        <button type="button" className="icon-btn hrs__remove" onClick={() => removeRange(d, i)} aria-label={`Remove ${DAY_NAMES[d]} time range ${i + 1}`}>
                          <X aria-hidden="true" />
                        </button>
                        {overnight && <p className="hrs__overnight label-12">Closes after midnight, on {DAY_NAMES[DAYS[(DAYS.indexOf(d) + 1) % 7]]}</p>}
                      </div>
                    );
                  })}
                  {day.ranges.length < MAX_RANGES && (
                    <button type="button" className="btn btn--ghost btn--sm hrs__add" onClick={() => addRange(d)}>
                      <Plus aria-hidden="true" />
                      Add a second time range
                    </button>
                  )}
                </div>
              )}
              {invalid && errors.hours && <p className="field__hint field__hint--error" role="alert">{errors.hours}</p>}
            </li>
          );
        })}
      </ul>
      {errors.hours && !errors.hoursDay && <p className="field__hint field__hint--error" role="alert">{errors.hours}</p>}

      {showNotes && (
        <div className="field">
          <label className="field__label" htmlFor={`${uid}-notes`}>Access notes <span className="secondary">(optional)</span></label>
          <textarea
            id={`${uid}-notes`}
            className="textarea"
            rows={2}
            maxLength={ACCESS_NOTES_MAX}
            value={notes}
            aria-invalid={errors.accessNotes ? 'true' : undefined}
            aria-describedby={`${uid}-notes-hint`}
            onChange={(e) => onNotesChange(e.target.value)}
            placeholder="Extended hours during finals. Card access after 10pm."
          />
          <p id={`${uid}-notes-hint`} className={`field__hint ${errors.accessNotes ? 'field__hint--error' : ''}`}>
            {errors.accessNotes || <>Anything about getting in. <span className="tabular">{notes.length}/{ACCESS_NOTES_MAX}</span></>}
          </p>
        </div>
      )}
      <p className="label-12 secondary">“Last checked” is set to today when these hours are saved.</p>
    </div>
  );
}
