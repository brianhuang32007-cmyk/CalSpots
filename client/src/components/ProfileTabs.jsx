import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api.js';
import { CATEGORY_LABELS, featureSentence } from '../lib/spots.js';
import { formatDate } from '../lib/format.js';
import { EmptyState, ErrorState, SkeletonRows } from './States.jsx';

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
    { id: 'spots', label: isSelf ? 'My Spots' : 'Spots' },
    { id: 'reviews', label: isSelf ? 'My Reviews' : 'Reviews' },
    { id: 'saved', label: isSelf ? 'Saved Spots' : 'Saved' },
  ].filter((t) => tabs[t.id]);
  const [tab, setTab] = useState(list[0]?.id);
  const [state, setState] = useState({ status: 'loading', items: [] });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!tab) return undefined;
    const ctrl = new AbortController();
    setState({ status: 'loading', items: [] });
    api(`/users/${encodeURIComponent(username)}/${tab}`, { signal: ctrl.signal })
      .then((d) => setState({ status: 'ready', items: d.items }))
      .catch((err) => { if (err.name !== 'AbortError') setState({ status: 'error', items: [], error: err.message }); });
    return () => ctrl.abort();
  }, [username, tab, attempt]);

  if (!list.length) return null;
  const [title, body, action] = EMPTY[isSelf ? 'self' : 'other'][tab];

  return (
    <div className="profile-tabs">
      <div className="segmented" role="tablist" aria-label="Profile lists">
        {list.map((t) => (
          <span key={t.id}>
            <button type="button" role="tab" id={`tab-${t.id}`} aria-selected={tab === t.id} aria-controls="profile-tabpanel" className={`segmented__tab ${tab === t.id ? 'is-active' : ''}`} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          </span>
        ))}
      </div>
      <div id="profile-tabpanel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {state.status === 'loading' && <SkeletonRows count={2} />}
        {state.status === 'error' && <ErrorState title="That list didn’t load" onRetry={() => setAttempt((n) => n + 1)}>{state.error}</ErrorState>}
        {state.status === 'ready' && !state.items.length && (
          <EmptyState title={title} action={action && <Link to={action.to} className="btn btn--secondary">{action.label}</Link>}>{body}</EmptyState>
        )}
        {state.status === 'ready' && state.items.length > 0 && (
          <ul className="spot-list profile-tabs__list">
            {state.items.map((it) => (
              <li key={it.id} className="spot-row">
                <span className="spot-row__text">
                  <span className="spot-row__name truncate">{tab === 'reviews' ? it.spot.name : it.name}</span>
                  <span className="spot-row__meta truncate">
                    {tab === 'reviews'
                      ? [`${it.rating} of 5`, it.anonymous ? 'Posted anonymously' : null, formatDate(it.createdAt, appearance)].filter(Boolean).join(' · ')
                      : [CATEGORY_LABELS[it.category], featureSentence(it.features)].filter(Boolean).join(' · ')}
                  </span>
                  {tab === 'reviews' && it.text && <span className="spot-row__features clamp-2">{it.text}</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
