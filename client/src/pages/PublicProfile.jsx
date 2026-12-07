import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Ban, Flag, PenLine } from 'lucide-react';
import { api, cached } from '../lib/api.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { useToast } from '../components/Toast.jsx';
import AppShell from '../components/AppShell.jsx';
import Logo from '../components/Logo.jsx';
import ProfileCard from '../components/ProfileCard.jsx';
import ProfileTabs from '../components/ProfileTabs.jsx';
import { ConfirmDialog } from '../components/Modal.jsx';
import { EmptyState, ErrorState } from '../components/States.jsx';
import { MessageForm } from './settings/HelpSection.jsx';

function Frame({ children }) {
  const { user } = useAuth();
  if (user) return <AppShell><div className="container container--narrow public-profile">{children}</div></AppShell>;
  return (
    <div className="public-shell">
      <header className="landing__header container"><Logo /><Link to="/signup" className="btn btn--primary">Sign up</Link></header>
      <main className="container container--narrow public-profile" id="main">{children}</main>
    </div>
  );
}

export default function PublicProfile() {
  const { username } = useParams();
  const { user } = useAuth();
  const toast = useToast();
  const path = `/users/${encodeURIComponent(username)}`;
  const [state, setState] = useState(() => (cached(path) ? { status: 'ready', profile: cached(path).profile } : { status: 'loading' }));
  const [confirmBlock, setConfirmBlock] = useState(false);
  const [reporting, setReporting] = useState(false);

  const load = useCallback(() => {
    setState(cached(path) ? { status: 'ready', profile: cached(path).profile } : { status: 'loading' });
    api(path)
      .then((d) => setState({ status: 'ready', profile: d.profile }))
      .catch((err) => setState({ status: err.status === 403 ? 'private' : err.status === 404 ? 'missing' : 'error', error: err.message }));
  }, [path]);
  useEffect(load, [load]);
  useEffect(() => { document.title = `@${username} · CalSpots`; }, [username]);

  const toggleBlock = async () => {
    const p = state.profile;
    try {
      if (p.viewerBlocked) {
        const { blocked } = await api('/me/blocked');
        const entry = blocked.find((b) => b.username.toLowerCase() === p.username.toLowerCase());
        if (entry) await api(`/me/blocked/${entry.id}`, { method: 'DELETE' });
        toast(`Unblocked @${p.username}`);
      } else {
        await api('/me/blocked', { method: 'POST', body: { username: p.username } });
        toast(`Blocked @${p.username}`);
      }
      setConfirmBlock(false);
      load();
    } catch (err) {
      toast(err.message);
    }
  };

  return (
    <Frame>
      {state.status === 'loading' && <p className="body-14 secondary" role="status">Loading profile…</p>}
      {state.status === 'missing' && <EmptyState title="Profile not found" action={<Link to="/" className="btn btn--secondary">Go to CalSpots</Link>}>There’s no profile at @{username}. The username may have changed.</EmptyState>}
      {state.status === 'private' && <EmptyState title="This profile is private">@{username} has chosen to keep their profile to themselves.</EmptyState>}
      {state.status === 'error' && <ErrorState title="That profile didn’t load" onRetry={load}>{state.error}</ErrorState>}
      {state.status === 'ready' && (
        <div className="stack-8">
          <ProfileCard
            profile={state.profile}
            appearance={user?.settings?.appearance}
            footer={
              <div className="row wrap">
                {state.profile.isSelf && <Link to="/settings/profile" className="btn btn--secondary btn--sm"><PenLine aria-hidden="true" /> Edit profile</Link>}
                {user && !state.profile.isSelf && (
                  <>
                    <button type="button" className="btn btn--secondary btn--sm" onClick={() => (state.profile.viewerBlocked ? toggleBlock() : setConfirmBlock(true))}>
                      <Ban aria-hidden="true" /> {state.profile.viewerBlocked ? 'Unblock' : 'Block'}
                    </button>
                    <button type="button" className="btn btn--ghost btn--sm" onClick={() => setReporting(true)}><Flag aria-hidden="true" /> Report</button>
                  </>
                )}
              </div>
            }
          />
          <ProfileTabs username={state.profile.username} isSelf={state.profile.isSelf} tabs={state.profile.tabs} appearance={user?.settings?.appearance} />
        </div>
      )}
      {confirmBlock && (
        <ConfirmDialog title={`Block @${state.profile.username}?`} confirmLabel="Block" danger onConfirm={toggleBlock} onCancel={() => setConfirmBlock(false)}>
          <p>They won’t be able to see your profile or reviews, and you won’t see theirs. They aren’t told.</p>
        </ConfirmDialog>
      )}
      {reporting && <MessageForm kind="report" subject={`@${state.profile.username}`} onClose={() => setReporting(false)} />}
    </Frame>
  );
}
