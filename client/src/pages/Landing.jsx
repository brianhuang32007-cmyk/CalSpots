import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import Logo from '../components/Logo.jsx';
import SpotMap from '../components/SpotMap.jsx';
import SpotRow from '../components/SpotRow.jsx';
import { CATEGORY_LABELS, relativeDay, useSpots } from '../lib/spots.js';

const STEPS = [
  ['Check the map before you walk over', 'Every spot shows its rating, what it has and how far it is from you.'],
  ['Filter for what you need', 'Quiet, outlets, Wi-Fi, room for a group, open late. Combine as many as you like.'],
  ['Add the corners you find', 'Found an empty lounge in Wurster? Post it, so the next person doesn’t have to fight for a seat in Moffitt.'],
];

export default function Landing() {
  const { status, spots } = useSpots();
  useEffect(() => { document.title = 'CalCorners · Study spots at UC Berkeley'; }, []);

  const recent = spots.slice(0, 4);
  const top = [...spots].sort((a, b) => b.avgRating - a.avgRating).slice(0, 3);

  return (
    <div className="landing">
      <header className="landing__header container">
        <Logo />
        <nav className="row" aria-label="Account">
          <Link to="/signin" className="btn btn--ghost">Sign in</Link>
          <Link to="/signup" className="btn btn--primary">Sign up</Link>
        </nav>
      </header>

      <main id="main">
        <section className="landing__hero container">
          <div className="landing__hero-text">
            <h1 className="display-40">Find a place to study that isn’t already full.</h1>
            <p className="body-16 secondary">
              CalCorners is a map of study spots around UC Berkeley, rated by students. See what’s quiet, where the outlets are and what’s open late, then add the places you find.
            </p>
            <div className="row wrap">
              <Link to="/signup" className="btn btn--primary">Create an account</Link>
              <Link to="/signin" className="btn btn--secondary">Sign in</Link>
            </div>
            <p className="label-12 secondary">Free for anyone with a @berkeley.edu email.</p>
          </div>
          <div className="landing__preview card" aria-hidden="true">
            <SpotMap spots={status === 'ready' ? spots : []} interactive={false} center={{ lat: 37.8727, lng: -122.2597 }} />
          </div>
        </section>

        <section className="landing__how container" aria-labelledby="how-heading">
          <div className="stack-6">
            <h2 id="how-heading" className="display-28">How it works</h2>
            <ol className="steps">
              {STEPS.map(([title, body], i) => (
                <li key={title}>
                  <span className="steps__num number-32" aria-hidden="true">{i + 1}</span>
                  <div className="stack-1">
                    <p className="body-16 medium">{title}</p>
                    <p className="body-14 secondary">{body}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
          <div className="landing__sample">
            <p className="label-13 secondary">Highest rated this month</p>
            {status === 'ready' && (
              <div className="spot-list">
                {top.map((s) => <SpotRow key={s.id} spot={s} />)}
              </div>
            )}
          </div>
        </section>

        <section className="landing__recent container" aria-labelledby="recent-heading">
          <h2 id="recent-heading" className="display-20">Recently added</h2>
          {status === 'ready' && recent.length > 0 && (
            <ul className="recent-list">
              {recent.map((s) => (
                <li key={s.id}>
                  <span className="body-14 medium truncate">{s.name}</span>
                  <span className="label-12 secondary">{CATEGORY_LABELS[s.category]} · added {relativeDay(s.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
          {status === 'error' && <p className="body-14 secondary">The list of spots didn’t load. Refresh to try again.</p>}
        </section>

        <section className="landing__cta" aria-labelledby="cta-heading">
          <div className="container landing__cta-inner">
            <div className="stack-2">
              <h2 id="cta-heading" className="display-28">Midterms are coming. Find your corner now.</h2>
              <p className="body-14 secondary">It takes about a minute to sign up.</p>
            </div>
            <Link to="/signup" className="btn btn--primary">Create an account</Link>
          </div>
        </section>
      </main>

      <footer className="landing__footer container">
        <span className="label-12 secondary">CalCorners · Made by Berkeley students. Not affiliated with UC Berkeley.</span>
        <a className="label-12" href="https://github.com/brianhuang32007-cmyk/CalSpots">Source on GitHub</a>
      </footer>
    </div>
  );
}
