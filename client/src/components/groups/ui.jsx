import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import Avatar from '../Avatar.jsx';
import { EmptyState } from '../States.jsx';
import { useSlidingIndicator } from '../../lib/useSlidingIndicator.js';
import { initialsFor } from './groupsApi.js';

/**
 * A group's picture: its photo, or initials on its color. Groups are rounded squares so they never read as a
 * person; a direct message shows the other person's round avatar. size: 24 | 32 | 40 | 96.
 */
export function GroupAvatar({ group, size = 40, className = '' }) {
  if (group?.isDirect && group.other) return <Avatar person={group.other} size={size} className={className} />;
  const photo = group?.photo || {};
  return (
    <span className={`av av--${size} av--${photo.color || 'blue'} gr-av gr-av--${size} ${className}`} aria-hidden="true">
      {photo.url ? <img src={photo.url} alt="" width={size} height={size} /> : <span>{photo.initials ?? initialsFor(group?.name)}</span>}
    </span>
  );
}

/** True while the media query matches (re-renders on change). */
export function useMedia(query) {
  const [match, setMatch] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatch(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return match;
}

export function RoleBadge({ role }) {
  if (role === 'owner') return <span className="gr-role gr-role--owner">Owner</span>;
  if (role === 'admin') return <span className="gr-role">Admin</span>;
  return null;
}

/** Loading rows shaped like group rows. */
export function GroupSkeleton({ count = 5, label = 'Loading groups' }) {
  return (
    <div className="gr-skel" aria-busy="true" aria-label={label} role="status">
      {Array.from({ length: count }, (_, i) => (
        <div className="gr-skel__row" key={i} aria-hidden="true">
          <span className="skeleton gr-skel__av" />
          <span className="gr-skel__text">
            <span className="skeleton skeleton--title" style={{ width: `${[58, 42, 66, 37, 51][i % 5]}%` }} />
            <span className="skeleton" style={{ width: `${[78, 60, 70, 48, 64][i % 5]}%` }} />
          </span>
        </div>
      ))}
    </div>
  );
}

/** The one "not available" message, for missing groups and private groups you can't see (same on purpose). */
export function GroupUnavailable({ backTo = '/groups' }) {
  return (
    <div className="gr-unavailable">
      <EmptyState
        title="This group isn’t available"
        action={<Link to={backTo} className="btn btn--secondary">Back to groups</Link>}
      >
        It may have been deleted, or you don’t have access. If someone sent you a link, ask them for a new invite.
      </EmptyState>
    </div>
  );
}

/**
 * Tabs in the segmented style with the sliding highlight (same as Friends).
 * tabs: [{ id, label, count? }]
 */
export function Tabs({ tabs, value, onChange, label, idPrefix, className = '' }) {
  const ref = useRef(null);
  useSlidingIndicator(ref, '.segmented__tab.is-active', [value, tabs.map((t) => t.count || 0).join(',')]);
  const onKey = (e) => {
    const i = tabs.findIndex((t) => t.id === value);
    let next = null;
    if (e.key === 'ArrowRight') next = (i + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') next = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    if (next == null) return;
    e.preventDefault();
    onChange(tabs[next].id);
    ref.current.querySelector(`#${idPrefix}-tab-${tabs[next].id}`)?.focus();
  };
  return (
    <div className={`segmented slide-ind slide-ind--pill gr-tabs ${className}`} role="tablist" aria-label={label} ref={ref} onKeyDown={onKey}>
      {tabs.map((t) => (
        <span key={t.id}>
          <button
            type="button"
            role="tab"
            id={`${idPrefix}-tab-${t.id}`}
            aria-selected={value === t.id}
            aria-controls={`${idPrefix}-panel-${t.id}`}
            tabIndex={value === t.id ? 0 : -1}
            className={`segmented__tab ${value === t.id ? 'is-active' : ''}`}
            onClick={() => onChange(t.id)}
          >
            {t.label}
            {t.count > 0 && (
              <span className="gr-count">
                <span aria-hidden="true">{t.count > 99 ? '99+' : t.count}</span>
                <span className="visually-hidden">, {t.count} new</span>
              </span>
            )}
          </button>
        </span>
      ))}
    </div>
  );
}
