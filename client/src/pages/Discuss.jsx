import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigationType, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.jsx';
import { cached } from '../lib/api.js';
import { isOn } from '../lib/features.js';
import { Segmented } from '../components/settings/ui.jsx';
import { EmptyState, ErrorState } from '../components/States.jsx';
import { useToast } from '../components/Toast.jsx';
import DiscussLayout from '../components/discuss/DiscussLayout.jsx';
import FeedControls from '../components/discuss/FeedControls.jsx';
import PostCard, { PostCardSkeleton } from '../components/discuss/PostCard.jsx';
import { BlendCard, NewPostsPill, StartDiscussionBox } from '../components/discuss/FeedBits.jsx';
import { DEFAULT_SORT, FEEDS, FEED_SORTS, TIME_WINDOWS, discussApi, feedPath } from '../components/discuss/discussApi.js';
import '../styles/discuss.css';

// The last list per feed (items, cursor, scroll position), kept in memory so Back from a post lands where you were.
const memory = new Map();
const POLL_MS = 60 * 1000;
const TITLES = { home: 'Home', popular: 'Popular', all: 'All' };
const INTRO = {
  home: isOn('tables') ? 'Posts from your Tables, friends and people you follow, plus a few we think you’ll like.' : 'Posts from friends and people you follow, plus a few we think you’ll like.',
  popular: isOn('tables') ? 'The best posts across public Tables right now.' : 'The best posts right now.',
  all: isOn('tables') ? 'Everything posted in public Tables, newest activity first. Nothing personalized.' : 'Everything posted, newest activity first. Nothing personalized.',
};

const dedupe = (list) => {
  const seen = new Set();
  return list.filter((x) => { const k = `${x.kind}:${x.id}`; if (seen.has(k)) return false; seen.add(k); return true; });
};

