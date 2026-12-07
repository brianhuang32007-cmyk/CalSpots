import { useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { api } from '../../../lib/api.js';
import { useToast } from '../../Toast.jsx';

export const followApi = {
  follow: (username) => api(`/users/${encodeURIComponent(username)}/follow`, { method: 'POST', body: { surface: 'profile' } }),
  unfollow: (username) => api(`/users/${encodeURIComponent(username)}/follow`, { method: 'DELETE' }),
};

/**
 * Follow / Following (one-way, like X; separate from Friends). Optimistic: flips at once, rolls back with a toast
 * if the server says no. onChange({ isFollowing, followerCount?, followingCount? }) on every change; counts come
 * from the server's answer. Hidden when following isn't allowed and you don't already follow them.
 */
export default function FollowButton({ username, isFollowing, canFollow = true, onChange, size = 'md', name }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  if (!isFollowing && !canFollow) return null;
  const who = name || `@${username}`;

  const toggle = async () => {
    const next = !isFollowing;
    const mine = ++seq.current;
    onChange?.({ isFollowing: next, optimistic: true });
    setBusy(true);
    try {
      const d = next ? await followApi.follow(username) : await followApi.unfollow(username);
      if (mine === seq.current) onChange?.({ isFollowing: d.isFollowing ?? next, followerCount: d.followerCount, followingCount: d.followingCount });
      toast(next ? `Following ${who}. Their posts show up in your Home feed.` : `Unfollowed ${who}`);
    } catch (err) {
      if (mine === seq.current) onChange?.({ isFollowing: !next, optimistic: true, rollback: true });
      toast(err.status === 0 ? err.message : `Couldn’t ${next ? 'follow' : 'unfollow'} ${who}. ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const sm = size === 'sm' ? 'btn--sm' : '';
  if (isFollowing) {
    return (
      <button type="button" className={`btn btn--secondary ${sm} tb-join--swap fl-btn`} onClick={toggle} disabled={busy} aria-pressed="true" aria-label={`Following ${who}. Unfollow`}>
        <span className="tb-join__idle"><Check aria-hidden="true" />Following</span><span className="tb-join__hover" aria-hidden="true">Unfollow</span>
      </button>
    );
  }
  return (
    <button type="button" className={`btn btn--secondary ${sm} fl-btn`} onClick={toggle} disabled={busy} aria-pressed="false" aria-label={`Follow ${who}`}>
      Follow
    </button>
  );
}
