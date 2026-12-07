import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Check, MoreHorizontal, PenLine } from 'lucide-react';
import { api, cached } from '../lib/api.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { useToast } from '../components/Toast.jsx';
import AppShell from '../components/AppShell.jsx';
import Avatar from '../components/Avatar.jsx';
import Logo from '../components/Logo.jsx';
import ProfileCard from '../components/ProfileCard.jsx';
import ProfileActivity from '../components/discuss/profile/ProfileActivity.jsx';
import FollowButton from '../components/discuss/profile/FollowButton.jsx';
import FollowList from '../components/discuss/profile/FollowList.jsx';
import ReportDialog from '../components/posts/ReportDialog.jsx';
import FriendButton from '../components/friends/FriendButton.jsx';
import Menu from '../components/friends/Menu.jsx';
import PersonRow, { PersonSkeleton } from '../components/friends/PersonRow.jsx';
import { friendsApi, firstName } from '../components/friends/friendsApi.js';
import Modal, { ConfirmDialog } from '../components/Modal.jsx';
import { EmptyState, ErrorState } from '../components/States.jsx';
import { MessageForm } from './settings/HelpSection.jsx';
import { groupsApi } from '../components/groups/groupsApi.js';
import '../styles/profile.css';
import '../styles/discuss-tables.css';

const plural = (n, one, many = `${one}s`) => `${Number(n).toLocaleString()} ${n === 1 ? one : many}`;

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

/** The person this profile belongs to, in the PersonCard shape FriendButton expects. */
const personOf = (p) => ({
  id: p.id,
  username: p.username,
  name: p.displayName || p.name || null,
  avatar: p.avatar,
  major: p.major ?? null,
  gradYear: p.gradYear ?? null,
  mutualCount: p.mutual?.count ?? 0,
  relationship: p.relationship || { status: p.isSelf ? 'self' : 'none', requestId: null },
});

