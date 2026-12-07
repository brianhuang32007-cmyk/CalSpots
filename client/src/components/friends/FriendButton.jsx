import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ChevronDown } from 'lucide-react';
import { useToast } from '../Toast.jsx';
import Menu from './Menu.jsx';
import { useFriendActions } from './useFriendActions.jsx';
import { firstName, friendsApi } from './friendsApi.js';
import { adjustRequestCount, refreshRequestCount } from './requestsStore.js';
import '../../styles/friends.css';

const NONE = { status: 'none', requestId: null };

/**
 * The one relationship button, used wherever a person appears (search, suggestions, requests, profiles).
 *
 *   none             → Add friend (secondary in lists, so a page of results isn't a wall of color;
 *                      primary at size md, e.g. on a profile)
 *   request_sent     → Requested (tap to cancel)
 *   request_received → Accept + Decline
 *   friends          → Friends ▾ (View profile, Remove friend, Block)
 *   blocked          → Unblock. The server hides people who blocked you, so a "blocked" person you can
 *                      see is someone you blocked; offering the way back beats a dead end.
 *   self             → nothing
 *
 * Every action updates at once and puts things back with an error toast if the server says no.
 * onChange(relationship, { phase: 'optimistic' | 'confirmed' | 'rollback', before, friend })
 */
export default function FriendButton({ person, onChange, size = 'md' }) {
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const { askRemove, askBlock, dialog } = useFriendActions();
  const [rel, setRel] = useState(person.relationship || NONE);
  const relRef = useRef(rel);
  const busy = useRef(false);
  const [pending, setPending] = useState(false);

  // A fresh copy from the server (the parent re-fetched) wins over what we had.
  const incoming = person.relationship || NONE;
  useEffect(() => {
    if (busy.current) return;
    relRef.current = incoming;
    setRel(incoming);
  }, [person.id, incoming.status, incoming.requestId]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = (next, meta) => {
    relRef.current = next;
    setRel(next);
    onChange?.(next, meta);
  };

  const name = firstName(person);

  /** Optimistic change: show `optimistic` now, call the server, then settle or roll back. */
  async function act(optimistic, call, settle, failMsg) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    const before = relRef.current;
    update(optimistic, { phase: 'optimistic', before });
    try {
      const data = await call();
      const { rel: next, friend, message } = settle(data) || {};
      update(next || optimistic, { phase: 'confirmed', before, friend, data });
      if (message) toast(message);
    } catch (err) {
      update(before, { phase: 'rollback', before });
      toast(err?.message || failMsg);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  const add = () =>
    act(
      { status: 'request_sent', requestId: null },
      () => friendsApi.send(person.username),
      (d) => {
        const next = d?.relationship || { status: 'request_sent', requestId: d?.requestId ?? null };
        if (next.status === 'request_sent' && !next.requestId && d?.requestId) next.requestId = d.requestId;
        // They had already asked you, so the server accepted it.
        if (next.status === 'friends') {
          refreshRequestCount();
          return { rel: next, friend: d?.friend, message: `You and ${name} are now friends` };
        }
        return { rel: next };
      },
      `Couldn’t send the request to ${name}. Try again.`
    );

  // Read the request id before act() swaps in the optimistic relationship (which has none).
  const cancel = () => {
    const id = relRef.current.requestId;
    if (!id) return undefined;
    return act(
      NONE,
      () => friendsApi.cancel(id),
      () => ({ rel: NONE, message: `Request to ${name} canceled` }),
      `Couldn’t cancel the request. Try again.`
    );
  };

  const accept = () => {
    const id = relRef.current.requestId;
    if (busy.current || !id) return undefined;
    adjustRequestCount(-1);
    return act(
      { status: 'friends', requestId: null },
      () => friendsApi.accept(id),
      (d) => ({ rel: d?.relationship || { status: 'friends', requestId: null }, friend: d?.friend, message: `You and ${name} are now friends` }),
      `Couldn’t accept ${name}’s request. Try again.`
    ).then(() => { if (relRef.current.status !== 'friends') adjustRequestCount(1); });
  };

  const decline = () => {
    const id = relRef.current.requestId;
    if (busy.current || !id) return undefined;
    adjustRequestCount(-1);
    return act(
      NONE,
      () => friendsApi.decline(id),
      () => ({ rel: NONE, message: `Request from ${name} declined` }),
      `Couldn’t decline the request. Try again.`
    ).then(() => { if (relRef.current.status === 'request_received') adjustRequestCount(1); });
  };

  const unblock = () =>
    act(NONE, () => friendsApi.unblock(person.username), () => ({ rel: NONE, message: `Unblocked ${name}` }), `Couldn’t unblock ${name}. Try again.`);

  // Remove and Block confirm first; `apply` runs once confirmed and returns its undo.
  const optimistic = (next) => () => {
    const before = relRef.current;
    update(next, { phase: 'optimistic', before });
    return () => update(before, { phase: 'rollback', before });
  };

  const cls = `btn ${size === 'sm' ? 'btn--sm' : ''} fr-btn`;
  const status = rel.status;
  if (status === 'self') return null;

  return (
    <span className={`fr-action fr-action--${size}`} aria-busy={pending || undefined}>
      {status === 'none' && (
        <button type="button" className={`${cls} ${size === 'sm' ? 'btn--secondary' : 'btn--primary'}`} onClick={add} aria-label={`Add ${person.name || person.username} as a friend`}>
          Add friend
        </button>
      )}
      {status === 'request_sent' && (
        <button
          type="button"
          className={`${cls} btn--secondary fr-btn--requested`}
          onClick={cancel}
          aria-label={`Requested. Cancel your friend request to ${person.name || person.username}`}
          title="Cancel request"
        >
          <span className="fr-btn__label">Requested</span>
          <span className="fr-btn__hover" aria-hidden="true">Cancel</span>
        </button>
      )}
      {status === 'request_received' && (
        <>
          <button type="button" className={`${cls} btn--primary`} onClick={accept} aria-label={`Accept friend request from ${person.name || person.username}`}>
            Accept
          </button>
          <button type="button" className={`${cls} btn--secondary`} onClick={decline} aria-label={`Decline friend request from ${person.name || person.username}`}>
            Decline
          </button>
        </>
      )}
      {status === 'friends' && (
        <Menu
          label={`Friendship with ${person.name || person.username}`}
          items={[
            location.pathname !== `/u/${person.username}` && { label: 'View profile', onSelect: () => navigate(`/u/${person.username}`) },
            { label: 'Remove friend', onSelect: () => askRemove(person, optimistic(NONE)) },
            { label: 'Block', danger: true, onSelect: () => askBlock(person, optimistic({ status: 'blocked', requestId: null })) },
          ]}
          trigger={(p) => (
            <button {...p} className={`${cls} btn--secondary`} aria-label={`Friends with ${person.name || person.username}. Options`}>
              Friends
              <ChevronDown aria-hidden="true" />
            </button>
          )}
        />
      )}
      {status === 'blocked' && (
        <button type="button" className={`${cls} btn--secondary`} onClick={unblock} aria-label={`Unblock ${person.name || person.username}`}>
          Unblock
        </button>
      )}
      {dialog}
    </span>
  );
}
