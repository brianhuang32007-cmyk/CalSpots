import { api } from '../../../lib/api.js';
import { myTablesChanged } from './myTables.js';

const h = (handle) => encodeURIComponent(String(handle || '').replace(/^t\//i, ''));
const qs = (params) => {
  const s = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => { if (v != null && v !== '') s.set(k, v); });
  const out = s.toString();
  return out ? `?${out}` : '';
};

/** Runs a call that changes the viewer's Tables, then tells the left nav ("Your Tables") to refresh. */
const changesMine = (call) => call.then((d) => { myTablesChanged(); return d; });

/** Every /api/tables call in one place (docs/discussion-plan.md 2.2, 2.3, 2.6). */
export const tablesApi = {
  path: (handle) => `/tables/${h(handle)}`,
  get: (handle, opts) => api(`/tables/${h(handle)}`, opts),
  listPath: ({ category, sort = 'popular', cursor } = {}) => `/tables${qs({ category, sort, cursor })}`,
  list: (params, opts) => api(tablesApi.listPath(params), opts),
  trending: (limit = 5, opts) => api(`/tables/trending?limit=${limit}`, opts),
  suggested: (limit = 6, opts) => api(`/tables/suggested?limit=${limit}`, opts),
  mine: (opts) => api('/tables/mine', opts),
  invites: (opts) => api('/tables/invites', opts),
  check: (handle, opts) => api(`/tables/check?handle=${encodeURIComponent(handle)}`, opts),
  create: (body) => changesMine(api('/tables', { method: 'POST', body })),
  update: (handle, body) => api(`/tables/${h(handle)}`, { method: 'PATCH', body }),
  /** Owner or site admin; confirmHandle = the handle as typed (DELETE /api/tables/:handle). */
  remove: (handle, confirmHandle) => changesMine(api(`/tables/${h(handle)}`, { method: 'DELETE', body: { confirmHandle } })),
  setImage: (handle, kind, body) => api(`/tables/${h(handle)}/${kind}`, { method: 'POST', body }),
  clearImage: (handle, kind) => api(`/tables/${h(handle)}/${kind}`, { method: 'DELETE' }),
  postsPath: (handle, { sort = 'hot', time, label, cursor } = {}) => `/tables/${h(handle)}/posts${qs({ sort, time: sort === 'top' ? time : undefined, label, cursor })}`,
  posts: (handle, params, opts) => api(tablesApi.postsPath(handle, params), opts),

  join: (handle) => changesMine(api(`/tables/${h(handle)}/membership`, { method: 'POST' })),
  leave: (handle) => changesMine(api(`/tables/${h(handle)}/membership`, { method: 'DELETE' })),
  notify: (handle, notifyLevel) => api(`/tables/${h(handle)}/membership`, { method: 'PATCH', body: { notifyLevel } }),
  invite: (handle, usernames) => api(`/tables/${h(handle)}/invites`, { method: 'POST', body: { usernames } }),
  acceptInvite: (id) => changesMine(api(`/tables/invites/${id}/accept`, { method: 'POST' })),
  declineInvite: (id) => api(`/tables/invites/${id}/decline`, { method: 'POST' }),
  requests: (handle, opts) => api(`/tables/${h(handle)}/requests`, opts),
  approveRequest: (handle, userId) => api(`/tables/${h(handle)}/requests/${userId}/approve`, { method: 'POST' }),
  declineRequest: (handle, userId) => api(`/tables/${h(handle)}/requests/${userId}/decline`, { method: 'POST' }),
  members: (handle, { role, status, cursor } = {}, opts) => api(`/tables/${h(handle)}/members${qs({ role, status, cursor })}`, opts),

  queue: (handle, opts) => api(`/tables/${h(handle)}/mod/queue`, opts),
  act: (handle, body) => api(`/tables/${h(handle)}/mod/actions`, { method: 'POST', body }),
  log: (handle, cursor, opts) => api(`/tables/${h(handle)}/mod/log${qs({ cursor })}`, opts),
  moderators: (handle, body) => api(`/tables/${h(handle)}/moderators`, { method: 'PUT', body }),
};

export const CATEGORIES = [
  { value: 'class', label: 'Class' },
  { value: 'study_spot', label: 'Study spot' },
  { value: 'major', label: 'Major' },
  { value: 'housing', label: 'Dorm or housing' },
  { value: 'club', label: 'Club' },
  { value: 'hobby', label: 'Hobby' },
  { value: 'campus_life', label: 'Campus life' },
  { value: 'other', label: 'Other' },
];
export const CATEGORY_LABEL = Object.fromEntries(CATEGORIES.map((c) => [c.value, c.label]));

export const TABLE_TYPES = [
  { value: 'public', label: 'Public', blurb: 'Anyone can see it, join and post.' },
  { value: 'restricted', label: 'Restricted', blurb: 'Anyone can see it and join. Only members the moderators approve can post.' },
  { value: 'private', label: 'Private', blurb: 'Only members see it. People join by invite or by asking. Never shown in search, Browse or feeds.' },
];
export const TYPE_LABEL = Object.fromEntries(TABLE_TYPES.map((t) => [t.value, t.label]));

export const ICON_COLORS = ['blue', 'gold', 'coral', 'teal', 'green', 'purple', 'slate', 'rose'];
export const BANNER_COLORS = ['blue', 'gold', 'coral', 'teal', 'green', 'purple', 'slate', 'sand'];
export const COLOR_NAMES = { blue: 'Blue', gold: 'Gold', coral: 'Coral', teal: 'Teal', green: 'Green', purple: 'Purple', slate: 'Slate', rose: 'Rose', sand: 'Sand' };

export const LIMITS = {
  handleMin: 3, handleMax: 21, displayName: 60, description: 160, about: 3000, rules: 10, ruleTitle: 60, ruleDescription: 500, labels: 20, labelName: 30, pins: 2,
};

/** The posting topics: every new Table starts with them (server DEFAULT_LABELS). */
export const DEFAULT_LABELS = [
  { key: 'looking', name: 'Looking for a spot' },
  { key: 'review', name: 'Spot review' },
  { key: 'finals', name: 'Finals' },
  { key: 'late_night', name: 'Late night' },
  { key: 'group_study', name: 'Group study' },
  { key: 'questions', name: 'Questions' },
  { key: 'lost_found', name: 'Lost and found' },
  { key: 'general', name: 'General' },
];

/** Same rules as the server's handleProblem(): the message to show, or null. */
export function handleProblem(handle) {
  const v = String(handle || '');
  if (!v) return 'Pick a handle.';
  if (v.length < LIMITS.handleMin) return 'Use at least 3 characters.';
  if (v.length > LIMITS.handleMax) return 'Use 21 characters or fewer.';
  if (!/^[A-Za-z0-9_]+$/.test(v)) return 'Use only letters, numbers and underscores.';
  return null;
}

/** "1 member", "1,204 members". */
export const count = (n, one, many = `${one}s`) => `${Number(n || 0).toLocaleString('en-US')} ${n === 1 ? one : many}`;

/** "1.2k" for big numbers in tight rows; exact below 10,000. */
export const compact = (n) => {
  const v = Number(n || 0);
  if (v < 10000) return v.toLocaleString('en-US');
  return `${(v / 1000).toFixed(v < 100000 ? 1 : 0).replace(/\.0$/, '')}k`;
};

/** "Created Sep 4, 2026". */
export const createdOn = (iso) => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '');

/**
 * The membership a join would give right away (optimistic), or null when it only sends a request.
 * public / restricted: active member. private: pending. An invite: active.
 */
export function optimisticJoin(table) {
  const m = table.membership;
  if (m?.status === 'invited' || table.type !== 'private') {
    return { role: 'member', status: 'active', notifyLevel: 'popular', canPost: table.type !== 'restricted', banUntil: null, inviteId: null };
  }
  return { role: 'member', status: 'pending', notifyLevel: 'popular', canPost: false, banUntil: null, inviteId: null };
}
