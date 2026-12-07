import { useId, useState } from 'react';
import Modal from '../../Modal.jsx';
import { useToast } from '../../Toast.jsx';
import { groupsApi } from '../groupsApi.js';
import { loadDetail, patchGroup, setDetail } from '../groupsStore.js';
import HomeSpotPicker from '../HomeSpotPicker.jsx';
import PhotoField from '../PhotoField.jsx';

/** Edit name, picture, description, topic and home spot. Text saves with the button; the photo saves on its own. */
export default function EditGroupModal({ group: g, onClose }) {
  const toast = useToast();
  const [form, setForm] = useState({ name: g.name, description: g.description || '', topic: g.topic || '', homeSpot: g.homeSpot ? { id: g.homeSpot.id, name: g.homeSpot.name } : null, color: g.photo?.color || 'blue' });
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const ids = { name: useId(), desc: useId(), topic: useId(), spot: useId() };
  const set = (k) => (e) => { setForm((f) => ({ ...f, [k]: e.target.value })); setErrors((er) => ({ ...er, [k]: undefined })); };

  const save = async (e) => {
    e.preventDefault();
    const er = {};
    if (!form.name.trim()) er.name = 'Give the group a name';
    else if (form.name.trim().length > 60) er.name = 'Keep the name to 60 characters';
    if (form.description.length > 300) er.description = 'Keep the description to 300 characters';
    if (form.topic.trim().length > 40) er.topic = 'Keep the topic to 40 characters';
    setErrors(er);
    if (Object.keys(er).length) return;
    const patch = {};
    if (form.name.trim() !== g.name) patch.name = form.name.trim();
    if (form.description.trim() !== (g.description || '')) patch.description = form.description.trim();
    if (form.topic.trim() !== (g.topic || '')) patch.topic = form.topic.trim();
    if ((form.homeSpot?.id || null) !== (g.homeSpot?.id || null)) patch.homeSpot = form.homeSpot?.id || null;
    if (form.color !== (g.photo?.color || 'blue')) patch.color = form.color;
    if (!Object.keys(patch).length) return onClose();
    setSaving(true);
    try {
      const d = await groupsApi.update(g.id, patch);
      if (d?.group) setDetail(g.id, () => d.group);
      else await loadDetail(g.id, { quiet: true });
      patchGroup(g.id, { name: d?.group?.name ?? patch.name ?? g.name, topic: d?.group?.topic ?? g.topic, description: d?.group?.description ?? g.description, ...(d?.group ? { photo: d.group.photo, homeSpot: d.group.homeSpot } : {}) });
      toast('Group updated');
      onClose();
    } catch (err) {
      setErrors(err.fields || {});
      toast(err.message);
    } finally {
      setSaving(false);
    }
  };

  const photoChange = async (call, message) => {
    setPhotoBusy(true);
    try {
      const d = await call();
      if (d?.group) setDetail(g.id, () => d.group);
      else await loadDetail(g.id, { quiet: true });
      if (d?.group) patchGroup(g.id, { photo: d.group.photo });
      toast(message);
    } catch (err) {
      toast(err.message);
    } finally {
      setPhotoBusy(false);
    }
  };

  return (
    <Modal
      title="Edit group"
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn--secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" form="gr-edit-form" className="btn btn--primary" disabled={saving} aria-busy={saving || undefined}>{saving ? 'Saving…' : 'Save'}</button>
        </>
      )}
    >
      <form id="gr-edit-form" className="gr-form" onSubmit={save} noValidate>
        <PhotoField
          name={form.name}
          initials={form.name.trim() === g.name ? g.photo?.initials : undefined}
          color={form.color}
          onColor={(c) => setForm((f) => ({ ...f, color: c }))}
          photoUrl={g.photo?.url || null}
          busy={photoBusy}
          onPhoto={(blob) => photoChange(() => groupsApi.uploadPhoto(g.id, blob), 'Group photo updated')}
          onRemove={() => photoChange(() => groupsApi.removePhoto(g.id), 'Group photo removed')}
        />
        <div className="field">
          <label className="field__label" htmlFor={ids.name}>Name</label>
          <input id={ids.name} className="input" value={form.name} onChange={set('name')} maxLength={60} aria-invalid={!!errors.name} aria-describedby={errors.name ? `${ids.name}-e` : undefined} />
          {errors.name && <p className="field__hint field__hint--error" id={`${ids.name}-e`}>{errors.name}</p>}
        </div>
        <div className="field">
          <label className="field__label" htmlFor={ids.desc}>Description</label>
          <textarea id={ids.desc} className="textarea" rows={3} value={form.description} onChange={set('description')} maxLength={300} aria-invalid={!!errors.description} />
          <p className={`field__hint ${errors.description ? 'field__hint--error' : ''}`}>{errors.description || `${form.description.length} / 300`}</p>
        </div>
        <div className="field">
          <label className="field__label" htmlFor={ids.topic}>Topic</label>
          <input id={ids.topic} className="input" value={form.topic} onChange={set('topic')} maxLength={40} placeholder="A class, like ECON 101A" aria-invalid={!!errors.topic} />
          {errors.topic && <p className="field__hint field__hint--error">{errors.topic}</p>}
        </div>
        <div className="field">
          <span className="field__label" id={ids.spot}>Home spot</span>
          <HomeSpotPicker value={form.homeSpot} onChange={(s) => setForm((f) => ({ ...f, homeSpot: s }))} labelledBy={ids.spot} />
        </div>
      </form>
    </Modal>
  );
}
