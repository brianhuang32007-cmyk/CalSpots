import { Link } from 'react-router-dom';

export default function Logo({ to = '/', className = '' }) {
  return (
    <Link to={to} className={`logo ${className}`} aria-label="CalCorners home">
      <span className="logo-mark" aria-hidden="true" />
      <span>CalCorners</span>
    </Link>
  );
}
