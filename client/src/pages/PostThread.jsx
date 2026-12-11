import { useEffect, useId, useRef, useState } from 'react';
import { Link, useBlocker, useNavigate, useSearchParams } from 'react-router-dom';
import { Check, ChevronDown, LoaderCircle, LocateFixed, MapPin, Plus, TriangleAlert, X } from 'lucide-react';
import AppShell from '../components/AppShell.jsx';
import LocationPicker from '../components/LocationPicker.jsx';
import Modal, { ConfirmDialog } from '../components/Modal.jsx';
import { EmptyState, ErrorState } from '../components/States.jsx';
import { useToast } from '../components/Toast.jsx';
import { Toggle } from '../components/settings/ui.jsx';
import { MarkdownEditor } from '../components/posts/Markdown.jsx';
import PhotoUploader, { itemsFromPhotos, photosBusy, photosFailed, uploadedPhotos } from '../components/posts/PhotoUploader.jsx';
import SpotLinkDialog from '../components/posts/SpotLinkDialog.jsx';
import TagInput from '../components/posts/TagInput.jsx';
import { SpotLinkCard } from '../components/posts/bits.jsx';
import { LIMITS, TOPICS } from '../components/posts/postsApi.js';
import TableChooser from '../components/discuss/TableChooser.jsx';
import { discussApi } from '../components/discuss/discussApi.js';
import { tablesApi } from '../components/discuss/tables/tablesApi.js';
import { TableIcon } from '../components/discuss/tables/ui.jsx';
import { api, cached, clearApiCache } from '../lib/api.js';
import '../styles/posts.css';
import { isOn } from '../lib/features.js';
import { postHref } from '../lib/postUrl.js';

// Same box the server checks (routes/spots.js AREA): campus and the neighborhoods around it.
const AREA = { south: 37.835, north: 37.905, west: -122.32, east: -122.225 };
const inArea = (p) => p.lat >= AREA.south && p.lat <= AREA.north && p.lng >= AREA.west && p.lng <= AREA.east;

const DEFAULT_LABELS = TOPICS.map((t) => ({ key: t.value, name: t.label }));
// While choosing a Table is off (features.js chooseTable), new threads go to t/general.
const GENERAL = { handle: 'general', displayName: 'General' };
const EMPTY = { table: isOn('chooseTable') ? null : GENERAL, label: '', title: '', body: '', classTag: '', spots: [], location: null, anonymous: false };

/** Where the location section is: nothing yet, asking the browser, or showing the pin map. */
function LocationField({ value, onChange, error }) {
  const pinOn = isOn('dropPin'); // off: no Drop a pin, no pin map; the location is shown as a static marker
  const [mode, setMode] = useState(value ? 'pin' : 'none'); // 'none' | 'locating' | 'pin'
  const [problem, setProblem] = useState('');
  const labelId = useId();

  const locate = () => {
    if (!('geolocation' in navigator)) { setProblem('This browser can’t share your location.' + (pinOn ? ' Drop a pin instead.' : '')); return; }
    setProblem('');
    setMode('locating');
    navigator.geolocation.getCurrentPosition(
      (p) => { onChange({ lat: p.coords.latitude, lng: p.coords.longitude, label: value?.label || '' }); setMode('pin'); },
      (err) => {
        setMode(value ? 'pin' : 'none');
        setProblem(err.code === 1
          ? 'Location is off for CalSpots. Turn it on in your browser’s site settings' + (pinOn ? ', or drop a pin instead.' : '.')
          : 'Your location couldn’t be found. Try again' + (pinOn ? ', or drop a pin instead.' : '.'));
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }
    );
  };

  if (mode === 'none' || mode === 'locating') {
    return (
      <div className="pt-loc">
        <div className="row wrap">
          <button type="button" className="btn btn--secondary btn--sm" onClick={locate} disabled={mode === 'locating'} aria-busy={mode === 'locating' || undefined}>
            {mode === 'locating' ? <LoaderCircle className="spin" aria-hidden="true" /> : <LocateFixed aria-hidden="true" />}
            {mode === 'locating' ? 'Finding you…' : 'Use my current location'}
          </button>
          {pinOn && (
            <button type="button" className="btn btn--secondary btn--sm" onClick={() => { setProblem(''); setMode('pin'); }}>
              <MapPin aria-hidden="true" />
              Drop a pin
            </button>
          )}
        </div>
        <p className="field__hint">Your browser asks before sharing your location. {pinOn ? 'Only the pin is saved with the post.' : 'Only the spot is saved with the post, never where you are later.'}</p>
        {problem && <p className="locate-status locate-status--warn" role="status"><TriangleAlert aria-hidden="true" /><span>{problem}</span></p>}
      </div>
    );
  }

  return (
    <div className="pt-loc">
      <div className={`location-picker pt-loc__map ${error ? 'is-invalid' : ''}`}>
        <LocationPicker pos={value} follow={!pinOn} onMove={(p) => onChange({ ...p, label: value?.label || '' })} label={pinOn ? 'Post location pin. Drag to move.' : 'Post location'} />
      </div>
      {pinOn && <p className="label-12 secondary">{value ? 'Drag the pin or tap the map to move it.' : 'Tap the map where it is.'}</p>}
      {problem && <p className="locate-status locate-status--warn" role="status"><TriangleAlert aria-hidden="true" /><span>{problem}</span></p>}
      <div className="pt-loc__row">
        <div className="field pt-loc__label">
          <label className="field__label" htmlFor={labelId}>Place name <span className="secondary">(optional)</span></label>
          <input id={labelId} className="input" value={value?.label || ''} maxLength={LIMITS.locationLabel} placeholder="e.g. Moffitt, 4th floor by the windows"
            disabled={!value} onChange={(e) => onChange({ ...value, label: e.target.value })} />
        </div>
        <div className="row pt-loc__btns">
          <button type="button" className="btn btn--ghost btn--sm" onClick={locate}><LocateFixed aria-hidden="true" />Use my location</button>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => { onChange(null); setMode('none'); setProblem(''); }}><X aria-hidden="true" />Remove</button>
        </div>
      </div>
    </div>
  );
}

