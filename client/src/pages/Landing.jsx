import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import Logo from '../components/Logo.jsx';
import Campanile from '../components/Campanile.jsx';
import SpotMap from '../components/SpotMap.jsx';
import { CATEGORY_LABELS, CATEGORY_ORDER, categoryLabel, featureSentence, relativeDay, spotOpenState, useSpots } from '../lib/spots.js';
import { CategoryIcon } from '../lib/categoryIcons.jsx';
import { isOn } from '../lib/features.js';

const STEPS = [
  ['Check the map before you walk over', 'Every spot shows what kind of place it is, what it has and where it is.'],
  ['Filter for what you need', 'Quiet, outlets, Wi-Fi, room for a group, open late. Combine as many as you like.'],
  ['Add the spots you find', 'Found an empty lounge in Wurster? Post it, so the next person doesn’t have to fight for a seat in Moffitt.'],
];

// Freely licensed photos from Wikimedia Commons. The licenses require the credit shown under each one.
const PHOTOS = [
  {
    src: '/images/spots/caffe-strada.jpg',
    name: 'Caffe Strada',
    detail: 'Café on College Ave · Wi-Fi, group-friendly',
    alt: 'A Caffe Strada coffee cup, a muffin and orange juice on a table by a window',
    credit: 'Sharon Hahn Darlin', license: 'CC BY 2.0',
    source: 'https://commons.wikimedia.org/wiki/File:Breakfast_included_From_Caffe_Strada_next_door._Bancroft_Hotel,_Berkeley,_California.jpg',
    licenseUrl: 'https://creativecommons.org/licenses/by/2.0/',
  },
  {
    src: '/images/spots/golden-bear-cafe.jpg',
    name: 'Golden Bear Café',
    detail: 'Café on Sproul Plaza · Wi-Fi, outdoor tables',
    alt: 'The Golden Bear Café on Sproul Plaza, with a student working on a laptop by Ludwig’s Fountain',
    credit: 'Chris Rycroft', license: 'CC BY 2.0',
    source: 'https://commons.wikimedia.org/wiki/File:Ludwig%27s_Fountain_and_the_Golden_Bear_Caf%C3%A9.jpg',
    licenseUrl: 'https://creativecommons.org/licenses/by/2.0/',
  },
  {
    src: '/images/spots/doe-north-reading-room.jpg',
    name: 'Doe Library North Reading Room',
    detail: 'Library · Quiet, outlets, Wi-Fi',
    alt: 'Long aisle of bookshelves under the skylit ceiling of Doe Library’s North Reading Room',
    credit: 'Joe Parks', license: 'CC BY 2.0',
    source: 'https://commons.wikimedia.org/wiki/File:North_Reading_Room_-_Flickr_-_Joe_Parks.jpg',
    licenseUrl: 'https://creativecommons.org/licenses/by/2.0/',
  },
];

function Photo({ photo, className = '' }) {
  return (
    <figure className={`photo ${className}`}>
      <div className="photo__frame">
        <img src={photo.src} alt={photo.alt} loading="lazy" />
      </div>
      <figcaption>
        <span className="body-14 medium">{photo.name}</span>
        <span className="label-12 secondary">{photo.detail}</span>
        <span className="photo__credit">
          Photo: <a href={photo.source}>{photo.credit}</a>, <a href={photo.licenseUrl}>{photo.license}</a>
        </span>
      </figcaption>
    </figure>
  );
}

