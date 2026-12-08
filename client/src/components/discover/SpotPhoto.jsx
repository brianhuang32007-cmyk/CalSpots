import { useEffect, useRef, useState } from 'react';
import { CategoryIcon } from '../../lib/categoryIcons.jsx';
import { isOn } from '../../lib/features.js';

// Very tall or very wide photos are trimmed a little so one card can't take over a column.
const MIN_RATIO = 0.62; // height / width
const MAX_RATIO = 1.45;
export const photoRatio = (photo) => {
  if (!photo?.url) return 0.6; // no photo: a shorter block with the category icon
  if (!photo.width || !photo.height) return 0.75;
  return Math.min(MAX_RATIO, Math.max(MIN_RATIO, photo.height / photo.width));
};

/** The photographer's name, whether or not the stored credit already starts with "Photo:". */
export const creditName = (credit = '') => credit.replace(/^\s*photo:\s*/i, '');

/** "Photo: Jane Doe · CC BY-SA", with "Similar place" first when the photo isn't of this exact spot. */
export function creditText(photo) {
  if (!photo) return '';
  const who = photo.credit ? `Photo: ${creditName(photo.credit)}` : null; // no credit: no bare "Photo" label
  return [photo.isPlaceholder && isOn('discoverReasons') ? 'Similar place' : null, who, photo.license || null].filter(Boolean).join(' · ');
}

/**
 * A spot photo that keeps its shape before it loads (a soft neutral block), then fades in.
 * No photo, or one that fails to load, shows the block with the spot's category icon.
 */
export default function SpotPhoto({ photo, category, ratio, sizes, className = '', credit = true, eager = false }) {
  const imgRef = useRef(null);
  const [state, setState] = useState(photo?.url ? 'loading' : 'none');
  useEffect(() => {
    setState(photo?.url ? 'loading' : 'none');
  }, [photo?.url]);
  useEffect(() => {
    const img = imgRef.current;
    if (img?.complete && img.naturalWidth) setState('loaded'); // already in the browser cache
  }, [photo?.url]);

  const r = ratio ?? photoRatio(photo);
  return (
    <div className={`sphoto ${state === 'loaded' ? 'is-loaded' : ''} ${className}`} style={{ aspectRatio: `1 / ${r}` }}>
      {(state === 'none' || state === 'error') && (
        <span className="sphoto__empty" aria-hidden="true"><CategoryIcon category={category} size={22} /></span>
      )}
      {photo?.url && state !== 'error' && (
        <img
          ref={imgRef}
          src={photo.url}
          alt=""
          width={photo.width || undefined}
          height={photo.height || undefined}
          sizes={sizes}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          draggable="false"
          title={!isOn('photoCredits') && photo ? creditText(photo) || undefined : undefined}
          onLoad={() => setState('loaded')}
          onError={() => setState('error')}
        />
      )}
      {credit && isOn('photoCredits') && photo && state !== 'none' && <PhotoCredit photo={photo} className="sphoto__credit" />}
    </div>
  );
}

export function PhotoCredit({ photo, className = '' }) {
  const text = creditText(photo);
  if (!text) return null;
  if (!photo.sourceUrl) return <span className={className} title={text}>{text}</span>;
  return (
    <a className={className} href={photo.sourceUrl} target="_blank" rel="noreferrer noopener" title={`${text} (opens the source page)`} onClick={(e) => e.stopPropagation()}>
      {text}
    </a>
  );
}
