import { useEffect, useLayoutEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Bookmark, BookmarkCheck, MapPin, Star } from 'lucide-react';
import AppShell from '../components/AppShell.jsx';
import Avatar from '../components/Avatar.jsx';
import { EmptyState, ErrorState } from '../components/States.jsx';
import { useToast } from '../components/Toast.jsx';
import { useAuth } from '../auth/AuthContext.jsx';
import { api, cached } from '../lib/api.js';
import { FEATURE_LABELS } from '../lib/spots.js';
import { formatDate } from '../lib/format.js';
import SpotPhoto, { PhotoCredit, creditName } from '../components/discover/SpotPhoto.jsx';
import { RatingLine, placeLine } from '../components/discover/SpotCard.jsx';
import { consumeOpened, useEventLog } from '../components/discover/useEventLog.js';
import { knownPosition } from '../components/discover/position.js';
import { discoverHref, patchRememberedSpot } from '../components/discover/feedMemory.js';
import '../styles/discover.css';

const FEATURE_ORDER = ['quiet', 'outlets', 'wifi', 'group', 'late'];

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
  const [shown, setShown] = useState(0); // which photo is large

  // Opening a spot from far down the feed shouldn't land halfway down this page.
  useLayoutEffect(() => { window.scrollTo(0, 0); }, [id]);

  useEffect(() => {
    const ctrl = new AbortController();
    setShown(0);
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

  const photos = spot.photos?.length ? spot.photos : spot.photo ? [spot.photo] : [];
  const main = photos[shown] || null;
  const features = FEATURE_ORDER.filter((f) => spot.features?.includes(f));
  const place = placeLine(spot, units);
  const ratio = main?.width && main?.height ? main.height / main.width : 0.6;

  return (
    <AppShell>
      <article className="container container--narrow sd">
        {back}

        <figure className="sd__figure">
          <div className="sd__photo" style={{ '--r': Math.min(Math.max(ratio, 0.4), 1.5) }}>
            <SpotPhoto photo={main} category={spot.category} ratio={main ? Math.min(Math.max(ratio, 0.4), 1.5) : 0.5} credit={false} eager />
          </div>
          {main && (
            <figcaption className="sd__credit">
              {main.isPlaceholder && <span className="sd__similar">Photo of a similar place, not this exact spot.</span>}
              <span>
                {main.credit ? `Photo: ${creditName(main.credit)}` : 'Photo'}
                {main.license ? ` · ${main.license}` : ''}
                {main.sourceUrl && (
                  <>
                    {' · '}
                    <a href={main.sourceUrl} target="_blank" rel="noreferrer noopener">Source</a>
                  </>
                )}
              </span>
            </figcaption>
          )}
          {photos.length > 1 && (
            <ul className="sd__strip" aria-label="More photos">
              {photos.map((p, i) => (
                <li key={p.url}>
                  <button type="button" className="sd__thumb" aria-current={i === shown || undefined} aria-label={`Show photo ${i + 1} of ${photos.length}`} onClick={() => setShown(i)}>
                    <SpotPhoto photo={p} category={spot.category} ratio={0.75} credit={false} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </figure>

        <header className="sd__head">
          <h1 className="display-28 break-anywhere">{spot.name}</h1>
          <p className="sd__meta">
            <RatingLine spot={spot} />
            {place && <span>{place}</span>}
          </p>
          <p className="sd__hours">
            <span className={`dstatus ${spot.open?.status === 'open' ? 'is-open' : 'is-closed'}`}>{spot.open?.label || 'Hours not listed'}</span>
            {spot.hours && spot.open?.status !== 'unknown' && <span className="secondary"> · {spot.hours}</span>}
            {spot.hours && spot.open?.status === 'unknown' && <span className="secondary"> · Listed as “{spot.hours}”</span>}
          </p>
        </header>

        <div className="row wrap sd__actions">
          <button type="button" className={`btn ${spot.saved ? 'btn--secondary' : 'btn--primary'}`} onClick={toggleSave}>
            {spot.saved ? <BookmarkCheck aria-hidden="true" /> : <Bookmark aria-hidden="true" />}
            {spot.saved ? 'Saved' : 'Save'}
          </button>
          <Link to={`/map?spot=${spot.id}`} className="btn btn--secondary">
            <MapPin aria-hidden="true" />
            Show on map
          </Link>
        </div>

        <dl className="sd__facts">
          {features.length > 0 && (
            <div>
              <dt>Good for</dt>
              <dd>
                <ul className="dtags">
                  {features.map((f) => <li key={f} className="dtag">{FEATURE_LABELS[f]}</li>)}
                </ul>
              </dd>
            </div>
          )}
          {spot.address && (
            <div>
              <dt>Address</dt>
              <dd className="break-anywhere">{spot.address}</dd>
            </div>
          )}
          {spot.note && (
            <div>
              <dt>Note</dt>
              <dd className="break-anywhere">{spot.note}</dd>
            </div>
          )}
        </dl>

        <section className="sd__reviews" aria-labelledby="reviews-title">
          <h2 id="reviews-title" className="display-20">
            Reviews {spot.ratingCount > 0 && <span className="secondary sd__count">{spot.ratingCount}</span>}
          </h2>
          {spot.reviews?.length ? (
            <ul className="sd__review-list">
              {spot.reviews.map((r) => (
                <li key={r.id} className="review">
                  <Avatar person={r.user || { avatar: { color: 'slate', initials: '?' } }} size={32} />
                  <div className="stack-1 sd__review-body">
                    <p className="row wrap sd__review-head">
                      {r.user ? <Link to={`/u/${r.user.username}`} className="medium sd__reviewer">{r.user.name}</Link> : <span className="medium">Anonymous student</span>}
                      <span className="stars" role="img" aria-label={`${r.rating} out of 5 stars`}>
                        {[1, 2, 3, 4, 5].map((n) => <Star key={n} className={n <= r.rating ? '' : 'is-empty'} aria-hidden="true" />)}
                      </span>
                      <time className="label-12 secondary" dateTime={r.at}>{formatDate(r.at, appearance)}</time>
                    </p>
                    {r.text && <p className="body-14 break-anywhere">{r.text}</p>}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="body-14 secondary">No reviews yet.</p>
          )}
        </section>
      </article>
    </AppShell>
  );
}
