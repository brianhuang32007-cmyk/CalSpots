import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, MapPin, PenLine, X } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext.jsx';
import Avatar from '../Avatar.jsx';
import { ErrorState } from '../States.jsx';
import { formatDate } from '../../lib/format.js';
import { personMeta } from '../friends/PersonRow.jsx';
import { can, isAdminRole, plural, PRIVACY } from './groupsApi.js';
import { useGroupDetail } from './groupsStore.js';
import { GroupAvatar, GroupUnavailable } from './ui.jsx';
import { PreviewCard } from './GroupPreview.jsx';
import EditGroupModal from './info/EditGroupModal.jsx';
import Members from './info/Members.jsx';
import InviteLinks from './info/InviteLinks.jsx';
import JoinRequests from './info/JoinRequests.jsx';
import SharedContent from './info/SharedContent.jsx';
import MyNotifications from './info/MyNotifications.jsx';
import PrivacyPermissions from './info/PrivacyPermissions.jsx';
import DangerZone from './info/DangerZone.jsx';

/**
 * Group info and settings. Desktop: the right-hand panel next to the chat. Phones: its own screen
 * (/groups/:id/info) with a back arrow to the chat.
 */
export default function GroupInfo({ id, onClose, screen = false }) {
  const { status, group: g, error, reload } = useGroupDetail(id);
  const title = g?.isDirect ? 'Conversation info' : 'Group info';

  return (
    <div className="gr-info">
      <header className="gr-pane-head">
        {screen && <button type="button" className="icon-btn gr-info__back" onClick={onClose} aria-label="Back to the chat"><ArrowLeft aria-hidden="true" /></button>}
        <h2 className="gr-pane-head__title gr-info__heading">{title}</h2>
        {!screen && <button type="button" className="icon-btn gr-info__close" onClick={onClose} aria-label={`Close ${title.toLowerCase()}`}><X aria-hidden="true" /></button>}
      </header>
      <div className="gr-info__body">
        {status === 'loading' && <InfoSkeleton />}
        {status === 'missing' && <GroupUnavailable />}
        {status === 'error' && <ErrorState title="Group info didn’t load" onRetry={reload}>{error}</ErrorState>}
        {g && !g.myMember && <PreviewCard group={g} />}
        {g && g.myMember && g.isDirect && <DirectInfo group={g} />}
        {g && g.myMember && !g.isDirect && <GroupSettings group={g} />}
      </div>
    </div>
  );
}

function DirectInfo({ group: g }) {
  const p = g.other;
  if (!p) return <p className="gr-hint">This person’s account isn’t available anymore.</p>;
  const meta = personMeta(p, { mutual: true });
  return (
    <div className="gr-about gr-about--dm">
      <Avatar person={p} size={96} />
      <div className="gr-about__names">
        <h3 className="display-20 gr-about__name">{p.name || p.username}</h3>
        {p.name && <p className="gr-about__meta">@{p.username}</p>}
        {meta && <p className="gr-about__meta">{meta}</p>}
      </div>
      <Link to={`/u/${encodeURIComponent(p.username)}`} className="btn btn--secondary">View profile</Link>
    </div>
  );
}

function GroupSettings({ group: g }) {
  const { user } = useAuth();
  const ap = user?.settings?.appearance;
  const [editing, setEditing] = useState(false);
  const admin = isAdminRole(g.myMember.role);
  const showLinks = admin || (g.allowInviteLinks && can(g, 'addMembers'));
  const creator = g.createdBy ? (g.createdBy.relationship?.status === 'self' ? 'you' : g.createdBy.name || `@${g.createdBy.username}`) : null;

  return (
    <>
      <div className="gr-about">
        <GroupAvatar group={g} size={96} />
        <div className="gr-about__names">
          <h3 className="display-20 gr-about__name">{g.name}</h3>
          <p className="gr-about__meta">
            {[PRIVACY[g.privacy]?.label, plural(g.memberCount, 'member'), g.onlineCount > 1 ? `${g.onlineCount} online` : null].filter(Boolean).join(' · ')}
          </p>
        </div>
        {g.description && <p className="gr-about__desc">{g.description}</p>}
        <dl className="gr-facts">
          {g.topic && (<div><dt>Topic</dt><dd>{g.topic}</dd></div>)}
          {g.homeSpot && (<div><dt>Home spot</dt><dd><Link to={`/spots/${g.homeSpot.id}`}><MapPin aria-hidden="true" />{g.homeSpot.name}</Link></dd></div>)}
          {g.createdAt && (<div><dt>Started</dt><dd>{formatDate(g.createdAt, ap)}{creator ? ` by ${creator}` : ''}</dd></div>)}
        </dl>
        {can(g, 'editInfo') && (
          <button type="button" className="btn btn--secondary btn--sm gr-about__edit" onClick={() => setEditing(true)}><PenLine aria-hidden="true" />Edit group</button>
        )}
      </div>

      <Members group={g} />
      {admin && <JoinRequests group={g} />}
      {showLinks && <InviteLinks group={g} />}
      <SharedContent group={g} />
      <MyNotifications group={g} />
      {admin && <PrivacyPermissions group={g} />}
      <DangerZone group={g} />

      {editing && <EditGroupModal group={g} onClose={() => setEditing(false)} />}
    </>
  );
}

function InfoSkeleton() {
  return (
    <div className="gr-about" aria-busy="true" aria-label="Loading group info" role="status">
      <span className="skeleton gr-about__skel-av" />
      <span className="skeleton skeleton--title" style={{ width: '64%' }} />
      <span className="skeleton skeleton--short" />
      <span className="skeleton skeleton--line" />
    </div>
  );
}
