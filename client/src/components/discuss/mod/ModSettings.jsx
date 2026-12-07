import { useId, useMemo, useState } from 'react';
import { useBlocker, useNavigate } from 'react-router-dom';
import Modal, { ConfirmDialog } from '../../Modal.jsx';
import { useToast } from '../../Toast.jsx';
import { useAuth } from '../../../auth/AuthContext.jsx';
import { MarkdownEditor } from '../../posts/Markdown.jsx';
import HomeSpotPicker from '../../groups/HomeSpotPicker.jsx';
import { CATEGORIES, LIMITS, TABLE_TYPES, tablesApi } from '../tables/tablesApi.js';
import { LabelsEditor, PicturesField, RulesEditor, cleanRules } from '../tables/editors.jsx';

const fromTable = (t) => ({
  displayName: t.displayName || '',
  description: t.description || '',
  about: t.about || '',
  category: t.category || 'other',
  type: t.type || 'public',
  homeSpot: t.homeSpot ? { id: t.homeSpot.id, name: t.homeSpot.name } : null,
  rules: (t.rules || []).map((r) => ({ title: r.title, description: r.description || '' })),
  labels: (t.labels || []).map((l) => ({ key: l.key, name: l.name })),
});
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Edit the Table: name, descriptions, category, type, home spot, rules and labels save together with Save changes;
 * icon and banner save as soon as they're picked. The handle can't change. Leaving with unsaved edits asks first.
 * The owner (and site admins) also get "Delete this Table" below, outside the form.
 */
export default function ModSettings({ table, onTable }) {
  const { user } = useAuth();
  const canDelete = !table.isSystem && (!!table.permissions?.isOwner || user?.role === 'admin');
  return (
    <div className="mod-settings-page">
      <SettingsForm table={table} onTable={onTable} />
      {canDelete && <DeleteTable table={table} />}
    </div>
  );
}

