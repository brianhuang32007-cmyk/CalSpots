import dns from 'node:dns';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';

/*
 * Link previews, fetched by the server so the browser never contacts the linked site.
 * SSRF guards (a preview request must never reach anything inside our network):
 *   - http and https only, default ports only (80 / 443);
 *   - the host is resolved once and EVERY address must be public (no private, loopback, link-local, CGNAT,
 *     multicast, reserved or IPv4-mapped private ranges); the connection then goes to that checked address,
 *     so a DNS answer can't change between the check and the request (no rebinding);
 *   - redirects are followed by hand (at most 3), each hop checked the same way;
 *   - 3 s total, 300 KB at most, HTML only; results (and failures) cached for an hour.
 */

export const PREVIEW_TIMEOUT_MS = 3000;
export const PREVIEW_MAX_BYTES = 300 * 1024;
const CACHE_MS = 60 * 60 * 1000;
const MAX_REDIRECTS = 3;
const CACHE_MAX = 2000;

export class PreviewError extends Error {
  constructor(message, code = 'blocked') {
    super(message);
    this.code = code;
  }
}

// ------------------------------------------------------------------ address checks

function ipv4ToInt(ip) {
  return ip.split('.').reduce((n, p) => (n << 8) + Number(p), 0) >>> 0;
}
const V4_BLOCKED = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4], ['255.255.255.255', 32],
].map(([base, bits]) => ({ base: ipv4ToInt(base), mask: bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0 }));

function isPublicV4(ip) {
  const n = ipv4ToInt(ip);
  return !V4_BLOCKED.some(({ base, mask }) => ((n & mask) >>> 0) === ((base & mask) >>> 0));
}

