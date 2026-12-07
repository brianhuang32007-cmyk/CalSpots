import { useId, useRef, useState } from 'react';
import { ImagePlus } from 'lucide-react';
import { AVATAR_COLORS } from '../Avatar.jsx';
import ImageCropper, { ACCEPT, loadImageFile } from '../ImageCropper.jsx';
import { useToast } from '../Toast.jsx';
import { GroupAvatar } from './ui.jsx';
import { initialsFor } from './groupsApi.js';

const COLOR_NAMES = { blue: 'Blue', gold: 'Gold', coral: 'Coral', teal: 'Teal', green: 'Green', purple: 'Purple', slate: 'Slate', rose: 'Rose' };

/**
 * Group picture: upload and crop a photo, or pick a color for the initials.
 * photoUrl: current photo (object URL or server URL) or null. onPhoto(blob) after cropping; onRemove().
 */
export default function PhotoField({ name, initials, color, onColor, photoUrl, onPhoto, onRemove, busy = false }) {
  const toast = useToast();
  const input = useRef(null);
  const [crop, setCrop] = useState(null);
  const colorsId = useId();
  const pick = async (file) => {
    if (!file) return;
    try {
      setCrop(await loadImageFile(file));
    } catch (err) {
      toast(err.message);
    }
  };
  return (
    <div className="gr-photo">
      <GroupAvatar group={{ name, photo: { url: photoUrl, color, initials: initials ?? (name?.trim() ? initialsFor(name) : '') } }} size={96} />
      <div className="gr-photo__controls">
        <div className="gr-photo__buttons">
          <button type="button" className="btn btn--secondary btn--sm" onClick={() => input.current?.click()} disabled={busy}>
            <ImagePlus aria-hidden="true" />{photoUrl ? 'Change photo' : 'Upload photo'}
          </button>
          {photoUrl && <button type="button" className="btn btn--ghost btn--sm" onClick={onRemove} disabled={busy}>Remove photo</button>}
          <input ref={input} type="file" accept={ACCEPT} hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
        </div>
        {!photoUrl && (
          <div className="gr-photo__colors">
            <span className="label-12 secondary" id={colorsId}>Or pick a color for the initials</span>
            <div className="swatches" role="radiogroup" aria-labelledby={colorsId}>
              {AVATAR_COLORS.map((c) => (
                <label key={c} className={`swatch av--${c}`} title={COLOR_NAMES[c]}>
                  <input type="radio" name={`${colorsId}-color`} value={c} checked={color === c} onChange={() => onColor(c)} />
                  <span className="visually-hidden">{COLOR_NAMES[c]}</span>
                </label>
              ))}
            </div>
          </div>
        )}
      </div>
      {crop && (
        <ImageCropper
          source={crop}
          shape="circle"
          busy={busy}
          onCancel={() => setCrop(null)}
          onDone={async (blob) => { await onPhoto(blob); setCrop(null); }}
        />
      )}
    </div>
  );
}
