import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Bookmark, BookmarkCheck, MapPin, Pencil, Trash2 } from 'lucide-react';
import AppShell from '../components/AppShell.jsx';
import { ConfirmDialog } from '../components/Modal.jsx';
import { EmptyState, ErrorState } from '../components/States.jsx';
import { useToast } from '../components/Toast.jsx';
import { useAuth } from '../auth/AuthContext.jsx';
import { api, cached, clearApiCache } from '../lib/api.js';
import { hasHours, relativeDay } from '../lib/spots.js';
import { consumeOpened, useEventLog } from '../components/discover/useEventLog.js';
import { knownPosition } from '../components/discover/position.js';
import { discoverHref, patchRememberedSpot } from '../components/discover/feedMemory.js';
import HoursSuggest from '../components/spots/HoursSuggest.jsx';
// Posting Phase B (P-Spot UI): the details body is shared with the spot form's preview; fixes, edit/delete,
// writing a review, Discussions and comments are added below.
import SpotDetailsView, { ReviewList } from '../components/spots/SpotDetailsView.jsx';
import { ClosedDialog, FeaturesFixDialog, LocationFixDialog, PhotosAddDialog, SuggestFixMenu } from '../components/spots/SuggestFix.jsx';
import { SpotComments, SpotDiscussions } from '../components/spots/SpotTalk.jsx';
import { StarPicker } from '../components/spots/FormSteps.jsx';
import '../styles/discover.css';
import '../styles/spot-form.css';

function spotPath(id) {
  const pos = knownPosition();
  return pos ? `/spots/${id}?lat=${pos.lat.toFixed(4)}&lng=${pos.lng.toFixed(4)}` : `/spots/${id}`;
}

/** Time on the page while it's actually visible, logged once as 'dwell' when the student leaves. */
function useDwell(spotId, ready, log, flush) {
  useEffect(() => {
    if (!ready) return undefined;
    let total = 0;
    let since = document.visibilityState === 'visible' ? performance.now() : null;
    let sent = false;
    const pause = () => { if (since != null) { total += performance.now() - since; since = null; } };
    const onVis = () => { if (document.visibilityState === 'hidden') pause(); else if (since == null) since = performance.now(); };
    const send = () => {
      if (sent) return;
      sent = true;
      pause();
      if (total >= 500) { log('dwell', spotId, { ms: Math.round(total) }); flush(true); }
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', send);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', send);
      send();
    };
  }, [spotId, ready, log, flush]);
}

