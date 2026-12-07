import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RotateCcw, RotateCw } from 'lucide-react';
import Modal from '../Modal.jsx';
import { Segmented } from '../settings/ui.jsx';
import { rotateCanvas } from './photos.js';

const ASPECTS = [
  { value: 'original', label: 'Original' },
  { value: 'square', label: 'Square' },
  { value: 'landscape', label: '4:3' },
  { value: 'portrait', label: '3:4' },
];
const RATIO = { square: 1, landscape: 4 / 3, portrait: 3 / 4 };

/**
 * Crop and rotate one photo. Same interaction as the profile ImageCropper (drag to move, slider or
 * +/- to zoom, arrow keys to nudge; it shares its styles), plus quarter-turn rotation and a choice
 * of frame shape, which the profile cropper doesn't offer. onDone({ turns, crop }).
 */
export default function PhotoEditor({ base, initial, onDone, onCancel }) {
  const [turns, setTurns] = useState(initial?.turns || 0);
  const [aspect, setAspect] = useState(initial?.aspect || 'original');
  const rotated = useMemo(() => rotateCanvas(base, turns), [base, turns]);
  const [url, setUrl] = useState('');
  useEffect(() => {
    let u = '';
    let live = true;
    rotated.toBlob((b) => { if (!live || !b) return; u = URL.createObjectURL(b); setUrl(u); }, 'image/jpeg', 0.9);
    return () => { live = false; if (u) URL.revokeObjectURL(u); };
  }, [rotated]);

  const boxW = Math.min(440, (typeof window !== 'undefined' ? window.innerWidth : 480) - 64);
  const boxH = 300;
  const a = aspect === 'original' ? rotated.width / rotated.height : RATIO[aspect];
  const vw = Math.round(Math.min(boxW, boxH * a));
  const view = { w: vw, h: Math.round(vw / a) };
  const base0 = Math.max(view.w / rotated.width, view.h / rotated.height);
  const [zoom, setZoom] = useState(1);
  const scale = base0 * zoom;
  const center = useCallback((s) => ({ x: (view.w - rotated.width * s) / 2, y: (view.h - rotated.height * s) / 2 }), [view.w, view.h, rotated]);
  const [pos, setPos] = useState(() => center(base0));
  const drag = useRef(null);

  // A new frame shape or turn starts centered at 1x.
  useEffect(() => { setZoom(1); setPos(center(base0)); }, [aspect, turns]); // eslint-disable-line react-hooks/exhaustive-deps

  const clamp = useCallback((p, s = scale) => ({
    x: Math.min(0, Math.max(view.w - rotated.width * s, p.x)),
    y: Math.min(0, Math.max(view.h - rotated.height * s, p.y)),
  }), [rotated, scale, view.w, view.h]);

  const setZoomAround = (z) => {
    const next = Math.min(4, Math.max(1, z));
    const s1 = base0 * next;
    const cx = (view.w / 2 - pos.x) / scale;
    const cy = (view.h / 2 - pos.y) / scale;
    setPos(clamp({ x: view.w / 2 - cx * s1, y: view.h / 2 - cy * s1 }, s1));
    setZoom(next);
  };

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

  const save = () => {
    const full = aspect === 'original' && zoom === 1;
    const crop = full ? null : {
      x: Math.max(0, Math.round(-pos.x / scale)),
      y: Math.max(0, Math.round(-pos.y / scale)),
      w: Math.min(rotated.width, Math.round(view.w / scale)),
      h: Math.min(rotated.height, Math.round(view.h / scale)),
    };
    onDone({ turns, aspect, crop });
  };

  return (
    <Modal
      title="Edit photo"
      onClose={onCancel}
      footer={
        <>
          <button type="button" className="btn btn--secondary" onClick={onCancel}>Cancel</button>
          <button type="button" className="btn btn--primary" onClick={save}>Done</button>
        </>
      }
    >
      <div className="cropper">
        <div className="photo-editor__bar">
          <span id="pe-shape" className="visually-hidden">Frame shape</span>
          <Segmented name="pe-aspect" value={aspect} options={ASPECTS} onChange={setAspect} labelledBy="pe-shape" />
          <div className="row">
            <button type="button" className="icon-btn" onClick={() => setTurns((t) => (t + 3) % 4)} aria-label="Rotate left" title="Rotate left"><RotateCcw aria-hidden="true" /></button>
            <button type="button" className="icon-btn" onClick={() => setTurns((t) => (t + 1) % 4)} aria-label="Rotate right" title="Rotate right"><RotateCw aria-hidden="true" /></button>
          </div>
        </div>
        <div
          className="cropper__frame cropper__frame--banner"
          style={{ width: view.w, height: view.h }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onKeyDown={onKeyDown}
          tabIndex={0}
          role="application"
          aria-label="Photo position. Drag, or use the arrow keys to move and plus or minus to zoom."
        >
          {url && (
            <img src={url} alt="" draggable={false}
              style={{ width: rotated.width * scale, height: rotated.height * scale, transform: `translate(${pos.x}px, ${pos.y}px)` }} />
          )}
          <span className="cropper__mask" aria-hidden="true" />
        </div>
        <label className="cropper__zoom">
          <span className="label-13">Zoom</span>
          <input type="range" min="1" max="4" step="0.01" value={zoom} onChange={(e) => setZoomAround(Number(e.target.value))} />
        </label>
      </div>
    </Modal>
  );
}
