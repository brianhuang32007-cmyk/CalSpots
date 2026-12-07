import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useSlidingIndicator } from '../../../lib/useSlidingIndicator.js';
import { Lock } from 'lucide-react';
import { EmptyState } from '../../States.jsx';
import { TYPE_LABEL, compact } from './tablesApi.js';

/** First letters of the Table's name, like the server's initials ("ECON 101A" → "E1"). */
export const tableInitials = (t) => t?.icon?.initials || String(t?.displayName || t?.handle || '?').replace(/[^A-Za-z0-9 ]/g, ' ').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';

/**
 * A Table's icon: its uploaded picture, or its initials on its color. Rounded squares (like groups), so a Table
 * never reads as a person. size: 24 | 32 | 40 | 64 | 96.
 */
export function TableIcon({ table, size = 32, className = '' }) {
  const icon = table?.icon || {};
  return (
    <span className={`av av--${size} av--${icon.color || 'blue'} tb-icon tb-icon--${size} ${className}`} aria-hidden="true">
      {icon.url ? <img src={icon.url} alt="" width={size} height={size} /> : <span>{tableInitials(table)}</span>}
    </span>
  );
}

/** "t/Econ101A" with a lock for private Tables. */
export function TableHandle({ table, className = '' }) {
  return (
    <span className={`tb-handle ${className}`}>
      t/{table.handle}
      {table.type === 'private' && <Lock className="tb-handle__lock" aria-label="Private" />}
    </span>
  );
}

/** "1,204 members · 18 online" (online only when someone is). */
export function TableCounts({ table, online = true, className = '' }) {
  const members = table.memberCount || 0;
  return (
    <span className={`tb-counts ${className}`}>
      <span><span className="tabular">{compact(members)}</span> {members === 1 ? 'member' : 'members'}</span>
      {online && table.onlineCount > 0 && (
        <span className="tb-counts__online"><span className="tb-online-dot" aria-hidden="true" /><span className="tabular">{compact(table.onlineCount)}</span> online</span>
      )}
    </span>
  );
}

export const typeLabel = (type) => TYPE_LABEL[type] || 'Public';

/** The one "not available" message, for missing Tables and private ones you can't see (same on purpose). */
export function TableUnavailable({ handle }) {
  return (
    <div className="tb-unavailable">
      <EmptyState
        title="This Table isn’t available"
        action={<Link to="/discuss/tables" className="btn btn--secondary">Browse Tables</Link>}
      >
        {handle ? `There’s no Table at t/${handle} that you can open. ` : ''}It may have been removed, or it’s private and you aren’t a member.
      </EmptyState>
    </div>
  );
}

/** Loading rows shaped like TableRow. */
export function TableRowSkeleton({ count = 5, label = 'Loading Tables' }) {
  return (
    <div className="tb-rows" aria-busy="true" role="status" aria-label={label}>
      {Array.from({ length: count }, (_, i) => (
        <div className="tb-row tb-row--skeleton" key={i} aria-hidden="true">
          <span className="skeleton tb-row__skel-icon" />
          <span className="tb-row__text">
            <span className="skeleton skeleton--title" style={{ width: `${[38, 52, 30, 46, 58][i % 5]}%` }} />
            <span className="skeleton" style={{ width: `${[72, 60, 84, 66, 50][i % 5]}%` }} />
          </span>
        </div>
      ))}
    </div>
  );
}

/**
 * Underline tabs (role tablist) with the one sliding bar, for page-level sections: Table pages link with
 * NavLinks instead; search results, profile activity and mod tools use this. tabs: [{ id, label, count? }].
 * Arrow keys, Home and End move between tabs. Panels use id `${idPrefix}-panel-${id}`.
 */
export function LineTabs({ tabs, value, onChange, label, idPrefix, className = '' }) {
  const ref = useRef(null);
  useSlidingIndicator(ref, '.tb-tab.is-active', [value, tabs.map((t) => `${t.id}${t.count || 0}`).join(',')]);
  useEffect(() => {
    // Keep the selected tab in view when the row scrolls sideways (phones).
    const box = ref.current;
    const el = box?.querySelector('.tb-tab.is-active');
    if (!box || !el) return;
    if (el.offsetLeft < box.scrollLeft) box.scrollLeft = el.offsetLeft - 8;
    else if (el.offsetLeft + el.offsetWidth > box.scrollLeft + box.clientWidth) box.scrollLeft = el.offsetLeft + el.offsetWidth - box.clientWidth + 8;
  }, [value]);
  const onKey = (e) => {
    const i = tabs.findIndex((t) => t.id === value);
    const n = { ArrowRight: (i + 1) % tabs.length, ArrowLeft: (i - 1 + tabs.length) % tabs.length, Home: 0, End: tabs.length - 1 }[e.key];
    if (n == null) return;
    e.preventDefault();
    onChange(tabs[n].id);
    requestAnimationFrame(() => document.getElementById(`${idPrefix}-tab-${tabs[n].id}`)?.focus());
  };
  return (
    <div className={`slide-ind tb-tabs tb-tabs--bar ${className}`} role="tablist" aria-label={label} ref={ref} onKeyDown={onKey}>
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" id={`${idPrefix}-tab-${t.id}`} aria-selected={value === t.id} aria-controls={`${idPrefix}-panel-${t.id}`}
          tabIndex={value === t.id ? 0 : -1} className={`tb-tab ${value === t.id ? 'is-active' : ''}`} onClick={() => onChange(t.id)}>
          {t.label}
          {t.count > 0 && <span className="tb-tab__count tabular"><span aria-hidden="true">{t.count > 99 ? '99+' : t.count}</span><span className="visually-hidden">, {t.count}</span></span>}
        </button>
      ))}
    </div>
  );
}
