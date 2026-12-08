import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { Check, LoaderCircle, Search, X } from 'lucide-react';
import AppShell from '../components/AppShell.jsx';
import { EmptyState, ErrorState } from '../components/States.jsx';
import { useToast } from '../components/Toast.jsx';
import { useAuth } from '../auth/AuthContext.jsx';
import { api, cached } from '../lib/api.js';
import Masonry, { MasonrySkeleton } from '../components/discover/Masonry.jsx';
import SpotCard from '../components/discover/SpotCard.jsx';
import { isOn } from '../lib/features.js';
import { ActivityCard, CollectionCard, GroupSessionCard } from '../components/discover/FeedCards.jsx';
import TypePrompt from '../components/discover/TypePrompt.jsx';
import { markOpened, useEventLog, useImpressions } from '../components/discover/useEventLog.js';
import { getViewerPosition, knownPosition, locationAllowed } from '../components/discover/position.js';
import { lastCollection, recallFeed, rememberFeed } from '../components/discover/feedMemory.js';
import { CATEGORY_LABELS, COMPUTED_LABELS, DISCOVER_CHIPS, FEATURE_LABELS } from '../lib/spots.js';
import { FILTER_KEYS, migrateFilter } from '@shared/taxonomy.js';
import '../styles/discover.css';

// All, Libraries, Cafes, Outdoor, Silent, Outlets, Open now, Open late, Near me (shared/taxonomy.js).
const CHIPS = DISCOVER_CHIPS;
// Filters a collection can turn on that have no chip of their own ("Room for a group" opens with Talking allowed).
// They show as an extra removable chip while on, so the student can see and clear them.
const EXTRA_FILTERS = Object.fromEntries(
  FILTER_KEYS.filter((k) => !CHIPS.some((c) => c.id === k)).map((k) => [k, FEATURE_LABELS[k] || CATEGORY_LABELS[k] || COMPUTED_LABELS[k] || k])
);
const CHIP_IDS = [...CHIPS.map((c) => c.id), ...Object.keys(EXTRA_FILTERS)];
const filterLabel = (id) => CHIPS.find((c) => c.id === id)?.label || EXTRA_FILTERS[id] || id;
/** Filters from a URL or a collection: old names (quiet, group, late) become the new keys; unknown ones drop. */
const knownFilters = (list) => [...new Set(list.map(migrateFilter))].filter((f) => CHIP_IDS.includes(f));
const PAGE = 18;

const round = (n) => Math.round(n * 1e4) / 1e4;
function feedPath({ filters, q, pos }, cursor) {
  const p = new URLSearchParams();
  if (filters.length) p.set('filters', filters.join(','));
  if (q) p.set('q', q);
  if (pos) { p.set('lat', String(round(pos.lat))); p.set('lng', String(round(pos.lng))); }
  p.set('limit', String(PAGE));
  if (cursor) p.set('cursor', cursor);
  return `/discover?${p}`;
}

const fetchFeed = (path, signal) => api(path, { signal });

const promptKey = (user) => `cs-discover-types-dismissed:${user.id || user.username}`;

