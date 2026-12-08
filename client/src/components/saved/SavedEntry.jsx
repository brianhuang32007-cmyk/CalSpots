import { useEffect, useRef } from 'react';
import { Placeholder } from './Placeholder.jsx';
import { saveItem, unsaveItem, useSaved } from '../../lib/saves.js';

export const itemName = (item) => item.spot?.name || item.post?.title || item.comment?.post?.title || '';

/**
 * One row of a saved list, tied to the shared save store (lib/saves.js). When the student unsaves it anywhere
 * (this row's Save button, a PostCard, the store's own Undo toast) the row turns into "Removed. Undo" in place, and the
 * tab counts follow. Unavailable items show a placeholder whose Remove goes through the same store.
 *
 *   children({ note, collectionIds }) draws the live item.
 */
export default function SavedEntry({ item, onGone, onCount, children }) {
  const live = item.available !== false && !item.placeholder;
  const s = useSaved(item.kind, item.id, live ? true : undefined, { lazy: !live });
  const gone = live && !s.saved;
  const last = useRef({ note: item.note || '', collectionIds: item.collectionIds || [] });
  if (!gone) last.current = { note: s.detail ? s.note : item.note || '', collectionIds: s.detail ? [...s.collectionIds] : item.collectionIds || [] };
  const prev = useRef(false);
  useEffect(() => {
    if (gone !== prev.current) { onCount?.(item.kind, gone ? -1 : 1); prev.current = gone; }
  }, [gone, item.kind, onCount]);

  if (!live) {
    const remove = async () => {
      if (await unsaveItem(item.kind, item.id, { quiet: true })) { onGone(item); onCount?.(item.kind, -1); }
    };
    return <Placeholder item={item} onRemove={remove} />;
  }
  if (gone) {
    const was = last.current;
    const name = itemName(item);
    return (
      <div className="sav-removed" role="status">
        <p className="sav-removed__text">
          Removed {name ? <strong>{name}</strong> : `this ${item.kind}`} from saved.
          {was.collectionIds.length > 0 && ` It’s out of ${was.collectionIds.length === 1 ? '1 collection' : `${was.collectionIds.length} collections`} too.`}
        </p>
        <button type="button" className="btn btn--secondary btn--sm" onClick={() => saveItem(item.kind, item.id, { name, collectionIds: item.kind === 'spot' ? was.collectionIds : undefined, note: item.kind === 'spot' ? was.note : undefined, quiet: true })}>
          Undo
        </button>
      </div>
    );
  }
  return children({ note: last.current.note, collectionIds: last.current.collectionIds });
}