function SettingsForm({ table, onTable }) {
  const toast = useToast();
  const [base, setBase] = useState(() => fromTable(table));
  const [form, setForm] = useState(base);
  const [errors, setErrors] = useState({});
  const [ruleErrors, setRuleErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [pics, setPics] = useState({ icon: { color: table.icon?.color || 'blue', url: table.icon?.url || null }, banner: { color: table.banner?.color || 'blue', url: table.banner?.url || null } });
  const ids = { name: useId(), desc: useId(), about: useId(), cat: useId(), type: useId(), spot: useId() };

  const changed = useMemo(() => Object.keys(form).filter((k) => !same(form[k], base[k])), [form, base]);
  const dirty = changed.length > 0;
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname);
  const set = (k, v) => { setForm((f) => ({ ...f, [k]: v })); setErrors((e) => ({ ...e, [k]: undefined })); };

  const save = async (e) => {
    e.preventDefault();
    const er = {};
    if (!form.displayName.trim()) er.displayName = 'Give the Table a name.';
    const { rules, errors: re } = cleanRules(form.rules);
    setRuleErrors(re);
    if (Object.keys(re).length) er.rules = 'Some rules need a title.';
    setErrors(er);
    if (Object.keys(er).length) return;
    const body = {};
    for (const k of changed) {
      if (k === 'homeSpot') body.homeSpot = form.homeSpot?.id || null;
      else if (k === 'rules') body.rules = rules;
      else if (k === 'labels') body.labels = form.labels.map((l) => (l.key ? { key: l.key, name: l.name } : { name: l.name }));
      else body[k] = typeof form[k] === 'string' ? form[k].trim() : form[k];
    }
    setSaving(true);
    try {
      const d = await tablesApi.update(table.handle, body);
      const next = fromTable(d.table);
      setBase(next);
      setForm(next);
      onTable(d.table);
      toast('Changes saved');
    } catch (err) {
      setErrors(err.fields || {});
      toast(err.message);
    } finally {
      setSaving(false);
    }
  };

  const savePicture = async (kind, v) => {
    const before = pics[kind];
    setPics((p) => ({ ...p, [kind]: v }));
    try {
      let d;
      if (v.imageId) d = await tablesApi.setImage(table.handle, kind, { imageId: v.imageId });
      else if (before.url && !v.url) d = await tablesApi.clearImage(table.handle, kind);
      else d = await tablesApi.setImage(table.handle, kind, { color: v.color });
      onTable(d.table);
      toast(kind === 'icon' ? 'Icon saved' : 'Banner saved');
    } catch (err) {
      setPics((p) => ({ ...p, [kind]: before }));
      toast(err.message);
    }
  };

  return (
    <form className="mod-sec mod-settings" onSubmit={save} noValidate aria-labelledby="mod-set-title">
      <header className="mod-sec__head">
        <h2 className="display-20" id="mod-set-title">Table settings</h2>
        <p className="body-14 secondary">The handle t/{table.handle} can’t be changed.</p>
      </header>

      <div className="field">
        <span className="field__label">Icon and banner</span>
        <PicturesField table={table} value={pics} onChange={savePicture} />
      </div>

      <div className="field">
        <label className="field__label" htmlFor={ids.name}>Display name</label>
        <input id={ids.name} className="input" value={form.displayName} maxLength={LIMITS.displayName} onChange={(e) => set('displayName', e.target.value)} aria-invalid={!!errors.displayName} />
        {errors.displayName && <p className="field__hint field__hint--error">{errors.displayName}</p>}
      </div>
      <div className="field">
        <label className="field__label" htmlFor={ids.desc}>Short description</label>
        <textarea id={ids.desc} className="textarea" rows={2} value={form.description} maxLength={LIMITS.description} onChange={(e) => set('description', e.target.value)} aria-invalid={!!errors.description} />
        <p className={`field__hint tabular ${errors.description ? 'field__hint--error' : ''}`}>{errors.description || `${form.description.length} / ${LIMITS.description}`}</p>
      </div>
      <div className="field">
        <label className="field__label" htmlFor={ids.about}>About</label>
        <MarkdownEditor id={ids.about} value={form.about} onChange={(v) => set('about', v)} max={LIMITS.about} rows={6} label="About" invalid={!!errors.about} />
        {errors.about && <p className="field__hint field__hint--error">{errors.about}</p>}
      </div>
      <div className="field">
        <label className="field__label" htmlFor={ids.cat}>Category</label>
        <select id={ids.cat} className="select" value={form.category} onChange={(e) => set('category', e.target.value)}>
          {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </select>
      </div>
      <fieldset className="gr-privacy">
        <legend className="field__label">Type</legend>
        {table.isSystem && <p className="field__hint">t/{table.handle} stays public.</p>}
        {TABLE_TYPES.map((t) => (
          <label key={t.value} className="gr-radio">
            <input type="radio" name={ids.type} value={t.value} checked={form.type === t.value} disabled={table.isSystem} onChange={() => set('type', t.value)} />
            <span className="gr-radio__text"><span className="gr-radio__label">{t.label}</span><span className="gr-radio__desc">{t.blurb}</span></span>
          </label>
        ))}
        {form.type !== base.type && form.type === 'private' && <p className="field__hint">Making it private hides it from Browse, search and feeds. Members stay members.</p>}
      </fieldset>
      <div className="field">
        <span className="field__label" id={ids.spot}>Home study spot</span>
        <HomeSpotPicker value={form.homeSpot} onChange={(s) => set('homeSpot', s)} labelledBy={ids.spot} />
        {form.homeSpot && <button type="button" className="link-button label-13 mod-settings__clear" onClick={() => set('homeSpot', null)}>No home spot</button>}
      </div>
      <div className="field">
        <span className="field__label">Rules</span>
        <RulesEditor rules={form.rules} onChange={(r) => { set('rules', r); setRuleErrors({}); }} errors={ruleErrors} />
      </div>
      <div className="field">
        <span className="field__label">Post labels</span>
        <LabelsEditor labels={form.labels} onChange={(l) => set('labels', l)} />
        {errors.labels && <p className="field__hint field__hint--error">{errors.labels}</p>}
      </div>

      <div className="mod-settings__bar">
        <span className="label-13 secondary" aria-live="polite">{dirty ? `${changed.length} unsaved ${changed.length === 1 ? 'change' : 'changes'}` : 'All changes saved'}</span>
        <span className="tb-join-group">
          {dirty && <button type="button" className="btn btn--ghost" onClick={() => { setForm(base); setErrors({}); }} disabled={saving}>Discard</button>}
          <button type="submit" className="btn btn--primary" disabled={!dirty || saving} aria-busy={saving || undefined}>{saving ? 'Saving…' : 'Save changes'}</button>
        </span>
      </div>

      {blocker.state === 'blocked' && (
        <ConfirmDialog title="Leave without saving?" confirmLabel="Leave" cancelLabel="Keep editing" danger onConfirm={() => blocker.proceed()} onCancel={() => blocker.reset()}>
          <p>Your changes to t/{table.handle} haven’t been saved.</p>
        </ConfirmDialog>
      )}
    </form>
  );
}

/**
 * Danger zone: soft-deletes the Table after the handle is typed (DELETE /api/tables/:handle). Posts that are also
 * in other Tables stay there; posts only here are removed.
 */
function DeleteTable({ table }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="mod-sec mod-danger" aria-labelledby="mod-danger-title">
      <header className="mod-sec__head">
        <h2 className="display-20" id="mod-danger-title">Delete this Table</h2>
        <p className="body-14 secondary">t/{table.handle} disappears for everyone, including its {table.memberCount === 1 ? '1 member' : `${(table.memberCount || 0).toLocaleString('en-US')} members`}. Posts that are also in other Tables stay there. Posts only in t/{table.handle} are removed.</p>
      </header>
      <div>
        <button type="button" className="btn btn--danger-outline" onClick={() => setOpen(true)}>Delete t/{table.handle}</button>
      </div>
      {open && <DeleteTableModal table={table} onClose={() => setOpen(false)} />}
    </section>
  );
}

