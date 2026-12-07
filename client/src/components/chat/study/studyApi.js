import { api } from '../../../lib/api.js';
import { jumpTo } from '../../../lib/chatStore.js';

/**
 * Sessions, polls and live shares are created through their own endpoints, so the chat's outbox doesn't
 * know about them. Show the new message right away (and scroll to it) instead of waiting for realtime;
 * if realtime already delivered it this only scrolls.
 */
export function showNewMessage(groupId, message) {
  if (groupId && message?.id) jumpTo(groupId, message.id).catch(() => {});
}

/** Endpoints for the study features (Backend Messaging, see the Groups plan). */
export const studyApi = {
  createSession: (groupId, body) => api(`/groups/${groupId}/sessions`, { method: 'POST', body }),
  rsvp: (sessionId, status) => api(`/sessions/${sessionId}/rsvp`, { method: 'POST', body: { status } }),
  cancelSession: (sessionId) => api(`/sessions/${sessionId}`, { method: 'DELETE' }),
  upcomingPublic: (opts) => api('/sessions/upcoming?scope=public-map', opts),

  createPoll: (groupId, body) => api(`/groups/${groupId}/polls`, { method: 'POST', body }),
  vote: (pollId, optionIds) => api(`/polls/${pollId}/vote`, { method: 'POST', body: { optionIds } }),
  closePoll: (pollId) => api(`/polls/${pollId}/close`, { method: 'POST' }),

  startLive: (groupId, body) => api(`/groups/${groupId}/live`, { method: 'POST', body }),
  updateLive: (messageId, fix) => api(`/live/${messageId}`, { method: 'POST', body: fix }),
  stopLive: (messageId) => api(`/live/${messageId}`, { method: 'DELETE' }),
};

/** Whatever a write returned, as a patch for the message: { message } or { session } or { poll }. */
export function patchFrom(res) {
  if (!res || typeof res !== 'object') return null;
  if (res.message && typeof res.message === 'object') return res.message;
  if (res.session) return { session: res.session };
  if (res.poll) return { poll: res.poll };
  return null;
}
