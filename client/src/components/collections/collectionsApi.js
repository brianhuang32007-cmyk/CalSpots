import { api } from '../../lib/api.js';

/** Thin wrappers over /api/collections (docs/saved-plan.md section 2). */
export const collectionsApi = {
  mine: () => api('/collections'),
  create: (b) => api('/collections', { method: 'POST', body: b }),
  update: (id, b) => api(`/collections/${id}`, { method: 'PATCH', body: b }),
  remove: (id) => api(`/collections/${id}`, { method: 'DELETE' }),
  spots: (id, b) => api(`/collections/${id}/spots`, { method: 'PUT', body: b }),
  copy: (id) => api(`/collections/${id}/copy`, { method: 'POST' }),
  ofUser: (username, signal) => api(`/users/${encodeURIComponent(username)}/collections`, { signal }),
  setNote: (spotId, note) => api(`/saves/spot/${spotId}`, { method: 'PATCH', body: { note } }),
};

/** One collection with every spot (the list is paged by the server, 60 at a time, up to 500). */
export async function loadCollection(id, signal) {
  let cursor = null;
  let collection = null;
  const items = [];
  do {
    const qs = `limit=60${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    const d = await api(`/collections/${id}?${qs}`, { signal });
    collection = d.collection;
    items.push(...d.items);
    cursor = d.nextCursor;
  } while (cursor && items.length < 500);
  return { collection, items };
}

export const spotCountLabel = (n) => `${Number(n || 0).toLocaleString()} ${n === 1 ? 'spot' : 'spots'}`;
