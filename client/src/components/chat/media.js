/** Photo compression and file checks for chat attachments (limits match the server: plan §2). */

export const MAX_PHOTOS = 6;
export const MAX_FILE_BYTES = 4 * 1024 * 1024;
export const MAX_EDGE = 2000;

const FILE_TYPES = {
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
};
export const FILE_ACCEPT = Object.keys(FILE_TYPES).map((e) => `.${e}`).join(',');
export const FILE_TYPES_LABEL = 'PDF, Word, PowerPoint, Excel, text, Markdown, PNG or JPG';

const extOf = (name = '') => (name.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();

/** Returns an error string, or '' when the file can be sent. */
export function checkFile(file) {
  const ext = extOf(file.name);
  if (!FILE_TYPES[ext]) return `${file.name} can’t be sent. Allowed: ${FILE_TYPES_LABEL}.`;
  if (file.size > MAX_FILE_BYTES) return `${file.name} is ${formatBytes(file.size)}. Files can be up to 4 MB.`;
  if (file.size === 0) return `${file.name} is empty.`;
  return '';
}

/** The type the server expects, even when the browser leaves file.type blank (common for .md). */
export const fileContentType = (file) => FILE_TYPES[extOf(file.name)] || file.type || 'application/octet-stream';

export function formatBytes(n = 0) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error(`${file.name || 'That photo'} couldn’t be read.`)); };
    img.src = url;
  });
}

const webpSupported = (() => {
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    return c.toDataURL('image/webp').startsWith('data:image/webp');
  } catch { return false; }
})();

/**
 * Redraws the photo on a canvas, at most 2000 px on the long edge, as WebP (or JPEG). Redrawing drops
 * EXIF (including GPS). Browsers apply the EXIF rotation when drawing, so the result is upright.
 * Returns { blob, width, height, previewUrl, name, kind: 'photo' }.
 */
export async function compressPhoto(file) {
  const { img, url } = await loadImage(file);
  try {
    const scale = Math.min(1, MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff'; // transparent PNGs become white, not black
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    const type = webpSupported ? 'image/webp' : 'image/jpeg';
    let quality = 0.82;
    let blob = await new Promise((r) => canvas.toBlob(r, type, quality));
    // Keep well under the 4.5 MB request limit.
    while (blob && blob.size > 1.5 * 1024 * 1024 && quality > 0.5) {
      quality -= 0.12;
      blob = await new Promise((r) => canvas.toBlob(r, type, quality));
    }
    if (!blob) throw new Error(`${file.name || 'That photo'} couldn’t be prepared.`);
    const base = (file.name || 'photo').replace(/\.[^.]+$/, '');
    return { blob, width, height, previewUrl: URL.createObjectURL(blob), name: `${base}.${type === 'image/webp' ? 'webp' : 'jpg'}`, kind: 'photo' };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const isImageFile = (f) => /^image\//.test(f.type) || /\.(jpe?g|png|webp|gif|heic|heif)$/i.test(f.name || '');
