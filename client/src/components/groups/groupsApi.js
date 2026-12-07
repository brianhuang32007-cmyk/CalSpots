import { api, apiUpload } from '../../lib/api.js';

const g = (id) => `/groups/${encodeURIComponent(id)}`;

/**
 * GETs retry twice when the server is restarting or briefly unreachable (deploys, cold starts) before a list
 * shows its error state. Writes never retry on their own: the caller decides (they may not be idempotent).
 */
const transient = (err) => err && (err.status === 0 || err.status === 502 || err.status === 503 || err.status === 504);
async function getRetry(path, opts) {
  for (let i = 0; ; i++) {
    try {
      return await api(path, opts);
    } catch (err) {
      if (!transient(err) || i >= 2 || opts?.signal?.aborted) throw err;
      await new Promise((r) => setTimeout(r, 1200 * (i + 1)));
      if (opts?.signal?.aborted) throw err;
    }
  }
}
const qs = (params) => {
  const s = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => { if (v != null && v !== '') s.set(k, v); });
  const out = s.toString();
  return out ? `?${out}` : '';
};

/** Every groups call in one place, so the list, the info panel and the create flow agree on paths. */
export const groupsApi = {
  mine: (opts) => getRetry('/groups/mine', opts),
  discover: (params, opts) => getRetry(`/groups/discover${qs(params)}`, opts),
  suggested: (opts) => getRetry('/groups/suggested', opts),
  topics: (opts) => getRetry('/groups/topics', opts),
  create: (body) => api('/groups', { method: 'POST', body }),
  get: (id, opts) => getRetry(g(id), opts),
  update: (id, body) => api(g(id), { method: 'PATCH', body }),
  uploadPhoto: (id, blob) => apiUpload(`${g(id)}/photo`, blob),
  removePhoto: (id) => api(`${g(id)}/photo`, { method: 'DELETE' }),
  remove: (id, confirmName) => api(g(id), { method: 'DELETE', body: { confirmName } }),
  join: (id) => api(`${g(id)}/join`, { method: 'POST' }),
  leave: (id) => api(`${g(id)}/leave`, { method: 'POST' }),
  members: (id, opts) => getRetry(`${g(id)}/members`, opts),
  addMembers: (id, usernames) => api(`${g(id)}/members`, { method: 'POST', body: { usernames } }),
  setRole: (id, userId, role) => api(`${g(id)}/members/${userId}`, { method: 'PATCH', body: { role } }),
  removeMember: (id, userId) => api(`${g(id)}/members/${userId}`, { method: 'DELETE' }),
  ban: (id, userId) => api(`${g(id)}/members/${userId}/ban`, { method: 'POST' }),
  transfer: (id, userId) => api(`${g(id)}/transfer`, { method: 'POST', body: { userId } }),
  setMe: (id, body) => api(`${g(id)}/me`, { method: 'PATCH', body }),
  invite: (id, usernames) => api(`${g(id)}/invites`, { method: 'POST', body: { usernames } }),
  invites: (opts) => getRetry('/groups/invites', opts),
  acceptInvite: (inviteId) => api(`/groups/invites/${inviteId}/accept`, { method: 'POST' }),
  declineInvite: (inviteId) => api(`/groups/invites/${inviteId}/decline`, { method: 'POST' }),
  cancelRequest: (reqId) => api(`/groups/requests/${reqId}`, { method: 'DELETE' }),
  links: (id, opts) => getRetry(`${g(id)}/links`, opts),
  createLink: (id, body) => api(`${g(id)}/links`, { method: 'POST', body }),
  revokeLink: (id, code) => api(`${g(id)}/links/${encodeURIComponent(code)}`, { method: 'DELETE' }),
  previewCode: (code, opts) => getRetry(`/groups/join/${encodeURIComponent(code)}`, opts),
  joinCode: (code) => api(`/groups/join/${encodeURIComponent(code)}`, { method: 'POST' }),
  requests: (id, opts) => getRetry(`${g(id)}/requests`, opts),
  approve: (id, reqId) => api(`${g(id)}/requests/${reqId}/approve`, { method: 'POST' }),
  decline: (id, reqId) => api(`${g(id)}/requests/${reqId}/decline`, { method: 'POST' }),
  report: (id, reason) => api(`${g(id)}/report`, { method: 'POST', body: { reason } }),
  shared: (id, tab, cursor, opts) => getRetry(`${g(id)}/shared${qs({ tab, cursor })}`, opts),
  dm: (username) => api('/dm', { method: 'POST', body: { username } }),
  unread: (opts) => getRetry('/chat/unread', opts),
};

// ---------------------------------------------------------------- Small shared helpers

export const isAdminRole = (role) => role === 'admin' || role === 'owner';

/** Mirrors the server's can(): what the viewer may do in this group. */
export function can(group, action) {
  const m = group?.myMember;
  if (!m) return false;
  if (group.isDirect) return ['send', 'pin', 'createSessions'].includes(action);
  if (action === 'delete') return m.role === 'owner';
  if (action === 'manageMembers') return isAdminRole(m.role);
  const rule = group.permissions?.[action];
  return rule === 'everyone' || (!!rule && isAdminRole(m.role));
}

export const PRIVACY = {
  public: { label: 'Public', blurb: 'Anyone on CalSpots can find it in Discover and join.' },
  invite_only: { label: 'Invite only', blurb: 'Shows up in Discover, but people need an invite or your OK to join.' },
  private: { label: 'Private', blurb: 'Hidden from Discover and profiles. People join only by invite.' },
};

/** "EM" from "Econ 101A Midterm Grind", matching the server's initials. */
export function initialsFor(name) {
  const all = String(name || '').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  if (!all.length) return '?';
  // Prefer words that start with a letter, like the server ("Econ 101A Midterm Grind" → EM).
  const lettered = all.filter((w) => /^\p{L}/u.test(w));
  const words = lettered.length ? lettered : all;
  return (words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[1][0]).toUpperCase();
}

export const plural = (n, one, many = `${one}s`) => `${Number(n || 0).toLocaleString()} ${n === 1 ? one : many}`;

/** List time: "9:41 AM" today, "Yesterday", "Tue" this week, then "Nov 30" (with the year when it isn't this year). */
export function listTime(value, appearance = {}) {
  if (!value) return '';
  const d = new Date(value);
  const now = new Date();
  const startOf = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOf(now) - startOf(d)) / 86400000);
  if (days <= 0) return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: appearance.timeFormat !== '24h' });
  if (days === 1) return 'Yesterday';
  if (days < 7) return d.toLocaleDateString('en-US', { weekday: 'short' });
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}

/** "2 hours ago", "yesterday", "Nov 30". */
export function ago(value) {
  const min = Math.floor((Date.now() - new Date(value).getTime()) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 1) return 'just now';
  if (min < 60) return `${min} minute${min === 1 ? '' : 's'} ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`;
  const d = Math.floor(h / 24);
  if (d === 1) return 'yesterday';
  if (d < 7) return `${d} days ago`;
  const date = new Date(value);
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}
