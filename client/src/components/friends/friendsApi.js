import { api } from '../../lib/api.js';

const u = (username) => encodeURIComponent(username);

/** Every friends call in one place, so FriendButton, the Friends page and the profile agree on paths. */
export const friendsApi = {
  list: (opts) => api('/friends?sort=recent', opts),
  requests: (opts) => api('/friends/requests', opts),
  send: (username) => api('/friends/requests', { method: 'POST', body: { username } }),
  accept: (id) => api(`/friends/requests/${id}/accept`, { method: 'POST' }),
  decline: (id) => api(`/friends/requests/${id}/decline`, { method: 'POST' }),
  cancel: (id) => api(`/friends/requests/${id}`, { method: 'DELETE' }),
  remove: (username) => api(`/friends/${u(username)}`, { method: 'DELETE' }),
  block: (username) => api(`/users/${u(username)}/block`, { method: 'POST' }),
  unblock: (username) => api(`/users/${u(username)}/block`, { method: 'DELETE' }),
  search: (q, cursor, opts) => api(`/users/search?q=${encodeURIComponent(q)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, opts),
  suggestions: (opts) => api('/users/suggestions', opts),
};

/** "Maya" from "Maya Okafor-Lindqvist"; the username when there's no name. */
export const firstName = (person) => (person?.name || person?.username || '').trim().split(/\s+/)[0] || person?.username || 'them';

/** "Sent just now", "Sent 5 minutes ago", "Sent yesterday", "Sent Nov 30". */
export function sentAgo(value) {
  const min = Math.floor((Date.now() - new Date(value).getTime()) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 1) return 'Sent just now';
  if (min < 60) return `Sent ${min} minute${min === 1 ? '' : 's'} ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `Sent ${h} hour${h === 1 ? '' : 's'} ago`;
  const d = Math.floor(h / 24);
  if (d === 1) return 'Sent yesterday';
  if (d < 7) return `Sent ${d} days ago`;
  const date = new Date(value);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return `Sent ${date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: sameYear ? undefined : 'numeric' })}`;
}