function DeleteTableModal({ table, onClose }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const id = useId();
  const matches = typed.trim().replace(/^t\//i, '').toLowerCase() === table.handle.toLowerCase();
  const submit = async (e) => {
    e.preventDefault();
    if (!matches) return;
    setBusy(true);
    setError('');
    try {
      await tablesApi.remove(table.handle, typed.trim());
      toast(`Deleted t/${table.handle}`);
      navigate('/discuss', { replace: true });
    } catch (err) {
      setError(err.fields?.confirmHandle || err.message);
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`Delete t/${table.handle}?`}
      size="sm"
      onClose={busy ? () => {} : onClose}
      footer={(
        <>
          <button type="button" className="btn btn--secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" form="mod-delete-table" className="btn btn--danger" disabled={busy || !matches} aria-busy={busy || undefined}>{busy ? 'Deleting…' : 'Delete Table'}</button>
        </>
      )}
    >
      <form id="mod-delete-table" className="gr-form" onSubmit={submit} noValidate>
        <p className="body-14 secondary">Members lose it from their list and its page stops working. This can’t be undone from here.</p>
        <div className="field">
          <label className="field__label" htmlFor={id}>Type <strong className="mod-danger__handle">{table.handle}</strong> to confirm</label>
          <input id={id} className="input" value={typed} onChange={(e) => { setTyped(e.target.value); setError(''); }} autoComplete="off" autoCapitalize="off" spellCheck={false} aria-invalid={!!error} data-autofocus />
          {error && <p className="field__hint field__hint--error">{error}</p>}
        </div>
      </form>
    </Modal>
  );
}
