import { useCallback, useEffect, useRef, useState } from 'react';
import Modal from './Modal.jsx';

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
export const ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif';

/** Reads a File into an <img>. HEIC only decodes in browsers that support it (Safari); others get a clear message. */
export function loadImageFile(file) {
  return new Promise((resolve, reject) => {
    if (file.size > MAX_UPLOAD_BYTES) return reject(new Error('That image is over 5 MB. Choose a smaller one.'));
    const ok = /^image\/(jpeg|png|webp|heic|heif)$/.test(file.type) || /\.(heic|heif)$/i.test(file.name);
    if (!ok) return reject(new Error('Choose a JPG, PNG, WebP or HEIC image.'));
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(/heic|heif/i.test(file.type + file.name)
        ? 'This browser can’t open HEIC photos. Try Safari, or export the photo as JPG first.'
        : 'That image couldn’t be opened. Try a different file.'));
    };
    img.src = url;
  });
}

const canvasToBlob = (canvas) =>
  new Promise((resolve) => {
    canvas.toBlob((webp) => {
      if (webp && webp.type === 'image/webp') return resolve(webp);
      canvas.toBlob((jpg) => resolve(jpg), 'image/jpeg', 0.88);
    }, 'image/webp', 0.86);
  });

/**
 * Crop dialog. shape "circle" (profile photo, 1:1) or "banner" (3:1).
 * Drag to move, slider or +/- keys to zoom, arrow keys to nudge. Calls onDone(blob).
 */
export default function ImageCropper({ source, shape = 'circle', onDone, onCancel, busy }) {
  const view = shape === 'circle' ? { w: 280, h: 280, outW: 480, outH: 480 } : { w: 480, h: 160, outW: 1500, outH: 500 };
  const { img } = source;
  const base = Math.max(view.w / img.naturalWidth, view.h / img.naturalHeight);
  const [zoom, setZoom] = useState(1);
  const [pos, setPos] = useState(() => ({ x: (view.w - img.naturalWidth * base) / 2, y: (view.h - img.naturalHeight * base) / 2 }));
  const drag = useRef(null);
  const scale = base * zoom;

  const clamp = useCallback((p, s = scale) => ({
    x: Math.min(0, Math.max(view.w - img.naturalWidth * s, p.x)),
    y: Math.min(0, Math.max(view.h - img.naturalHeight * s, p.y)),
  }), [img, scale, view.w, view.h]);

  const setZoomAround = (z) => {
    const next = Math.min(4, Math.max(1, z));
    const s1 = base * next;
    const cx = (view.w / 2 - pos.x) / scale;
    const cy = (view.h / 2 - pos.y) / scale;
    setPos(clamp({ x: view.w / 2 - cx * s1, y: view.h / 2 - cy * s1 }, s1));
    setZoom(next);
  };

  useEffect(() => () => URL.revokeObjectURL(source.url), [source.url]);

  const onPointerDown = (e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, start: pos }; };
  const onPointerMove = (e) => {
    if (!drag.current) return;
    setPos(clamp({ x: drag.current.start.x + e.clientX - drag.current.x, y: drag.current.start.y + e.clientY - drag.current.y }));
  };
  const onPointerUp = () => { drag.current = null; };
  const onKeyDown = (e) => {
    const step = e.shiftKey ? 20 : 6;
    const moves = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    if (moves[e.key]) { e.preventDefault(); setPos((p) => clamp({ x: p.x + moves[e.key][0], y: p.y + moves[e.key][1] })); }
    if (e.key === '+' || e.key === '=') { e.preventDefault(); setZoomAround(zoom + 0.1); }
    if (e.key === '-') { e.preventDefault(); setZoomAround(zoom - 0.1); }
  };

  const save = async () => {
    const canvas = document.createElement('canvas');
    canvas.width = view.outW;
    canvas.height = view.outH;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, -pos.x / scale, -pos.y / scale, view.w / scale, view.h / scale, 0, 0, view.outW, view.outH);
    onDone(await canvasToBlob(canvas));
  };

  return (
    <Modal
      title={shape === 'circle' ? 'Crop your photo' : 'Crop your banner'}
      onClose={onCancel}
      footer={
        <>
          <button type="button" className="btn btn--secondary" onClick={onCancel} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn--primary" onClick={save} disabled={busy} aria-busy={busy || undefined}>{busy ? 'Saving…' : 'Save'}</button>
        </>
      }
    >
      <div className="cropper">
        <div
          className={`cropper__frame cropper__frame--${shape}`}
          style={{ width: view.w, height: view.h }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onKeyDown={onKeyDown}
          tabIndex={0}
          role="application"
          aria-label="Image position. Drag, or use the arrow keys to move and plus or minus to zoom."
        >
          <img
            src={source.url}
            alt=""
            draggable={false}
            style={{ width: img.naturalWidth * scale, height: img.naturalHeight * scale, transform: `translate(${pos.x}px, ${pos.y}px)` }}
          />
          <span className="cropper__mask" aria-hidden="true" />
        </div>
        <label className="cropper__zoom">
          <span className="label-13">Zoom</span>
          <input type="range" min="1" max="4" step="0.01" value={zoom} onChange={(e) => setZoomAround(Number(e.target.value))} />
        </label>
        <p className="label-12 secondary">Drag to move. Arrow keys nudge, plus and minus zoom.</p>
      </div>
    </Modal>
  );
}
