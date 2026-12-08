import { useEffect, useRef, useState } from 'react';
import { isOn } from '../lib/features.js';
import { Link } from 'react-router-dom';
import { api, cached } from '../lib/api.js';
import { useSlidingIndicator } from '../lib/useSlidingIndicator.js';
import { CATEGORY_LABELS, featureSentence } from '../lib/spots.js';
import { formatDate } from '../lib/format.js';
import { EmptyState, ErrorState, SkeletonRows } from './States.jsx';
import { SpotName } from './spots/SpotBadge.jsx';

const EMPTY = {
  self: {
    spots: ['No spots yet', 'Spots you post show up here. Use “Post a spot” in the sidebar to add a place you study.', { to: '/post', label: 'Post a spot' }],
    reviews: ['No reviews yet', 'Open a spot on the map and rate it. Your reviews will collect here.', { to: '/map', label: 'Browse the map' }],
    saved: ['Nothing saved yet', 'Tap a pin on the map and choose Save to keep a spot here for later.', { to: '/map', label: 'Browse the map' }],
  },
  other: {
    spots: ['No spots posted yet'],
    reviews: ['No reviews yet'],
    saved: ['Nothing saved yet'],
  },
};

/** My Spots / My Reviews / Saved Spots, for any profile. `tabs` says which the viewer may see. */
export default function ProfileTabs({ username, isSelf, tabs = { spots: true, reviews: true, saved: true }, appearance }) {
  const list = [
    { id: 'spots', label: isSelf ? 'My Spots' : 'Spots posted' },
    { id: 'reviews', label: isSelf ? 'My Reviews' : 'Reviews' },
    { id: 'saved', label: isSelf ? 'Saved Spots' : 'Saved spots' },
  ].filter((t) => tabs[t.id]);
  const [tab, setTab] = useState(list[0]?.id);
  const pathFor = (t) => `/users/${encodeURIComponent(username)}/${t}`;
  // `shown` is the tab whose list is on screen. While another tab loads, the current list stays
  // (dimmed) instead of flashing to a skeleton; a tab seen before shows its last copy at once.
  const [state, setState] = useState(() => {
    const hit = tab && cached(pathFor(tab));
    return hit ? { status: 'ready', items: hit.items, shown: tab } : { status: 'loading', items: [], shown: null };
  });
  const [attempt, setAttempt] = useState(0);
  const tabsRef = useRef(null);
  useSlidingIndicator(tabsRef, '.segmented__tab.is-active', [tab, list.length]);

  useEffect(() => {
    if (!tab) return undefined;
    const ctrl = new AbortController();
    const path = `/users/${encodeURIComponent(username)}/${tab}`;
    const hit = cached(path);
    setState((s) => (hit ? { status: 'ready', items: hit.items, shown: tab } : { ...s, status: 'loading' }));
    api(path, { signal: ctrl.signal })
      .then((d) => setState({ status: 'ready', items: d.items, shown: tab }))
      .catch((err) => { if (err.name !== 'AbortError') setState({ status: 'error', items: [], shown: tab, error: err.message }); });
    return () => ctrl.abort();
  }, [username, tab, attempt]);

  if (!list.length) return null;
  const shown = state.shown;
  const switching = state.status === 'loading' && !!shown;
  const ready = state.status === 'ready' || switching;
  const [title, body, action] = shown ? EMPTY[isSelf ? 'self' : 'other'][shown] : [];

  return (
    <div className="profile-tabs">
      <div className="segmented slide-ind slide-ind--pill" role="tablist" aria-label="Profile lists" ref={tabsRef}>
        {list.map((t) => (
          <span key={t.id}>
            <button type="button" role="tab" id={`tab-${t.id}`} aria-selected={tab === t.id} aria-controls="profile-tabpanel" className={`segmented__tab ${tab === t.id ? 'is-active' : ''}`} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          </span>
        ))}
      </div>
      <div id="profile-tabpanel" role="tabpanel" aria-labelledby={`tab-${tab}`} aria-busy={state.status === 'loading'} className={`profile-tabs__panel ${switching ? 'is-switching' : ''}`}>
        {state.status === 'loading' && !shown && <SkeletonRows count={2} />}
        {state.status === 'error' && <ErrorState title="That list didn’t load" onRetry={() => setAttempt((n) => n + 1)}>{state.error}</ErrorState>}
        {ready && !state.items.length && (
          <EmptyState key={`empty-${shown}`} title={title} action={action && <Link to={action.to} className="btn btn--secondary">{action.label}</Link>}>{body}</EmptyState>
        )}
        {ready && state.items.length > 0 && (
          <ul className="spot-list profile-tabs__list" key={shown}>
            {state.items.map((it) => (
              <li key={it.id}>
                <Link to={`/spots/${shown === 'reviews' ? it.spot.id : it.id}`} className="spot-row">
                  <span className="spot-row__text">
                    <SpotName className="spot-row__name" name={shown === 'reviews' ? it.spot.name : it.name} isOfficial={shown === 'reviews' ? it.spot.isOfficial : it.isOfficial} showTip={false} />
                    <span className="spot-row__meta truncate">
                      {shown === 'reviews'
                        ? [`${it.rating} of 5`, it.anonymous ? 'Posted anonymously' : null, formatDate(it.createdAt, appearance)].filter(Boolean).join(' · ')
                        : [CATEGORY_LABELS[it.category], isOn('spotLabels') ? featureSentence(it.features) : ''].filter(Boolean).join(' · ')}
                    </span>
                    {shown === 'reviews' && it.text && <span className="spot-row__features clamp-2">{it.text}</span>}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
