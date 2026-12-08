import { useRef, useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { MoreHorizontal, PenSquare } from 'lucide-react';
import { useToast } from '../../Toast.jsx';
import Menu from '../../friends/Menu.jsx';
import ReportDialog from '../../posts/ReportDialog.jsx';
import { useAuth } from '../../../auth/AuthContext.jsx';
import { useSlidingIndicator } from '../../../lib/useSlidingIndicator.js';
import JoinButton from './JoinButton.jsx';
import { TableCounts, TableIcon, typeLabel } from './ui.jsx';
import { isOn } from '../../../lib/features.js';

/** Where "Create post" goes: the thread form with this Table picked in "Post to". */
export const newPostUrl = (table) => `/post/thread?table=${encodeURIComponent(table.handle)}`;

/**
 * Top of a Table page: banner, icon, display name, t/handle and type, short description, member and online
 * counts, Join (with the notification bell once joined), Create post, then the Posts / About / Mod tools tabs.
 * tab: 'posts' | 'about' | 'mod'.
 */
export default function TableHeader({ table, onChange, onSettled, tab }) {
  const { user } = useAuth();
  const toast = useToast();
  const [reporting, setReporting] = useState(false);
  const joined = table.membership?.status === 'active';
  const canPost = !!table.permissions?.canPost;
  const tabsRef = useRef(null);
  useSlidingIndicator(tabsRef, '.tb-tab.is-active', [tab, table.handle, table.permissions?.canModerate]);
  const base = `/t/${table.handle}`;
  const tabs = [
    { to: base, label: 'Posts', id: 'posts', end: true },
    { to: `${base}/about`, label: 'About', id: 'about' },
    table.permissions?.canModerate && isOn('modActions') && { to: `${base}/mod`, label: 'Mod tools', id: 'mod' },
  ].filter(Boolean);

  return (
    <header className="tb-head">
      <div className={`tb-head__banner banner--${table.banner?.color || 'blue'}`}>
        {table.banner?.url && <img src={table.banner.url} alt="" />}
      </div>
      <div className="tb-head__body">
        <div className="tb-head__top">
          <TableIcon table={table} size={96} className="tb-head__icon" />
          <div className="tb-head__actions">
            {user && canPost && (
              <Link to={newPostUrl(table)} className={`btn ${joined ? 'btn--primary' : 'btn--secondary'} tb-head__post`} title="Create post">
                <PenSquare aria-hidden="true" /><span>Create post</span>
              </Link>
            )}
            <JoinButton table={table} onChange={onChange} onSettled={onSettled} bell variant={joined ? 'secondary' : 'primary'} />
            {user && (
              <Menu
                label={`More options for t/${table.handle}`}
                items={[
                  { label: 'Copy link', onSelect: () => navigator.clipboard.writeText(`${window.location.origin}/t/${table.handle}`).then(() => toast('Link copied'), () => toast('Couldn’t copy the link. Copy it from the address bar.')) },
                  !table.permissions?.canModerate && !table.isSystem && isOn('reports') && { label: 'Report Table', danger: true, onSelect: () => setReporting(true) },
                ]}
                trigger={(props) => <button {...props} className="icon-btn tb-bell" aria-label={`More options for t/${table.handle}`}><MoreHorizontal aria-hidden="true" /></button>}
              />
            )}
          </div>
        </div>
        <div className="tb-head__names">
          <h1 className="display-28 tb-head__title">{table.displayName || `t/${table.handle}`}</h1>
          <p className="tb-head__sub body-14 secondary">
            <span className="tb-head__handle">t/{table.handle}</span>
            <span aria-hidden="true">·</span>
            <span>{typeLabel(table.type)}</span>
          </p>
        </div>
        {table.description && <p className="body-16 tb-head__desc">{table.description}</p>}
        <p className="body-14 secondary"><TableCounts table={table} /></p>
        {joined && table.type === 'restricted' && !canPost && (
          <p className="tb-head__note label-13 secondary">You can read and comment here. Posting needs a moderator’s approval.</p>
        )}
      </div>
      <nav className="tb-head__tabs" aria-label={`t/${table.handle}`}>
        <div className="slide-ind tb-tabs" ref={tabsRef}>
          {tabs.map((t) => (
            <span key={t.id}>
              <NavLink to={t.to} end={t.end} className={({ isActive }) => `tb-tab ${isActive ? 'is-active' : ''}`} viewTransition={false} preventScrollReset>
                {t.label}
              </NavLink>
            </span>
          ))}
        </div>
      </nav>
      {reporting && <ReportDialog targetType="table" targetId={table.id} onClose={() => setReporting(false)} />}
    </header>
  );
}
