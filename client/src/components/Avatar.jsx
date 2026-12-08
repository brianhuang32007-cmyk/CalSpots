import { isOn } from '../lib/features.js';
/**
 * The one avatar used everywhere. Shows the uploaded photo, or initials on the student's chosen color.
 * size: 24 | 32 | 40 | 96.
 */
export const AVATAR_COLORS = ['blue', 'gold', 'coral', 'teal', 'green', 'purple', 'slate', 'rose'];

export const initialsOf = (p) =>
  p?.avatar?.initials || p?.initials || `${(p?.firstName || p?.username || '?')[0] || ''}${(p?.lastName || '')[0] || ''}`.toUpperCase();

export default function Avatar({ person, size = 32, className = '', label }) {
  if (!isOn('avatars')) return null; // simpler mode: names only, no profile pictures
  const url = person?.avatar?.url;
  const color = person?.avatar?.color || 'blue';
  return (
    <span
      className={`av av--${size} av--${color} ${className}`}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : 'true'}
    >
      {url ? <img src={url} alt="" width={size} height={size} /> : <span>{initialsOf(person)}</span>}
    </span>
  );
}
