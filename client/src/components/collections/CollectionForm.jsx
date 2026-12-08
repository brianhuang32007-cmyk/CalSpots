import { useId, useState } from 'react';
import Modal from '../Modal.jsx';
import { Field, TextInput } from '../Field.jsx';
import { Toggle } from '../settings/ui.jsx';
import { collectionsApi } from './collectionsApi.js';
import '../../styles/collections.css';

export const NAME_MAX = 40;
export const DESC_MAX = 300;

/** The name, description and public/private fields. Controlled by the parent through `values` / `onChange`. */
export function CollectionFields({ values, onChange, errors = {} }) {
  const toggleId = useId();
  const set = (k) => (v) => onChange({ ...values, [k]: v });
  return (
    <div className="cform">
      <Field label="Name" error={errors.name} hint={errors.name ? undefined : `${NAME_MAX - values.name.length} left`}>
        {(p) => <TextInput {...p} value={values.name} maxLength={NAME_MAX} onChange={(e) => set('name')(e.target.value)} placeholder="Finals week, Quiet mornings" autoComplete="off" data-autofocus />}
      </Field>
      <Field label="Description (optional)" error={errors.description} hint={errors.description ? undefined : `${DESC_MAX - values.description.length} left`}>
        {(p) => <textarea {...p} className="textarea" rows={3} value={values.description} maxLength={DESC_MAX} onChange={(e) => set('description')(e.target.value)} />}
      </Field>
      <div className="cform__toggle">
        <div>
          <p id={toggleId} className="medium">Public</p>
          <p className="field__hint">Anyone signed in can open it, and it shows on your profile. Your notes stay private.</p>
        </div>
        <Toggle checked={values.isPublic} onChange={set('isPublic')} labelledBy={toggleId} />
      </div>
    </div>
  );
}

/**
 * Create or edit a collection in a dialog. Pass `collection` to edit it. onSaved(collectionCard) runs after the
 * server accepts; the parent closes the dialog (onClose) and decides where to go next. `spotIds` seeds a new one.
 */
export default function CollectionDialog({ collection, spotIds, onClose, onSaved }) {
  const [values, setValues] = useState({ name: collection?.name || '', description: collection?.description || '', isPublic: !!collection?.isPublic });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const editing = !!collection;
  const dirty = !editing || values.name !== collection.name || values.description !== (collection.description || '') || values.isPublic !== !!collection.isPublic;

  const submit = async (e) => {
    e.preventDefault();
    const name = values.name.trim();
    if (!name) { setErrors({ name: 'Give it a name' }); return; }
    if (editing && !dirty) { onClose(); return; }
    setBusy(true);
    setErrors({});
    setFormError('');
    try {
      const body = { name, description: values.description.trim(), isPublic: values.isPublic };
      const d = editing ? await collectionsApi.update(collection.id, body) : await collectionsApi.create({ ...body, ...(spotIds?.length ? { spotIds } : {}) });
      onSaved?.(d.collection);
    } catch (err) {
      setErrors(err.fields || {});
      if (!Object.keys(err.fields || {}).length) setFormError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={editing ? 'Edit collection' : 'New collection'}
      onClose={busy ? undefined : onClose}
      size="sm"
      footer={
        <>
          <button type="button" className="btn btn--secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" form="collection-form" className="btn btn--primary" disabled={busy} aria-busy={busy || undefined}>{editing ? 'Save' : 'Create'}</button>
        </>
      }
    >
      <form id="collection-form" onSubmit={submit} noValidate>
        <CollectionFields values={values} onChange={setValues} errors={errors} />
        {formError && <p className="field__hint field__hint--error cform__error" role="alert">{formError}</p>}
      </form>
    </Modal>
  );
}
