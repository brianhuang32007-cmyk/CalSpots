import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import Logo from '../components/Logo.jsx';
import Campanile from '../components/Campanile.jsx';
import SpotMap from '../components/SpotMap.jsx';
import { Rating } from '../components/SpotRow.jsx';
import { CATEGORY_LABELS, featureSentence, relativeDay, useSpots } from '../lib/spots.js';

const STEPS = [
  ['Check the map before you walk over', 'Every spot shows its rating, what it has and how far it is from you.'],
  ['Filter for what you need', 'Quiet, outlets, Wi-Fi, room for a group, open late. Combine as many as you like.'],
  ['Add the corners you find', 'Found an empty lounge in Wurster? Post it, so the next person doesn’t have to fight for a seat in Moffitt.'],
];

// Freely licensed photos from Wikimedia Commons. The licenses require the credit shown under each one.
const PHOTOS = [
  {
    src: '/images/spots/doe-north-reading-room.jpg',
    name: 'Doe Library North Reading Room',
    detail: 'Library · Quiet, outlets, Wi-Fi · rated 4.8',
    alt: 'Long aisle of bookshelves under the skylit ceiling of Doe Library’s North Reading Room',
    credit: 'Joe Parks', license: 'CC BY 2.0',
    source: 'https://commons.wikimedia.org/wiki/File:North_Reading_Room_-_Flickr_-_Joe_Parks.jpg',
    licenseUrl: 'https://creativecommons.org/licenses/by/2.0/',
  },
  {
    src: '/images/spots/gardner-main-stacks.jpg',
    name: 'Gardner Main Stacks, level C',
    detail: 'Library · Quiet, outlets · rated 4.5',
    alt: 'Doorway into the bookshelves of level C of the Gardner Main Stacks',
    credit: 'BrokenSphere', license: 'CC BY 3.0',
    source: 'https://commons.wikimedia.org/wiki/File:Gardner_(MAIN)_Stacks_Level_C_1.JPG',
    licenseUrl: 'https://creativecommons.org/licenses/by/3.0/',
  },
  {
    src: '/images/spots/memorial-glade.jpg',
    name: 'Memorial Glade',
    detail: 'Outdoor · Group-friendly · rated 4.4',
    alt: 'Aerial view of the lawn of Memorial Glade with campus buildings and the bay behind it',
    credit: 'Firstcultural', license: 'CC0',
    source: 'https://commons.wikimedia.org/wiki/File:UC-Berkeley-022-memorial-glade.jpg',
    licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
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
  useEffect(() => { document.title = 'CalCorners · Study spots at UC Berkeley'; }, []);

  const recent = spots.slice(0, 4);

  const preview = (s) => (
    <div className="spot-preview">
      <span className="label-12 secondary">{[CATEGORY_LABELS[s.category], s.hours].filter(Boolean).join(' · ')}</span>
      <p className="display-20">{s.name}</p>
      <span className="row">
        <Rating value={s.avgRating} />
        <span className="body-14 secondary tabular">{s.ratingCount} ratings</span>
      </span>
      {s.features.length > 0 && <span className="body-14 secondary">{featureSentence(s.features)}</span>}
      <Link to="/signup" className="btn btn--primary btn--sm">Sign up to see reviews</Link>
    </div>
  );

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
            <p className="eyebrow">For UC Berkeley students</p>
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
          <div className="landing__map">
            <div className="landing__preview card">
              <SpotMap
                spots={status === 'ready' ? spots : []}
                selectedId={selectedId}
                onSelect={setSelectedId}
                renderPreview={preview}
                scrollZoom={false}
                center={{ lat: 37.8727, lng: -122.2597 }}
              />
            </div>
            <p className="label-12 secondary">Drag to look around campus. Tap a pin to see the spot.</p>
          </div>
        </section>

        <section className="landing__about container" aria-labelledby="about-heading">
          <div className="landing__about-text">
            <h2 id="about-heading" className="display-28">A map of where Berkeley actually studies</h2>
            <p className="body-16 secondary">
              Moffitt and Main Stacks fill up fast, especially around midterms and finals. CalCorners maps the rest of campus too: the big reading rooms, the quiet floors most people walk past, café tables with outlets and the lawns that work when the weather does.
            </p>
            <p className="body-16 secondary">
              Every spot shows where it is, when it’s open and how students rate it, so you can pick one that fits how you work, find the niche corners worth knowing about, and skip the walk to a place with no seats left.
            </p>
          </div>
          <div className="photos">
            <Photo photo={PHOTOS[0]} className="photo--tall" />
            <div className="photos__stack">
              <Photo photo={PHOTOS[1]} />
              <Photo photo={PHOTOS[2]} />
            </div>
          </div>
          <p className="label-13 secondary">All three are on the map, with their location, hours and ratings.</p>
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