/**
 * "Post to": the chosen Table as a button that opens the Table picker (joined Tables first, t/general, then any
 * Table you can post in, searchable). Locked when editing: a post stays where it was posted.
 */
function PostToField({ value, onChange, error, locked = false, errorId }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const labelId = useId();
  const chosen = (
    <>
      {value ? <TableIcon table={value} size={32} /> : <span className="pt-to__blank" aria-hidden="true" />}
      <span className="pt-to__text">
        <span className="pt-to__handle">{value ? `t/${value.handle}` : 'Choose a Table'}</span>
        <span className="label-12 secondary truncate">{value ? value.displayName : 'Where should this go? Pick t/general if nothing fits.'}</span>
      </span>
    </>
  );
  return (
    <div className="pt-to">
      <span className="field__label" id={labelId}>Post to</span>
      {locked ? (
        <div className="pt-to__btn pt-to__btn--locked" aria-labelledby={labelId}>{chosen}</div>
      ) : (
        <button type="button" className={`pt-to__btn ${error ? 'is-invalid' : ''}`} aria-labelledby={`${labelId} ${labelId}-v`} aria-haspopup="dialog"
          aria-describedby={error ? errorId : undefined} onClick={() => { setDraft(value); setOpen(true); }}>
          <span id={`${labelId}-v`} className="pt-to__chosen">{chosen}</span>
          <ChevronDown className="pt-to__chev" aria-hidden="true" />
        </button>
      )}
      {locked && <p className="field__hint">A post stays in the Table it was posted to.</p>}
      {open && (
        <Modal title="Post to" onClose={() => setOpen(false)} size="md"
          footer={(
            <>
              <button type="button" className="btn btn--secondary" onClick={() => setOpen(false)}>Cancel</button>
              <button type="button" className="btn btn--primary" disabled={!draft} onClick={() => { onChange(draft); setOpen(false); }}>
                {draft ? `Post to t/${draft.handle}` : 'Choose a Table'}
              </button>
            </>
          )}>
          <TableChooser value={draft} onChange={setDraft} autoFocus />
        </Modal>
      )}
    </div>
  );
}