export default function Discuss() {
  const { user, updateUser } = useAuth();
  const toast = useToast();
  const navType = useNavigationType();
  const [params, setParams] = useSearchParams();
  const tabs = isOn('discussFeedTabs');
  const feed = !tabs ? 'all' : FEEDS.some((f) => f.value === params.get('feed')) ? params.get('feed') : 'home'; // tabs off: always All
  const sortParam = params.get('sort');
  const sort = isOn('discussSort') && FEED_SORTS.some((s) => s.value === sortParam && (!s.homeOnly || feed === 'home')) ? sortParam : DEFAULT_SORT[feed];
  const time = TIME_WINDOWS.some((t) => t.value === params.get('t')) ? params.get('t') : 'week';
  const view = isOn('discussCompactView') && user?.settings?.discuss?.view === 'compact' ? 'compact' : 'card';
  const key = feedPath({ feed, sort, time });

  const restore = navType === 'POP' ? memory.get(key) : null;
  const fromData = (d) => ({ status: 'ready', items: dedupe(d.items || []), next: d.nextCursor || null, newSince: d.newSince || new Date().toISOString() });
  const [state, setState] = useState(() => (restore ? { ...restore, status: 'ready' } : cached(key) ? fromData(cached(key)) : { status: 'loading', items: [], next: null, newSince: null }));
  const [attempt, setAttempt] = useState(0);
  const [more, setMore] = useState('idle');
  const [fresh, setFresh] = useState(0);
  const keyRef = useRef(key);
  const sentinel = useRef(null);
  const restoring = useRef(!!restore);

  const sectionName = isOn('viewPostsName') ? 'View posts' : 'Discussion';
  useEffect(() => { document.title = tabs ? `${TITLES[feed]} · ${sectionName} · CalSpots` : `${sectionName} · CalSpots`; }, [feed, tabs, sectionName]);

  // Load the first page (keeping the current list, dimmed, until it arrives). Coming Back restores instead.
  useEffect(() => {
    keyRef.current = key;
    setMore('idle');
    setFresh(0);
    if (restoring.current) { restoring.current = false; return undefined; }
    const ctrl = new AbortController();
    const hit = cached(key);
    setState((s) => (hit ? fromData(hit) : { ...s, status: s.items.length ? 'refreshing' : 'loading' }));
    discussApi.feed({ feed, sort, time }, ctrl.signal)
      .then((d) => setState(fromData(d)))
      .catch((err) => {
        if (err.name === 'AbortError') return;
        setState((s) => (s.status === 'ready' && cached(key) ? s : { status: 'error', items: [], next: null, error: err.message }));
      });
    return () => ctrl.abort();
  }, [key, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  // Back to this feed: jump to where you were once the list is on screen.
  useLayoutEffect(() => {
    window.scrollTo(0, restore?.scrollY || 0);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Remember the list and scroll position for Back.
  const stateRef = useRef(state);
  stateRef.current = state;
  useEffect(() => {
    const save = () => { if (stateRef.current.status === 'ready') memory.set(keyRef.current, { ...stateRef.current, scrollY: window.scrollY }); };
    let t = null;
    const onScroll = () => { clearTimeout(t); t = setTimeout(save, 120); };
    window.addEventListener('scroll', onScroll, { passive: true });
    // Not on unmount: by then the next page may already have scrolled the window to the top.
    return () => { clearTimeout(t); window.removeEventListener('scroll', onScroll); };
  }, []);

  const loadMore = useCallback(async () => {
    if (!state.next || more === 'loading') return;
    const k = keyRef.current;
    setMore('loading');
    try {
      const d = await discussApi.feed({ feed, sort, time, cursor: state.next });
      if (keyRef.current !== k) return;
      setState((s) => ({ ...s, items: dedupe([...s.items, ...(d.items || [])]), next: d.nextCursor || null }));
      setMore('idle');
    } catch (err) {
      if (keyRef.current !== k) return;
      if (err.code === 'bad_cursor') { setAttempt((n) => n + 1); return; }
      setMore('error');
    }
  }, [state.next, more, feed, sort, time]);

  useEffect(() => {
    const el = sentinel.current;
    if (!el || !state.next || more !== 'idle' || !('IntersectionObserver' in window)) return undefined;
    const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) loadMore(); }, { rootMargin: '800px' });
    io.observe(el);
    return () => io.disconnect();
  }, [state.next, more, loadMore]);

  // "New posts": ask every minute while the tab is visible.
  useEffect(() => {
    if (!state.newSince || sort === 'top') return undefined;
    let ctrl = null;
    const check = () => {
      if (document.visibilityState !== 'visible') return;
      ctrl?.abort();
      ctrl = new AbortController();
      discussApi.newCount({ feed, since: state.newSince }, ctrl.signal).then((d) => setFresh(d.count || 0)).catch(() => {});
    };
    const id = setInterval(check, POLL_MS);
    document.addEventListener('visibilitychange', check);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', check); ctrl?.abort(); };
  }, [feed, sort, state.newSince]);

  const showNew = () => {
    setFresh(0);
    window.scrollTo({ top: 0, behavior: document.documentElement.hasAttribute('data-reduce-motion') ? 'auto' : 'smooth' });
    setAttempt((n) => n + 1);
  };

  const setParam = (patch) => {
    const next = new URLSearchParams(params);
    Object.entries(patch).forEach(([k, v]) => { if (v) next.set(k, v); else next.delete(k); });
    setParams(next, { replace: true });
  };

  const setView = async (v) => {
    const before = user?.settings;
    updateUser((u) => (u ? { ...u, settings: { ...u.settings, discuss: { ...(u.settings?.discuss || {}), view: v } } } : u));
    try {
      const r = await discussApi.setView(v);
      if (r?.settings) updateUser((u) => (u ? { ...u, settings: r.settings } : u));
    } catch (err) {
      updateUser((u) => (u ? { ...u, settings: before } : u));
      toast(`Your view didn’t save. ${err.message}`);
    }
  };

  const list = state.items;
  return (
    <DiscussLayout>
      <div className="dc-feed">
        <header className="dc-feed__head">
          <h1 className="display-28">{tabs ? TITLES[feed] : sectionName}</h1>
          <p className="body-14 secondary">{INTRO[feed]}</p>
        </header>
        {tabs && !isOn('discussSideColumns') && (
          <>
          <span id="dc-feed-tabs-label" className="visually-hidden">Feed</span>
          <Segmented name="dc-feed-tabs" value={feed} options={FEEDS} onChange={(v) => setParam({ feed: v === 'home' ? '' : v, sort: '', t: '' })} labelledBy="dc-feed-tabs-label" />
          </>
        )}
        {isOn('feedPostBox') && <StartDiscussionBox />}
        <FeedControls
          feed={feed}
          sort={sort}
          time={time}
          view={view}
          onSort={(v) => setParam({ sort: v === DEFAULT_SORT[feed] ? '' : v, t: v === 'top' ? time : '' })}
          onTime={(v) => setParam({ t: v })}
          onView={setView}
        />
        <NewPostsPill count={fresh} onClick={showNew} />

        {state.status === 'loading' && <PostCardSkeleton count={4} view={view} />}
        {state.status === 'error' && <ErrorState title="Posts didn’t load" onRetry={() => setAttempt((n) => n + 1)}>{state.error}</ErrorState>}
        {(state.status === 'ready' || state.status === 'refreshing') && (
          list.length ? (
            <>
              <ul className={`pc-list ${view === 'compact' ? 'pc-list--compact' : ''} ${state.status === 'refreshing' ? 'is-refreshing' : ''}`} aria-busy={state.status === 'refreshing' || undefined}>
                {list.map((item) => (
                  <li key={`${item.kind}:${item.id}`}>
                    {item.kind === 'post'
                      ? <PostCard post={item} view={view} onRemove={(p) => setState((s) => ({ ...s, items: s.items.filter((x) => x.id !== p.id) }))} />
                      : <BlendCard item={item} view={view} />}
                  </li>
                ))}
              </ul>
              <div ref={sentinel} className="dc-feed__more">
                {state.next && more === 'loading' && <PostCardSkeleton count={2} view={view} />}
                {state.next && more === 'error' && (
                  <p className="body-14 secondary">More posts didn’t load. <button type="button" className="link-button" onClick={loadMore}>Try again</button></p>
                )}
                {state.next && more === 'idle' && <button type="button" className="btn btn--secondary btn--sm" onClick={loadMore}>Load more</button>}
                {!state.next && list.length > 6 && <p className="label-12 secondary">You’re all caught up.{feed === 'home' ? ' Join more Tables for more posts.' : ''}</p>}
              </div>
            </>
          ) : (
            <EmptyState
              title={feed === 'home' ? 'No posts yet. Start the first discussion.' : 'No posts yet.'}
              action={(
                <div className="row wrap">
                  <Link to="/post/thread" className="btn btn--primary">Start a discussion</Link>
                  {isOn('tables') && feed === 'home' && <Link to="/discuss/tables" className="btn btn--secondary">Browse Tables</Link>}
                </div>
              )}
            >
              {feed === 'home' ? 'Join a few Tables or follow people, and their posts show up here.' : sort === 'top' ? 'Nothing in this time range. Try a longer one.' : sort === 'rising' ? 'Nothing is picking up speed right now. Check Hot or New.' : 'Be the first to post.'}
            </EmptyState>
          )
        )}
      </div>
    </DiscussLayout>
  );
}
