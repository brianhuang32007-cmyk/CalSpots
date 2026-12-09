import { isOn } from './features.js';

/**
 * Where a post lives. With Tables on it is the server's "/t/<handle>/posts/<id>"; with Tables off (lib/features.js)
 * every in-app link uses the plain "/posts/<id>" instead. Accepts a post, or the url string of one.
 */
export function postHref(postOrUrl, fallbackId) {
  const url = typeof postOrUrl === 'string' ? postOrUrl : postOrUrl?.url;
  if (isOn('tables')) return url || (fallbackId || postOrUrl?.id ? `/t/${postOrUrl?.table?.handle || 'general'}/posts/${fallbackId || postOrUrl.id}` : '/discuss');
  const m = /\/posts\/([^/?#]+)(.*)$/.exec(url || '');
  if (m) return `/posts/${m[1]}${m[2]}`;
  const id = fallbackId || postOrUrl?.id;
  return id ? `/posts/${id}` : '/discuss';
}