export default function Landing() {
  const { status, spots } = useSpots();
  const [selectedId, setSelectedId] = useState(null);
  const [hidden, setHidden] = useState(() => new Set());
  const counts = useMemo(() => spots.reduce((acc, s) => ({ ...acc, [s.category]: (acc[s.category] || 0) + 1 }), {}), [spots]);
  const visibleSpots = useMemo(() => spots.filter((s) => !hidden.has(s.category)), [spots, hidden]);
  const toggleCategory = (c) => {
    setSelectedId(null);
    setHidden((h) => { const next = new Set(h); next.has(c) ? next.delete(c) : next.add(c); return next; });
  };
  useEffect(() => { document.title = 'CalSpots · Study spots at UC Berkeley'; }, []);

  const recent = spots.slice(0, 4);

  const preview = (s) => (
    <div className="spot-preview">
      <span className="label-12 secondary">{[categoryLabel(s.category, s.categoryOther), spotOpenState(s).label].filter(Boolean).join(' · ')}</span>
      <p className="display-20">{s.name}</p>
      {s.features.length > 0 && <span className="body-14 secondary">{featureSentence(s.features)}</span>}
      {(s.description || s.note) && <span className="body-14 secondary">{s.description || s.note}</span>}
      <Link to="/signup" className="btn btn--primary btn--sm">Sign up to see more</Link>
    </div>
  );

  return (
    <div className="landing">
      <header className="landing__header container">
        <Logo />
        {isOn('landingHeaderAuth') && <nav className="row" aria-label="Account">
          <Link to="/signin" className="btn btn--ghost">Sign in</Link>
          <Link to="/signup" className="btn btn--primary">Sign up</Link>
        </nav>}
      </header>

      <main id="main">
        <section className="landing__hero container">
          <div className="landing__hero-text">
            <p className="eyebrow">For UC Berkeley students</p>
            <h1 className="display-40">Find a place to study that isn’t already full.</h1>
            <p className="body-16 secondary">
              Discover new and niche study spots around UC Berkeley, from quiet library floors to cafés with good Wi-Fi, and share recommendations with other students.
            </p>
            <div className="row wrap">
              <Link to="/signup" className="btn btn--primary">Create an account</Link>
              <Link to="/signin" className="btn btn--secondary">Sign in</Link>
            </div>
            <p className="label-12 secondary">Free for anyone with a @berkeley.edu email.</p>
          </div>
          <div className="landing__map">
            <div className="landing__preview card">
              <SpotMap
                spots={status === 'ready' ? visibleSpots : []}
                selectedId={selectedId}
                onSelect={setSelectedId}
                renderPreview={preview}
                scrollZoom={false}
                center={{ lat: 37.8727, lng: -122.2597 }}
              />
            </div>
            {status === 'ready' && (
              <div className="map-legend" role="group" aria-label="Kinds of spots shown on the map">
                {CATEGORY_ORDER.filter((c) => counts[c]).map((c) => (
                  <button key={c} type="button" className="legend-chip" aria-pressed={!hidden.has(c)} onClick={() => toggleCategory(c)}>
                    <span className="legend-chip__icon"><CategoryIcon category={c} size={13} /></span>
                    {CATEGORY_LABELS[c]}
                    <span className="legend-chip__count">{counts[c]}</span>
                  </button>
                ))}
              </div>
            )}
            <p className="label-12 secondary">{spots.length ? `${spots.length} spots so far. ` : ''}Drag to move around campus, pinch or use + and − to zoom, and tap a pin to see the spot. Tap a category to hide or show it.</p>
          </div>
        </section>

        <section className="landing__about container" aria-labelledby="about-heading">
          <div className="landing__about-text">
            <h2 id="about-heading" className="display-28">Find your next study spot</h2>
            <ul className="about-points">
              <li>
                <p className="body-16 medium">Discover new study spots</p>
                <p className="body-14 secondary">Browse libraries, cafés, lounges and lawns on and around campus, not just the two everyone already knows.</p>
              </li>
              <li>
                <p className="body-16 medium">Find the niche ones</p>
                <p className="body-14 secondary">Hidden reading rooms, quiet floors and café corners, with where they are and what they have.</p>
              </li>
              <li>
                <p className="body-16 medium">Share student recommendations</p>
                <p className="body-14 secondary">Post the places you find and recommend your favorites, so the next person can skip the line for a seat in Moffitt.</p>
              </li>
            </ul>
          </div>
          <div className="photos">
            <Photo photo={PHOTOS[0]} className="photo--tall" />
            <div className="photos__stack">
              <Photo photo={PHOTOS[1]} />
              <Photo photo={PHOTOS[2]} />
            </div>
          </div>
          <p className="label-13 secondary">All three are on the map. Tap their pins to see what they have.</p>
        </section>

        <section className="landing__how container" aria-labelledby="how-heading">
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
        </section>

        <section className="landing__recent container" aria-labelledby="recent-heading">
          <h2 id="recent-heading" className="display-20">Recently added</h2>
          {status === 'ready' && recent.length > 0 && (
            <ul className="recent-list">
              {recent.map((s) => (
                <li key={s.id}>
                  <span className="body-14 medium truncate">{s.name}</span>
                  <span className="label-12 secondary">{categoryLabel(s.category, s.categoryOther)} · added {relativeDay(s.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
          {status === 'error' && <p className="body-14 secondary">The list of spots didn’t load. Refresh to try again.</p>}
        </section>

        <section className="landing__cta" aria-labelledby="cta-heading">
          <div className="container landing__cta-inner">
            <div className="stack-2">
              <h2 id="cta-heading" className="display-28">Midterms are coming. Find your spot now.</h2>
              <p className="body-14">It takes about a minute to sign up.</p>
              <Link to="/signup" className="btn btn--gold">Create an account</Link>
            </div>
            <Campanile height={150} className="landing__cta-tower" />
          </div>
        </section>
      </main>

      <footer className="landing__footer">
        <div className="container landing__footer-inner">
          <Logo />
          <span className="label-12">Made by Berkeley students. Not affiliated with UC Berkeley.</span>
          <a className="label-12" href="https://github.com/brianhuang32007-cmyk/CalSpots">Source on GitHub</a>
        </div>
      </footer>
    </div>
  );
}
