import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useBlocker, useNavigate } from 'react-router-dom';
import { ArrowLeft, LoaderCircle } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext.jsx';
import { useToast } from '../Toast.jsx';
import Modal, { ConfirmDialog } from '../Modal.jsx';
import { itemsFromPhotos, photosBusy, photosFailed, uploadedPhotos } from '../posts/PhotoUploader.jsx';
import { api, clearApiCache } from '../../lib/api.js';
import { isOn } from '../../lib/features.js';
import LocationStep, { SameSpotQuestion } from './LocationStep.jsx';
import { DetailsStep, PhotosStep, ReviewStep } from './FormSteps.jsx';
import HoursEditor from './HoursEditor.jsx';
import PreviewStep from './PreviewStep.jsx';
import PostSuccess from './PostSuccess.jsx';
import StepBar, { useKeyboardSafe } from './StepBar.jsx';
import { LocationFixDialog } from './SuggestFix.jsx';
import { shareSpotToGroup } from './SpotShareDialog.jsx';
import { useNearby } from './useNearby.js';
import {
  EDIT_STEPS, STEPS, checkStep, clearDraft, createBody, draftFromSpot, draftHasContent, editBody, emptyDraft, inArea,
  loadDraft, normalizeFieldErrors, previewSpot, saveDraft, stepOfField,
} from './spotDraft.js';
import '../../styles/discover.css';
import '../../styles/posts.css';
import '../../styles/spot-form.css';

const INTRO = {
  location: isOn('dropPin') ? 'Where is it? Pin the exact spot, not just the building.' : 'Where is it? Use your current location or search for the address.',
  photos: 'Add 1 to 8 photos. The first one is the cover.',
  details: 'What it’s called and what it’s like.',
  hours: 'When can students use it? Skip this if you’re not sure.',
  review: 'How was it to study here? You can skip this.',
  preview: 'This is how the spot will look. Check it, then post.',
};
const EDIT_INTRO = { ...INTRO, location: isOn('dropPin') ? 'Where it is. Building and floor can change; the pin can’t.' : 'Where it is. Building and floor can change; the location can’t.', preview: 'Check your changes, then save.' };

// One-page mode (spotFormSteps off): the order sections appear in, so the first error in the page is the first one focused.
const PAGE_FIELD_ORDER = ['name', 'category', 'categoryOther', 'location', 'dupes', 'building', 'floorOrRoom', 'description', 'features', 'hours', 'accessNotes', 'photos'];

const savedAgo = (iso) => {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  return h < 24 ? `${h} hr ago` : `${Math.round(h / 24)} days ago`;
};

/**
 * The step-by-step spot form. mode 'create' (/post/spot, drafts saved per student) or 'edit' (/spots/:id/edit, the
 * poster changes everything except the pin). shareTo: a group chat to share the new spot into, then return there.
 */
