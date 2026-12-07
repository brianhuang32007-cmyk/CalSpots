import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import AppShell from '../components/AppShell.jsx';
import { EmptyState, ErrorState } from '../components/States.jsx';
import { useToast } from '../components/Toast.jsx';
import { PreviewCard } from '../components/groups/GroupPreview.jsx';
import { groupsApi } from '../components/groups/groupsApi.js';
import { loadMine, upsertGroup } from '../components/groups/groupsStore.js';
import '../styles/groups.css';

/** Why a link can't be used, in words. The server gives one answer for every dead link on purpose. */
function deadLink(err) {
  if (err.code === 'banned' || err.status === 403) return { title: 'You can’t join this group', body: 'An admin removed you from this group, so its invite links don’t work for you.' };
  if (err.code === 'full' || err.status === 409) return { title: 'This group is full', body: 'It has reached its size limit. Ask an admin if they can make room.' };
  return { title: 'This invite link doesn’t work', body: 'It may have expired, been used up or turned off, or the group was deleted. Ask whoever sent it for a new one.' };
}

/** /groups/join/:code: see what the group is, then join with one tap. */
export default function GroupsJoin() {
  const { code } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [state, setState] = useState({ status: 'loading' });
  const [joining, setJoining] = useState(false);

  const load = useCallback(() => {
    setState({ status: 'loading' });
    groupsApi.previewCode(code)
      .then((d) => {
        if (d.member) navigate(`/groups/${d.group.id}`, { replace: true });
        else setState({ status: 'ready', group: d.group, full: !!d.full });
      })
      .catch((err) => setState(err.status === 0 || err.status >= 500 ? { status: 'error', error: err.message } : { status: 'dead', ...deadLink(err) }));
  }, [code, navigate]);
  useEffect(load, [load]);
  useEffect(() => { document.title = state.group ? `Join ${state.group.name} · CalSpots` : 'Invite · CalSpots'; }, [state.group]);

  const join = async () => {
    setJoining(true);
    try {
      const d = await groupsApi.joinCode(code);
      if (d.group) upsertGroup(d.group);
      loadMine({ quiet: true });
      toast(`Joined ${d.group?.name || state.group.name}`);
      navigate(`/groups/${d.group?.id || state.group.id}`, { replace: true });
    } catch (err) {
      setJoining(false);
      if (err.status === 0) toast(err.message);
      else setState({ status: 'dead', ...deadLink(err) });
    }
  };

  return (
    <AppShell>
      <div className="container container--narrow gr-join-page">
        <p className="gr-join-page__eyebrow">You’re invited to a group</p>
        {state.status === 'loading' && (
          <div className="gr-preview" aria-busy="true" aria-label="Loading the invite" role="status">
            <span className="skeleton gr-about__skel-av" />
            <span className="skeleton skeleton--title" style={{ width: '55%' }} />
            <span className="skeleton skeleton--short" />
          </div>
        )}
        {state.status === 'error' && <ErrorState title="The invite didn’t load" onRetry={load}>{state.error}</ErrorState>}
        {state.status === 'dead' && (
          <EmptyState title={state.title} action={<Link to="/groups" className="btn btn--secondary">Go to groups</Link>}>{state.body}</EmptyState>
        )}
        {state.status === 'ready' && (
          <PreviewCard
            group={state.group}
            action={state.full ? (
              <p className="gr-preview__note">This group is full right now. Ask an admin if they can make room.</p>
            ) : (
              <>
                <button type="button" className="btn btn--primary" onClick={join} disabled={joining} aria-busy={joining || undefined}>{joining ? 'Joining…' : 'Join group'}</button>
                <p className="gr-preview__note">The link lets you in without asking{state.group.privacy === 'private' ? ', even though the group is private' : ''}.</p>
              </>
            )}
          />
        )}
      </div>
    </AppShell>
  );
}
