// Researched 2026-12-08
const wk = (open, close) => ({ mode: 'hours', ranges: [{ open, close }] });
const closed = { mode: 'closed', ranges: [] };

export default {
  "Goldie's Coffee": {
    hours: {
      mon: wk('08:00', '16:00'),
      tue: wk('08:00', '16:00'),
      wed: wk('08:00', '16:00'),
      thu: wk('08:00', '16:00'),
      fri: wk('08:00', '16:00'),
      sat: closed,
      sun: closed
    },
    address: 'MLK Jr. Building, 2nd Floor, UC Berkeley (off Upper Sproul Plaza)',
    description: 'Coffee shop on the 2nd floor of the MLK Jr. Student Union building, off Upper Sproul Plaza, serving hot beverages.',
    accessNotes: 'Hours subject to change; shorter during RRR week and closed during curtailment. Check the Student Union site.',
    website: 'https://studentunion.berkeley.edu/food-3',
    sources: ['https://studentunion.berkeley.edu/food-3']
  },

  'Berkeley Public Library, Central': {
    hours: {
      mon: wk('12:00', '20:00'),
      tue: wk('10:00', '20:00'),
      wed: wk('10:00', '18:00'),
      thu: wk('10:00', '18:00'),
      fri: wk('10:00', '18:00'),
      sat: wk('10:00', '18:00'),
      sun: closed
    },
    address: '2090 Kittredge St. (at Shattuck), Berkeley, CA 94704',
    description: 'Main branch of Berkeley Public Library. The first-floor Commons has reader seats, carrels, low tables and soft seating with added outlets for device charging. WiFi and public computers are available.',
    accessNotes: 'Open to the public. Check the library site for holiday or temporary closures.',
    website: 'https://www.berkeleypubliclibrary.org/locations/central-library',
    sources: [
      'https://berkeleypubliclibrary.org/locations/central-library',
      'https://www.berkeleypubliclibrary.org/about/news/launch-berkeley-public-library%E2%80%99s-new-commons-space-and-laptop-lending-service'
    ]
  },

  'Engineering & Mathematical Sciences Library': {
    hours: null,
    address: 'B120 Grimes Engineering Center, UC Berkeley, Berkeley, CA 94720-6000',
    description: 'Engineering and mathematical sciences library, now in the basement (B120) of Grimes Engineering Center. Study spaces can be reserved online (berkeley.libcal.com/reserve/ENGI).',
    accessNotes: 'Open to all visitors; Cal ID required for building access after 7pm. Closed Saturday. Check lib.berkeley.edu/hours for closures and finals/break changes.',
    website: 'https://www.lib.berkeley.edu/visit/engineering',
    sources: [
      'https://www.lib.berkeley.edu/visit/engineering',
      'https://berkeley.edu/?p=5107',
      'https://nominatim.openstreetmap.org/search?q=Grimes+Engineering+Center+Berkeley&format=json'
    ],
    lat: 37.8742408,
    lng: -122.2581896,
    building: 'Grimes Engineering Center (formerly Bechtel Engineering Center)',
    renamedFromBechtel: true
  }
};