export default function Discover() {
  const { user, updateUser } = useAuth();
  const toast = useToast();
  const units = user.settings?.map?.units || 'mi';
  const privacy = user.settings?.privacy || {};
  const [params, setParams] = useSearchParams();
  const location = useLocation();

  // While FEATURES.filters is off the chips are hidden and any ?f= in the URL (or saved collection) is ignored.
  const filtersOn = isOn('filters');
  const filters = useMemo(() => (filtersOn ? knownFilters((params.get('f') || '').split(',')) : []), [params, filtersOn]);
  const urlQ = params.get('q') || '';
  const [qInput, setQInput] = useState(urlQ);
  const [fromCollection, setFromCollection] = useState(() => (params.get('f') ? lastCollection() : ''));

  // Location: used when Near me is on, or quietly when the browser already allows it (for distances).
  const distancesOn = isOn('distances'); // off: never read or ask for the location just to compute distances
  const [pos, setPos] = useState(() => (distancesOn ? knownPosition() : null));
  const [locReady, setLocReady] = useState(() => !distancesOn || !!knownPosition() || privacy.sortByDistance === false);
  const [locating, setLocating] = useState(false);
  const [locMsg, setLocMsg] = useState('');

  // Always builds on the URL as it is now (not as it was when a slow location request started).
  // next.filters may be a list or a function of the current list.
  const setParamsRef = useRef(setParams);
  setParamsRef.current = setParams;
  const updateParams = useCallback((next) => {
    const prev = new URLSearchParams(window.location.search);
    const p = new URLSearchParams(prev);
    if ('filters' in next) {
      const cur = knownFilters((prev.get('f') || '').split(','));
      const list = typeof next.filters === 'function' ? next.filters(cur) : next.filters;
      if (list.length) p.set('f', list.join(',')); else p.delete('f');
    }
    if ('q' in next) { if (next.q) p.set('q', next.q); else p.delete('q'); }
    setParamsRef.current(p, { replace: true, preventScrollReset: true, viewTransition: false });
  }, []);

  useEffect(() => { document.title = 'Discover · CalSpots'; }, []);

  useEffect(() => {
    if (locReady) return undefined;
    let done = false;
    const finish = (p) => { if (done) return; done = true; if (p) setPos(p); setLocReady(true); };
    const fallback = setTimeout(() => finish(null), 2500); // never hold the feed back for long
    locationAllowed().then((ok) => {
      if (!ok) return finish(null);
      return getViewerPosition({ precise: privacy.preciseLocation }).then(finish, () => finish(null));
    });
    return () => { done = true; clearTimeout(fallback); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Search waits for a pause in typing.
  useEffect(() => {
    const q = qInput.trim();
    if (q === urlQ) return undefined;
    const t = setTimeout(() => { setFromCollection(''); updateParams({ q }); }, 300);
    return () => clearTimeout(t);
  }, [qInput]); // eslint-disable-line react-hooks/exhaustive-deps

  const query = useMemo(() => ({ filters, q: urlQ, pos: pos && (filters.includes('near_me') || privacy.sortByDistance !== false) ? pos : null }), [filters, urlQ, pos, privacy.sortByDistance]);
  const firstPath = feedPath(query);

  // Feed state
  const [feed, setFeed] = useState(() => {
    const back = recallFeed(firstPath);
    if (back) return { ...back.feed, status: 'ready', restored: true, scrollY: back.scrollY };
    const hit = cached(firstPath);
    if (hit) return { status: 'ready', key: firstPath, cards: hit.cards, nextCursor: hit.nextCursor, viewer: hit.viewer, hidden: new Set() };
    return { status: 'loading', key: '', cards: [], nextCursor: null, viewer: null, hidden: new Set() };
  });
  const [more, setMore] = useState('idle'); // 'idle' | 'loading' | 'error'
  const [attempt, setAttempt] = useState(0);
  const feedRef = useRef(feed);
  feedRef.current = feed;

  useEffect(() => {
    if (!locReady) return undefined;
    if (feed.restored && feed.key === firstPath && !attempt) return undefined;
    const ctrl = new AbortController();
    setFeed((f) => (f.cards.length && f.status !== 'error' ? { ...f, status: 'refreshing' } : { ...f, status: 'loading' }));
    setMore('idle');
    fetchFeed(firstPath, ctrl.signal)
      .then((d) => {
        setFeed({ status: 'ready', key: firstPath, cards: d.cards, nextCursor: d.nextCursor, viewer: d.viewer, hidden: new Set() });
      })
      .catch((err) => {
        if (err.name === 'AbortError') return;
        if (err.code === 'location_needed') {
          setLocMsg('Near me needs your location. Turn it on and try again.');
          updateParams({ filters: (cur) => cur.filter((f) => f !== 'near_me') });
          return;
        }
        setFeed((f) => ({ ...f, status: 'error', error: err.message }));
      });
    return () => ctrl.abort();
  }, [firstPath, locReady, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadMore = useCallback(() => {
    const f = feedRef.current;
    if (!f.nextCursor || f.status !== 'ready') return;
    setMore('loading');
    const key = f.key;
    fetchFeed(feedPath(query, f.nextCursor))
      .then((d) => {
        setFeed((cur) => {
          if (cur.key !== key) return cur;
          const have = new Set(cur.cards.map((c) => c.id));
          return { ...cur, cards: [...cur.cards, ...d.cards.filter((c) => !have.has(c.id))], nextCursor: d.nextCursor };
        });
        setMore('idle');
      })
      .catch(() => setMore('error'));
  }, [query]);

  // Infinite scroll: a marker under the grid; while it's near the screen, keep loading pages.
  const sentinel = useRef(null);
  const [nearEnd, setNearEnd] = useState(false);
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return undefined;
    const io = new IntersectionObserver(([e]) => setNearEnd(e.isIntersecting), { rootMargin: '0px 0px 900px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [feed.status === 'loading']); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (nearEnd && more === 'idle' && feed.status === 'ready' && feed.nextCursor) loadMore();
  }, [nearEnd, more, feed.status, feed.nextCursor, feed.cards.length, loadMore]);

  // Come back to the same place after opening a spot.
  useEffect(() => {
    if (feed.restored && feed.scrollY) {
      const y = feed.scrollY;
      // Wait (a few frames at most) until the grid is tall enough to scroll that far.
      let tries = 0;
      const go = () => {
        const room = document.documentElement.scrollHeight - window.innerHeight;
        if (room >= y || tries++ > 30) { window.scrollTo(0, Math.min(y, room)); scrollRef.current = window.scrollY; return; }
        requestAnimationFrame(go);
      };
      requestAnimationFrame(go);
    } else {
      window.scrollTo(0, 0);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const fromCollectionRef = useRef(fromCollection);
  fromCollectionRef.current = fromCollection;
  // Scroll position, tracked as you go: by the time this page's unmount cleanup runs, the next
  // page has already scrolled the window back to the top.
  const scrollRef = useRef(0);
  useEffect(() => {
    const onScroll = () => { scrollRef.current = window.scrollY; };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  const searchRef = useRef(location.search);
  searchRef.current = location.search;
  useEffect(() => () => {
    const f = feedRef.current;
    if (f.status === 'ready' || f.status === 'refreshing') {
      rememberFeed({ key: f.key, scrollY: scrollRef.current, feed: { ...f, status: 'ready', restored: false }, fromCollection: fromCollectionRef.current, search: searchRef.current });
    }
  }, []);

  // Tracking
  const { log } = useEventLog('discover');
  const trackImpression = useImpressions(log);

  const setHidden = (id, on) => setFeed((f) => {
    const hidden = new Set(f.hidden);
    if (on) hidden.add(id); else hidden.delete(id);
    return { ...f, hidden };
  });
  const onHide = async (spot) => {
    setHidden(spot.id, true);
    try {
      await api(`/spots/${spot.id}/hide`, { method: 'POST' });
    } catch (err) {
      setHidden(spot.id, false);
      toast(err.message);
    }
  };
  const onUndoHide = async (spot) => {
    setHidden(spot.id, false);
    try {
      await api(`/spots/${spot.id}/hide`, { method: 'DELETE' });
    } catch (err) {
      setHidden(spot.id, true);
      toast(err.message);
    }
  };

  const onOpen = (spot) => {
    log('open', spot.id);
    markOpened(spot.id);
  };

  // Filters
  const toggleChip = async (id) => {
    setFromCollection('');
    setLocMsg('');
    if (id !== 'near_me' || filters.includes('near_me')) {
      updateParams({ filters: (cur) => (cur.includes(id) ? cur.filter((f) => f !== id) : [...cur, id]) });
      return;
    }
    if (pos) { updateParams({ filters: (cur) => (cur.includes('near_me') ? cur : [...cur, 'near_me']) }); return; }
    setLocating(true);
    try {
      const p = await getViewerPosition({ precise: privacy.preciseLocation, prompt: true });
      setPos(p);
      updateParams({ filters: (cur) => (cur.includes('near_me') ? cur : [...cur, 'near_me']) });
    } catch (err) {
      setLocMsg(err.message);
    } finally {
      setLocating(false);
    }
  };
  const clearAll = () => { setFromCollection(''); setLocMsg(''); setQInput(''); updateParams({ filters: [], q: '' }); };

  const applyCollection = (c) => {
    const next = knownFilters(c.filters).filter((f) => f !== 'near_me' || pos);
    setQInput('');
    updateParams({ filters: next, q: '' });
    setFromCollection(c.title);
    window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.hasAttribute('data-reduce-motion') ? 'auto' : 'smooth' });
  };

  // New-student prompt
  const [promptOff, setPromptOff] = useState(() => {
    try { return localStorage.getItem(promptKey(user)) === '1'; } catch { return false; }
  });
  const dismissPrompt = () => {
    setPromptOff(true);
    try { localStorage.setItem(promptKey(user), '1'); } catch { /* private mode */ }
  };
  const showPrompt = feed.viewer?.isNew && !promptOff && !filters.length && !urlQ;

  const filtered = filters.length > 0 || !!urlQ;
  const items = feed.cards.filter((c) => c.type !== 'collection' || isOn('discoverCollections')).map((c, i) => ({ key: c.id, node: renderCard(c, i) }));

  function renderCard(c, i) {
    if (c.type === 'spot') {
      return (
        <SpotCard
          card={c}
          units={units}
          hidden={feed.hidden.has(c.spot.id)}
          onHide={isOn('hideSpots') ? onHide : undefined}
          onUndoHide={onUndoHide}
          onOpen={onOpen}
          trackImpression={trackImpression}
          eagerPhoto={i < 6}
        />
      );
    }
    if (c.type === 'collection') return !isOn('discoverCollections') ? null : <CollectionCard collection={c.collection} onApply={applyCollection} />;
    if (c.type === 'friend_activity') return !isOn('friends') ? null : <ActivityCard activity={c.activity} onOpen={onOpen} />;
    if (c.type === 'group_session') return !isOn('groups') ? null : <GroupSessionCard session={c.session} onOpen={onOpen} />;
    return null;
  }

  const summary = (() => {
    if (feed.status !== 'ready' && feed.status !== 'refreshing') return '';
    if (fromCollection) return fromCollection;
    if (urlQ && filters.length) return `Results for “${urlQ}” with ${filters.length === 1 ? '1 filter' : `${filters.length} filters`}`;
    if (urlQ) return `Results for “${urlQ}”`;
    if (filters.length) return filters.map(filterLabel).join(', ');
    return '';
  })();

  return (
    <AppShell>
      <div className="container discover">
        <header className="discover__head">
          <h1 className="display-28">Discover</h1>
          <p className="body-14 secondary">{isOn('saved') ? 'Study spots picked from what you save, rate and open, plus what’s popular on campus.' : 'Study spots picked from what you rate and open, plus what’s popular on campus.'}</p>
        </header>

        <div className="discover__controls">
          <div className="search discover__search">
            <Search aria-hidden="true" />
            <label htmlFor="discover-search" className="visually-hidden">Search spots</label>
            <input
              id="discover-search"
              className="input"
              type="search"
              value={qInput}
              onChange={(e) => setQInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { setFromCollection(''); updateParams({ q: qInput.trim() }); } }}
              placeholder="Search by name, or try “silent”"
              autoComplete="off"
              enterKeyHint="search"
            />
          </div>
          {filtersOn && <div className="dchips" role="group" aria-label="Filters">
            <button type="button" className="pill" aria-pressed={!filters.length} onClick={() => { setFromCollection(''); setLocMsg(''); updateParams({ filters: [] }); }}>
              <Check className="pill__check" aria-hidden="true" />
              All
            </button>
            {CHIPS.map((c) => (
              <button
                key={c.id}
                type="button"
                className="pill"
                aria-pressed={filters.includes(c.id)}
                aria-busy={(c.id === 'near_me' && locating) || undefined}
                onClick={() => toggleChip(c.id)}
                disabled={c.id === 'near_me' && locating}
              >
                {c.id === 'near_me' && locating ? <LoaderCircle className="spin pill__spin" aria-hidden="true" /> : <Check className="pill__check" aria-hidden="true" />}
                {c.label}
              </button>
            ))}
            {filters.filter((f) => EXTRA_FILTERS[f]).map((f) => (
              <button key={f} type="button" className="pill dchip-extra" aria-pressed="true" aria-label={`Remove filter: ${EXTRA_FILTERS[f]}`} onClick={() => toggleChip(f)}>
                {EXTRA_FILTERS[f]}
                <X className="dchip-extra__x" aria-hidden="true" />
              </button>
            ))}
          </div>}
          {locMsg && (
            <p className="dnote" role="status">
              {locMsg}
              <button type="button" className="dnote__x" onClick={() => setLocMsg('')}>Dismiss</button>
            </p>
          )}
        </div>

        {showPrompt && isOn('discoverPicker') && (
          <TypePrompt
            initial={feed.viewer?.spotTypes || []}
            toast={toast}
            onDismiss={dismissPrompt}
            onSaved={(u) => { if (u) updateUser(u); dismissPrompt(); setAttempt((n) => n + 1); }}
          />
        )}

        {summary && (
          <div className="discover__summary">
            <p className="label-13" aria-live="polite">{fromCollection ? <>Showing <span className="medium">{summary}</span></> : summary}</p>
            <button type="button" className="btn btn--ghost btn--sm" onClick={clearAll}>{filtersOn ? 'Clear filters' : 'Clear search'}</button>
          </div>
        )}

        {feed.status === 'loading' && <MasonrySkeleton />}

        {feed.status === 'error' && (
          <ErrorState title="Discover didn’t load" onRetry={() => setAttempt((n) => n + 1)}>
            {feed.error || 'Check your connection, then try again.'}
          </ErrorState>
        )}

        {(feed.status === 'ready' || feed.status === 'refreshing') && feed.cards.length === 0 && (
          filtered ? (
            <EmptyState title="No spots match" action={<button type="button" className="btn btn--secondary" onClick={clearAll}>Clear filters</button>}>
              {urlQ ? `Nothing matches “${urlQ}”${filters.length ? ' with those filters' : ''}. Try fewer filters or a shorter search.` : 'Try turning a filter off.'}
            </EmptyState>
          ) : (
            <EmptyState title="Nothing to show yet" action={<Link to="/post" className="btn btn--secondary">Post a spot</Link>}>
              There are no spots to suggest right now. Know a good one? Add it.
            </EmptyState>
          )
        )}

        {feed.cards.length > 0 && feed.status !== 'loading' && feed.status !== 'error' && (
          <div className={`discover__grid ${feed.status === 'refreshing' ? 'is-stale' : ''}`} aria-busy={feed.status === 'refreshing' || undefined}>
            <Masonry items={items} label="Study spots for you" />
          </div>
        )}

        {feed.status === 'ready' && feed.cards.length > 0 && (
          <div className="discover__foot">
            {more === 'loading' && <MasonrySkeleton count={3} label="Loading more spots" />}
            {more === 'error' && (
              <div className="row wrap">
                <p className="body-14 secondary">More spots didn’t load.</p>
                <button type="button" className="btn btn--secondary btn--sm" onClick={loadMore}>Try again</button>
              </div>
            )}
            {!feed.nextCursor && (
              <p className="discover__end">
                That’s everything{filtered ? ' for these filters' : ' for now'}. Missing a place? <Link to="/post">Post a spot</Link>.
              </p>
            )}
          </div>
        )}
        <div ref={sentinel} className="discover__sentinel" aria-hidden="true" />
      </div>
    </AppShell>
  );
}