export default function PublicProfile() {
  const { username } = useParams();
  const { user } = useAuth();
  const toast = useToast();
  const path = `/users/${encodeURIComponent(username)}`;
  const [state, setState] = useState(() => (cached(path) ? { status: 'ready', profile: cached(path).profile } : { status: 'loading' }));
  const [confirmBlock, setConfirmBlock] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [people, setPeople] = useState(null); // 'mutual' | 'friends' | null
  const [follows, setFollows] = useState(null); // 'followers' | 'following' | null

  // Each load and each local change (joining a group, a new relationship) bumps `version`. A load only
  // lands if nothing newer happened since it started, so a slow refresh can't undo a change made meanwhile.
  const version = useRef(0);
  // quiet: refresh in place (after a friend change) without showing the loading state.
  const load = useCallback((quiet = false, signal) => {
    const mine = ++version.current;
    if (!quiet) setState(cached(path) ? { status: 'ready', profile: cached(path).profile } : { status: 'loading' });
    return api(path, { signal })
      .then((d) => { if (mine === version.current) setState({ status: 'ready', profile: d.profile }); })
      .catch((err) => {
        if (quiet || err.name === 'AbortError' || mine !== version.current) return;
        setState({ status: err.status === 403 ? 'private' : err.status === 404 ? 'missing' : 'error', error: err.message });
      });
  }, [path]);
  useEffect(() => {
    const ctrl = new AbortController();
    load(false, ctrl.signal);
    setPeople(null);
    setFollows(null);
    return () => ctrl.abort();
  }, [load]);

  const profile = state.status === 'ready' ? state.profile : null;
  useEffect(() => {
    const name = profile && !profile.isSelf ? profile.displayName || profile.name : null;
    document.title = `${name ? `${name} (@${profile.username})` : `@${username}`} · CalSpots`;
  }, [username, profile]);

  const setProfile = (fn) => {
    version.current += 1;
    setState((s) => (s.status === 'ready' ? { ...s, profile: fn(s.profile) } : s));
  };

  const onRelationship = (relationship, meta) => {
    setProfile((p) => ({ ...p, relationship }));
    // Becoming (or no longer being) friends can change what this profile shows: refresh quietly.
    if (meta?.phase === 'confirmed') load(true);
  };

  const toggleBlock = async () => {
    const p = profile;
    try {
      if (p.viewerBlocked) {
        await friendsApi.unblock(p.username);
        toast(`Unblocked @${p.username}`);
      } else {
        await friendsApi.block(p.username);
        toast(`Blocked @${p.username}`);
      }
      setConfirmBlock(false);
      load(true);
    } catch (err) {
      toast(err.message);
    }
  };

  const signedInOther = user && profile && !profile.isSelf;
  const relStatus = profile?.relationship?.status;
  // Message: friends, or anyone whose privacy lets everyone message them (profile.canMessage when the API sends it).
  const navigate = useNavigate();
  const [messaging, setMessaging] = useState(false);
  const canMessage = !!signedInOther && !profile.viewerBlocked && relStatus !== 'blocked' && (profile.canMessage ?? relStatus === 'friends');
  const openDm = async () => {
    setMessaging(true);
    try {
      const d = await groupsApi.dm(profile.username);
      navigate(`/groups/${d.group.id}`);
    } catch (err) {
      toast(err.message);
      setMessaging(false);
    }
  };
  // Follow is optimistic: the count moves at once, the server's counts settle it, a failure puts it back.
  const onFollow = (r) => setProfile((p) => {
    const delta = r.optimistic ? (r.isFollowing ? 1 : -1) : 0;
    return {
      ...p,
      isFollowing: r.isFollowing,
      followerCount: r.followerCount ?? Math.max(0, (p.followerCount || 0) + (r.isFollowing !== p.isFollowing ? delta : 0)),
    };
  });
  const shareProfile = async () => {
    const url = `${window.location.origin}/u/${profile.username}`;
    try {
      if (navigator.share && window.matchMedia('(pointer: coarse)').matches) { await navigator.share({ title: `@${profile.username} on CalSpots`, url }); return; }
      await navigator.clipboard.writeText(url);
      toast('Profile link copied');
    } catch (err) {
      if (err?.name !== 'AbortError') toast('Couldn’t copy the link. Copy it from the address bar.');
    }
  };
  // FriendButton already offers Block (when friends) and Unblock (when blocked); the "more" menu covers the rest.
  const moreItems = signedInOther ? [
    { label: 'Share profile', onSelect: shareProfile },
    { label: 'Report', onSelect: () => setReporting(true) },
    profile.viewerBlocked && relStatus !== 'blocked' && { label: 'Unblock', onSelect: toggleBlock },
    !profile.viewerBlocked && relStatus !== 'friends' && relStatus !== 'blocked' && { label: 'Block', danger: true, onSelect: () => setConfirmBlock(true) },
  ] : [];
  const actions = profile && (
    profile.isSelf ? (
      <>
        <Link to="/settings/profile" className="btn btn--secondary"><PenLine aria-hidden="true" /> Edit profile</Link>
        <Menu
          label="More options for your profile"
          items={[{ label: 'Share profile', onSelect: shareProfile }]}
          trigger={(props) => (
            <button {...props} className="icon-btn pp__more" aria-label="More options for your profile">
              <MoreHorizontal aria-hidden="true" />
            </button>
          )}
        />
      </>
    ) : signedInOther ? (
      <>
        {(!profile.viewerBlocked || relStatus === 'blocked') && <FriendButton person={personOf(profile)} onChange={onRelationship} size="md" />}
        {!profile.viewerBlocked && relStatus !== 'blocked' && (
          <FollowButton username={profile.username} name={profile.displayName || profile.name} isFollowing={!!profile.isFollowing} canFollow={!!profile.canFollow} onChange={onFollow} />
        )}
        {canMessage && (
          <button type="button" className="btn btn--secondary pp__message" onClick={openDm} disabled={messaging} aria-busy={messaging || undefined}>
            {messaging ? 'Opening…' : 'Message'}
          </button>
        )}
        <Menu
          label={`More options for @${profile.username}`}
          items={moreItems}
          trigger={(props) => (
            <button {...props} className="icon-btn pp__more" aria-label={`More options for @${profile.username}`}>
              <MoreHorizontal aria-hidden="true" />
            </button>
          )}
        />
      </>
    ) : null
  );

  return (
    <Frame>
      {state.status === 'loading' && <ProfileSkeleton />}
      {state.status === 'missing' && <EmptyState title="Profile not found" action={<Link to="/" className="btn btn--secondary">Go to CalSpots</Link>}>There’s no profile at @{username}. The username may have changed.</EmptyState>}
      {state.status === 'private' && <EmptyState title="This profile is private">@{username} has chosen to keep their profile to themselves.</EmptyState>}
      {state.status === 'error' && <ErrorState title="That profile didn’t load" onRetry={() => load()}>{state.error}</ErrorState>}
      {profile && profile.isPrivate && (
        <ProfileCard profile={profile} actions={actions} headingAs="h1" />
      )}
      {profile && !profile.isPrivate && (
        <div className="pp">
          <ProfileCard profile={profile} appearance={user?.settings?.appearance} actions={actions} headingAs="h1">
            {profile.viewerBlocked && (
              <p className="pp__notice body-14">You blocked @{profile.username}. You don’t see each other’s reviews, and they can’t open your profile.</p>
            )}
            <FollowCounts profile={profile} onOpen={setFollows} />
            <PeopleLinks profile={profile} onOpen={setPeople} />
          </ProfileCard>
          <StudyingNow profile={profile} />
          {Array.isArray(profile.groups) && (
            <ProfileGroups profile={profile} canJoin={!!signedInOther} onGroups={(groups) => setProfile((p) => ({ ...p, groups }))} />
          )}
          <ProfileActivity profile={profile} />
        </div>
      )}
      {people && profile && (
        <PeopleModal
          title={people === 'mutual' ? 'Mutual friends' : profile.isSelf ? 'Your friends' : `${firstName(personOf(profile))}’s friends`}
          path={`${path}/${people}`}
          empty={people === 'mutual' ? 'No mutual friends right now.' : 'No friends to show yet.'}
          canAct={!!user}
          onClose={() => setPeople(null)}
        />
      )}
      {confirmBlock && (
        <ConfirmDialog title={`Block @${profile.username}?`} confirmLabel="Block" danger onConfirm={toggleBlock} onCancel={() => setConfirmBlock(false)}>
          <p>They won’t be able to see your profile or reviews, and you won’t see theirs. If you’re friends, that ends too. They aren’t told.</p>
        </ConfirmDialog>
      )}
      {follows && profile && (
        <FollowList username={profile.username} kind={follows} isSelf={profile.isSelf} count={follows === 'followers' ? profile.followerCount : profile.followingCount}
          onClose={() => setFollows(null)} onMyFollowing={(r) => { if (profile.isSelf && r.followingCount != null) setProfile((p) => ({ ...p, followingCount: r.followingCount })); }} />
      )}
      {reporting && (profile.id
        ? <ReportDialog targetType="user" targetId={profile.id} onClose={() => setReporting(false)} />
        : <MessageForm kind="report" subject={`@${profile.username}`} onClose={() => setReporting(false)} />)}
    </Frame>
  );
}

