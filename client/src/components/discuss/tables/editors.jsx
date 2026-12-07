import { useId, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ImagePlus, Plus, Trash2, X } from 'lucide-react';
import ImageCropper, { ACCEPT, loadImageFile } from '../../ImageCropper.jsx';
import { useToast } from '../../Toast.jsx';
import { uploadImage } from '../../posts/postsApi.js';
import { BANNER_COLORS, COLOR_NAMES, DEFAULT_LABELS, ICON_COLORS, LIMITS } from './tablesApi.js';
import { TableIcon } from './ui.jsx';

/**
 * Icon and banner: upload and crop a picture, or pick a preset color. Pictures upload as soon as they're cropped
 * (POST /api/uploads?kind=table_icon|table_banner) and come back as { imageId, url }.
 * value: { icon: { color, url, imageId }, banner: { color, url, imageId } }. onChange(kind, next) per picture;
 */
export function PicturesField({ table, value, onChange }) {
  return (
    <div className="tb-pics">
      <div className="tb-pics__preview" aria-hidden="true">
        <div className={`tb-pics__banner banner--${value.banner.color || 'blue'}`}>{value.banner.url && <img src={value.banner.url} alt="" />}</div>
        <TableIcon table={{ ...table, icon: { ...value.icon, initials: '' } }} size={64} className="tb-pics__icon" />
      </div>
      <PictureControl kind="icon" label="Icon" value={value.icon} colors={ICON_COLORS} onChange={(v) => onChange('icon', v)} />
      <PictureControl kind="banner" label="Banner" value={value.banner} colors={BANNER_COLORS} onChange={(v) => onChange('banner', v)} />
    </div>
  );
}