export default function SpotDetails() {
  const { id } = useParams();
  const { user } = useAuth();
  const toast = useToast();
  const units = user.settings?.map?.units || 'mi';
  const appearance = user.settings?.appearance || {};
  const [state, setState] = useState(() => {
    const hit = cached(spotPath(id));
    return hit ? { status: 'ready', spot: hit.spot } : { status: 'loading', spot: null };
  });
  const [attempt, setAttempt] = useState(0);
  const [fixing, setFixing] = useState(null); // 'hours' | 'photos' | 'features' | 'closed' | 'location'
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();

  // Opening a spot from far down the feed shouldn't land halfway down this page.
  useLayoutEffect(() => { window.scrollTo(0, 0); }, [id]);

  useEffect(() => {
    const ctrl = new AbortController();
    if (!cached(spotPath(id))) setState({ status: 'loading', spot: null });
    api(spotPath(id), { signal: ctrl.signal })
      .then((d) => setState({ status: 'ready', spot: d.spot }))
      .catch((err) => {
        if (err.name === 'AbortError') return;
        setState((s) => (s.status === 'ready' && s.spot?.id === id ? s : { status: err.status === 404 ? 'missing' : 'error', spot: null, error: err.message }));
      });
    return () => ctrl.abort();
  }, [id, attempt]);

  const spot = state.status === 'ready' ? state.spot : null;
  useEffect(() => {
    document.title = spot ? `${spot.name} · CalSpots` : 'Spot · CalSpots';
  }, [spot]);

  const { log, flush } = useEventLog('details');
  const loaded = !!spot && spot.id === id;
  useEffect(() => {
    if (loaded && !consumeOpened(id)) log('open', id);
  }, [loaded, id, log]);
  useDwell(id, loaded, log, flush);

  const toggleSave = async () => {
    const was = spot.saved;
    setState((s) => ({ ...s, spot: { ...s.spot, saved: !was } }));
    patchRememberedSpot(spot.id, { saved: !was });
    try {
      await api(`/me/saved/${spot.id}`, { method: was ? 'DELETE' : 'PUT' });
      toast(was ? `Removed ${spot.name} from saved` : `Saved ${spot.name}`);
    } catch (err) {
      setState((s) => ({ ...s, spot: { ...s.spot, saved: was } }));
      patchRememberedSpot(spot.id, { saved: was });
      toast(err.message);
    }
  };

  /** A fix went through: show the spot the server sent back, with "Updated by you just now" when it applied. */
  const fixed = (field) => (d, message) => {
    setFixing(null);
    if (d?.edit?.status === 'applied' && d.spot) {
      setState((s) => ({ ...s, spot: { ...s.spot, ...d.spot, photo: d.spot.photos?.[0] || s.spot.photo, open: undefined, updated: { field, at: new Date().toISOString(), by: { username: user.username } } } }));
      clearApiCache();
    }
    toast(message);
  };

  const removeSpot = async () => {
    setDeleting(true);
    try {
      const d = await api(`/spots/${spot.id}`, { method: 'DELETE' });
      clearApiCache();
      toast(d.hidden ? `${spot.name} is hidden. Other students’ reviews of it are kept.` : `${spot.name} is deleted.`);
      navigate(discoverHref(), { replace: true });
    } catch (err) {
      setDeleting(false);
      setConfirmDelete(false);
      toast(err.message);
    }
  };

  const back = (
    <Link to={discoverHref()} className="sd__back">
      <ArrowLeft aria-hidden="true" />
      Discover
    </Link>
  );

  if (state.status === 'loading') {
    return (
      <AppShell>
        <div className="container container--narrow sd" aria-busy="true" aria-label="Loading spot">
          {back}
          <span className="skeleton sd__photo-skel" />
          <div className="stack-2">
            <span className="skeleton skeleton--title" style={{ height: 28, width: '55%' }} />
            <span className="skeleton skeleton--line" />
            <span className="skeleton skeleton--short" />
          </div>
        </div>
      </AppShell>
    );
  }

  if (state.status === 'missing' || state.status === 'error') {
    return (
      <AppShell>
        <div className="container container--narrow sd">
          {back}
          {state.status === 'missing' ? (
            <EmptyState title="We couldn’t find that spot" action={<Link to="/discover" className="btn btn--secondary">Back to Discover</Link>}>
              It may have been removed, or the link is missing a character.
            </EmptyState>
          ) : (
            <ErrorState title="This spot didn’t load" onRetry={() => setAttempt((n) => n + 1)}>{state.error}</ErrorState>
          )}
        </div>
      </AppShell>
    );
  }

  const structured = hasHours(spot.hours);
  const wantsReview = params.get('review') === '1';
  const myReview = spot.reviews?.find((r) => r.user?.username === user.username) || null;

  return (
    <AppShell>
      <article className="container container--narrow sd">
        {back}

        {spot.status === 'hidden' && (
          <p className="sd-hidden" role="status">Only you can see this spot. It’s hidden from everyone else because you deleted it after other students reviewed it, or a moderator is checking it.</p>
        )}

        <SpotDetailsView spot={spot} units={units} onAddHours={() => setFixing('hours')} />

        <div className="row wrap sd__actions">
          <button type="button" className={`btn ${spot.saved ? 'btn--secondary' : 'btn--primary'}`} onClick={toggleSave}>
            {spot.saved ? <BookmarkCheck aria-hidden="true" /> : <Bookmark aria-hidden="true" />}
            {spot.saved ? 'Saved' : 'Save'}
          </button>
          <Link to={`/map?spot=${spot.id}`} className="btn btn--secondary">
            <MapPin aria-hidden="true" />
            Show on map
          </Link>
          {spot.isMine ? (
            <Link to={`/spots/${spot.id}/edit`} className="btn btn--secondary">
              <Pencil aria-hidden="true" />
              Edit spot
            </Link>
          ) : null}
          <SuggestFixMenu hasHours={structured} onPick={setFixing} />
          {spot.isMine && (
            <button type="button" className="btn btn--ghost sd__delete" onClick={() => setConfirmDelete(true)}>
              <Trash2 aria-hidden="true" />
              Delete
            </button>
          )}
        </div>

        {spot.updated?.at && (
          <p className="sd__updated">
            Updated{spot.updated.by ? <> by <Link to={`/u/${spot.updated.by.username}`}>@{spot.updated.by.username}</Link></> : ''} {relativeDay(spot.updated.at)}
          </p>
        )}

        <section className="sd__reviews" id="reviews" aria-labelledby="reviews-title">
          <div className="sd-section-head">
            <h2 id="reviews-title" className="display-20">
              Reviews {spot.ratingCount > 0 && <span className="secondary sd__count">{spot.ratingCount}</span>}
            </h2>
          </div>
          <ReviewComposer
            key={`${spot.id}:${myReview?.id || 'new'}`}
            spot={spot}
            mine={myReview}
            startOpen={wantsReview}
            onDone={() => {
              if (wantsReview) { params.delete('review'); setParams(params, { replace: true }); }
              clearApiCache();
              setAttempt((n) => n + 1);
            }}
          />
          <ReviewList reviews={spot.reviews} appearance={appearance} empty="No reviews yet. Be the first to say what it’s like." />
        </section>

        <SpotDiscussions spot={spot} />
        <SpotComments spot={spot} />

        {fixing === 'hours' && <HoursSuggest spot={spot} onClose={() => setFixing(null)} onSaved={(next) => fixed('hours')({ edit: { status: 'applied' }, spot: next }, 'Thanks. The hours are updated.')} />}
        {fixing === 'features' && <FeaturesFixDialog spot={spot} onClose={() => setFixing(null)} onSent={fixed('features')} />}
        {fixing === 'photos' && <PhotosAddDialog spot={spot} onClose={() => setFixing(null)} onSent={fixed('photos')} />}
        {fixing === 'closed' && <ClosedDialog spot={spot} onClose={() => setFixing(null)} onSent={fixed('closed')} />}
        {fixing === 'location' && <LocationFixDialog spot={spot} onClose={() => setFixing(null)} onSent={fixed('location')} />}
        {confirmDelete && (
          <ConfirmDialog
            title={`Delete ${spot.name}?`}
            confirmLabel="Delete spot"
            danger
            busy={deleting}
            onConfirm={removeSpot}
            onCancel={() => setConfirmDelete(false)}
          >
            <p>It comes off the map, Discover and search, along with your review.</p>
            <p>If other students have reviewed it, it’s hidden instead of deleted, so their reviews aren’t lost. You’ll still be able to see it.</p>
          </ConfirmDialog>
        )}
      </article>
    </AppShell>
  );
}