/** "41 followers · 18 following", each opening its list. Hidden on private / limited profiles (no counts sent). */
function FollowCounts({ profile, onOpen }) {
  if (profile.followerCount == null && profile.followingCount == null) return null;
  const n = (v) => Number(v || 0).toLocaleString('en-US');
  return (
    <div className="pp__people pp__follows">
      <button type="button" className="pp__mutual" onClick={() => onOpen('followers')}>
        <span className="pp__mutual-text"><strong className="medium tabular">{n(profile.followerCount)}</strong> {profile.followerCount === 1 ? 'follower' : 'followers'}</span>
      </button>
      <button type="button" className="pp__mutual" onClick={() => onOpen('following')}>
        <span className="pp__mutual-text"><strong className="medium tabular">{n(profile.followingCount)}</strong> following</span>
      </button>
    </div>
  );
}

/** Mutual friends (overlapping avatars + count) and, when the owner allows it, a link to their friends list. */
function PeopleLinks({ profile, onOpen }) {
  const mutual = profile.mutual;
  const showMutual = !profile.isSelf && mutual?.count > 0;
  const showFriends = !!profile.friendsListVisible;
  if (!showMutual && !showFriends) return null;
  return (
    <div className="pp__people">
      {showMutual && (
        <button type="button" className="pp__mutual" onClick={() => onOpen('mutual')}>
          {mutual.sample?.length > 0 && (
            <span className="pp__avstack" aria-hidden="true">
              {mutual.sample.slice(0, 3).map((m) => <Avatar key={m.id || m.username} person={m} size={24} />)}
            </span>
          )}
          <span className="pp__mutual-text">{plural(mutual.count, 'mutual friend')}</span>
        </button>
      )}
      {showFriends && (profile.isSelf
        ? <Link to="/friends" className="pp__link">Your friends</Link>
        : <button type="button" className="pp__link" onClick={() => onOpen('friends')}>Friends list</button>)}
    </div>
  );
}

