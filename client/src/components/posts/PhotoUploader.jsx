import { useEffect, useRef, useState } from 'react';
import { ImagePlus, MoreHorizontal, RotateCw, X } from 'lucide-react';
import Menu from '../friends/Menu.jsx';
import PhotoEditor from './PhotoEditor.jsx';
import { ACCEPT, checkPhoto, decodePhoto, editedCanvas, encodeCanvas, previewUrl } from './photos.js';
import { uploadImage } from './postsApi.js';

/*
 * Item: { key, name, status: 'processing' | 'uploading' | 'done' | 'error', progress (0–1), preview,
 *         base (decoded canvas, absent for photos that were already posted), edit, result { url, width, height }, error }
 */

let nextKey = 1;
const newKey = () => `ph-${nextKey++}`;

/** Items for photos that are already uploaded (editing a thread). */
export const itemsFromPhotos = (photos = []) =>
  photos.map((p) => ({ key: newKey(), name: '', status: 'done', progress: 1, preview: p.url, result: { url: p.url, width: p.width, height: p.height } }));
/** What gets sent to the API, in order (the first is the cover). */
export const uploadedPhotos = (items) => items.filter((i) => i.status === 'done').map((i) => i.result);
export const photosBusy = (items) => items.some((i) => i.status === 'processing' || i.status === 'uploading');
export const photosFailed = (items) => items.some((i) => i.status === 'error');

/**
 * Add, crop/rotate, reorder (drag, or the photo's menu) and upload up to `max` photos. Each photo
 * shows its own progress and a Retry if it fails. Controlled: items + setItems (a state setter).
 * kind: 'thread' | 'comment' (sent to POST /api/uploads).
 */