export default function SpotForm({ mode = 'create', original = null, shareTo = null, initialPos = null }) {
  const edit = mode === 'edit';
  const single = !isOn('spotFormSteps');
  const steps = edit ? EDIT_STEPS : STEPS;
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const units = user.settings?.map?.units || 'mi';
  const appearance = user.settings?.appearance || {};

  // ---------------------------------------------------------------- draft + restore
  const restored = useRef(edit || !isOn('spotDrafts') ? null : loadDraft(user.id));
  const [draft, setDraft] = useState(() => {
    if (edit) return draftFromSpot(original);
    // A point handed over by the Map ("Add a spot here") wins over an older saved draft's pin.
    if (initialPos) return { ...(restored.current?.draft || emptyDraft()), pos: { lat: initialPos.lat, lng: initialPos.lng }, posSource: 'pin', placeName: initialPos.placeName || '', address: '' };
    return restored.current?.draft || emptyDraft();
  });
  const [step, setStep] = useState(() => (single || edit || initialPos ? 0 : Math.min(restored.current?.step || 0, restored.current?.draft?.furthest ?? 0)));
  const [restoredAt, setRestoredAt] = useState(() => (restored.current && draftHasContent(restored.current.draft) ? restored.current.savedAt : null));
  const [photoItems, setPhotoItems] = useState(() => itemsFromPhotos(edit ? draftFromSpot(original).photos : restored.current?.draft?.photos || []));
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null); // { message, spotId? }
  const [busy, setBusy] = useState(false);
  const [posted, setPosted] = useState(null);
  const [dupeAsk, setDupeAsk] = useState(null); // matches to ask about after the name step
  const [fixLocation, setFixLocation] = useState(false);
  const [savedState, setSavedState] = useState(restoredAt ? 'saved' : 'idle');
  const [resets, setResets] = useState(0); // Start over / Post another remount the steps with fresh local state
  const leaving = useRef(false);
  const rootRef = useRef(null);
  const barRef = useRef(null);
  const headingRef = useRef(null);
  useKeyboardSafe(rootRef, barRef);

  const set = useCallback((patch) => {
    setDraft((d) => ({ ...d, ...patch }));
    setErrors((e) => {
      const keys = Object.keys(patch);
      if (!keys.some((k) => e[k] || (k === 'pos' && (e.location || e.dupes)) || (k === 'hours' && e.hours) || ((k === 'rating' || k === 'reviewText') && e.review) || (k === 'dupesCleared' && e.dupes))) return e;
      const next = { ...e };
      keys.forEach((k) => { delete next[k]; });
      if (keys.includes('pos')) { delete next.location; delete next.dupes; }
      if (keys.includes('dupesCleared')) delete next.dupes;
      if (keys.includes('hours')) { delete next.hours; delete next.hoursDay; }
      if (keys.includes('rating') || keys.includes('reviewText')) delete next.review;
      return next;
    });
  }, []);

  // Uploaded photos (in order) are part of the draft.
  const uploadedKey = uploadedPhotos(photoItems).map((p) => p.url).join('|');
  useEffect(() => {
    setDraft((d) => ({ ...d, photos: uploadedPhotos(photoItems) }));
    if (photoItems.length) setErrors((e) => (e.photos ? { ...e, photos: undefined } : e));
  }, [uploadedKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Autosave (new spots only), a moment after the last change.
  useEffect(() => {
    if (edit || posted || !isOn('spotDrafts')) return undefined;
    if (!draftHasContent(draft)) return undefined;
    setSavedState('saving');
    const t = setTimeout(() => { setSavedState(saveDraft(user.id, draft, step) ? 'saved' : 'failed'); }, 500);
    return () => clearTimeout(t);
  }, [draft, step, edit, posted, user.id]);

  useEffect(() => { document.title = `${edit ? `Edit ${original.name}` : 'Post a spot'} · CalSpots`; }, [edit, original]);

  // ---------------------------------------------------------------- duplicate check (step 1)
  const key = steps[step].key;
  const nearby = useNearby(draft.pos, draft.building || draft.placeName, { enabled: isOn('duplicateCheck') && !edit && (single || key === 'location') && inArea(draft.pos) });
  const openDupes = nearby.status === 'ready' ? nearby.matches.filter((m) => !draft.dupesCleared.includes(m.spot.id)) : [];

  // ---------------------------------------------------------------- leaving
  const dirty = !posted && (edit ? Object.keys(editBody(draft, original)).length > 0 || photosBusy(photoItems) : draftHasContent(draft) || photoItems.length > 0);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => isOn('leaveConfirm') && dirty && !leaving.current && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    // A new spot's draft survives a reload; only unfinished uploads or edit-mode changes need the browser's warning.
    if (!isOn('leaveConfirm') || !(edit ? dirty : photosBusy(photoItems))) return undefined;
    const onUnload = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [edit, dirty, photoItems]);

  const leaveTo = (to) => { leaving.current = true; navigate(to); };
  const discard = () => {
    if (!edit) clearDraft(user.id);
    leaving.current = true;
    blocker.proceed?.();
  };

  // ---------------------------------------------------------------- moving between steps
  const photoState = { busy: photosBusy(photoItems), failed: photosFailed(photoItems), count: uploadedPhotos(photoItems).length };
  const ctx = { photoState, dupesOpen: openDupes.length > 0, edit };

  const focusHeading = () => requestAnimationFrame(() => {
    rootRef.current?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    headingRef.current?.focus({ preventScroll: true });
  });
  const focusFirstError = (errs) => requestAnimationFrame(() => {
    const keys = Object.keys(errs).filter((k) => errs[k] && k !== 'hoursDay');
    if (single) keys.sort((a, b) => (PAGE_FIELD_ORDER.indexOf(a) + 100) % 100 - (PAGE_FIELD_ORDER.indexOf(b) + 100) % 100);
    const first = keys[0];
    const name = first === 'hours' && errs.hoursDay ? null : first;
    const box = name ? rootRef.current?.querySelector(`[data-field="${name}"]`) : rootRef.current?.querySelector(`[data-day="${errs.hoursDay}"]`);
    const target = box?.matches('input, textarea, button') ? box : box?.querySelector('input:not([type="hidden"]), textarea, button, .leaflet-container');
    (target || box)?.scrollIntoView({ block: 'center' });
    target?.focus({ preventScroll: true });
  });

  const show = (i) => {
    setStep(i);
    setDraft((d) => ({ ...d, furthest: Math.max(d.furthest, i) }));
    setFormError(null);
    focusHeading();
  };
  const jump = (i) => { if (edit || i <= draft.furthest) show(i); };
  const goTo = (stepKey) => jump(steps.findIndex((s) => s.key === stepKey));

  // Next pressed while the duplicate check is still running: wait for it, then go on (or show the question).
  const [waitingForCheck, setWaitingForCheck] = useState(false);
  const nextRef = useRef(null);
  useEffect(() => {
    if (waitingForCheck && nearby.status !== 'loading') { setWaitingForCheck(false); nextRef.current?.(); }
  }, [waitingForCheck, nearby.status]);

  const next = async () => {
    if (key === 'location' && !edit && nearby.status === 'loading' && inArea(draft.pos)) { setWaitingForCheck(true); return; }
    const errs = checkStep(key, draft, ctx);
    if (Object.keys(errs).length) { setErrors(errs); focusFirstError(errs); return; }
    if (key === 'details' && !edit) {
      // The name may match a spot near the pin that the pin alone didn't catch.
      try {
        const params = new URLSearchParams({ lat: draft.pos.lat.toFixed(6), lng: draft.pos.lng.toFixed(6), name: draft.name.trim() });
        const d = await api(`/spots/nearby?${params}`);
        const fresh = (d.matches || []).filter((m) => !draft.dupesCleared.includes(m.spot.id));
        if (fresh.length) { setDupeAsk({ status: 'ready', matches: fresh, retry: () => {} }); return; }
      } catch { /* the check is a courtesy; posting still catches exact repeats */ }
    }
    if (key === 'hours') set({ hoursSkipped: false });
    if (key === 'review') set({ reviewSkipped: !draft.rating && !draft.reviewText.trim() });
    show(step + 1);
  };
  nextRef.current = next;
  const back = () => { if (step > 0) show(step - 1); };
  const skip = () => {
    if (key === 'hours') set({ hoursSkipped: true });
    if (key === 'review') set({ reviewSkipped: true });
    setErrors({});
    show(step + 1);
  };

  const openExisting = (spot) => {
    if (!edit) clearDraft(user.id);
    leaveTo(`/spots/${spot.id}?review=1`);
  };

  // ---------------------------------------------------------------- posting / saving
  const applyServerErrors = (err) => {
    const fields = normalizeFieldErrors(err.fields);
    const keys = Object.keys(fields);
    if (!keys.length) return false;
    setErrors(fields);
    if (single) {
      setFormError({ message: 'Something above needs a fix.' });
      focusFirstError(fields);
      return true;
    }
    const firstStep = steps.findIndex((s) => keys.some((k) => stepOfField(k) === s.key));
    const target = firstStep >= 0 ? firstStep : steps.length - 1;
    setFormError({ message: target === steps.length - 1 ? err.message : `Something on “${steps[target].label}” needs a fix.` });
    setStep(target);
    focusFirstError(fields);
    return true;
  };

  // One page: every field is checked at once; the first problem on the page gets focus.
  const checkPage = () => {
    if (nearby.status === 'loading' && !edit && inArea(draft.pos)) { setFormError({ message: 'Still checking for spots already here. Try again in a moment.' }); return false; }
    const all = { ...ctx, dupesOpen: openDupes.length > 0 };
    const errs = { ...checkStep('details', draft, all), ...checkStep('location', draft, all), ...checkStep('hours', draft, all), ...checkStep('photos', draft, all) };
    if (!(isOn('spotLabels'))) delete errs.features; // the picker is hidden, so an old draft's conflict can't be fixed here
    if (Object.keys(errs).length) {
      setErrors(errs);
      setFormError({ message: `Some fields above need a fix. Fix them, then ${edit ? 'save' : 'post'} again.` });
      focusFirstError(errs);
      return false;
    }
    setErrors({});
    return true;
  };

  const checkAll = () => {
    if (single) return checkPage();
    for (let i = 0; i < steps.length - 1; i += 1) {
      const errs = checkStep(steps[i].key, draft, { ...ctx, dupesOpen: false });
      if (Object.keys(errs).length) { setErrors(errs); setStep(i); focusFirstError(errs); return false; }
    }
    return true;
  };

  const post = async () => {
    if (busy || !checkAll()) return;
    setBusy(true);
    setFormError(null);
    try {
      const d = await api('/spots', { method: 'POST', body: createBody(draft) });
      clearDraft(user.id);
      clearApiCache(); // the map and Discover should show the new spot straight away
      leaving.current = true;
      if (shareTo) {
        try {
          await shareSpotToGroup(shareTo, d.spot.id);
          toast(`${d.spot.name} is on CalSpots and shared with the group.`);
        } catch {
          toast(`${d.spot.name} is on CalSpots, but it couldn’t be shared. Share it from the chat.`);
        }
        navigate(`/groups/${shareTo}`);
        return;
      }
      setPosted({ spot: d.spot, postId: d.postId, skippedTables: d.skippedTables || [] });
      window.scrollTo(0, 0);
    } catch (err) {
      setBusy(false);
      if (err.status === 409) { setFormError({ message: err.message, spotId: err.body.spotId }); return; }
      if (!applyServerErrors(err)) setFormError({ message: err.message });
    }
  };

  const save = async () => {
    if (busy || !checkAll()) return;
    const body = editBody(draft, original);
    if (!Object.keys(body).length) { toast('Nothing changed.'); leaveTo(`/spots/${original.id}`); return; }
    setBusy(true);
    setFormError(null);
    try {
      await api(`/spots/${original.id}`, { method: 'PATCH', body });
      clearApiCache();
      toast('Your changes are saved.');
      leaveTo(`/spots/${original.id}`);
    } catch (err) {
      setBusy(false);
      if (!applyServerErrors(err)) setFormError({ message: err.message });
    }
  };

  const startOver = () => {
    clearDraft(user.id);
    setDraft(emptyDraft());
    setPhotoItems([]);
    setErrors({});
    setFormError(null);
    setRestoredAt(null);
    setSavedState('idle');
    setPosted(null);
    setBusy(false);
    setResets((n) => n + 1);
    leaving.current = false;
    show(0);
  };

  const spot = useMemo(
    () => previewSpot(draft, { original, me: { username: user.username, name: user.displayName || `${user.firstName} ${user.lastName}`.trim(), avatar: user.avatar } }),
    [draft, original, user]
  );

  if (posted) {
    return (
      <div className="sf" ref={rootRef}>
        <PostSuccess spot={posted.spot} skippedTables={posted.skippedTables} onAnother={startOver} />
      </div>
    );
  }

  const isLast = step === steps.length - 1;
  const current = steps[step];
  const backTo = edit ? `/spots/${original.id}` : shareTo ? `/groups/${shareTo}` : '/post';

  return (
    <div className="sf" ref={rootRef}>
      <div className="sf__top">
        <Link to={backTo} className="sd__back">
          <ArrowLeft aria-hidden="true" />
          {edit ? original.name : shareTo ? 'Back to the chat' : 'Post'}
        </Link>
        <p className="sf__title label-13 secondary">
          {edit ? 'Edit spot' : 'Post a spot'}
          {!edit && savedState !== 'idle' && (
            <span className="sf__saved" role="status">
              {' · '}
              {savedState === 'saving' ? 'Saving draft…' : savedState === 'failed' ? 'Draft not saved on this device' : 'Draft saved on this device'}
            </span>
          )}
        </p>
      </div>

      {!single && <StepBar steps={steps} current={step} furthest={draft.furthest} onJump={jump} allOpen={edit} />}

      {restoredAt && (single || step === (restored.current?.step ?? 0)) && (
        <div className="sf-restored" role="status">
          <p className="body-14">Picked up your draft from {savedAgo(restoredAt)}.</p>
          <button type="button" className="btn btn--ghost btn--sm" onClick={startOver}>Start over</button>
        </div>
      )}

      {single && (
        <form className="sf-page" key={resets} noValidate onSubmit={(e) => { e.preventDefault(); (edit ? save : post)(); }} aria-labelledby="sf-page-title">
          <header className="sf-step__head">
            <h1 id="sf-page-title" className="display-28" tabIndex={-1} ref={headingRef}>{edit ? 'Edit spot' : 'Post a spot'}</h1>
            <p className="body-14 secondary">{edit ? 'Change anything below, then save. The location stays where it is.' : 'Fill in what you know. Name, location and a photo are required.'}</p>
          </header>

          <section className="sf-sec" aria-labelledby="sf-sec-basics">
            <h2 id="sf-sec-basics" className="sf-section-title">The basics</h2>
            <DetailsStep draft={draft} set={set} errors={errors} part="main" />
          </section>

          <section className="sf-sec" aria-labelledby="sf-sec-location">
            <h2 id="sf-sec-location" className="sf-section-title">Location</h2>
            <p className="body-14 secondary">{edit ? EDIT_INTRO.location : INTRO.location}</p>
            <LocationStep draft={draft} set={set} errors={errors} edit={edit} nearby={nearby} units={units} onOpenExisting={openExisting} onSuggestLocation={() => setFixLocation(true)} />
          </section>

          <section className="sf-sec" aria-labelledby="sf-sec-about">
            <h2 id="sf-sec-about" className="sf-section-title">About the spot</h2>
            <DetailsStep draft={draft} set={set} errors={errors} part="extra" />
          </section>

          <section className="sf-sec" aria-labelledby="sf-sec-hours">
            <h2 id="sf-sec-hours" className="sf-section-title">Hours and access <span className="secondary sf-optional">(optional)</span></h2>
            <p className="body-14 secondary">{INTRO.hours}</p>
            <div className="sf-step__body" data-field="hours">
              <HoursEditor
                hours={draft.hours}
                onChange={(hours) => set({ hours, hoursSkipped: false })}
                notes={draft.accessNotes}
                onNotesChange={(accessNotes) => set({ accessNotes, hoursSkipped: false })}
                errors={errors}
              />
            </div>
          </section>

          <section className="sf-sec" aria-labelledby="sf-sec-photos">
            <h2 id="sf-sec-photos" className="sf-section-title">Photos</h2>
            <p className="body-14 secondary">{INTRO.photos}</p>
            <PhotosStep items={photoItems} setItems={setPhotoItems} errors={errors} />
          </section>

          {formError && (
            <p className="form-alert" role="alert">
              {formError.message}
              {formError.spotId && <> <Link to={`/spots/${formError.spotId}?review=1`} onClick={() => { clearDraft(user.id); leaving.current = true; }}>Open it and add your review</Link></>}
            </p>
          )}

          <div className="sf-actions" ref={barRef}>
            <div className="sf-actions__inner">
              <button type="submit" className="btn btn--primary sf-actions__main" disabled={busy} aria-busy={busy || undefined}>
                {busy && <LoaderCircle className="spin" aria-hidden="true" />}
                {busy ? (edit ? 'Saving…' : 'Posting…') : edit ? 'Save changes' : 'Post spot'}
              </button>
            </div>
          </div>
        </form>
      )}

      {!single && <section className="sf-step" aria-labelledby="sf-step-title" key={resets}>
        <header className="sf-step__head">
          <p className="sf-step__count label-13">Step {step + 1} of {steps.length}{current.optional ? ' · optional' : ''}</p>
          <h1 id="sf-step-title" className="display-28" tabIndex={-1} ref={headingRef}>{current.label}</h1>
          <p className="body-14 secondary">{(edit ? EDIT_INTRO : INTRO)[current.key]}</p>
        </header>

        {current.key === 'location' && (
          <LocationStep draft={draft} set={set} errors={errors} edit={edit} nearby={nearby} units={units} onOpenExisting={openExisting} onSuggestLocation={() => setFixLocation(true)} />
        )}
        {current.key === 'photos' && <PhotosStep items={photoItems} setItems={setPhotoItems} errors={errors} />}
        {current.key === 'details' && <DetailsStep draft={draft} set={set} errors={errors} />}
        {current.key === 'hours' && (
          <div className="sf-step__body" data-field="hours">
            <HoursEditor
              hours={draft.hours}
              onChange={(hours) => set({ hours, hoursSkipped: false })}
              notes={draft.accessNotes}
              onNotesChange={(accessNotes) => set({ accessNotes, hoursSkipped: false })}
              errors={errors}
            />
          </div>
        )}
        {current.key === 'review' && <ReviewStep draft={draft} set={set} errors={errors} />}
        {current.key === 'preview' && (
          <PreviewStep spot={spot} goTo={goTo} edit={edit} alsoShareTo={draft.alsoShareTo} onShareChange={(alsoShareTo) => set({ alsoShareTo })} errors={errors} units={units} appearance={appearance} />
        )}

        {formError && (
          <p className="form-alert" role="alert">
            {formError.message}
            {formError.spotId && <> <Link to={`/spots/${formError.spotId}?review=1`} onClick={() => { clearDraft(user.id); leaving.current = true; }}>Open it and add your review</Link></>}
          </p>
        )}
      </section>}

      {!single && <div className="sf-actions" ref={barRef}>
        <div className="sf-actions__inner">
          {step > 0 ? (
            <button type="button" className="btn btn--secondary" onClick={back} disabled={busy}>Back</button>
          ) : <span />}
          <div className="sf-actions__end">
            {current.optional && !edit && (
              <button type="button" className="btn btn--ghost" onClick={skip}>Skip</button>
            )}
            {isLast ? (
              <button type="button" className="btn btn--primary sf-actions__main" onClick={edit ? save : post} disabled={busy} aria-busy={busy || undefined}>
                {busy && <LoaderCircle className="spin" aria-hidden="true" />}
                {busy ? (edit ? 'Saving…' : 'Posting…') : edit ? 'Save changes' : 'Post spot'}
              </button>
            ) : (
              <button type="button" className="btn btn--primary sf-actions__main" onClick={next} disabled={waitingForCheck} aria-busy={waitingForCheck || undefined}>
                {waitingForCheck ? <><LoaderCircle className="spin" aria-hidden="true" />Checking…</> : 'Next'}
              </button>
            )}
          </div>
        </div>
      </div>}

      {dupeAsk && (
        <Modal title="Is this the same place?" onClose={() => setDupeAsk(null)} size="sm">
          <SameSpotQuestion
            nearby={dupeAsk}
            cleared={draft.dupesCleared}
            units={units}
            onOpen={(s) => { setDupeAsk(null); openExisting(s); }}
            onClear={(ids) => {
              set({ dupesCleared: [...new Set([...draft.dupesCleared, ...ids])] });
              setDupeAsk(null);
              show(step + 1);
            }}
          />
        </Modal>
      )}
      {fixLocation && original && (
        <LocationFixDialog spot={original} onClose={() => setFixLocation(false)} onSent={(_, message) => { setFixLocation(false); toast(message); }} />
      )}
      {blocker.state === 'blocked' && (
        <ConfirmDialog
          title={edit ? 'Leave without saving?' : 'Leave this spot?'}
          confirmLabel="Discard"
          cancelLabel="Keep editing"
          danger
          onConfirm={discard}
          onCancel={() => blocker.reset()}
        >
          <p>{edit ? 'Your changes to this spot haven’t been saved. Discard them?' : isOn('spotDrafts') ? `Your draft is saved on this device for now. Discard deletes it${draft.photos.length ? ', including the photos you added' : ''}.` : `What you’ve entered${draft.photos.length ? ', including the photos you added,' : ''} will be lost. Discard it?`}</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
