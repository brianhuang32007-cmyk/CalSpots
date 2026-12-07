import { useCallback } from 'react';
import { useToast } from '../Toast.jsx';
import { groupsApi } from './groupsApi.js';
import { loadDetail, loadInvites, loadMine } from './groupsStore.js';

/**
 * Join a public group or ask to join an invite-only one. Calls onState('member' | 'requested') straight
 * away, then puts the old state back (onState(before)) with an error toast if the server says no.
 * Resolves to the final state.
 */
export function useJoinGroup() {
  const toast = useToast();
  return useCallback(async (group, { before = 'none', onState } = {}) => {
    const asking = group.privacy === 'invite_only';
    const optimistic = asking ? 'requested' : 'member';
    onState?.(optimistic);
    try {
      const d = await groupsApi.join(group.id);
      const final = d?.group?.myMember || d?.status === 'member' || d?.joined ? 'member' : asking ? 'requested' : 'member';
      if (final !== optimistic) onState?.(final);
      toast(final === 'member' ? `Joined ${group.name}` : `Asked to join ${group.name}. An admin will review it.`);
      if (final === 'member') loadMine({ quiet: true });
      else loadInvites({ quiet: true });
      loadDetail(group.id, { quiet: true });
      return final;
    } catch (err) {
      if (err.status === 409 && asking) { onState?.('requested'); return 'requested'; }
      onState?.(before);
      toast(err.status === 0 ? err.message : `Couldn’t ${asking ? 'send a request to' : 'join'} ${group.name}. ${err.message}`);
      return before;
    }
  }, [toast]);
}