function PictureControl({ kind, label, value, colors, onChange }) {
  const toast = useToast();
  const input = useRef(null);
  const [crop, setCrop] = useState(null);
  const [busy, setBusy] = useState(false);
  const id = useId();
  const pick = async (file) => {
    if (!file) return;
    try { setCrop(await loadImageFile(file)); } catch (err) { toast(err.message); }
  };
  const upload = async (blob) => {
    setBusy(true);
    try {
      const d = await uploadImage(blob, kind === 'icon' ? 'table_icon' : 'table_banner');
      await onChange({ ...value, imageId: d.id, url: d.url });
      setCrop(null);
    } catch (err) {
      toast(err.message || 'That picture didn’t upload. Try again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="tb-pics__control">
      <div className="tb-pics__row">
        <span className="field__label" id={`${id}-l`}>{label}</span>
        <span className="tb-pics__buttons">
          <button type="button" className="btn btn--secondary btn--sm" onClick={() => input.current?.click()} disabled={busy}>
            <ImagePlus aria-hidden="true" />{value.url ? `Change ${label.toLowerCase()}` : `Upload ${label.toLowerCase()}`}
          </button>
          {value.url && <button type="button" className="btn btn--ghost btn--sm" disabled={busy} onClick={() => onChange({ ...value, imageId: null, url: null })}>Use a color</button>}
        </span>
        <input ref={input} type="file" accept={ACCEPT} hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
      </div>
      {!value.url && (
        <div className="swatches" role="radiogroup" aria-labelledby={`${id}-l`}>
          {colors.map((c) => (
            <label key={c} className={`swatch ${kind === 'icon' ? `av--${c}` : `banner--${c}`}`} title={COLOR_NAMES[c]}>
              <input type="radio" name={`${id}-color`} value={c} checked={value.color === c} onChange={() => onChange({ ...value, color: c })} />
              <span className="visually-hidden">{COLOR_NAMES[c]}</span>
            </label>
          ))}
        </div>
      )}
      <p className="field__hint">{kind === 'icon' ? 'Square, shown small next to t/handle. JPG, PNG or WebP.' : 'Wide, 3:1, across the top of the Table.'}</p>
      {crop && <ImageCropper source={crop} shape={kind === 'icon' ? 'circle' : 'banner'} busy={busy} onCancel={() => setCrop(null)} onDone={upload} />}
    </div>
  );
}

/** Up to 10 rules, each a title and an optional description, in order. */
export function RulesEditor({ rules, onChange, errors }) {
  const id = useId();
  const set = (i, patch) => onChange(rules.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const move = (i, d) => {
    const next = [...rules];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    onChange(next);
  };
  return (
    <div className="tb-edit-list">
      {!rules.length && <p className="body-14 secondary">No rules yet. Most Tables do fine with two or three.</p>}
      {rules.length > 0 && (
        <ol className="tb-edit-list__items">
          {rules.map((r, i) => (
            <li key={i} className="tb-edit-item">
              <span className="tb-edit-item__n tabular" aria-hidden="true">{i + 1}</span>
              <div className="tb-edit-item__fields">
                <label className="visually-hidden" htmlFor={`${id}-t${i}`}>Rule {i + 1} title</label>
                <input id={`${id}-t${i}`} className="input" value={r.title} maxLength={LIMITS.ruleTitle} placeholder="For example, No answer keys before the due date" onChange={(e) => set(i, { title: e.target.value })} aria-invalid={!!errors?.[i] && !r.title.trim()} />
                <label className="visually-hidden" htmlFor={`${id}-d${i}`}>Rule {i + 1} description</label>
                <textarea id={`${id}-d${i}`} className="textarea" rows={2} value={r.description} maxLength={LIMITS.ruleDescription} placeholder="What it means, in a sentence or two (optional)" onChange={(e) => set(i, { description: e.target.value })} />
                {errors?.[i] && <p className="field__hint field__hint--error">{errors[i]}</p>}
              </div>
              <div className="tb-edit-item__tools">
                <button type="button" className="icon-btn" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move rule ${i + 1} up`}><ArrowUp aria-hidden="true" /></button>
                <button type="button" className="icon-btn" onClick={() => move(i, 1)} disabled={i === rules.length - 1} aria-label={`Move rule ${i + 1} down`}><ArrowDown aria-hidden="true" /></button>
                <button type="button" className="icon-btn" onClick={() => onChange(rules.filter((_, j) => j !== i))} aria-label={`Remove rule ${i + 1}`}><Trash2 aria-hidden="true" /></button>
              </div>
            </li>
          ))}
        </ol>
      )}
      <div className="tb-edit-list__foot">
        <button type="button" className="btn btn--secondary btn--sm" disabled={rules.length >= LIMITS.rules} onClick={() => onChange([...rules, { title: '', description: '' }])}>
          <Plus aria-hidden="true" />Add a rule
        </button>
        <span className="label-12 secondary tabular">{rules.length} / {LIMITS.rules}</span>
      </div>
    </div>
  );
}

/** Post labels (at least one, up to 20). Starts with the standard topics; keys are made by the server from names. */
export function LabelsEditor({ labels, onChange }) {
  const [draft, setDraft] = useState('');
  const id = useId();
  const isDefault = labels.length === DEFAULT_LABELS.length && labels.every((l, i) => l.name === DEFAULT_LABELS[i].name);
  const add = (e) => {
    e?.preventDefault();
    const name = draft.trim().slice(0, LIMITS.labelName);
    if (!name || labels.some((l) => l.name.toLowerCase() === name.toLowerCase()) || labels.length >= LIMITS.labels) return;
    onChange([...labels, { name }]);
    setDraft('');
  };
  return (
    <div className="tb-edit-list">
      <ul className="tb-label-chips" aria-label="Labels">
        {labels.map((l, i) => (
          <li key={`${l.key || ''}-${l.name}`} className="pill tb-label-chip">
            <span className="truncate">{l.name}</span>
            <button type="button" className="pill__remove" disabled={labels.length <= 1} aria-label={`Remove label ${l.name}`} onClick={() => onChange(labels.filter((_, j) => j !== i))}>
              <X aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      <div className="inline-form tb-label-add">
        <label className="visually-hidden" htmlFor={`${id}-new`}>New label</label>
        <input id={`${id}-new`} className="input" value={draft} maxLength={LIMITS.labelName} placeholder="Add a label, like Homework" onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add(e); }} disabled={labels.length >= LIMITS.labels} />
        <button type="button" className="btn btn--secondary" onClick={add} disabled={!draft.trim() || labels.length >= LIMITS.labels}>Add</button>
      </div>
      <div className="tb-edit-list__foot">
        {!isDefault ? <button type="button" className="link-button label-13" onClick={() => onChange(DEFAULT_LABELS.map((l) => ({ ...l })))}>Reset to the standard topics</button> : <span className="label-12 secondary">These are the standard topics every Table starts with.</span>}
        <span className="label-12 secondary tabular">{labels.length} / {LIMITS.labels}</span>
      </div>
    </div>
  );
}

/** Rules with a title only once trimmed; drops blank rows. Returns { rules, errors } (errors by index). */
export function cleanRules(rules) {
  const out = [];
  const errors = {};
  rules.forEach((r, i) => {
    const title = r.title.trim();
    const description = r.description.trim();
    if (!title && !description) return;
    if (!title) errors[i] = 'Give this rule a title, or remove it.';
    out.push({ title, description });
  });
  return { rules: out, errors };
}