/** A list of people (mutual friends or someone's friends) in a dialog. */
function PeopleModal({ title, path, empty, canAct, onClose }) {
  const [state, setState] = useState(() => (cached(path) ? { status: 'ready', people: cached(path).people } : { status: 'loading', people: [] }));
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    api(path, { signal: ctrl.signal })
      .then((d) => setState({ status: 'ready', people: d.people }))
      .catch((err) => { if (err.name !== 'AbortError') setState({ status: 'error', people: [], error: err.status === 403 ? 'This friends list is hidden.' : err.message }); });
    return () => ctrl.abort();
  }, [path, attempt]);
  const setPerson = (username, relationship) =>
    setState((s) => ({ ...s, people: s.people.map((x) => (x.username === username ? { ...x, relationship } : x)) }));

  return (
    <Modal title={title} onClose={onClose}>
      {state.status === 'loading' && <PersonSkeleton count={3} />}
      {state.status === 'error' && <ErrorState title="That list didn’t load" onRetry={() => { setState({ status: 'loading', people: [] }); setAttempt((n) => n + 1); }}>{state.error}</ErrorState>}
      {state.status === 'ready' && !state.people.length && <p className="body-14 secondary">{empty}</p>}
      {state.status === 'ready' && state.people.length > 0 && (
        <ul className="person-list pp-people">
          {state.people.map((person) => (
            <li key={person.id || person.username}>
              <PersonRow
                person={person}
                stack
                trailing={canAct && person.relationship?.status !== 'self' ? <FriendButton person={person} size="sm" onChange={(r) => setPerson(person.username, r)} /> : null}
              />
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

/**
 * "Where they're studying right now". Placeholder: CalSpots has no check-ins yet, so this renders
 * nothing. When check-ins ship, show the spot and since-when here (respecting privacy.showCheckIns).
 */
function StudyingNow() {
  return null;
}

const GROUP_ACTION = {
  public: { label: 'Join', optimistic: 'member', done: (g) => `Joined ${g.name}` },
  private: { label: 'Request to join', optimistic: 'requested', done: (g) => `Asked to join ${g.name}` },
};

/** Study groups the person is in, with Join / Request to join for the viewer. */
function ProfileGroups({ profile, canJoin, onGroups }) {
  const toast = useToast();
  const groups = profile.groups;
  const latest = useRef(groups);
  latest.current = groups;

  const setStatus = (id, viewerStatus) =>
    onGroups(latest.current.map((g) => (g.id === id ? { ...g, viewerStatus, memberCount: g.memberCount + (viewerStatus === 'member' ? 1 : 0) - (g.viewerStatus === 'member' ? 1 : 0) } : g)));

  const join = async (g) => {
    const action = GROUP_ACTION[g.visibility === 'private' ? 'private' : 'public'];
    setStatus(g.id, action.optimistic);
    try {
      const d = await api(`/groups/${g.id}/join`, { method: 'POST' });
      if (d?.status && d.status !== action.optimistic) setStatus(g.id, d.status);
      toast(action.done(g));
    } catch (err) {
      setStatus(g.id, 'none');
      toast(err.status === 0 ? err.message : `Couldn’t ${g.visibility === 'private' ? 'send a request to' : 'join'} ${g.name}. ${err.message}`);
    }
  };

  return (
    <section className="pp-section" aria-labelledby="pp-groups">
      <h2 className="display-20" id="pp-groups">Groups{groups.length > 0 && <span className="pp-section__count">{groups.length}</span>}</h2>
      {!groups.length ? (
        <p className="body-14 secondary">{profile.isSelf ? 'You’re not in any study groups yet.' : `${firstName(personOf(profile))} isn’t in any study groups yet.`}</p>
      ) : (
        <ul className="pp-groups">
          {groups.map((g) => (
            <li key={g.id} className="pp-group">
              <div className="pp-group__text">
                <span className="pp-group__name truncate" title={g.name}>{g.name}</span>
                <GroupMeta
                  parts={[
                    g.course,
                    g.visibility === 'private' ? 'Private' : null,
                    g.spot?.id ? <Link key="spot" to={`/spots/${g.spot.id}`} className="pp-group__spot">{g.spot.name}</Link> : null,
                    plural(g.memberCount ?? 0, 'member'),
                  ]}
                />
              </div>
              <GroupAction group={g} canJoin={canJoin} onJoin={() => join(g)} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** "MCB 102 · Private · Moffitt Library · 4 members". Each dot stays at the end of its line when the text wraps. */
function GroupMeta({ parts }) {
  const list = parts.filter(Boolean);
  return (
    <span className="pp-group__meta label-12 secondary">
      {list.map((part, i) => (
        <Fragment key={i}>
          <span className="pp-group__part">{part}{i < list.length - 1 && '\u00a0·'}</span>
          {i < list.length - 1 && ' '}
        </Fragment>
      ))}
    </span>
  );
}

function GroupAction({ group: g, canJoin, onJoin }) {
  if (g.viewerStatus === 'member') return <span className="pp-group__status label-13"><Check aria-hidden="true" /> Member</span>;
  if (g.viewerStatus === 'requested') return <span className="pp-group__status label-13">Requested</span>;
  if (!canJoin) return null;
  return (
    <button type="button" className="btn btn--secondary btn--sm pp-group__btn" onClick={onJoin}>
      {g.visibility === 'private' ? 'Request to join' : 'Join'}
    </button>
  );
}

function ProfileSkeleton() {
  return (
    <div className="pcard pcard--skeleton" aria-busy="true" aria-label="Loading profile">
      <div className="pcard__banner" />
      <div className="pcard__body">
        <div className="pcard__top"><span className="pcard__avatar skeleton pcard__avatar-skel" /></div>
        <div className="stack-2">
          <span className="skeleton pcard__skel-name" />
          <span className="skeleton skeleton--short" />
        </div>
        <span className="skeleton skeleton--line" />
      </div>
    </div>
  );
}
