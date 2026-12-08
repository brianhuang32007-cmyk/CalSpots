import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import Logo from '../components/Logo.jsx';
import { Star, StarHalf } from 'lucide-react';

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

// Hero photo of Moffitt Library (Wikimedia Commons, CC BY-SA 3.0). The license requires a credit: it's in the footer.
const MOFFITT = {
  src: '/images/spots/moffitt-exterior.jpg',
  alt: 'Moffitt Library seen across the lawn of Memorial Glade, with a student cycling past',
  credit: 'EncycloPetey', license: 'CC BY-SA 3.0',
  source: 'https://commons.wikimedia.org/wiki/File:Moffitt_exterior.JPG',
  licenseUrl: 'https://creativecommons.org/licenses/by-sa/3.0/',
};
const REVIEW = {
  name: 'Priya S.', year: '’27', initials: 'PS', rating: 4.5, // whole or half stars only
  text: 'The group tables on the 4th floor are the best part, and the outlets by the windows are easy to find. During midterms I get there before 10am or there are no seats left.',
};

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

/** Whole or half stars only: the value is rounded to the nearest 0.5. */
function Stars({ value }) {
  const v = Math.round(value * 2) / 2;
  return (
    <span className="stars" role="img" aria-label={`${v} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => (n <= v
        ? <Star key={n} aria-hidden="true" />
        : n - 0.5 === v
          ? <span key={n} className="star-half" aria-hidden="true"><Star className="is-empty" /><StarHalf /></span>
          : <Star key={n} className="is-empty" aria-hidden="true" />))}
    </span>
  );
}

export default function Landing() {
  useEffect(() => { document.title = 'CalSpots · Study spots at UC Berkeley'; }, []);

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
              Discover new and niche study spots around UC Berkeley, from quiet library floors to cafés with good Wi-Fi, and share recommendations with other students.
            </p>
            <div className="row wrap">
              <Link to="/signup" className="btn btn--primary">Create an account</Link>
              <Link to="/signin" className="btn btn--secondary">Sign in</Link>
            </div>
          </div>
          <figure className="moffitt">
            <div className="moffitt__stage">
              <div className="moffitt__frame">
                <img src={MOFFITT.src} alt={MOFFITT.alt} width="1280" height="960" />
              </div>
              <div className="moffitt__review">
                <div className="moffitt__who">
                  <span className="avatar" aria-hidden="true">{REVIEW.initials}</span>
                  <div className="moffitt__meta">
                    <span className="body-14 medium">{REVIEW.name}, {REVIEW.year}</span>
                    <span className="label-12 secondary">Moffitt Library, 4th floor</span>
                  </div>
                </div>
                <div className="row moffitt__rating">
                  <Stars value={REVIEW.rating} />
                  <span className="rating">{REVIEW.rating}/5</span>
                </div>
                <p className="body-14">{REVIEW.text}</p>
              </div>
            </div>
          </figure>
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


      </main>

      <footer className="landing__footer">
        <div className="container landing__footer-inner">
          <Logo />
          <span className="label-12">Made by Berkeley students.</span>
          <a className="label-12" href="https://github.com/brianhuang32007-cmyk/CalSpots">Source on GitHub</a>
          <span className="label-12 landing__credits">Top photo: <a href={MOFFITT.source}>{MOFFITT.credit}</a>, <a href={MOFFITT.licenseUrl}>{MOFFITT.license}</a></span>
        </div>
      </footer>
    </div>
  );
}
