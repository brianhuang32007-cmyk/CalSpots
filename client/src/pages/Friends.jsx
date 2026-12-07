import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { MoreHorizontal, Search } from 'lucide-react';
import AppShell from '../components/AppShell.jsx';
import { EmptyState, ErrorState } from '../components/States.jsx';
import { useToast } from '../components/Toast.jsx';
import FriendButton from '../components/friends/FriendButton.jsx';
import PersonRow, { PersonSkeleton } from '../components/friends/PersonRow.jsx';
import Menu from '../components/friends/Menu.jsx';
import { useFriendActions } from '../components/friends/useFriendActions.jsx';
import { firstName, friendsApi, sentAgo } from '../components/friends/friendsApi.js';
import { setRequestCount, useRequestCount } from '../components/friends/requestsStore.js';
import { cached } from '../lib/api.js';
import { useSlidingIndicator } from '../lib/useSlidingIndicator.js';
import '../styles/friends.css';

const TABS = [
  { id: 'friends', label: 'Friends' },
  { id: 'requests', label: 'Requests' },
  { id: 'find', label: 'Find people' },
];
const FRIENDS_PATH = '/friends?sort=recent';
const REQUESTS_PATH = '/friends/requests';

const fold = (s) => (s || '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const byName = (a, b) => (a.name || a.username).localeCompare(b.name || b.username, 'en', { sensitivity: 'base' });
const byRecent = (a, b) => new Date(b.friendsSince || 0) - new Date(a.friendsSince || 0);
const byAt = (a, b) => new Date(b.at) - new Date(a.at);
const without = (list, id) => list.filter((x) => x.id !== id);

export default function Friends() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.some((t) => t.id === params.get('tab')) ? params.get('tab') : 'friends';
  const [visited, setVisited] = useState(() => new Set([tab]));
  const pendingCount = useRequestCount();
  const tabsRef = useRef(null);
  useSlidingIndicator(tabsRef, '.segmented__tab.is-active', [tab, pendingCount > 0]);

  useEffect(() => { document.title = 'Friends · CalSpots'; }, []);
  useEffect(() => { setVisited((v) => (v.has(tab) ? v : new Set(v).add(tab))); }, [tab]);

  // A tab change is a small in-page switch, so it replaces the URL and skips the page cross-fade.
  const setTab = useCallback(
    (id) => setParams(id === 'friends' ? {} : { tab: id }, { replace: true, preventScrollReset: true, viewTransition: false }),
    [setParams]
  );

  // ---------------------------------------------------------------- data
  const [friends, setFriends] = useState(() => {
    const hit = cached(FRIENDS_PATH);
    return hit ? { status: 'ready', items: hit.friends } : { status: 'loading', items: [] };
  });
  const [requests, setRequests] = useState(() => {
    const hit = cached(REQUESTS_PATH);
    return hit ? { status: 'ready', received: hit.received, sent: hit.sent } : { status: 'loading', received: [], sent: [] };
  });

  const loadFriends = useCallback((signal) => {
    friendsApi.list({ signal })
      .then((d) => setFriends({ status: 'ready', items: d.friends }))
      .catch((err) => {
        if (err.name === 'AbortError') return;
        setFriends((s) => (s.status === 'ready' ? s : { status: 'error', items: [], error: err.message }));
      });
  }, []);
  const loadRequests = useCallback((signal) => {
    friendsApi.requests({ signal })
      .then((d) => {
        setRequests({ status: 'ready', received: d.received, sent: d.sent });
        setRequestCount(d.received.length);
      })
      .catch((err) => {
        if (err.name === 'AbortError') return;
        setRequests((s) => (s.status === 'ready' ? s : { status: 'error', received: [], sent: [], error: err.message }));
      });
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    loadFriends(ctrl.signal);
    loadRequests(ctrl.signal);
    return () => ctrl.abort();
  }, [loadFriends, loadRequests]);

  const retryFriends = () => { setFriends({ status: 'loading', items: [] }); loadFriends(); };
  const retryRequests = () => { setRequests({ status: 'loading', received: [], sent: [] }); loadRequests(); };

  // ---------------------------------------------------------------- list updates (no reloads)
  const addFriend = (person, extra) =>
    setFriends((s) => ({
      ...s,
      status: 'ready',
      items: [{ ...person, ...extra, relationship: { status: 'friends', requestId: null }, friendsSince: new Date().toISOString() }, ...without(s.items, person.id)],
    }));
  const dropFriend = (id) => setFriends((s) => ({ ...s, items: without(s.items, id) }));
  const putBackFriend = (person) => setFriends((s) => ({ ...s, items: [...without(s.items, person.id), person] }));

  /** Accept / Decline on a received request (FriendButton does the call and the badge). */
  const onReceivedChange = (item) => (rel, meta) => {
    if (meta.phase === 'rollback') {
      setRequests((s) => ({ ...s, received: [...without(s.received, item.id), item].sort(byAt) }));
      dropFriend(item.from.id);
      return;
    }
    setRequests((s) => ({ ...s, received: without(s.received, item.id) }));
    if (rel.status === 'friends') addFriend(item.from, meta.friend);
  };

  const toast = useToast();
  const cancelSent = async (item) => {
    setRequests((s) => ({ ...s, sent: without(s.sent, item.id) }));
    try {
      await friendsApi.cancel(item.id);
      toast(`Request to ${firstName(item.to)} canceled`);
    } catch (err) {
      setRequests((s) => ({ ...s, sent: [...without(s.sent, item.id), item].sort(byAt) }));
      toast(err.message || 'Couldn’t cancel the request. Try again.');
    }
  };

  /** Something changed in Find people: refresh the other two lists quietly. */
  const onFoundChange = useCallback((rel, meta) => {
    if (meta.phase !== 'confirmed') return;
    loadFriends();
    loadRequests();
  }, [loadFriends, loadRequests]);

  // ---------------------------------------------------------------- tabs
  const onTabKey = (e) => {
    const i = TABS.findIndex((t) => t.id === tab);
    let next = null;
    if (e.key === 'ArrowRight') next = (i + 1) % TABS.length;
    else if (e.key === 'ArrowLeft') next = (i - 1 + TABS.length) % TABS.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = TABS.length - 1;
    if (next == null) return;
    e.preventDefault();
    setTab(TABS[next].id);
    tabsRef.current.querySelector(`#fr-tab-${TABS[next].id}`)?.focus();
  };

  return (
    <AppShell>
      <div className="container container--narrow friends">
        <header className="friends__head">
          <h1 className="display-28">Friends</h1>
          <p className="body-14 secondary">See who you study with, answer requests and look people up by name or username.</p>
        </header>

        <div className="segmented slide-ind slide-ind--pill friends__tabs" role="tablist" aria-label="Friends" ref={tabsRef} onKeyDown={onTabKey}>
          {TABS.map((t) => (
            <span key={t.id}>
              <button
                type="button"
                role="tab"
                id={`fr-tab-${t.id}`}
                aria-selected={tab === t.id}
                aria-controls={`fr-panel-${t.id}`}
                tabIndex={tab === t.id ? 0 : -1}
                className={`segmented__tab ${tab === t.id ? 'is-active' : ''}`}
                onClick={() => setTab(t.id)}
              >
                {t.label}
                {t.id === 'requests' && pendingCount > 0 && (
                  <span className="fr-count">
                    <span aria-hidden="true">{pendingCount > 99 ? '99+' : pendingCount}</span>
                    <span className="visually-hidden">, {pendingCount} waiting</span>
                  </span>
                )}
              </button>
            </span>
          ))}
        </div>

        <section className="friends__panel" role="tabpanel" id="fr-panel-friends" aria-labelledby="fr-tab-friends" hidden={tab !== 'friends'}>
          <FriendsList state={friends} onRetry={retryFriends} onFind={() => setTab('find')} dropFriend={dropFriend} putBackFriend={putBackFriend} />
        </section>

        <section className="friends__panel" role="tabpanel" id="fr-panel-requests" aria-labelledby="fr-tab-requests" hidden={tab !== 'requests'}>
          <RequestsList state={requests} onRetry={retryRequests} onReceivedChange={onReceivedChange} onCancel={cancelSent} onFind={() => setTab('find')} />
        </section>

        <section className="friends__panel fr-find" role="tabpanel" id="fr-panel-find" aria-labelledby="fr-tab-find" hidden={tab !== 'find'}>
          {visited.has('find') && <FindPeople onChange={onFoundChange} />}
        </section>
      </div>
    </AppShell>
  );
}

