import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Check, MapPin } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext.jsx';
import { useToast } from '../Toast.jsx';
import { formatDate, formatTime } from '../../lib/format.js';
import { GroupAvatar } from './ui.jsx';
import { groupsApi, plural, PRIVACY } from './groupsApi.js';
import { loadDetail, loadInvites, loadMine } from './groupsStore.js';
import { useJoinGroup } from './useJoin.js';

/** What someone who isn't in a group sees: who it's for, where it meets, and how to get in. */
export function PreviewCard({ group: g, action, children }) {
  const { user } = useAuth();
  const ap = user?.settings?.appearance;
  return (
    <article className="gr-preview">
      <GroupAvatar group={g} size={96} />
      <div className="gr-preview__head">
        <h1 className="display-28 gr-preview__name">{g.name}</h1>
        <p className="gr-preview__meta">{[PRIVACY[g.privacy]?.label, plural(g.memberCount, 'member'), g.topic].filter(Boolean).join(' · ')}</p>
      </div>
      {g.description && <p className="gr-preview__desc">{g.description}</p>}
      {(g.homeSpot || g.nextSession) && (
        <dl className="gr-facts">
          {g.homeSpot && (
            <div>
              <dt>Home spot</dt>
              <dd><Link to={`/spots/${g.homeSpot.id}`}><MapPin aria-hidden="true" />{g.homeSpot.name}</Link></dd>
            </div>
          )}
          {g.nextSession && (
            <div>
              <dt>Next session</dt>
              <dd>{formatDate(g.nextSession.startsAt, ap)}, {formatTime(g.nextSession.startsAt, ap)}{g.nextSession.spotName ? ` at ${g.nextSession.spotName}` : ''}</dd>
            </div>
          )}
        </dl>
      )}
      {action && <div className="gr-preview__action">{action}</div>}
      {children}
    </article>
  );
}

/** The middle pane for a group you're not in (public or invite-only; private ones never get this far). */
export default function GroupPreview({ group: g, onBack }) {
  const join = useJoinGroup();
  const toast = useToast();
  const navigate = useNavigate();
  const initial = g.myMember ? 'member' : g.requested ? 'requested' : 'none';
  const [state, setState] = useState(initial);
  const [busy, setBusy] = useState(false);
  useEffect(() => setState(initial), [g.id, initial]);

  const acceptInvite = async () => {
    setBusy(true);
    try {
      await groupsApi.acceptInvite(g.invited);
      toast(`Joined ${g.name}`);
      loadMine({ quiet: true });
      loadInvites({ quiet: true });
      await loadDetail(g.id, { quiet: true });
    } catch (err) {
      toast(err.message);
    } finally {
      setBusy(false);
    }
  };

  let action;
  if (g.invited) {
    action = (
      <>
        <button type="button" className="btn btn--primary" onClick={acceptInvite} disabled={busy} aria-busy={busy || undefined}>{busy ? 'Joining…' : 'Accept invite'}</button>
        <p className="gr-preview__note">You were invited to this group.</p>
      </>
    );
  } else if (state === 'requested') {
    action = (
      <>
        <span className="btn btn--secondary gr-join--done" aria-disabled="true"><Check aria-hidden="true" />Requested</span>
        <p className="gr-preview__note">An admin will look at your request. You can cancel it under Invites.</p>
      </>
    );
  } else if (state === 'member') {
    action = <button type="button" className="btn btn--primary" onClick={() => loadDetail(g.id)}>Open chat</button>;
  } else if (g.canJoin || g.canRequest) {
    action = (
      <>
        <button type="button" className="btn btn--primary" onClick={() => join(g, { before: state, onState: setState })}>
          {g.privacy === 'invite_only' ? 'Request to join' : 'Join group'}
        </button>
        <p className="gr-preview__note">{g.privacy === 'invite_only' ? 'Admins approve new members. You’ll see the chat once you’re in.' : 'You’ll see the chat and can post right away.'}</p>
      </>
    );
  } else {
    action = <p className="gr-preview__note">{g.memberCount >= g.maxSize ? 'This group is full right now.' : 'You can’t join this group.'}</p>;
  }

  return (
    <div className="gr-preview-pane">
      <header className="gr-pane-head gr-pane-head--plain">
        <button type="button" className="icon-btn gr-back" onClick={onBack || (() => navigate('/groups'))} aria-label="Back to groups"><ArrowLeft aria-hidden="true" /></button>
      </header>
      <div className="gr-preview-pane__body">
        <PreviewCard group={g} action={action}>
          {g.createdBy && <p className="gr-preview__note">Started by {g.createdBy.name || `@${g.createdBy.username}`}</p>}
        </PreviewCard>
      </div>
    </div>
  );
}
