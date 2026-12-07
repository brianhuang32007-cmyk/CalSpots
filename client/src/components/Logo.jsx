import { Link } from 'react-router-dom';

/** The CalSpots mark: a gold "C" (for Cal) on a Berkeley Blue tile. */
export function LogoMark({ size = 24 }) {
  return (
    <svg className="logo-mark-svg" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect width="24" height="24" rx="6" fill="var(--color-blue)" />
      <path
        d="M16.6 7.4A6.5 6.5 0 1 0 16.6 16.6"
        fill="none"
        stroke="var(--color-gold)"
        strokeWidth="3.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

export default function Logo({ to = '/', className = '', size = 24 }) {
  return (
    <Link to={to} className={`logo ${className}`} aria-label="CalSpots home">
      <LogoMark size={size} />
      <span>CalSpots</span>
    </Link>
  );
}
