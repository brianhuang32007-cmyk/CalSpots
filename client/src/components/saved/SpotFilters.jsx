import { Check } from 'lucide-react';
import { CATEGORIES, FEATURES, pickFeatures } from '../../lib/spots.js';

const DISTANCES = [
  { value: '', label: 'Any distance' },
  { value: '0.25', label: 'Within 0.25 mi' },
  { value: '0.5', label: 'Within 0.5 mi' },
  { value: '1', label: 'Within 1 mi' },
  { value: '2', label: 'Within 2 mi' },
];

function Group({ label, children }) {
  return (
    <fieldset className="sav-fgroup">
      <legend className="sav-fgroup__label">{label}</legend>
      <div className="pill-group">{children}</div>
    </fieldset>
  );
}

const Pill = ({ on, onClick, children }) => (
  <button type="button" className="pill" aria-pressed={on} onClick={onClick}><Check className="pill__check" aria-hidden="true" />{children}</button>
);

/** The spot filters: category, features, hours, distance, collection. Edits `value`; the page owns the state. */
export default function SpotFilters({ id, value, onChange, collections, onClear, active }) {
  const set = (patch) => onChange({ ...value, ...patch });
  const toggle = (list, key) => (list.includes(key) ? list.filter((k) => k !== key) : [...list, key]);
  return (
    <div className="sav-filters" id={id}>
      <Group label="Category">
        {CATEGORIES.map((c) => <Pill key={c.key} on={value.categories.includes(c.key)} onClick={() => set({ categories: toggle(value.categories, c.key) })}>{c.label}</Pill>)}
      </Group>
      <Group label="Features">
        {FEATURES.map((f) => <Pill key={f.key} on={value.features.includes(f.key)} onClick={() => set({ features: pickFeatures(value.features, toggle(value.features, f.key)) })}>{f.label}</Pill>)}
      </Group>
      <div className="sav-frow">
        <Group label="Hours">
          <Pill on={value.open === 'now'} onClick={() => set({ open: value.open === 'now' ? '' : 'now' })}>Open now</Pill>
          <Pill on={value.open === 'late'} onClick={() => set({ open: value.open === 'late' ? '' : 'late' })}>Open late</Pill>
        </Group>
        <label className="field sav-fselect">
          <span className="field__label">Distance</span>
          <select className="select" value={value.maxMi} onChange={(e) => set({ maxMi: e.target.value })}>
            {DISTANCES.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
          </select>
        </label>
        {collections.length > 0 && (
          <label className="field sav-fselect">
            <span className="field__label">Collection</span>
            <select className="select" value={value.collection} onChange={(e) => set({ collection: e.target.value })}>
              <option value="">All saved</option>
              {collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        )}
      </div>
      {active > 0 && <button type="button" className="link-button sav-clear" onClick={onClear}>Clear all filters</button>}
    </div>
  );
}
