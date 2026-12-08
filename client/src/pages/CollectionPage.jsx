import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, GripVertical, Link2, Lock, Globe } from 'lucide-react';
import AppShell from '../components/AppShell.jsx';
import { ConfirmDialog } from '../components/Modal.jsx';
import { EmptyState, ErrorState } from '../components/States.jsx';
import { useToast } from '../components/Toast.jsx';
import SpotPhoto from '../components/discover/SpotPhoto.jsx';
import CollectionDialog from '../components/collections/CollectionForm.jsx';
import SaveButton from '../components/saves/SaveButton.jsx';
import NoteEditor from '../components/collections/NoteEditor.jsx';
import { collectionsApi, loadCollection, spotCountLabel } from '../components/collections/collectionsApi.js';
import { categoryLabel } from '../lib/spots.js';
import '../styles/discover.css'; // SpotPhoto styles
import '../styles/collections.css';
import { SpotName } from '../components/spots/SpotBadge.jsx';

const ratingText = (s) => (s.avgRating != null && s.ratingCount ? `${Number(s.avgRating).toFixed(1)} (${s.ratingCount})` : null);

/** /saved/collections/:id. The owner edits, reorders and removes; everyone else reads and can copy a public one. */
export default function CollectionPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [state, setState] = useState({ status: 'loading' });
  const [items, setItems] = useState([]);
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(null); // null | { busy }
  const [noteFor, setNoteFor] = useState(null);
  const [dragId, setDragId] = useState(null);
  const [announce, setAnnounce] = useState('');
  const [copying, setCopying] = useState(false);
  const rows = useRef(new Map());
  const itemsRef = useRef([]);
  const commitTimer = useRef(null);
  itemsRef.current = items;

  const collection = state.collection;
  const mine = !!collection?.isMine;

  useEffect(() => {
    const ctrl = new AbortController();
    setState({ status: 'loading' });
    setItems([]);
    setNoteFor(null);
    loadCollection(id, ctrl.signal)
      .then((d) => { setState({ status: 'ready', collection: d.collection }); setItems(d.items); })
      .catch((err) => { if (err.name !== 'AbortError') setState({ status: err.status === 404 ? 'missing' : 'error', error: err.message }); });
    return () => ctrl.abort();
  }, [id, attempt]);
  useEffect(() => { document.title = `${collection ? collection.name : 'Collection'} · CalSpots`; }, [collection]);
  useEffect(() => () => clearTimeout(commitTimer.current), []);

  const patch = (c) => setState((s) => ({ ...s, collection: { ...s.collection, ...c } }));
  const reload = () => setAttempt((n) => n + 1);

  // ---- reorder: pointer drag on the handle, or arrow keys on the focused handle
  const persistOrder = useCallback(async (before) => {
    const ids = itemsRef.current.map((it) => it.id);
    try {
      const d = await collectionsApi.spots(id, { order: ids });
      patch(d.collection);
    } catch (err) {
      setItems(before);
      toast(err.code === 'conflict' ? err.message : 'Couldn’t save the new order. It’s back where it was.');
      if (err.code === 'conflict') reload();
    }
  }, [id, toast]); // eslint-disable-line react-hooks/exhaustive-deps

  const moveTo = (from, to) => setItems((list) => {
    if (to < 0 || to >= list.length || from === to) return list;
    const next = list.slice();
    next.splice(to, 0, next.splice(from, 1)[0]);
    return next;
  });

  const onHandleKey = (e, index) => {
    const delta = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
    if (!delta) return;
    e.preventDefault();
    const list = itemsRef.current;
    const to = index + delta;
    if (to < 0 || to >= list.length) return;
    const before = commitTimer.current ? dragBefore.current : list;
    dragBefore.current = before;
    moveTo(index, to);
    const it = list[index];
    setAnnounce(`${it.spot?.name || 'Spot'} moved to position ${to + 1} of ${list.length}`);
    clearTimeout(commitTimer.current);
    commitTimer.current = setTimeout(() => { commitTimer.current = null; persistOrder(dragBefore.current); }, 600);
  };
  const dragBefore = useRef([]);

  const onHandleDown = (e, it) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragBefore.current = itemsRef.current;
    setDragId(it.id);
  };
  const onHandleMove = (e, it) => {
    if (dragId !== it.id) return;
    const list = itemsRef.current;
    const from = list.findIndex((x) => x.id === it.id);
    let to = 0;
    list.forEach((x) => {
      if (x.id === it.id) return;
      const r = rows.current.get(x.id)?.getBoundingClientRect();
      if (r && e.clientY > r.top + r.height / 2) to += 1;
    });
    moveTo(from, to);
  };
  const onHandleUp = (e, it) => {
    if (dragId !== it.id) return;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    setDragId(null);
    const same = dragBefore.current.map((x) => x.id).join() === itemsRef.current.map((x) => x.id).join();
    if (!same) persistOrder(dragBefore.current);
  };

  // ---- owner actions
  const removeSpot = async (it) => {
    const before = items;
    setItems((l) => l.filter((x) => x.id !== it.id));
    try {
      const d = await collectionsApi.spots(id, { remove: [it.id] });
      patch(d.collection);
      toast(`Removed ${it.spot?.name || 'the spot'} from this collection. It’s still in your saved spots.`);
    } catch (err) {
      setItems(before);
      toast(err.message);
    }
  };
  const setCover = async (it) => {
    try {
      const d = await collectionsApi.update(id, { coverSpotId: it.id });
      patch(d.collection);
      toast('Cover changed');
    } catch (err) { toast(err.message); }
  };
  const saveNote = async (it, note) => {
    await collectionsApi.setNote(it.id, note);
    setItems((l) => l.map((x) => (x.id === it.id ? { ...x, note } : x)));
    setNoteFor(null);
  };
  const doDelete = async () => {
    setDeleting({ busy: true });
    try {
      await collectionsApi.remove(id);
      toast(`Deleted “${collection.name}”. Its spots are still saved.`);
      navigate('/saved', { replace: true });
    } catch (err) {
      setDeleting(null);
      toast(err.message);
    }
  };
  const doCopy = async () => {
    setCopying(true);
    try {
      const d = await collectionsApi.copy(id);
      toast('Copied to your saved. Its spots are saved too.');
      navigate(`/saved/collections/${d.collection.id}`);
    } catch (err) {
      toast(err.message);
      setCopying(false);
    }
  };
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/saved/collections/${id}`);
      toast('Link copied');
    } catch { toast('Couldn’t copy the link. Copy it from the address bar.'); }
  };

  const back = (
    <Link to={mine ? '/saved' : collection?.owner?.username ? `/u/${collection.owner.username}` : '/saved'} className="coll__back label-13">
      <ArrowLeft aria-hidden="true" />{mine || !collection?.owner?.username ? 'Saved' : `@${collection.owner.username}`}
    </Link>
  );

  return (
    <AppShell>
      <div className="container container--narrow coll">
        {state.status === 'loading' && <CollectionSkeleton />}
        {state.status === 'missing' && (
          <EmptyState title="This collection isn’t available" action={<Link to="/saved" className="btn btn--secondary">Back to Saved</Link>}>
            It may be private, or it was deleted.
          </EmptyState>
        )}
        {state.status === 'error' && <ErrorState title="That collection didn’t load" onRetry={reload}>{state.error}</ErrorState>}
        {state.status === 'ready' && (
          <>
            {back}
            <header className="coll__head">
              <SpotPhoto photo={collection.cover?.photo} category={collection.cover?.category || 'other'} ratio={1} credit={false} className="coll__cover" sizes="120px" />
              <div className="coll__title">
                <h1 className="display-28 coll__name">{collection.name}</h1>
                {collection.description && <p className="body-14 secondary coll__desc">{collection.description}</p>}
                <p className="label-13 secondary coll__meta">
                  <span>{spotCountLabel(collection.spotCount)}</span>
                  <span className="coll__visibility">
                    {collection.isPublic ? <Globe aria-hidden="true" /> : <Lock aria-hidden="true" />}
                    {collection.isPublic ? 'Public' : 'Private'}
                  </span>
                  {!mine && collection.owner && <span>by <Link to={`/u/${collection.owner.username}`} className="coll__owner">@{collection.owner.username}</Link></span>}
                </p>
              </div>
              <div className="coll__actions">
                {mine ? (
                  <>
                    <button type="button" className="btn btn--secondary" onClick={() => setEditing(true)}>Edit</button>
                    {collection.isPublic && <button type="button" className="btn btn--secondary" onClick={copyLink}><Link2 aria-hidden="true" />Copy link</button>}
                    <button type="button" className="btn btn--danger-outline" onClick={() => setDeleting({ busy: false })}>Delete</button>
                  </>
                ) : (
                  <>
                    <button type="button" className="btn btn--primary" onClick={doCopy} disabled={copying || !items.length} aria-busy={copying || undefined}>Copy to my saved</button>
                    <button type="button" className="btn btn--secondary" onClick={copyLink}><Link2 aria-hidden="true" />Copy link</button>
                  </>
                )}
              </div>
            </header>

            {!items.length ? (
              <EmptyState
                title={mine ? 'Nothing in this collection yet' : 'No spots to show'}
                action={mine ? <Link to="/saved" className="btn btn--secondary">Pick from your saved spots</Link> : undefined}
              >
                {mine ? 'Add a spot from the save menu on any spot, or from your Saved page.' : 'Spots that are no longer available are hidden.'}
              </EmptyState>
            ) : (
              <>
                {mine && items.length > 1 && <p className="label-12 secondary coll__hint">Drag the handle to reorder, or focus it and use the arrow keys.</p>}
                <ol className="coll__list">
                  {items.map((it, i) => (
                    <li
                      key={it.id}
                      ref={(el) => { if (el) rows.current.set(it.id, el); else rows.current.delete(it.id); }}
                      className={`crow ${mine ? '' : 'crow--read'} ${dragId === it.id ? 'is-dragging' : ''} ${it.available === false ? 'is-gone' : ''}`}
                    >
                      {mine && items.length > 1 && (
                        <button
                          type="button"
                          className="crow__handle"
                          aria-label={`Reorder ${it.spot?.name || 'this spot'}, position ${i + 1} of ${items.length}. Use the up and down arrow keys.`}
                          onKeyDown={(e) => onHandleKey(e, i)}
                          onPointerDown={(e) => onHandleDown(e, it)}
                          onPointerMove={(e) => onHandleMove(e, it)}
                          onPointerUp={(e) => onHandleUp(e, it)}
                          onPointerCancel={(e) => onHandleUp(e, it)}
                        >
                          <GripVertical aria-hidden="true" />
                        </button>
                      )}
                      {it.available === false || !it.spot ? (
                        <div className="crow__body crow__body--gone">
                          <p className="medium">This spot is no longer available</p>
                          <p className="label-13 secondary">It was removed or hidden. It stays here until you remove it.</p>
                        </div>
                      ) : (
                        <Link to={`/spots/${it.spot.id}`} className="crow__main">
                          <SpotPhoto photo={it.spot.photo} category={it.spot.category} ratio={1} credit={false} className="crow__photo" sizes="64px" />
                          <span className="crow__text">
                            <SpotName className="crow__name" name={it.spot.name} isOfficial={it.spot.isOfficial} showTip={false} />
                            <span className="label-13 secondary truncate">
                              {[categoryLabel(it.spot.category, it.spot.categoryOther), it.spot.building, ratingText(it.spot)].filter(Boolean).join(' · ')}
                            </span>
                          </span>
                        </Link>
                      )}
                      {!mine && it.available !== false && it.spot && (
                        <SaveButton type="spot" id={it.spot.id} name={it.spot.name} initialSaved={!!it.spot.isSaved} size="sm" variant="icon" />
                      )}
                      {mine && noteFor !== it.id && it.note && <p className="crow__note body-14 clamp-2"><span className="label-12 secondary">Your note</span>{it.note}</p>}
                      {mine && noteFor === it.id && (
                        <div className="crow__editor">
                          <NoteEditor value={it.note || ''} onSave={(n) => saveNote(it, n)} onCancel={() => setNoteFor(null)} />
                        </div>
                      )}
                      {mine && noteFor !== it.id && (
                        <div className="crow__actions">
                          {it.available !== false && <button type="button" className="crow__link" onClick={() => setNoteFor(it.id)}>{it.note ? 'Edit note' : 'Add note'}</button>}
                          {it.available !== false && (collection.cover?.spotId === it.id
                            ? <span className="crow__cover label-13 secondary">Cover</span>
                            : <button type="button" className="crow__link" onClick={() => setCover(it)}>Use as cover</button>)}
                          <button type="button" className="crow__link crow__link--danger" onClick={() => removeSpot(it)}>Remove</button>
                        </div>
                      )}
                    </li>
                  ))}
                </ol>
              </>
            )}
            <p className="visually-hidden" role="status" aria-live="assertive">{announce}</p>
          </>
        )}
      </div>

      {editing && collection && (
        <CollectionDialog collection={collection} onClose={() => setEditing(false)} onSaved={(c) => { patch(c); setEditing(false); toast('Collection updated'); }} />
      )}
      {deleting && collection && (
        <ConfirmDialog title={`Delete “${collection.name}”?`} confirmLabel="Delete collection" danger busy={deleting.busy} onConfirm={doDelete} onCancel={() => setDeleting(null)}>
          <p>The collection goes away{collection.isPublic ? ' and its public link stops working' : ''}. The {spotCountLabel(collection.spotCount)} in it stay in your saved spots.</p>
        </ConfirmDialog>
      )}
    </AppShell>
  );
}

function CollectionSkeleton() {
  return (
    <div aria-busy="true" role="status" aria-label="Loading collection" className="coll__skel">
      <div className="coll__head">
        <span className="skeleton coll__cover" />
        <div className="coll__title stack-2"><span className="skeleton skeleton--title" /><span className="skeleton skeleton--line" /></div>
      </div>
      {[0, 1, 2].map((i) => <div key={i} className="crow"><span className="skeleton crow__photo" /><span className="skeleton skeleton--line" /></div>)}
    </div>
  );
}
