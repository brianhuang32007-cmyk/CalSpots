import { api, ApiError } from '../../lib/api.js';

/** Thread topics, in the order the chips show them (labels from the posting plan). */
export const TOPICS = [
  { value: 'looking', label: 'Looking for a spot' },
  { value: 'review', label: 'Spot review' },
  { value: 'questions', label: 'Questions' },
  { value: 'group_study', label: 'Group study' },
  { value: 'finals', label: 'Finals' },
  { value: 'late_night', label: 'Late night' },
  { value: 'lost_found', label: 'Lost and found' },
  { value: 'general', label: 'General' },
];
export const TOPIC_LABEL = Object.fromEntries(TOPICS.map((t) => [t.value, t.label]));

export const LIMITS = { title: 120, body: 2000, comment: 1000, classTag: 24, spots: 3, photos: 4, reportNote: 500, locationLabel: 80 };

export const REPORT_REASONS = [
  { value: 'spam', label: 'Spam or advertising' },
  { value: 'harassment', label: 'Harassment or bullying' },
  { value: 'hate', label: 'Hate or discrimination' },
  { value: 'sexual', label: 'Sexual content' },
  { value: 'violence', label: 'Violence or threats' },
  { value: 'self_harm', label: 'Self-harm or suicide' },
  { value: 'misinformation', label: 'Wrong or misleading' },
  { value: 'privacy', label: 'Shares someone’s personal information' },
  { value: 'off_topic', label: 'Off topic' },
  { value: 'other', label: 'Something else' },
];

const qs = (params) => {
  const p = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => { if (v != null && v !== '') p.set(k, v); });
  const s = p.toString();
  return s ? `?${s}` : '';
};

export const threadsPath = ({ topic, classTag, spotId, sort, cursor } = {}) => `/threads${qs({ topic, classTag, spotId, sort, cursor })}`;

export const threadsApi = {
  list: (params, signal) => api(threadsPath(params), { signal }),
  get: (id, signal) => api(`/threads/${id}`, { signal }),
  create: (body) => api('/threads', { method: 'POST', body }),
  update: (id, body) => api(`/threads/${id}`, { method: 'PATCH', body }),
  remove: (id) => api(`/threads/${id}`, { method: 'DELETE' }),
  save: (id, on) => api(`/threads/${id}/save`, { method: on ? 'POST' : 'DELETE' }),
  tags: (q, signal) => api(`/threads/tags${qs({ q })}`, { signal }),
};

/** root: only that comment and the replies under it ("Continue this thread"). */
export const commentsPath = (parentType, parentId, sort, root) => `/comments${qs({ parentType, parentId, sort, root })}`;

export const commentsApi = {
  list: (parentType, parentId, sort, signal, root) => api(commentsPath(parentType, parentId, sort, root), { signal }),
  create: (body) => api('/comments', { method: 'POST', body }),
  update: (id, body) => api(`/comments/${id}`, { method: 'PATCH', body }),
  remove: (id) => api(`/comments/${id}`, { method: 'DELETE' }),
};

export const vote = (targetType, targetId, value) => api('/votes', { method: 'POST', body: { targetType, targetId, value } });
export const report = (body) => api('/reports', { method: 'POST', body });

/**
 * Uploads one compressed image to POST /api/uploads?kind=… as raw bytes, reporting progress (0–1).
 * Resolves to { url, width, height }. abort() via the returned promise's `abort`.
 */
export function uploadImage(blob, kind, onProgress) {
  const xhr = new XMLHttpRequest();
  const done = new Promise((resolve, reject) => {
    xhr.open('POST', `/api/uploads?kind=${encodeURIComponent(kind)}`);
    xhr.withCredentials = true;
    xhr.setRequestHeader('Content-Type', blob.type || 'image/jpeg');
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(e.loaded / e.total); };
    xhr.onload = () => {
      let data = null;
      try { data = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
      if (xhr.status >= 200 && xhr.status < 300 && data?.url) resolve(data);
      else if (xhr.status === 429 && !data?.error) reject(new ApiError(429, { error: 'Too many photos at once. Wait a minute and try again.' }));
      else reject(new ApiError(xhr.status, data || { error: 'That photo didn’t upload. Try again.' }));
    };
    xhr.onerror = () => reject(new ApiError(0, { error: 'Can’t reach CalSpots right now. Check your connection and try again.' }));
    xhr.onabort = () => { const e = new Error('Upload cancelled'); e.name = 'AbortError'; reject(e); };
    xhr.send(blob);
  });
  done.abort = () => xhr.abort();
  return done;
}

/** "just now", "12 min ago", "3 hr ago", "Yesterday", "4 days ago", then "Nov 3" / "Nov 3, 2025". */
export function ago(value) {
  if (!value) return '';
  const d = new Date(value);
  const min = Math.floor((Date.now() - d.getTime()) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} hr ago`;
  const days = Math.floor(h / 24);
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString('en-US', sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
}

export const fullDate = (value) => (value ? new Date(value).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : '');

/** "1 comment", "12 comments". */
export const plural = (n, word, many = `${word}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? word : many}`;

export const threadUrl = (id) => `${window.location.origin}/discussion/${id}`;

/** Copies text, falling back to a hidden textarea where the async clipboard isn't allowed. */
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}
