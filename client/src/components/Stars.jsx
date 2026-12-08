import { Star, StarHalf } from 'lucide-react';

/** Round to the nearest half star, clamped to 0-5. */
export const toHalf = (value) => Math.min(5, Math.max(0, Math.round((Number(value) || 0) * 2) / 2));

/** Read-only five-star row with whole and half stars; any value is rounded to the nearest 0.5. */
export default function Stars({ value, className = '' }) {
  const v = toHalf(value);
  return (
    <span className={`stars ${className}`.trim()} role="img" aria-label={`${v} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => (n <= v
        ? <Star key={n} aria-hidden="true" />
        : n - 0.5 === v
          ? <span key={n} className="star-half" aria-hidden="true"><Star className="is-empty" /><StarHalf /></span>
          : <Star key={n} className="is-empty" aria-hidden="true" />))}
    </span>
  );
}
