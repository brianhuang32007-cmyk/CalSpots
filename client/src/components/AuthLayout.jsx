import Logo from './Logo.jsx';
import SpotRow from './SpotRow.jsx';
import { useSpots } from '../lib/spots.js';

function PopularPanel() {
  const { status, spots } = useSpots();
  const top = [...spots].sort((a, b) => b.avgRating - a.avgRating).slice(0, 4);
  return (
    <aside className="auth__aside" aria-label="Popular study spots">
      <div className="auth__aside-inner">
        <p className="label-13 secondary">Highest rated right now</p>
        {status === 'ready' && top.length > 0 && (
          <div className="spot-list">
            {top.map((s) => <SpotRow key={s.id} spot={s} meta={[s.hours].filter(Boolean).join('')} />)}
          </div>
        )}
        {status === 'loading' && <p className="body-14 secondary">Loading spots…</p>}
        <p className="body-14 secondary">Ratings come from Berkeley students. Add your own after you sign in.</p>
      </div>
    </aside>
  );
}

export default function AuthLayout({ children }) {
  return (
    <div className="auth">
      <div className="auth__main">
        <Logo />
        <main className="auth__form" id="main">{children}</main>
        <p className="label-12 secondary">Made by Berkeley students. Not affiliated with UC Berkeley.</p>
      </div>
      <PopularPanel />
    </div>
  );
}
