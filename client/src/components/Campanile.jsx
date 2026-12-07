/**
 * A simple line drawing of Sather Tower (the Campanile). Drawn for CalCorners; it is not a
 * UC Berkeley logo, which the site must not use without the university's permission.
 */
export default function Campanile({ height = 120, className = '', title }) {
  const width = (height * 40) / 120;
  return (
    <svg
      className={`campanile ${className}`}
      width={width}
      height={height}
      viewBox="0 0 40 120"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinejoin="round"
      strokeLinecap="round"
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : 'true'}
      focusable="false"
    >
      <path d="M20 2v5" />
      <path d="M14 30 20 7l6 23z" />
      <path d="M12 30h16v4H12z" />
      <path d="M13 34h14v16H13z" />
      <path d="M16.5 48v-7a1.5 1.5 0 0 1 3 0v7M20.5 48v-7a1.5 1.5 0 0 1 3 0v7" />
      <path d="M14 50h12v12H14z" />
      <circle cx="20" cy="56" r="3.2" />
      <path d="M20 56v-2M20 56h1.6" />
      <path d="M14 62h12v50H14z" />
      <path d="M17.5 68v38M22.5 68v38" />
      <path d="M10 112h20v6H10z" />
    </svg>
  );
}
