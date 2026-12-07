import { useAuth } from '../../../auth/AuthContext.jsx';
import Modal from '../../Modal.jsx';
import { EmptyState, ErrorState } from '../../States.jsx';
import PersonRow, { PersonSkeleton } from '../../friends/PersonRow.jsx';
import usePaged from '../search/usePaged.js';
import PagedFooter from '../search/PagedFooter.jsx';
import FollowButton from './FollowButton.jsx';

/**
 * Followers or following of one profile in a dialog (GET /api/users/:username/followers|following), with a Follow
 * button on each person. kind: 'followers' | 'following'.
 */
export default function FollowList({ username, kind, isSelf, onClose, onMyFollowing }) {
  const { user } = useAuth();
  const paged = usePaged(`/users/${encodeURIComponent(username)}/${kind}`, { pick: (d) => (d?.people || []).map((p) => ({ ...p, id: p.id || p.username })) });
  const title = kind === 'followers' ? (isSelf ? 'Your followers' : 'Followers') : (isSelf ? 'People you follow' : 'Following');
  // The list's own count (people this viewer can see), never the profile's stored total: the two differ when
  // someone in the list is blocked or deactivated, and the title must match the list.
  const total = paged.data?.count ?? null;

  const setPerson = (id, fields) => paged.setItems((list) => list.map((p) => (p.id === id ? { ...p, ...fields } : p)));

  return (
    <Modal title={total != null ? `${title} · ${Number(total).toLocaleString('en-US')}` : title} onClose={onClose}>
      {paged.status === 'loading' && <PersonSkeleton count={4} />}
      {paged.status === 'error' && <ErrorState title="That list didn’t load" onRetry={paged.retry}>{paged.code === 403 ? 'This profile is private.' : paged.error}</ErrorState>}
      {paged.status === 'ready' && !paged.items.length && (
        <EmptyState title={kind === 'followers' ? 'No followers yet.' : 'Not following anyone yet.'}>
          {kind === 'followers' ? (isSelf ? 'When someone follows you, they show up here.' : null) : (isSelf ? 'Follow people from their profile to see their posts in your Home feed.' : null)}
        </EmptyState>
      )}
      {paged.items.length > 0 && (
        <ul className="person-list pp-people">
          {paged.items.map((p) => (
            <li key={p.id}>
              <PersonRow person={p} stack
                trailing={user && p.relationship?.status !== 'self' && p.username !== user.username ? (
                  <FollowButton username={p.username} name={p.name} isFollowing={!!p.isFollowing} size="sm"
                    onChange={(r) => { setPerson(p.id, { isFollowing: r.isFollowing }); if (!r.optimistic) onMyFollowing?.(r); }} />
                ) : null} />
            </li>
          ))}
        </ul>
      )}
      <PagedFooter paged={paged} label="Show more" />
    </Modal>
  );
}