/** Expands an IPv6 address to 8 groups of numbers. */
function v6Groups(ip) {
  let s = ip.toLowerCase().split('%')[0];
  const v4 = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) {
    // Trailing dotted IPv4 (::ffff:1.2.3.4) → two hex groups.
    const n = ipv4ToInt(v4[1]);
    s = `${s.slice(0, -v4[1].length)}${((n >>> 16) & 0xffff).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const parts = s.split('::');
  if (parts.length > 2) return [];
  const head = parts[0] ? parts[0].split(':') : [];
  const tail = parts.length === 2 && parts[1] ? parts[1].split(':') : [];
  const fill = parts.length === 2 ? Array(Math.max(0, 8 - head.length - tail.length)).fill('0') : [];
  return [...head, ...fill, ...tail].map((h) => (/^[0-9a-f]{1,4}$/.test(h) ? parseInt(h, 16) : NaN));
}

function isPublicV6(ip) {
  const g = v6Groups(ip);
  if (g.length !== 8 || g.some((x) => Number.isNaN(x))) return false;
  if (g.every((x) => x === 0)) return false; // ::
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return false; // ::1
  // IPv4-mapped (::ffff:a.b.c.d), IPv4-compatible (::a.b.c.d) and NAT64 (64:ff9b::/96): judge the IPv4 inside.
  const v4 = `${g[6] >> 8}.${g[6] & 0xff}.${g[7] >> 8}.${g[7] & 0xff}`;
  if (g.slice(0, 5).every((x) => x === 0) && (g[5] === 0xffff || g[5] === 0)) return isPublicV4(v4);
  if (g[0] === 0x64 && g[1] === 0xff9b) return isPublicV4(v4);
  if ((g[0] & 0xfe00) === 0xfc00) return false; // fc00::/7 unique local
  if ((g[0] & 0xffc0) === 0xfe80) return false; // fe80::/10 link-local
  if ((g[0] & 0xffc0) === 0xfec0) return false; // fec0::/10 site-local (deprecated)
  if ((g[0] & 0xff00) === 0xff00) return false; // multicast
  if (g[0] === 0x2001 && g[1] === 0x0db8) return false; // documentation
  if (g[0] === 0x2002) return isPublicV4(`${g[1] >> 8}.${g[1] & 0xff}.${g[2] >> 8}.${g[2] & 0xff}`); // 6to4
  if (g[0] === 0x2001 && g[1] === 0) return false; // Teredo
  return true;
}

/** True when an IP address is safe to connect to from the server (public unicast). */
export function isPublicAddress(ip) {
  const family = net.isIP(String(ip || ''));
  if (family === 4) return isPublicV4(ip);
  if (family === 6) return isPublicV6(ip);
  return false;
}

/**
 * Parses and checks a URL a student wants previewed. Throws PreviewError for anything we won't fetch.
 * Returns the normalized URL object.
 */
export function checkUrl(raw) {
  let u;
  try {
    u = new URL(String(raw || '').trim());
  } catch {
    throw new PreviewError('That isn’t a web address.', 'invalid');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new PreviewError('Only http and https links get a preview.', 'invalid');
  if (u.username || u.password) throw new PreviewError('Links with a username or password don’t get a preview.');
  if (u.port && !((u.protocol === 'http:' && u.port === '80') || (u.protocol === 'https:' && u.port === '443'))) {
    throw new PreviewError('Links to unusual ports don’t get a preview.');
  }
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || !host.includes('.') && !net.isIP(host)) {
    throw new PreviewError('Links to private addresses don’t get a preview.');
  }
  if (net.isIP(host) && !isPublicAddress(host)) throw new PreviewError('Links to private addresses don’t get a preview.');
  u.hash = '';
  return u;
}

/** Test-only parse (http/https check, no address rules). */
function parseHttpUrl(raw) {
  const u = new URL(String(raw || '').trim());
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new PreviewError('Only http and https links get a preview.', 'invalid');
  u.hash = '';
  return u;
}

/** Resolves a host and returns one address to connect to, after checking every answer is public. */
export async function resolvePublic(hostname, lookup = dns.promises.lookup) {
  const host = hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) {
    if (!isPublicAddress(host)) throw new PreviewError('Links to private addresses don’t get a preview.');
    return { address: host, family: net.isIP(host) };
  }
  let answers;
  try {
    answers = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw new PreviewError('That site couldn’t be found.', 'unreachable');
  }
  if (!answers?.length) throw new PreviewError('That site couldn’t be found.', 'unreachable');
  if (answers.some((a) => !isPublicAddress(a.address))) throw new PreviewError('Links to private addresses don’t get a preview.');
  return answers[0];
}

// ------------------------------------------------------------------ fetching

/** One GET to an already-checked address. Resolves { status, headers, body (Buffer, ≤ cap) }. */
function getOnce(u, pinned, { deadline, maxBytes }) {
  return new Promise((resolve, reject) => {
    const lib = u.protocol === 'https:' ? https : http;
    const remaining = deadline - Date.now();
    if (remaining <= 0) return reject(new PreviewError('That site took too long to answer.', 'timeout'));
    const req = lib.request(
      {
        protocol: u.protocol,
        hostname: u.hostname.replace(/^\[|\]$/g, ''),
        port: u.port || (u.protocol === 'https:' ? 443 : 80),
        path: `${u.pathname}${u.search}`,
        method: 'GET',
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; CalSpotsLinkPreview/1.0)',
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
          'Accept-Language': 'en-US,en;q=0.8',
        },
        // Connect only to the address we checked.
        lookup: (_host, opts, cb) => {
          if (opts && opts.all) cb(null, [{ address: pinned.address, family: pinned.family }]);
          else cb(null, pinned.address, pinned.family);
        },
        timeout: remaining,
      },
      (res) => {
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400) {
          res.resume();
          return resolve({ status, headers: res.headers, body: Buffer.alloc(0) });
        }
        const type = String(res.headers['content-type'] || '').toLowerCase();
        if (status !== 200 || !(type.includes('text/html') || type.includes('application/xhtml'))) {
          res.destroy();
          return resolve({ status, headers: res.headers, body: null });
        }
        const len = Number(res.headers['content-length']);
        const chunks = [];
        let size = 0;
        res.on('data', (c) => {
          size += c.length;
          chunks.push(c);
          if (size >= maxBytes) {
            res.destroy();
            resolve({ status, headers: res.headers, body: Buffer.concat(chunks).subarray(0, maxBytes), truncated: true });
          }
        });
        res.on('end', () => resolve({ status, headers: res.headers, body: Buffer.concat(chunks), truncated: false, declared: len }));
        res.on('error', () => resolve({ status, headers: res.headers, body: Buffer.concat(chunks), truncated: true }));
      }
    );
    const timer = setTimeout(() => req.destroy(new PreviewError('That site took too long to answer.', 'timeout')), remaining);
    req.on('timeout', () => req.destroy(new PreviewError('That site took too long to answer.', 'timeout')));
    req.on('error', (err) => { clearTimeout(timer); reject(err instanceof PreviewError ? err : new PreviewError('That site couldn’t be reached.', 'unreachable')); });
    req.on('close', () => clearTimeout(timer));
    req.end();
  });
}

// ------------------------------------------------------------------ parsing

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", mdash: '—', ndash: '–', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };
function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z0-9]+);/gi, (m, e) => {
    const k = e.toLowerCase();
    if (k.startsWith('#x')) { const n = parseInt(k.slice(2), 16); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; }
    if (k.startsWith('#')) { const n = parseInt(k.slice(1), 10); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; }
    return ENTITIES[k] ?? m;
  });
}
const clean = (s, max) => {
  if (s == null) return null;
  const t = decodeEntities(String(s)).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};

function attrs(tag) {
  const out = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  let m;
  while ((m = re.exec(tag))) out[m[1].toLowerCase()] = m[3] ?? m[4] ?? m[5] ?? '';
  return out;
}

/** Title, description, image and site name from a page's HTML (Open Graph / Twitter tags, then <title>). */
export function parsePreview(html, pageUrl) {
  const head = html.slice(0, PREVIEW_MAX_BYTES);
  const meta = {};
  for (const m of head.matchAll(/<meta\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    const key = (a.property || a.name || '').toLowerCase();
    if (key && a.content != null && meta[key] == null) meta[key] = a.content;
  }
  const titleTag = (head.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1];
  let image = meta['og:image:secure_url'] || meta['og:image'] || meta['og:image:url'] || meta['twitter:image'] || meta['twitter:image:src'] || null;
  if (image) {
    try {
      const iu = new URL(decodeEntities(image.trim()), pageUrl);
      image = iu.protocol === 'https:' ? iu.toString() : null; // never mixed content
    } catch {
      image = null;
    }
  }
  let siteName = clean(meta['og:site_name'] || meta['application-name'], 80);
  if (!siteName) {
    try { siteName = new URL(pageUrl).hostname.replace(/^www\./, ''); } catch { siteName = null; }
  }
  return {
    url: String(pageUrl),
    title: clean(meta['og:title'] || meta['twitter:title'] || titleTag, 200),
    description: clean(meta['og:description'] || meta['twitter:description'] || meta.description, 300),
    image: image && image.length <= 1000 ? image : null,
    siteName,
  };
}

function charsetOf(headers, body) {
  const fromHeader = /charset=([\w-]+)/i.exec(String(headers['content-type'] || ''))?.[1];
  const fromMeta = /<meta[^>]+charset=["']?([\w-]+)/i.exec(body.subarray(0, 4096).toString('latin1'))?.[1];
  const cs = (fromHeader || fromMeta || 'utf-8').toLowerCase();
  try { new TextDecoder(cs); return cs; } catch { return 'utf-8'; }
}

// ------------------------------------------------------------------ public API

const cache = new Map(); // url → { at, value | error }

export function clearPreviewCache() {
  cache.clear();
}

/**
 * Fetches a preview for a URL. Returns { url, title, description, image, siteName }.
 * Throws PreviewError when the URL is blocked or the page can't be previewed.
 * options.allowPrivate / options.lookup exist only for unit tests against a local server; routes never pass them.
 */
export async function fetchPreview(raw, options = {}) {
  const first = options.allowPrivate ? parseHttpUrl(raw) : checkUrl(raw);
  const key = first.toString();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS && !options.noCache) {
    if (hit.error) throw hit.error;
    return hit.value;
  }
  const deadline = Date.now() + (options.timeoutMs || PREVIEW_TIMEOUT_MS);
  const maxBytes = options.maxBytes || PREVIEW_MAX_BYTES;
  let u = first;
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const pinned = options.allowPrivate
        ? { address: u.hostname.replace(/^\[|\]$/g, '') === 'localhost' ? '127.0.0.1' : u.hostname.replace(/^\[|\]$/g, ''), family: net.isIP(u.hostname.replace(/^\[|\]$/g, '')) || 4 }
        : await resolvePublic(u.hostname, options.lookup);
      const res = await Promise.race([
        getOnce(u, pinned, { deadline, maxBytes }),
        new Promise((_, rej) => setTimeout(() => rej(new PreviewError('That site took too long to answer.', 'timeout')), Math.max(0, deadline - Date.now())).unref?.()),
      ]);
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.location;
        if (!loc) throw new PreviewError('That page has no preview.', 'no_preview');
        const nextUrl = new URL(loc, u);
        u = options.allowPrivate ? nextUrl : checkUrl(nextUrl.toString());
        continue;
      }
      if (!res.body) throw new PreviewError('That page has no preview.', 'no_preview');
      const html = new TextDecoder(charsetOf(res.headers, res.body)).decode(res.body);
      const value = parsePreview(html, u.toString());
      value.url = key; // the link as the student sent it (after normalizing), not where it redirected
      remember(key, { value });
      return value;
    }
    throw new PreviewError('That link redirects too many times.', 'no_preview');
  } catch (err) {
    const e = err instanceof PreviewError ? err : new PreviewError('That page has no preview.', 'no_preview');
    remember(key, { error: e });
    throw e;
  }
}

function remember(key, entry) {
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(key, { at: Date.now(), ...entry });
}

/** The first http(s) link in a piece of text, or null. */
export function firstUrl(text) {
  const m = /\bhttps?:\/\/[^\s<>"'`]+/i.exec(String(text || ''));
  if (!m) return null;
  return m[0].replace(/[).,;:!?\]}'"]+$/, '');
}
