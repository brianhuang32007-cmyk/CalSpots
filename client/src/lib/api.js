export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error || 'Something went wrong. Try again.');
    this.status = status;
    this.fields = body?.fields || {};
    this.code = body?.code;
  }
}

export async function api(path, { method = 'GET', body, signal } = {}) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: 'include',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError(0, { error: 'Can’t reach CalSpots right now. Check your connection and try again.' });
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 429 && !data?.error) throw new ApiError(429, { error: 'Too many tries. Wait a bit and try again.' });
    throw new ApiError(res.status, data);
  }
  return data;
}

/** Uploads an image Blob (already cropped in the browser) to an endpoint that takes raw image bytes. */
export async function apiUpload(path, blob) {
  let res;
  try {
    res = await fetch(`/api${path}`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': blob.type }, body: blob });
  } catch {
    throw new ApiError(0, { error: 'Can’t reach CalSpots right now. Check your connection and try again.' });
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}
