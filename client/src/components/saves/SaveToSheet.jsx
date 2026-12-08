import { useEffect, useId, useRef, useState } from 'react';
import { Check, Plus } from 'lucide-react';
import Modal from '../Modal.jsx';
import { api } from '../../lib/api.js';
import { loadDetail, patchSave, saveItem, unsaveItem, useSaved } from '../../lib/saves.js';

const NOTE_MAX = 200;
const NAME_MAX = 40;

/**
 * "Save to": a collections checklist, a New collection row and a private note (≤ 200) for one spot.
 * Done saves the spot if it isn't saved yet, or updates the collections and note if it is.
 * Shared with the Saved page (Section B): <SaveToSheet type="spot" id name onClose />.
 */
export default function SaveToSheet({ type = 'spot', id, name, onClose }) {
  const { saved, note: savedNote, collectionIds: savedIds } = useSaved(type, id);
  const [state, setState] = useState('loading'); // loading | ready | error
  const [collections, setCollections] = useState([]);
  const [picked, setPicked] = useState(new Set());
  const [note, setNote] = useState('');
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [nameError, setNameError] = useState('');
  const [busy, setBusy] = useState(false);
  const [initial, setInitial] = useState(null);
  const noteId = useId();
  const nameId = useId();
  const nameRef = useRef(null);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const [list, detail] = await Promise.all([api('/collections'), loadDetail(type, id)]);
        if (!live) return;
        setCollections(list.collections || []);
        const ids = new Set(detail?.collectionIds || []);
        setPicked(ids);
        setNote(detail?.note || '');
        setInitial({ ids, note: detail?.note || '' });
        setState('ready');
      } catch {
        if (live) setState('error');
      }
    })();
    return () => { live = false; };
  }, [type, id]);

  useEffect(() => { if (creating) nameRef.current?.focus(); }, [creating]);

  const toggle = (cid) => setPicked((p) => { const n = new Set(p); if (n.has(cid)) n.delete(cid); else n.add(cid); return n; });

  const create = async () => {
    const trimmed = newName.trim();
    if (!trimmed) { setNameError('Give the collection a name.'); return; }
    setBusy(true);
    try {
      const d = await api('/collections', { method: 'POST', body: { name: trimmed, description: '', isPublic: false } });
      setCollections((c) => [d.collection, ...c]);
      setPicked((p) => new Set(p).add(d.collection.id));
      setCreating(false); setNewName(''); setNameError('');
    } catch (err) {
      setNameError(err.fields?.name || err.message);
    } finally {
      setBusy(false);
    }
  };

  const done = async () => {
    setBusy(true);
    const collectionIds = [...picked];
    const trimmed = note.trim();
    if (!saved) {
      await saveItem(type, id, { name, collectionIds, note: trimmed });
    } else {
      const same = initial && initial.note === trimmed && collectionIds.length === initial.ids.size && collectionIds.every((c) => initial.ids.has(c));
      if (!same) await patchSave(type, id, { note: trimmed, collectionIds });
    }
    onClose();
  };

  const remove = async () => {
    setBusy(true);
    onClose();
    await unsaveItem(type, id, { name });
  };

  void savedNote; void savedIds;
  const left = NOTE_MAX - note.length;

  return (
    <Modal
      title="Save to"
      onClose={onClose}
      size="sm"
      footer={
        <>
          {saved && <button type="button" className="btn btn--secondary sv-sheet__remove" onClick={remove} disabled={busy}>Remove from saved</button>}
          <button type="button" className="btn btn--primary" onClick={done} disabled={busy || state !== 'ready'} aria-busy={busy || undefined}>
            {saved ? 'Done' : 'Save'}
          </button>
        </>
      }
    >
      <div className="sv-sheet">
        <p className="sv-sheet__name">{name}</p>

        {state === 'loading' && <p className="body-14 secondary" role="status">Loading your collections…</p>}
        {state === 'error' && <p className="body-14" role="alert">Your collections didn’t load. Close this and try again.</p>}

        {state === 'ready' && (
          <>
            <fieldset className="sv-sheet__group">
              <legend className="label-12 secondary">Collections</legend>
              {collections.length === 0 && !creating && <p className="body-14 secondary">You don’t have a collection yet.</p>}
              <ul className="sv-sheet__list">
                {collections.map((c) => {
                  const on = picked.has(c.id);
                  return (
                    <li key={c.id}>
                      <button type="button" role="checkbox" aria-checked={on} className="sv-row" onClick={() => toggle(c.id)}>
                        <span className="sv-row__box" aria-hidden="true">{on && <Check />}</span>
                        <span className="sv-row__name">{c.name}</span>
                        <span className="sv-row__count">{c.spotCount}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              {creating ? (
                <form className="sv-sheet__new" onSubmit={(e) => { e.preventDefault(); create(); }}>
                  <label className="label-12 secondary" htmlFor={nameId}>New collection name</label>
                  <div className="sv-sheet__new-row">
                    <input
                      id={nameId}
                      ref={nameRef}
                      className="input"
                      value={newName}
                      maxLength={NAME_MAX}
                      onChange={(e) => { setNewName(e.target.value); setNameError(''); }}
                      aria-invalid={!!nameError || undefined}
                      aria-describedby={nameError ? `${nameId}-err` : undefined}
                      placeholder="Quiet floors, Finals week"
                      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setCreating(false); setNameError(''); } }}
                    />
                    <button type="submit" className="btn btn--secondary" disabled={busy}>Create</button>
                  </div>
                  {nameError && <p className="sv-sheet__error" id={`${nameId}-err`} role="alert">{nameError}</p>}
                </form>
              ) : (
                <button type="button" className="sv-row sv-row--new" onClick={() => setCreating(true)}>
                  <span className="sv-row__box sv-row__box--plus" aria-hidden="true"><Plus /></span>
                  <span className="sv-row__name">New collection</span>
                </button>
              )}
            </fieldset>

            <div className="sv-sheet__note">
              <label className="label-12 secondary" htmlFor={noteId}>Your note (only you see it)</label>
              <textarea
                id={noteId}
                className="textarea"
                rows={3}
                maxLength={NOTE_MAX}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Best outlets are by the back window"
              />
              <span className={`sv-sheet__count ${left <= 20 ? 'is-low' : ''}`} aria-live="polite">{left} left</span>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