// ==================================================================== Friends tab
function FriendsList({ state, onRetry, onFind, dropFriend, putBackFriend }) {
  const navigate = useNavigate();
  const { askRemove, askBlock, dialog } = useFriendActions();
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState('recent');
  const filterId = useId();
  const sortId = useId();

  if (state.status === 'loading') return <PersonSkeleton count={5} label="Loading your friends" />;
  if (state.status === 'error') return <ErrorState title="Your friends didn’t load" onRetry={onRetry}>{state.error}</ErrorState>;
  if (!state.items.length) {
    return (
      <EmptyState title="You haven’t added anyone yet." action={<button type="button" className="btn btn--secondary" onClick={onFind}>Find people</button>}>
        Look up classmates by name or username, or start with people you may know.
      </EmptyState>
    );
  }

  const q = fold(filter.trim());
  const shown = state.items
    .filter((p) => !q || fold(`${p.name} ${p.username}`).includes(q))
    .sort(sort === 'name' ? byName : byRecent);

  // Remove and Block take the row out at once; the undo puts it back if the server says no.
  const optimisticDrop = (p) => () => { dropFriend(p.id); return () => putBackFriend(p); };

  return (
    <>
      <div className="fr-toolbar">
        <div className="search">
          <Search aria-hidden="true" />
          <label htmlFor={filterId} className="visually-hidden">Filter your friends</label>
          <input id={filterId} className="input" type="search" placeholder="Filter by name or username" value={filter} onChange={(e) => setFilter(e.target.value)} autoComplete="off" spellCheck={false} />
        </div>
        <label htmlFor={sortId} className="visually-hidden">Sort friends</label>
        <select id={sortId} className="select" value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="recent">Recently added</option>
          <option value="name">Name (A–Z)</option>
        </select>
      </div>
      <p className="fr-summary" aria-live="polite">
        {q ? `${shown.length} of ${state.items.length} friend${state.items.length === 1 ? '' : 's'}` : `${state.items.length} friend${state.items.length === 1 ? '' : 's'}`}
      </p>
      {shown.length ? (
        <ul className="person-list">
          {shown.map((p) => (
            <li key={p.id}>
              <PersonRow
                person={p}
                trailing={
                  <Menu
                    label={`Options for ${p.name || p.username}`}
                    items={[
                      { label: 'View profile', onSelect: () => navigate(`/u/${p.username}`) },
                      { label: 'Remove friend', onSelect: () => askRemove(p, optimisticDrop(p)) },
                      { label: 'Block', danger: true, onSelect: () => askBlock(p, optimisticDrop(p)) },
                    ]}
                    trigger={(props) => (
                      <button {...props} className="icon-btn fr-more" aria-label={`Options for ${p.name || p.username}`}>
                        <MoreHorizontal aria-hidden="true" />
                      </button>
                    )}
                  />
                }
              />
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title={`No friends match ‘${filter.trim()}’`} action={<button type="button" className="btn btn--secondary" onClick={() => setFilter('')}>Clear filter</button>}>
          The filter checks names and usernames of people you’ve already added. To find someone new, use Find people.
        </EmptyState>
      )}
      {dialog}
    </>
  );
}

// ==================================================================== Requests tab
function RequestsList({ state, onRetry, onReceivedChange, onCancel, onFind }) {
  if (state.status === 'loading') return <PersonSkeleton count={3} label="Loading friend requests" />;
  if (state.status === 'error') return <ErrorState title="Your requests didn’t load" onRetry={onRetry}>{state.error}</ErrorState>;

  return (
    <>
      <section className="fr-section" aria-labelledby="fr-received">
        <h2 className="display-20 fr-section__head" id="fr-received">
          Received
          {state.received.length > 0 && <span className="fr-section__count">{state.received.length}</span>}
        </h2>
        {state.received.length ? (
          <ul className="person-list">
            {state.received.map((r) => (
              <li key={r.id}>
                <PersonRow
                  person={r.from}
                  detail={sentAgo(r.at)}
                  stack
                  trailing={
                    <FriendButton
                      size="sm"
                      person={{ ...r.from, relationship: { status: 'request_received', requestId: r.id } }}
                      onChange={onReceivedChange(r)}
                    />
                  }
                />
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="No requests waiting">When someone sends you a friend request, it shows up here.</EmptyState>
        )}
      </section>

      <section className="fr-section" aria-labelledby="fr-sent">
        <h2 className="fr-section__sub" id="fr-sent">
          Sent{state.sent.length > 0 ? ` · ${state.sent.length}` : ''}
        </h2>
        {state.sent.length ? (
          <ul className="person-list">
            {state.sent.map((r) => (
              <li key={r.id}>
                <PersonRow
                  person={r.to}
                  detail={sentAgo(r.at)}
                  stack
                  trailing={
                    <button type="button" className="btn btn--sm btn--secondary fr-btn" onClick={() => onCancel(r)} aria-label={`Cancel friend request to ${r.to.name || r.to.username}`}>
                      Cancel request
                    </button>
                  }
                />
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="You haven’t sent any requests" action={<button type="button" className="btn btn--secondary" onClick={onFind}>Find people</button>}>
            Requests you send stay here until they’re answered or you cancel them.
          </EmptyState>
        )}
      </section>
    </>
  );
}

// ==================================================================== Find people tab
const longEnough = (q) => q.replace(/^@/, '').length >= (q.startsWith('@') ? 1 : 2);

function FindPeople({ onChange }) {
  const inputId = useId();
  const [q, setQ] = useState('');
  const [query, setQuery] = useState(''); // q after the 250 ms pause
  const [res, setRes] = useState({ status: 'idle', items: [], next: null, query: '' });
  const [more, setMore] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const toast = useToast();

  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    if (!query || !longEnough(query)) { setRes({ status: 'idle', items: [], next: null, query: '' }); return undefined; }
    const ctrl = new AbortController();
    setRes((r) => ({ ...r, status: 'loading' }));
    friendsApi.search(query, null, { signal: ctrl.signal })
      .then((d) => setRes({ status: 'ready', items: d.results, next: d.nextCursor, query }))
      .catch((err) => { if (err.name !== 'AbortError') setRes({ status: 'error', items: [], next: null, query, error: err.message }); });
    return () => ctrl.abort();
  }, [query, attempt]);

  const loadMore = async () => {
    setMore(true);
    try {
      const d = await friendsApi.search(res.query, res.next);
      setRes((r) => {
        const seen = new Set(r.items.map((p) => p.id));
        return { ...r, items: [...r.items, ...d.results.filter((p) => !seen.has(p.id))], next: d.nextCursor };
      });
    } catch (err) {
      toast(err.message || 'More results didn’t load. Try again.');
    } finally {
      setMore(false);
    }
  };

  // Keep each row's relationship in step so it survives tab switches and "Load more".
  const onPersonChange = (id) => (rel, meta) => {
    setRes((r) => ({ ...r, items: r.items.map((p) => (p.id === id ? { ...p, relationship: rel } : p)) }));
    onChange(rel, meta);
  };

  const typed = q.trim();
  const waiting = typed !== query || res.status === 'loading'; // typing, or the request is out
  const hasOld = res.items.length > 0 || (res.status === 'ready' && res.query);

  let body = null;
  if (!typed) {
    body = null;
  } else if (!longEnough(typed)) {
    body = <p className="fr-hint">Keep typing. Two letters of a name, or @ and the start of a username.</p>;
  } else if (res.status === 'error' && !waiting) {
    body = <ErrorState title="Search didn’t work" onRetry={() => setAttempt((n) => n + 1)}>{res.error}</ErrorState>;
  } else if (waiting && !hasOld) {
    body = <PersonSkeleton count={4} label="Searching" />;
  } else if (res.status === 'ready' || hasOld) {
    body = res.items.length ? (
      <div className={`friends__panel ${waiting ? 'is-switching' : ''}`} aria-busy={waiting || undefined}>
        <ul className="person-list">
          {res.items.map((p) => (
            <li key={p.id}>
              <PersonRow
                person={p}
                stack={p.relationship?.status === 'request_received'}
                trailing={p.relationship?.status === 'self' ? <span className="fr-you">You</span> : <FriendButton size="sm" person={p} onChange={onPersonChange(p.id)} />}
              />
            </li>
          ))}
        </ul>
        {res.next && (
          <div className="fr-more-row">
            <button type="button" className="btn btn--secondary" onClick={loadMore} disabled={more} aria-busy={more || undefined}>
              {more ? 'Loading…' : 'Load more'}
            </button>
          </div>
        )}
      </div>
    ) : (
      <div className={`state friends__panel ${waiting ? 'is-switching' : ''}`}>
        <p className="state__body break-anywhere">No one found for ‘{res.query}’. Check the spelling or try their username.</p>
      </div>
    );
  }

  const announce = !typed || waiting || res.status !== 'ready' ? '' : res.items.length ? `${res.items.length}${res.next ? '+' : ''} people found` : 'No one found';

  return (
    <>
      <div className="search">
        <Search aria-hidden="true" />
        <label htmlFor={inputId} className="visually-hidden">Search people by name or username</label>
        <input
          id={inputId}
          className="input"
          type="search"
          placeholder="Name or @username"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="search"
          maxLength={60}
        />
      </div>
      <p className="visually-hidden" aria-live="polite">{announce}</p>
      {/* Stays mounted while you type, so clearing the box brings the same list back at once */}
      <div className="friends__panel" hidden={!!typed}>
        <Suggestions onChange={onChange} />
      </div>
      {body}
    </>
  );
}

function Suggestions({ onChange }) {
  const [state, setState] = useState(() => {
    const hit = cached('/users/suggestions');
    return hit ? { status: 'ready', people: hit.people } : { status: 'loading', people: [] };
  });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    friendsApi.suggestions({ signal: ctrl.signal })
      .then((d) => setState({ status: 'ready', people: d.people }))
      .catch((err) => { if (err.name !== 'AbortError') setState((s) => (s.status === 'ready' ? s : { status: 'error', people: [], error: err.message })); });
    return () => ctrl.abort();
  }, [attempt]);

  const onPersonChange = (id) => (rel, meta) => {
    setState((s) => ({ ...s, people: s.people.map((p) => (p.id === id ? { ...p, relationship: rel } : p)) }));
    onChange(rel, meta);
  };

  return (
    <section className="fr-section" aria-labelledby="fr-suggest">
      <h2 className="display-20" id="fr-suggest">People you may know</h2>
      {state.status === 'loading' && <PersonSkeleton count={4} label="Loading suggestions" />}
      {state.status === 'error' && <ErrorState title="Suggestions didn’t load" onRetry={() => { setState({ status: 'loading', people: [] }); setAttempt((n) => n + 1); }}>{state.error}</ErrorState>}
      {state.status === 'ready' && !state.people.length && (
        <EmptyState title="No suggestions yet">
          They’re based on mutual friends, your study groups, your major and class year. Search above to find someone you know.
        </EmptyState>
      )}
      {state.status === 'ready' && state.people.length > 0 && (
        <ul className="person-list">
          {state.people.map((p) => (
            <li key={p.id}>
              <PersonRow person={p} detail={p.why} hideMutual={/mutual/i.test(p.why || '')} stack={p.relationship?.status === 'request_received'} trailing={<FriendButton size="sm" person={p} onChange={onPersonChange(p.id)} />} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