export default function PhotoUploader({ kind, max = 4, items, setItems, label = 'Photos', compact = false, describedBy }) {
  const inputRef = useRef(null);
  const uploads = useRef(new Map());
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState(null);
  const [dragKey, setDragKey] = useState(null);
  const [dropping, setDropping] = useState(false);

  const patch = (key, p) => setItems((list) => list.map((i) => (i.key === key ? { ...i, ...(typeof p === 'function' ? p(i) : p) } : i)));

  // Cancel uploads still running when the form goes away.
  useEffect(() => () => { uploads.current.forEach((u) => u.abort()); }, []);

  const upload = async (key, base, edit) => {
    patch(key, { status: 'processing', progress: 0, error: '' });
    try {
      const canvas = editedCanvas(base, edit);
      const [{ blob, width, height }, preview] = await Promise.all([encodeCanvas(canvas), previewUrl(canvas)]);
      patch(key, (i) => { if (i.preview?.startsWith('blob:')) URL.revokeObjectURL(i.preview); return { preview, status: 'uploading', width, height }; });
      const req = uploadImage(blob, kind, (p) => patch(key, { progress: p }));
      uploads.current.set(key, req);
      const result = await req;
      uploads.current.delete(key);
      patch(key, { status: 'done', progress: 1, result: { url: result.url, width: result.width || width, height: result.height || height } });
    } catch (err) {
      uploads.current.delete(key);
      if (err.name === 'AbortError') return;
      patch(key, { status: 'error', error: err.message || 'That photo didn’t upload.' });
    }
  };

  const addFiles = async (fileList) => {
    const files = [...fileList];
    if (!files.length) return;
    const room = max - items.length;
    const notes = [];
    if (files.length > room) notes.push(room > 0 ? `Only ${max} photos fit, so the first ${room} were added.` : `You can add up to ${max} photos.`);
    const take = files.slice(0, Math.max(0, room));
    const fresh = [];
    for (const f of take) {
      const problem = checkPhoto(f);
      if (problem) { notes.push(problem); continue; }
      fresh.push({ key: newKey(), name: f.name, file: f, status: 'processing', progress: 0, preview: '' });
    }
    setNotice(notes.join(' '));
    if (!fresh.length) return;
    setItems((list) => [...list, ...fresh.map(({ file, ...i }) => i)]);
    for (const it of fresh) {
      try {
        const base = await decodePhoto(it.file);
        patch(it.key, { base, edit: { turns: 0, crop: null } });
        upload(it.key, base, { turns: 0, crop: null });
      } catch (err) {
        // Can't be opened at all (e.g. HEIC outside Safari): drop the tile and say why, so it doesn't hold a slot.
        setItems((list) => list.filter((i) => i.key !== it.key));
        setNotice((n) => [n, err.message].filter(Boolean).join(' '));
      }
    }
  };

  const remove = (key) => {
    uploads.current.get(key)?.abort();
    setItems((list) => {
      const it = list.find((i) => i.key === key);
      if (it?.preview?.startsWith('blob:')) URL.revokeObjectURL(it.preview);
      return list.filter((i) => i.key !== key);
    });
  };
  const move = (key, to) => setItems((list) => {
    const from = list.findIndex((i) => i.key === key);
    if (from < 0 || to < 0 || to >= list.length || from === to) return list;
    const next = [...list];
    const [it] = next.splice(from, 1);
    next.splice(to, 0, it);
    return next;
  });

  const editingItem = editing && items.find((i) => i.key === editing);

  return (
    <div className={`photo-up ${compact ? 'photo-up--compact' : ''}`}>
      <ul className="photo-up__grid" aria-label={label}>
        {items.map((it, idx) => (
          <li
            key={it.key}
            className={`photo-up__tile ${dragKey === it.key ? 'is-dragging' : ''} is-${it.status}`}
            draggable={items.length > 1 && !compact}
            onDragStart={(e) => { setDragKey(it.key); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', it.key); }}
            onDragEnd={() => setDragKey(null)}
            onDragOver={(e) => { if (dragKey) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; } }}
            onDrop={(e) => { if (!dragKey) return; e.preventDefault(); e.stopPropagation(); move(dragKey, idx); setDragKey(null); }}
          >
            {it.preview ? <img src={it.preview} alt="" draggable={false} /> : <span className="photo-up__blank" aria-hidden="true" />}
            {idx === 0 && items.length > 1 && !compact && <span className="photo-up__cover">Cover</span>}
            <span className="visually-hidden">
              {`Photo ${idx + 1} of ${items.length}${idx === 0 && items.length > 1 ? ', cover' : ''}. `}
              {it.status === 'uploading' ? `Uploading, ${Math.round((it.progress || 0) * 100)} percent.` : it.status === 'processing' ? 'Preparing.' : it.status === 'error' ? `Failed: ${it.error}` : 'Uploaded.'}
            </span>
            {(it.status === 'uploading' || it.status === 'processing') && (
              <span className="photo-up__progress" aria-hidden="true">
                <span style={{ transform: `scaleX(${it.status === 'processing' ? 0.04 : Math.max(0.04, it.progress || 0)})` }} />
              </span>
            )}
            {it.status === 'error' && (
              <span className="photo-up__error">
                <span className="label-12" title={it.error}>Didn’t upload</span>
                {it.base && (
                  <button type="button" className="btn btn--secondary btn--sm" onClick={() => upload(it.key, it.base, it.edit)}>
                    <RotateCw aria-hidden="true" />Retry
                  </button>
                )}
              </span>
            )}
            {compact ? (
              <button type="button" className="photo-up__x" onClick={() => remove(it.key)} aria-label="Remove photo"><X aria-hidden="true" /></button>
            ) : (
              <Menu
                label={`Photo ${idx + 1}`}
                trigger={(p) => (
                  <button {...p} className="photo-up__more" aria-label={`Photo ${idx + 1} options`}><MoreHorizontal aria-hidden="true" /></button>
                )}
                items={[
                  idx > 0 && { label: 'Set as cover', onSelect: () => move(it.key, 0) },
                  idx > 0 && { label: 'Move left', onSelect: () => move(it.key, idx - 1) },
                  idx < items.length - 1 && { label: 'Move right', onSelect: () => move(it.key, idx + 1) },
                  it.base && it.status !== 'processing' && { label: 'Crop or rotate', onSelect: () => setEditing(it.key) },
                  { label: 'Remove', danger: true, onSelect: () => remove(it.key) },
                ]}
              />
            )}
          </li>
        ))}
        {items.length < max && (
          <li
            className={`photo-up__add-cell ${dropping ? 'is-dropping' : ''}`}
            onDragOver={(e) => { if (!dragKey && e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDropping(true); } }}
            onDragLeave={() => setDropping(false)}
            onDrop={(e) => { if (dragKey) return; e.preventDefault(); setDropping(false); addFiles(e.dataTransfer.files); }}
          >
            <button type="button" className="photo-up__add" onClick={() => inputRef.current?.click()} aria-describedby={describedBy}>
              <ImagePlus aria-hidden="true" />
              <span>{compact ? 'Photo' : items.length ? 'Add more' : 'Add photos'}</span>
            </button>
          </li>
        )}
      </ul>
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT}
        multiple={max - items.length > 1}
        hidden
        onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }}
      />
      {notice && <p className="field__hint field__hint--error" role="alert">{notice}</p>}
      {items.some((i) => i.status === 'error' && i.error) && (
        <ul className="photo-up__errors">
          {items.filter((i) => i.status === 'error').map((i) => (
            <li key={i.key} className="field__hint field__hint--error">{i.name ? `${i.name}: ` : ''}{i.error}</li>
          ))}
        </ul>
      )}
      {editingItem?.base && (
        <PhotoEditor
          base={editingItem.base}
          initial={editingItem.edit}
          onCancel={() => setEditing(null)}
          onDone={(edit) => { setEditing(null); patch(editingItem.key, { edit }); upload(editingItem.key, editingItem.base, edit); }}
        />
      )}
    </div>
  );
}
