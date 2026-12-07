import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { ChatFile } from '../models/Group.js';

/*
 * Chat uploads (photos and files).
 *
 * Where the bytes live:
 *   - Vercel Blob (PRIVATE store) when BLOB_READ_WRITE_TOKEN is set (production / preview);
 *   - otherwise in Mongo (ChatFile.data), used in local dev and tests.
 * Either way there is one ChatFile record per upload with the metadata (owner, group, name, type, size), and
 * the bytes are only ever served through GET /api/files/:id, which checks group membership first. The Blob
 * store is private, so its URLs never reach the browser.
 *
 * Every upload is checked here before it is stored:
 *   - the type is decided from the file's own bytes (magic numbers), never from what the browser claims;
 *   - JPEG APP1 (EXIF / XMP) and APP13 segments, PNG eXIf / text chunks and WebP EXIF / XMP chunks are removed,
 *     so phone photos never carry GPS coordinates or camera serials into a group.
 */

export const MAX_FILE_BYTES = 4 * 1024 * 1024; // fits Vercel's 4.5 MB request body with room for multipart overhead
export const MAX_PHOTO_BYTES = 4 * 1024 * 1024;

export const useBlob = () => !!process.env.BLOB_READ_WRITE_TOKEN;

/** The file types a group accepts. kind: what the message shows (photos inline, everything else as a file row). */
export const FILE_TYPES = {
  jpg: { contentType: 'image/jpeg', kind: 'photo', ext: ['jpg', 'jpeg'] },
  png: { contentType: 'image/png', kind: 'photo', ext: ['png'] },
  webp: { contentType: 'image/webp', kind: 'photo', ext: ['webp'] },
  pdf: { contentType: 'application/pdf', kind: 'file', ext: ['pdf'] },
  docx: { contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', kind: 'file', ext: ['docx'] },
  pptx: { contentType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', kind: 'file', ext: ['pptx'] },
  xlsx: { contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', kind: 'file', ext: ['xlsx'] },
  txt: { contentType: 'text/plain; charset=utf-8', kind: 'file', ext: ['txt'] },
  md: { contentType: 'text/markdown; charset=utf-8', kind: 'file', ext: ['md', 'markdown'] },
};

const startsWith = (buf, bytes, at = 0) => buf.length >= at + bytes.length && bytes.every((b, i) => buf[at + i] === b);
const extOf = (name) => (String(name || '').toLowerCase().match(/\.([a-z0-9]{1,10})$/) || [])[1] || '';

/** True when the buffer is valid UTF-8 text with no NUL bytes (what a .txt / .md file should be). */
function isPlainText(buf) {
  if (buf.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buf);
    return true;
  } catch {
    return false;
  }
}

/** Office Open XML is a zip; the part names say which app made it. */
function officeKind(buf) {
  if (!startsWith(buf, [0x50, 0x4b, 0x03, 0x04])) return null;
  const head = buf.toString('latin1');
  if (!head.includes('[Content_Types].xml')) return null;
  if (head.includes('word/')) return 'docx';
  if (head.includes('ppt/')) return 'pptx';
  if (head.includes('xl/')) return 'xlsx';
  return null;
}

/**
 * The type of an upload, from its bytes (and, for text, its extension, since text has no magic number).
 * Returns a key of FILE_TYPES or null when the file isn't one we accept.
 */
export function sniffType(buf, name = '') {
  if (!Buffer.isBuffer(buf) || !buf.length) return null;
  if (startsWith(buf, [0xff, 0xd8, 0xff])) return 'jpg';
  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (startsWith(buf, [0x52, 0x49, 0x46, 0x46]) && buf.slice(8, 12).toString('latin1') === 'WEBP') return 'webp';
  if (startsWith(buf, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'pdf'; // %PDF-
  const office = officeKind(buf);
  if (office) return office;
  const ext = extOf(name);
  if (FILE_TYPES.md.ext.includes(ext) && isPlainText(buf)) return 'md';
  if (ext === 'txt' && isPlainText(buf)) return 'txt';
  return null;
}

// ------------------------------------------------------------------ metadata stripping

/**
 * Removes EXIF / XMP (APP1), Photoshop IRB / IPTC (APP13) and comment (COM) segments from a JPEG.
 * Keeps everything needed to show the image (JFIF APP0, ICC APP2, Adobe APP14, tables, frames, scan data).
 * Returns the input unchanged if the structure isn't what we expect (never produces a broken file).
 */
export function stripJpegMetadata(buf) {
  if (!startsWith(buf, [0xff, 0xd8])) return buf;
  const out = [buf.subarray(0, 2)];
  let i = 2;
  while (i < buf.length) {
    if (buf[i] !== 0xff) return buf; // not a marker where one should be: leave the file alone
    let marker = buf[i + 1];
    while (marker === 0xff && i + 2 < buf.length) { i += 1; marker = buf[i + 1]; } // fill bytes
    if (marker === undefined) return buf;
    // Markers without a length: SOI, EOI, RSTn, TEM.
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { out.push(buf.subarray(i, i + 2)); i += 2; continue; }
    if (marker === 0xd9) { out.push(buf.subarray(i)); break; }
    if (i + 4 > buf.length) return buf;
    const len = buf.readUInt16BE(i + 2);
    if (len < 2 || i + 2 + len > buf.length) return buf;
    const end = i + 2 + len;
    if (marker === 0xda) { out.push(buf.subarray(i)); break; } // start of scan: the rest is image data
    const drop = marker === 0xe1 || marker === 0xed || marker === 0xfe;
    if (!drop) out.push(buf.subarray(i, end));
    i = end;
  }
  return Buffer.concat(out);
}

const PNG_DROP = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME']);

/** Removes eXIf and text chunks from a PNG. Chunks carry their own CRC, so the rest stays valid. */
export function stripPngMetadata(buf) {
  if (!startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return buf;
  const out = [buf.subarray(0, 8)];
  let i = 8;
  while (i + 12 <= buf.length) {
    const len = buf.readUInt32BE(i);
    const type = buf.subarray(i + 4, i + 8).toString('latin1');
    const end = i + 12 + len;
    if (end > buf.length) return buf;
    if (!PNG_DROP.has(type)) out.push(buf.subarray(i, end));
    i = end;
    if (type === 'IEND') break;
  }
  return Buffer.concat(out);
}

/** Removes EXIF and XMP chunks from a WebP and clears their flags in VP8X; fixes the RIFF size. */
export function stripWebpMetadata(buf) {
  if (!(startsWith(buf, [0x52, 0x49, 0x46, 0x46]) && buf.slice(8, 12).toString('latin1') === 'WEBP')) return buf;
  const chunks = [];
  let i = 12;
  let changed = false;
  while (i + 8 <= buf.length) {
    const type = buf.subarray(i, i + 4).toString('latin1');
    const len = buf.readUInt32LE(i + 4);
    const end = i + 8 + len + (len % 2);
    if (i + 8 + len > buf.length) return buf;
    if (type === 'EXIF' || type === 'XMP ') changed = true;
    else chunks.push(Buffer.from(buf.subarray(i, Math.min(end, buf.length))));
    i = end;
  }
  if (!changed) return buf;
  for (const c of chunks) {
    if (c.subarray(0, 4).toString('latin1') === 'VP8X' && c.length > 8) c[8] &= ~(0x08 | 0x04); // EXIF and XMP flag bits
  }
  const body = Buffer.concat(chunks);
  const header = Buffer.alloc(12);
  header.write('RIFF', 0, 'latin1');
  header.writeUInt32LE(body.length + 4, 4);
  header.write('WEBP', 8, 'latin1');
  return Buffer.concat([header, body]);
}

export function stripMetadata(buf, typeKey) {
  if (typeKey === 'jpg') return stripJpegMetadata(buf);
  if (typeKey === 'png') return stripPngMetadata(buf);
  if (typeKey === 'webp') return stripWebpMetadata(buf);
  return buf;
}

/** Width and height from an image header (no decoding). null when unknown. */
export function imageSize(buf, typeKey) {
  try {
    if (typeKey === 'png' && buf.length >= 24) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    if (typeKey === 'jpg') {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) return null;
        const marker = buf[i + 1];
        const len = buf.readUInt16BE(i + 2);
        // SOF0–SOF15 except DHT (C4), JPG (C8) and DAC (CC)
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
          return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
        }
        i += 2 + len;
      }
      return null;
    }
    if (typeKey === 'webp' && buf.length >= 30) {
      const fourcc = buf.subarray(12, 16).toString('latin1');
      if (fourcc === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
      if (fourcc === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
      if (fourcc === 'VP8L') {
        const b = buf.subarray(21, 25);
        return { width: 1 + (((b[1] & 0x3f) << 8) | b[0]), height: 1 + (((b[3] & 0x0f) << 10) | (b[2] << 2) | ((b[1] & 0xc0) >> 6)) };
      }
    }
  } catch {
    return null;
  }
  return null;
}

/** A file name safe to store and show: no path, no control characters, at most 120 characters, keeps the extension. */
export function safeFileName(name, typeKey) {
  let base = String(name || '').split(/[\\/]/).pop().normalize('NFC');
  base = base.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩"<>|*?:]/g, '').trim();
  const wanted = FILE_TYPES[typeKey]?.ext || [];
  const ext = extOf(base);
  if (!wanted.includes(ext)) base = `${base.replace(/\.[^.]*$/, '') || 'file'}.${wanted[0] || 'bin'}`;
  if (base.length > 120) {
    const e = extOf(base);
    base = `${base.slice(0, 119 - e.length)}.${e}`;
  }
  return base || `file.${wanted[0] || 'bin'}`;
}

// ------------------------------------------------------------------ storing and reading

export class UploadError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

/**
 * Checks, cleans and stores one upload. Returns the saved ChatFile (without its bytes).
 * `want`: 'photo' to accept only images, 'file' for anything we accept, or undefined for either.
 */
export async function saveUpload({ buffer, name, owner, group, want }) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw new UploadError('Choose a photo or file to send.');
  if (buffer.length > MAX_FILE_BYTES) throw new UploadError('That file is over 4 MB. Send a smaller one.', 413);
  const typeKey = sniffType(buffer, name);
  if (!typeKey) throw new UploadError('That kind of file can’t be sent. Use a photo (JPG, PNG, WebP), PDF, Word, PowerPoint, Excel, TXT or Markdown file.', 415);
  const t = FILE_TYPES[typeKey];
  if (want === 'photo' && t.kind !== 'photo') throw new UploadError('That isn’t a JPG, PNG or WebP photo.', 415);
  const clean = stripMetadata(buffer, typeKey);
  const size = t.kind === 'photo' ? imageSize(clean, typeKey) : null;
  const fileName = safeFileName(name || (t.kind === 'photo' ? `photo.${t.ext[0]}` : `file.${t.ext[0]}`), typeKey);
  const doc = {
    owner,
    group,
    kind: t.kind,
    contentType: t.contentType,
    name: fileName,
    size: clean.length,
    width: size?.width || null,
    height: size?.height || null,
  };
  if (useBlob()) {
    const { put } = await import('@vercel/blob');
    const pathname = `chat/${String(group)}/${crypto.randomBytes(12).toString('hex')}.${t.ext[0]}`;
    const blob = await put(pathname, clean, { access: 'private', contentType: t.contentType, addRandomSuffix: false });
    doc.blobUrl = blob.url;
  } else {
    doc.data = clean;
  }
  const saved = await ChatFile.create(doc);
  saved.data = undefined;
  return saved;
}

/** Copies a stored file into another group (forwarding). Blob bytes are shared, Mongo bytes are copied. */
export async function copyUpload(fileId, { owner, group }) {
  const src = await ChatFile.findById(fileId).lean();
  if (!src) return null;
  const { _id, createdAt, updatedAt, __v, ...rest } = src;
  return ChatFile.create({ ...rest, owner, group });
}

/** Opens a file's bytes. Returns { contentType, size, body: Buffer | Readable } or null when missing. */
export async function openUpload(file) {
  if (file.blobUrl) {
    if (!useBlob()) return null;
    const { get } = await import('@vercel/blob');
    const res = await get(file.blobUrl, { access: 'private' });
    if (!res || res.statusCode !== 200 || !res.stream) return null;
    return { contentType: file.contentType, size: file.size, body: Readable.fromWeb(res.stream) };
  }
  const withData = file.data ? file : await ChatFile.findById(file._id, { data: 1 }).lean();
  if (!withData?.data) return null;
  const data = Buffer.isBuffer(withData.data) ? withData.data : Buffer.from(withData.data.buffer || withData.data);
  return { contentType: file.contentType, size: data.length, body: data };
}

/** Deletes stored files. Blob bytes are removed only when no other ChatFile (a forwarded copy) still uses them. */
export async function deleteUploads(fileIds) {
  const ids = (fileIds || []).filter(Boolean);
  if (!ids.length) return;
  const files = await ChatFile.find({ _id: { $in: ids } }, { blobUrl: 1 }).lean();
  await ChatFile.deleteMany({ _id: { $in: ids } });
  const urls = [...new Set(files.map((f) => f.blobUrl).filter(Boolean))];
  if (!urls.length || !useBlob()) return;
  const stillUsed = new Set((await ChatFile.find({ blobUrl: { $in: urls } }, { blobUrl: 1 }).lean()).map((f) => f.blobUrl));
  const orphaned = urls.filter((u) => !stillUsed.has(u));
  if (!orphaned.length) return;
  try {
    const { del } = await import('@vercel/blob');
    await del(orphaned);
  } catch (err) {
    console.error('[storage] blob delete failed:', err.message);
  }
}

/** The URL the app uses for a stored file (always through the membership check). */
export const fileUrl = (id) => `/api/files/${String(id)}`;

/** The attachment shape stored on a Message and sent to clients. */
export const attachmentOf = (file) => ({
  kind: file.kind,
  url: fileUrl(file._id),
  name: file.name,
  size: file.size,
  contentType: file.contentType,
  width: file.width ?? null,
  height: file.height ?? null,
});

/**
 * Minimal multipart/form-data reader for one file field (the upload endpoint also takes a raw body).
 * Returns { buffer, name } or null.
 */
export function readMultipart(body, contentType) {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType || '');
  if (!m || !Buffer.isBuffer(body)) return null;
  const boundary = Buffer.from(`--${m[1] || m[2]}`);
  let at = body.indexOf(boundary);
  while (at !== -1) {
    const headStart = at + boundary.length + 2; // skip CRLF
    const headEnd = body.indexOf('\r\n\r\n', headStart);
    if (headEnd === -1) return null;
    const head = body.subarray(headStart, headEnd).toString('utf8');
    const next = body.indexOf(boundary, headEnd + 4);
    if (next === -1) return null;
    const disp = /content-disposition:[^\r\n]*filename\*?=(?:UTF-8'')?"?([^"\r\n;]*)"?/i.exec(head);
    if (disp) {
      let name = disp[1];
      try { name = decodeURIComponent(name); } catch { /* keep raw */ }
      return { buffer: body.subarray(headEnd + 4, next - 2), name };
    }
    at = next;
  }
  return null;
}
