import { api } from '../../lib/api.js';

/*
 * Discussion feeds, posts and comments (docs/discussion-plan.md 2.1, 2.4, 2.5). Tables calls live in
 * tables/tablesApi.js (Agent 7); this file only covers what the feed, post page and comment tree need.
 */

const qs = (params) => {
  const p = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => { if (v != null && v !== '') p.set(k, v); });
  const s = p.toString();
  return s ? `?${s}` : '';
};

export const FEEDS = [
  { value: 'home', label: 'Home' },
  { value: 'popular', label: 'Popular' },
  { value: 'all', label: 'All' },
];
export const FEED_SORTS = [
  { value: 'for_you', label: 'For You', homeOnly: true },
  { value: 'hot', label: 'Hot' },
  { value: 'new', label: 'New' },
  { value: 'top', label: 'Top' },
  { value: 'rising', label: 'Rising' },
];
export const TIME_WINDOWS = [
  { value: 'day', label: 'Today' },
  { value: 'week', label: 'This week' },
  { value: 'month', label: 'This month' },
  { value: 'year', label: 'This year' },
  { value: 'all', label: 'All time' },
];
export const COMMENT_SORTS = [
  { value: 'best', label: 'Best' },
  { value: 'top', label: 'Top' },
  { value: 'new', label: 'New' },
  { value: 'old', label: 'Old' },
  { value: 'controversial', label: 'Controversial' },
];
export const DEFAULT_SORT = { home: 'for_you', popular: 'hot', all: 'hot' };
export const MAX_VISIBLE_DEPTH = 8;

export const feedPath = ({ feed, sort, time, cursor }) => `/discuss/feed${qs({ feed, sort, time: sort === 'top' ? time : undefined, cursor })}`;
export const postPath = (id) => `/posts/${id}`;
export const commentsPath = (postId, { sort, parent, comment, cursor, offset } = {}) => `/posts/${postId}/comments${qs({ sort, parent, comment, cursor, offset })}`;

const toggle = (id, what, on) => api(`/posts/${id}/${what}`, { method: on ? 'POST' : 'DELETE' });

export const discussApi = {
  feed: (params, signal) => api(feedPath(params), { signal }),
  newCount: ({ feed, since }, signal) => api(`/discuss/feed/new-count${qs({ feed, since })}`, { signal }),

  post: (id, signal) => api(postPath(id), { signal }),
  createPost: (body) => api('/posts', { method: 'POST', body }),
  updatePost: (id, body) => api(`/posts/${id}`, { method: 'PATCH', body }),
  deletePost: (id) => api(`/posts/${id}`, { method: 'DELETE' }),
  crosspost: (id, body) => api(`/posts/${id}/crosspost`, { method: 'POST', body }),
  bestAnswer: (id, commentId) => api(`/posts/${id}/best-answer`, { method: 'POST', body: { commentId } }),
  save: (id, on) => toggle(id, 'save', on),
  hide: (id, on) => toggle(id, 'hide', on),
  follow: (id, on) => toggle(id, 'follow', on),
  share: (id, channel) => api(`/posts/${id}/share`, { method: 'POST', body: { channel } }),

  comments: (postId, params, signal) => api(commentsPath(postId, params), { signal }),
  createComment: (postId, body) => api(`/posts/${postId}/comments`, { method: 'POST', body }),
  updateComment: (postId, id, body) => api(`/posts/${postId}/comments/${id}`, { method: 'PATCH', body }),
  deleteComment: (postId, id) => api(`/posts/${postId}/comments/${id}`, { method: 'DELETE' }),

  /** Card or compact, remembered on the account (settings.discuss.view). */
  setView: (view) => api('/me/settings/discuss', { method: 'PATCH', body: { view } }),
};

/** "/t/econ101a/posts/<id>/comment/<cid>": a comment's permalink, also "Continue this thread". */
export const commentUrl = (post, commentId) => `${post.url || `/t/${post.table?.handle || 'general'}/posts/${post.id}`}/comment/${commentId}`;
export const absolute = (path) => `${window.location.origin}${path}`;

/** "1.2k" for big counts, plain below 10,000. */
export function compactCount(n) {
  const v = Number(n) || 0;
  if (v < 10000) return v.toLocaleString('en-US');
  if (v < 1e6) return `${(v / 1000).toFixed(v < 100000 ? 1 : 0).replace(/\.0$/, '')}k`;
  return `${(v / 1e6).toFixed(1).replace(/\.0$/, '')}m`;
}