export default function PostThread() {
  const navigate = useNavigate();
  const toast = useToast();
  const [params] = useSearchParams();
  const editId = /^[a-f0-9]{24}$/i.test(params.get('edit') || '') ? params.get('edit') : null;
  const [load, setLoad] = useState(editId ? { status: 'loading' } : { status: 'ready' });
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [form, setForm] = useState(EMPTY);
  const [photos, setPhotos] = useState([]);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const initial = useRef(JSON.stringify({ form: EMPTY, photos: [] }));
  const done = useRef(false);
  const formRef = useRef(null);
  const ids = { title: useId(), body: useId(), tag: useId(), label: useId(), table: useId(), anon: useId(), photos: useId() };
  const prefill = (params.get('table') || '').replace(/^t\//i, '').trim();
  const prefillSpot = /^[a-f0-9]{24}$/i.test(params.get('spot') || '') ? params.get('spot') : null;
  const [labels, setLabels] = useState(DEFAULT_LABELS);
  const [postUrl, setPostUrl] = useState(null);

  useEffect(() => { document.title = `${editId ? 'Edit post' : 'Start a discussion'} · CalSpots`; }, [editId]);

  // Editing: load the post into the form.
  useEffect(() => {
    if (!editId) return undefined;
    const ctrl = new AbortController();
    setLoad({ status: 'loading' });
    discussApi.post(editId, ctrl.signal).then((d) => {
      const t = d.post || d;
      if (!t.isMine || t.permissions?.canEdit === false) { setLoad({ status: 'forbidden' }); return; }
      setPostUrl(t.url || null);
      const f = {
        table: t.table || null, label: t.label?.key || t.topic || '', title: t.title || '', body: t.body || '', classTag: t.classTag || '',
        spots: t.spots || [], location: t.location || null, anonymous: !!t.isAnonymous,
      };
      const ph = itemsFromPhotos(t.photos || []);
      setForm(f);
      setPhotos(ph);
      initial.current = JSON.stringify({ form: f, photos: uploadedPhotos(ph) });
      setLoad({ status: 'ready' });
    }).catch((err) => {
      if (err.name !== 'AbortError') setLoad({ status: err.status === 404 ? 'missing' : 'error', error: err.message });
    });
    return () => ctrl.abort();
  }, [editId, loadAttempt]);

  // "Start a discussion" inside a Table opens the form with that Table chosen (?table=handle).
  useEffect(() => {
    if (editId || !prefill || !isOn('tables')) return undefined;
    const ctrl = new AbortController();
    tablesApi.get(prefill, { signal: ctrl.signal }).then((d) => {
      const t = d.table || d;
      if (t?.permissions?.canPost === false) return;
      setForm((f) => {
        if (f.table && f.table !== GENERAL) return f; // a Table's own "Start a discussion" wins over the t/general default
        const next = { ...f, table: t };
        if (JSON.stringify({ form: f, photos: [] }) === initial.current) initial.current = JSON.stringify({ form: next, photos: [] }); // a prefill isn't an edit
        return next;
      });
    }).catch(() => {});
    return () => ctrl.abort();
  }, [editId, prefill]);

  // "Start a thread about it" from a spot opens the form with that spot linked (?spot=<id>).
  useEffect(() => {
    if (editId || !prefillSpot) return undefined;
    const ctrl = new AbortController();
    api(`/spots/${prefillSpot}`, { signal: ctrl.signal }).then((d) => {
      const s = d.spot || d;
      if (!s?.id) return;
      const linked = { id: s.id, name: s.name, category: s.category, photo: s.photo || null, isOfficial: !!s.isOfficial };
      setForm((f) => {
        if (f.spots.some((x) => x.id === linked.id) || f.spots.length >= LIMITS.spots) return f;
        const next = { ...f, spots: [...f.spots, linked] };
        if (JSON.stringify({ form: f, photos: [] }) === initial.current) initial.current = JSON.stringify({ form: next, photos: [] });
        return next;
      });
    }).catch(() => {}); // a spot that's gone just isn't linked; the student can pick one
    return () => ctrl.abort();
  }, [editId, prefillSpot]);

  // The labels come from the chosen Table (its own list, or the standard topics).
  const tableHandle = form.table?.handle;
  useEffect(() => {
    if (!tableHandle) { setLabels(DEFAULT_LABELS); return undefined; }
    const ctrl = new AbortController();
    const hit = cached(tablesApi.path(tableHandle));
    const apply = (t) => {
      const list = t?.labels?.length ? t.labels : DEFAULT_LABELS;
      setLabels(list);
      setForm((f) => (f.label && !list.some((l) => l.key === f.label) ? { ...f, label: '' } : f));
    };
    if (hit) apply(hit.table || hit);
    tablesApi.get(tableHandle, { signal: ctrl.signal }).then((d) => apply(d.table || d)).catch(() => {});
    return () => ctrl.abort();
  }, [tableHandle]);

  const dirty = load.status === 'ready' && JSON.stringify({ form, photos: uploadedPhotos(photos) }) !== initial.current;
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && !done.current && currentLocation.pathname !== nextLocation.pathname);

  // Closing the tab with a draft asks first too.
  useEffect(() => {
    if (!dirty) return undefined;
    const onUnload = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [dirty]);

  // Phones: when the keyboard opens, keep the field being typed in on screen.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return undefined;
    const onResize = () => {
      const el = document.activeElement;
      if (el && formRef.current?.contains(el) && /^(INPUT|TEXTAREA)$/.test(el.tagName)) el.scrollIntoView({ block: 'nearest' });
    };
    vv.addEventListener('resize', onResize);
    return () => vv.removeEventListener('resize', onResize);
  }, []);

  const set = (patch) => {
    setForm((f) => ({ ...f, ...patch }));
    setErrors((e) => { const n = { ...e }; Object.keys(patch).forEach((k) => delete n[k]); return n; });
  };

  const validate = () => {
    const e = {};
    if (!form.table && isOn('chooseTable')) e.table = 'Pick a Table to post to. t/general works when nothing else fits.';
    if (!form.label && isOn('threadLabels')) e.label = 'Pick a label so the right people see it.';
    const title = form.title.trim();
    if (!title) e.title = 'Give your post a title.';
    else if (title.length < 4) e.title = 'Make the title a little longer.';
    else if (title.length > LIMITS.title) e.title = `Keep the title under ${LIMITS.title} characters.`;
    if (form.body.length > LIMITS.body) e.body = `Shorten the post to ${LIMITS.body.toLocaleString('en-US')} characters (now ${form.body.length.toLocaleString('en-US')}).`;
    if (form.classTag.trim().length > LIMITS.classTag) e.classTag = `Class tags are up to ${LIMITS.classTag} characters.`;
    if (form.location && !inArea(form.location)) e.location = isOn('dropPin') ? 'Put the pin somewhere in Berkeley, or remove the location.' : 'The location needs to be in Berkeley. Use your current location again, or remove it.';
    if (photosBusy(photos)) e.photos = 'Wait for the photos to finish uploading.';
    else if (photosFailed(photos)) e.photos = 'A photo didn’t upload. Retry it or remove it.';
    return e;
  };

  const focusFirstError = (e) => {
    const order = ['table', 'label', 'title', 'body', 'classTag', 'spots', 'photos', 'location'];
    const k = order.find((x) => e[x]);
    const el = k && formRef.current?.querySelector(`[data-field="${k}"]`);
    if (el) {
      el.scrollIntoView({ block: 'center' });
      el.querySelector('input:not([type=hidden]), textarea, button')?.focus({ preventScroll: true });
    }
  };

  const submit = async (ev) => {
    ev.preventDefault();
    setFormError('');
    const e = validate();
    setErrors(e);
    if (Object.keys(e).length) { focusFirstError(e); return; }
    setBusy(true);
    const body = {
      // With the Label choice off, posts get the Table's General label (or its first label).
      label: form.label || (isOn('threadLabels') ? '' : (labels.find((l) => l.key === 'general') || labels[0] || { key: 'general' }).key),
      title: form.title.trim(),
      body: form.body.trim(),
      classTag: form.classTag.trim(),
      spots: form.spots.map((s) => s.id),
      photos: uploadedPhotos(photos),
      location: form.location ? { lat: form.location.lat, lng: form.location.lng, label: (form.location.label || '').trim() } : null,
    };
    try {
      if (editId) {
        const r = await discussApi.updatePost(editId, body);
        done.current = true;
        clearApiCache();
        toast('Changes saved');
        navigate(postHref(r?.post?.url ? r.post : (postUrl || { id: editId })), { replace: true });
        return;
      }
      const d = await discussApi.createPost({ ...body, tables: [(form.table || GENERAL).handle], anonymous: form.anonymous });
      const t = d.post || d;
      done.current = true;
      clearApiCache();
      toast(isOn('chooseTable') ? `Posted to t/${t.table?.handle || form.table.handle}` : 'Posted');
      navigate(postHref(t.url ? t : { id: t.id }), { replace: true });
    } catch (err) {
      setBusy(false);
      const f = err.fields || {};
      const mapped = { ...f, ...(f.spotIds ? { spots: f.spotIds } : null), ...(f.tables || f.table ? { table: f.tables || f.table } : null), ...(f.topic && !f.label ? { label: f.topic } : null) };
      if (Object.keys(mapped).length) { setErrors(mapped); focusFirstError(mapped); }
      setFormError(err.status === 429 ? (err.message || 'You’ve posted a lot today. Try again later.') : err.message);
    }
  };

  const titleLeft = LIMITS.title - form.title.length;

  return (
    <AppShell>
      <div className="container container--narrow pt">
        <header className="stack-2">
          <h1 className="display-28">{editId ? 'Edit post' : 'Start a discussion'}</h1>
          {!editId && <p className="body-14 secondary">Ask a question, review a spot or find people to study with. Be specific: what you need{isOn('threadClassTag') ? ', when, and for which class' : ' and when'}.</p>}
        </header>

        {load.status === 'loading' && <div className="stack-4" aria-busy="true" role="status" aria-label="Loading post"><span className="skeleton skeleton--title" /><span className="skeleton" /><span className="skeleton skeleton--short" /></div>}
        {load.status === 'error' && <ErrorState title="This post didn’t load" onRetry={() => setLoadAttempt((n) => n + 1)}>{load.error}</ErrorState>}
        {(load.status === 'missing' || load.status === 'forbidden') && (
          <EmptyState title={load.status === 'missing' ? 'This post isn’t here' : 'Only the person who posted it can edit it'} action={<Link to="/discuss" className="btn btn--secondary">Back to Discussion</Link>} />
        )}

        {load.status === 'ready' && (
          <form ref={formRef} className="pt__form" onSubmit={submit} noValidate>
            {isOn('chooseTable') && <div className="field" data-field="table">
              <PostToField value={form.table} onChange={(t) => set({ table: t })} error={errors.table} errorId={`${ids.table}-err`} locked={!!editId} />
              {errors.table && <p id={`${ids.table}-err`} className="field__hint field__hint--error">{errors.table}</p>}
            </div>}

            {isOn('threadLabels') && <fieldset className="pt__group" data-field="label" aria-describedby={errors.label ? `${ids.label}-err` : undefined}>
              <legend className="field__label">Label</legend>
              <div className="pill-group">
                {labels.map((t) => (
                  <label key={t.key} className="pill-choice">
                    <input type="radio" name="label" value={t.key} checked={form.label === t.key} onChange={() => set({ label: t.key })} />
                    <span className="pill">{form.label === t.key && <Check aria-hidden="true" />}{t.name}</span>
                  </label>
                ))}
              </div>
              {errors.label && <p id={`${ids.label}-err`} className="field__hint field__hint--error">{errors.label}</p>}
            </fieldset>}

            <div className="field" data-field="title">
              <div className="field__label-row pt__label-row">
                <label className="field__label" htmlFor={ids.title}>Title</label>
                <span className={`label-12 tabular ${titleLeft < 0 ? 'pt__over' : 'secondary'}`} aria-hidden={titleLeft > 20 ? 'true' : undefined}>
                  {form.title.length} / {LIMITS.title}
                </span>
              </div>
              <input id={ids.title} className="input" value={form.title} onChange={(e) => set({ title: e.target.value })} maxLength={LIMITS.title + 20}
                placeholder="e.g. Quiet place with outlets open past midnight?" autoComplete="off" enterKeyHint="next"
                aria-invalid={errors.title || titleLeft < 0 ? 'true' : undefined} aria-describedby={errors.title ? `${ids.title}-err` : undefined} />
              {errors.title && <p id={`${ids.title}-err`} className="field__hint field__hint--error">{errors.title}</p>}
            </div>

            <div className="field" data-field="body">
              <label className="field__label" htmlFor={ids.body}>Details <span className="secondary">(optional)</span></label>
              <MarkdownEditor id={ids.body} value={form.body} onChange={(v) => set({ body: v })} max={LIMITS.body} rows={7} label="Details"
                placeholder="What are you looking for? Mention times, noise level, outlets, group size."
                invalid={!!errors.body} describedBy={errors.body ? `${ids.body}-err` : undefined} />
              {errors.body && <p id={`${ids.body}-err`} className="field__hint field__hint--error">{errors.body}</p>}
            </div>

            {isOn('threadClassTag') && <div className="field" data-field="classTag">
              <label className="field__label" htmlFor={ids.tag}>Class <span className="secondary">(optional)</span></label>
              <TagInput id={ids.tag} value={form.classTag} onChange={(v) => set({ classTag: v })} maxLength={LIMITS.classTag} placeholder="e.g. ECON 101A"
                aria-invalid={errors.classTag ? 'true' : undefined} aria-describedby={`${ids.tag}-hint`} className="pt__tag" />
              <p id={`${ids.tag}-hint`} className={`field__hint ${errors.classTag ? 'field__hint--error' : ''}`}>{errors.classTag || 'Tag a class so classmates can find the post.'}</p>
            </div>}

            <div className="field" data-field="spots">
              <span className="field__label">Spots <span className="secondary">(optional, up to {LIMITS.spots})</span></span>
              {form.spots.length > 0 && (
                <div className="pt__spots">
                  {form.spots.map((s) => <SpotLinkCard key={s.id} spot={s} onRemove={() => set({ spots: form.spots.filter((x) => x.id !== s.id) })} />)}
                </div>
              )}
              {form.spots.length < LIMITS.spots && (
                <div>
                  <button type="button" className="btn btn--secondary btn--sm" onClick={() => setPicking(true)}>
                    <Plus aria-hidden="true" />
                    {form.spots.length ? 'Link another spot' : 'Link a spot'}
                  </button>
                </div>
              )}
              {errors.spots && <p className="field__hint field__hint--error">{errors.spots}</p>}
            </div>

            <div className="field" data-field="photos">
              <span className="field__label" id={ids.photos}>Photos <span className="secondary">(optional, up to {LIMITS.photos})</span></span>
              <PhotoUploader kind="thread" max={LIMITS.photos} items={photos} setItems={(fn) => { setPhotos(fn); setErrors((e) => ({ ...e, photos: undefined })); }} label="Post photos" describedBy={`${ids.photos}-hint`} />
              <p id={`${ids.photos}-hint`} className={`field__hint ${errors.photos ? 'field__hint--error' : ''}`}>
                {errors.photos || 'JPG, PNG, WebP or HEIC up to 10 MB. The first photo is the cover; drag or use a photo’s menu to reorder. Location data in photos is removed.'}
              </p>
            </div>

            <div className="field" data-field="location">
              <span className="field__label">Location <span className="secondary">(optional)</span></span>
              <LocationField value={form.location} onChange={(v) => set({ location: v })} error={errors.location} />
              {errors.location && <p className="field__hint field__hint--error">{errors.location}</p>}
            </div>

            {isOn('threadAnonymous') && <div className="pt__anon">
              <div className="stack-1">
                <span className="label-14-strong" id={ids.anon}>Post anonymously</span>
                <span className="body-14 secondary">
                  {editId
                    ? 'This can’t be changed after posting.'
                    : 'Shows “Anonymous student” instead of your name and photo, to everyone including moderators. Site admins can look up the author only for safety reports.'}
                </span>
              </div>
              <Toggle checked={form.anonymous} onChange={(v) => set({ anonymous: v })} labelledBy={ids.anon} disabled={!!editId} />
            </div>}

            {formError && <p className="form-alert" role="alert">{formError}</p>}

            <div className="pt__actions">
              <button type="submit" className="btn btn--primary" disabled={busy} aria-busy={busy || undefined}>
                {busy ? (editId ? 'Saving…' : 'Posting…') : editId ? 'Save changes' : form.table && isOn('chooseTable') ? `Post to t/${form.table.handle}` : 'Post'}
              </button>
              <Link to={editId ? (postUrl ? postHref(postUrl) : '/discuss') : prefill && isOn('tables') ? `/t/${prefill}` : '/discuss'} className="btn btn--ghost">Cancel</Link>
            </div>
          </form>
        )}

        {picking && (
          <SpotLinkDialog
            taken={form.spots.map((s) => s.id)}
            onClose={() => setPicking(false)}
            onPick={(s) => set({ spots: [...form.spots, s].slice(0, LIMITS.spots) })}
          />
        )}
        {blocker.state === 'blocked' && (
          <ConfirmDialog title={editId ? 'Discard your changes?' : 'Discard this post?'} danger confirmLabel="Discard" cancelLabel="Keep editing"
            onConfirm={() => blocker.proceed()} onCancel={() => blocker.reset()}>
            {editId ? 'Your edits haven’t been saved.' : 'What you’ve written so far will be lost.'}
          </ConfirmDialog>
        )}
      </div>
    </AppShell>
  );
}
