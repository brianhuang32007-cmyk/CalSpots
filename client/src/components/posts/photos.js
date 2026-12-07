/**
 * Photo processing for threads and comments, all in the browser: check the file, decode it to a
 * canvas no bigger than 2000 px, rotate and crop, then re-encode as WebP (or JPEG) under ~1.5 MB.
 * Redrawing on a canvas drops EXIF, GPS included. Browsers apply the EXIF rotation when they
 * decode, so photos come out upright.
 */

export const MAX_INPUT_BYTES = 10 * 1024 * 1024;
export const MAX_EDGE = 2000;
export const TARGET_BYTES = 1.5 * 1024 * 1024;
export const ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.heic,.heif';

const isHeic = (file) => /heic|heif/i.test(file.type) || /\.(heic|heif)$/i.test(file.name || '');

/** '' when the file can be used, else a sentence saying why not. */
export function checkPhoto(file) {
  const okType = /^image\/(jpeg|png|webp|heic|heif)$/.test(file.type) || /\.(jpe?g|png|webp|heic|heif)$/i.test(file.name || '');
  if (!okType) return `${file.name || 'That file'} isn’t a photo CalSpots can use. Choose a JPG, PNG, WebP or HEIC.`;
  if (file.size > MAX_INPUT_BYTES) return `${file.name || 'That photo'} is ${(file.size / 1024 / 1024).toFixed(1)} MB. Photos can be up to 10 MB.`;
  if (file.size === 0) return `${file.name || 'That photo'} is empty.`;
  return '';
}

function openImage(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode')); };
    img.src = url;
  });
}

/**
 * HEIC/HEIF (iPhone photos): Safari decodes them itself. Other browsers convert to JPEG first with
 * heic2any, loaded only when a HEIC photo is picked so it never weighs on the main bundle.
 */
async function heicToJpeg(file) {
  const { default: heic2any } = await import('heic2any');
  const out = await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.92 });
  return Array.isArray(out) ? out[0] : out;
}

async function loadImage(file) {
  try {
    return await openImage(file);
  } catch {
    if (!isHeic(file)) throw new Error(`${file.name || 'That photo'} couldn’t be opened. Try a different file.`);
  }
  try {
    return await openImage(await heicToJpeg(file));
  } catch {
    throw new Error(`${file.name || 'That photo'} couldn’t be converted from HEIC. Export it as JPG and try again.`);
  }
}

const makeCanvas = (w, h) => {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
};

/** Decodes a file into a canvas at most 2000 px on its long edge (white behind transparent PNGs). */
export async function decodePhoto(file) {
  const { img, url } = await loadImage(file);
  try {
    const scale = Math.min(1, MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
    const c = makeCanvas(img.naturalWidth * scale, img.naturalHeight * scale);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The canvas turned by quarter turns (0–3, clockwise). */
export function rotateCanvas(src, turns) {
  const t = ((turns % 4) + 4) % 4;
  if (!t) return src;
  const swap = t % 2 === 1;
  const c = makeCanvas(swap ? src.height : src.width, swap ? src.width : src.height);
  const ctx = c.getContext('2d');
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((t * Math.PI) / 2);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  return c;
}

/** Applies { turns, crop: { x, y, w, h } in rotated pixels | null } to the decoded canvas. */
export function editedCanvas(base, edit = {}) {
  const rotated = rotateCanvas(base, edit.turns || 0);
  const crop = edit.crop;
  if (!crop) return rotated;
  const c = makeCanvas(crop.w, crop.h);
  c.getContext('2d').drawImage(rotated, crop.x, crop.y, crop.w, crop.h, 0, 0, c.width, c.height);
  return c;
}

const webpSupported = (() => {
  try { return makeCanvas(1, 1).toDataURL('image/webp').startsWith('data:image/webp'); } catch { return false; }
})();

const toBlob = (canvas, type, quality) => new Promise((r) => canvas.toBlob(r, type, quality));

/** Encodes under ~1.5 MB, lowering quality and then size until it fits. → { blob, width, height } */
export async function encodeCanvas(canvas) {
  const type = webpSupported ? 'image/webp' : 'image/jpeg';
  let c = canvas;
  for (let shrink = 0; shrink < 4; shrink++) {
    for (const q of [0.85, 0.76, 0.66]) {
      const blob = await toBlob(c, type, q);
      if (blob && blob.size <= TARGET_BYTES) return { blob, width: c.width, height: c.height };
    }
    const s = makeCanvas(c.width * 0.8, c.height * 0.8);
    s.getContext('2d').drawImage(c, 0, 0, s.width, s.height);
    c = s;
  }
  const blob = await toBlob(c, type, 0.6);
  return { blob, width: c.width, height: c.height };
}

/** A small preview URL (object URL) for a canvas. */
export async function previewUrl(canvas) {
  const scale = Math.min(1, 480 / Math.max(canvas.width, canvas.height));
  const s = makeCanvas(canvas.width * scale, canvas.height * scale);
  s.getContext('2d').drawImage(canvas, 0, 0, s.width, s.height);
  const blob = await toBlob(s, webpSupported ? 'image/webp' : 'image/jpeg', 0.8);
  return URL.createObjectURL(blob);
}
