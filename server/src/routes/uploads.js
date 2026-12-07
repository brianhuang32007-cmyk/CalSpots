import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import express, { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { PostMedia, MEDIA_KINDS } from '../models/Post.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { isTest } from '../config.js';
import { sniffType, stripMetadata, imageSize, readMultipart, useBlob, FILE_TYPES, MAX_PHOTO_BYTES } from '../lib/storage.js';
import { idStr, isId, bad, assertUnderCap } from '../lib/posts.js';
import { HttpError } from '../lib/groups.js';

/*
 * Photos for posts (spots, threads, comments). Public content.
 *
 *   POST /api/uploads?kind=spot|thread|comment|table_icon|table_banner — one JPG, PNG or WebP, as the raw body (Content-Type: the
 *        image type) or multipart/form-data with one file field. ≤ 4 MB (the client compresses first).
 *        → 201 { id, url: '/api/media/<id>', width, height }
 *   GET  /api/media/:id — the bytes, no sign-in. Only PostMedia records are served here; chat files live in
 *        another collection (ChatFile) behind GET /api/files/:id, so they can never be read through this route.
 *
 * The type is decided from the bytes (magic numbers) and EXIF / XMP / text metadata is stripped before
 * storing, with the helpers in lib/storage.js. Bytes go to Vercel Blob when BLOB_READ_WRITE_TOKEN is set
 * (the project's store is private, so they're streamed through /api/media/:id), else into Mongo.
 */
export const uploadsRouter = Router();
export const mediaRouter = Router();

export const CAPS = { uploadsPerHour: 60 };
const HOUR = 60 * 60 * 1000;
const PHOTO_TYPES = new Set(['jpg', 'png', 'webp']);

/** '/api/media/<id>' → '<id>' (null for anything else). */
export function mediaIdFromUrl(url) {
  const m = /^\/api\/media\/([a-f0-9]{24})$/i.exec(String(url || ''));
  return m ? m[1] : null;
}

const burst = rateLimit({
  windowMs: 60 * 1000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false,
  keyGenerator: (req) => `u:${req.user._id}`, skip: () => isTest,
  message: { error: 'You’re uploading very fast. Wait a minute and try again.' },
});

uploadsRouter.post('/', requireAuth, burst, express.raw({ type: () => true, limit: MAX_PHOTO_BYTES + 256 * 1024 }), async (req, res) => {
  const kind = String(req.query.kind || '');
  // Kinds: spot, thread, comment, and Discussion Table pictures table_icon / table_banner (attached with
  // POST /api/tables/:handle/icon|banner { imageId } or sent in POST /api/tables).
  if (!MEDIA_KINDS.includes(kind)) throw bad('Say what the photo is for: spot, thread, comment, table_icon or table_banner.');
  await assertUnderCap(PostMedia, { owner: req.user._id }, CAPS.uploadsPerHour, HOUR, 'You’ve uploaded a lot of photos this hour. Try again later.');

  const type = String(req.get('content-type') || '');
  let buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (type.toLowerCase().startsWith('multipart/form-data')) {
    const part = readMultipart(buffer, type);
    if (!part) throw bad('Choose a photo to upload.');
    buffer = part.buffer;
  }
  if (!buffer.length) throw bad('Choose a photo to upload.');
  if (buffer.length > MAX_PHOTO_BYTES) throw new HttpError(413, 'That photo is over 4 MB. Try a smaller one.');
  const typeKey = sniffType(buffer);
  if (!PHOTO_TYPES.has(typeKey)) throw new HttpError(415, 'That isn’t a JPG, PNG or WebP photo.');
  const clean = stripMetadata(buffer, typeKey);
  const size = imageSize(clean, typeKey);
  if (!size?.width || !size?.height) throw bad('That photo couldn’t be read. Try another one.');
  const contentType = FILE_TYPES[typeKey].contentType;

  const doc = { owner: req.user._id, kind, contentType, size: clean.length, width: size.width, height: size.height };
  if (useBlob()) {
    const { put } = await import('@vercel/blob');
    const pathname = `posts/${kind}/${crypto.randomBytes(12).toString('hex')}.${FILE_TYPES[typeKey].ext[0]}`;
    const blob = await put(pathname, clean, { access: 'private', contentType, addRandomSuffix: false });
    doc.blobUrl = blob.url;
  } else {
    doc.data = clean;
  }
  const media = await PostMedia.create(doc);
  res.status(201).json({ id: idStr(media), url: `/api/media/${idStr(media)}`, width: media.width, height: media.height });
});

mediaRouter.get('/:id', async (req, res) => {
  const missing = () => res.status(404).json({ error: 'That photo isn’t available.' });
  if (!isId(req.params.id)) return missing();
  const media = await PostMedia.findById(req.params.id).lean();
  if (!media || !MEDIA_KINDS.includes(media.kind)) return missing();
  res.set('Content-Type', media.contentType);
  res.set('Cache-Control', 'public, max-age=31536000, immutable');
  res.set('Content-Security-Policy', "default-src 'none'; sandbox");
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Cross-Origin-Resource-Policy', 'same-origin');
  if (media.blobUrl) {
    if (!useBlob()) return missing();
    const { get } = await import('@vercel/blob');
    const blob = await get(media.blobUrl, { access: 'private' });
    if (!blob || blob.statusCode !== 200 || !blob.stream) return missing();
    const body = Readable.fromWeb(blob.stream);
    body.on('error', () => res.destroy());
    return body.pipe(res);
  }
  const data = Buffer.isBuffer(media.data) ? media.data : Buffer.from(media.data?.buffer || []);
  if (!data.length) return missing();
  res.set('Content-Length', String(data.length));
  res.send(data);
});