/**
 * "Write a review" on Spot details (POST /api/spots/:id/reviews; one per student, sending again updates it).
 * Opens by itself when the form's duplicate check sent the student here (?review=1).
 */
function ReviewComposer({ spot, mine, startOpen, onDone }) {
  const toast = useToast();
  const [open, setOpen] = useState(startOpen);
  const [rating, setRating] = useState(mine?.rating || 0);
  const [text, setText] = useState(mine?.text || '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const boxRef = useRef(null);
  useEffect(() => {
    if (startOpen) requestAnimationFrame(() => boxRef.current?.scrollIntoView({ block: 'center' }));
  }, [startOpen]);

  if (!open) {
    return (
      <div>
        <button type="button" className="btn btn--secondary btn--sm" onClick={() => setOpen(true)}>{mine ? 'Edit your review' : 'Write a review'}</button>
      </div>
    );
  }
  const submit = async (e) => {
    e.preventDefault();
    if (!rating) { setError('Pick 1 to 5 stars.'); return; }
    setBusy(true);
    setError('');
    try {
      await api(`/spots/${spot.id}/reviews`, { method: 'POST', body: { rating, text: text.trim() } });
      toast(mine ? 'Your review is updated.' : 'Thanks for the review.');
      setOpen(false);
      setBusy(false);
      onDone();
    } catch (err) {
      setError(err.fields?.rating || err.fields?.text || err.message);
      setBusy(false);
    }
  };
  return (
    <form className="sd-review-form" onSubmit={submit} noValidate ref={boxRef}>
      <p className="label-14-strong" id="sd-rate-label">{mine ? 'Your review' : `Review ${spot.name}`}</p>
      <StarPicker value={rating} onChange={(n) => { setRating(n); setError(''); }} labelledBy="sd-rate-label" invalid={!!error && !rating} />
      <div className="field">
        <label className="field__label" htmlFor="sd-review-text">Short review <span className="secondary">(optional)</span></label>
        <textarea id="sd-review-text" className="textarea" rows={3} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} placeholder="How was it to study here?" />
      </div>
      {error && <p className="field__hint field__hint--error" role="alert">{error}</p>}
      <div className="row wrap">
        <button type="submit" className="btn btn--primary" disabled={busy} aria-busy={busy || undefined}>{busy ? 'Posting…' : mine ? 'Update review' : 'Post review'}</button>
        <button type="button" className="btn btn--ghost" onClick={() => setOpen(false)} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}
