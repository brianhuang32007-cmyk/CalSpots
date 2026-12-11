import { Spot } from './models/Spot.js';
import { Thread } from './models/Post.js';
import { hoursFromText } from './lib/hours.js';
import { hashOf, bootJobDone, markBootJob, clearBootJob } from './lib/bootState.js';
import { SHOWCASE_SPOTS, showcaseOn } from './lib/showcase.js';
import { FEATURED_INFO, FEATURED_CHECKED } from './featured/index.js';

const daysAgo = (n) => new Date(Date.now() - n * 24 * 60 * 60 * 1000);

/*
 * Starter spots: real places on and near campus. Names, positions and opening hours come from
 * OpenStreetMap (Overpass and Nominatim, December 2026). Hours are only filled in where OpenStreetMap
 * lists them, rewritten to be short (kept as hoursText) and converted to structured hours with
 * lib/hours.js#hoursFromText; otherwise they're left blank rather than guessed. Categories and features use
 * the shared lists (shared/taxonomy.js) and are conservative: Wi-Fi where OpenStreetMap tags it or the place
 * is a campus building on eduroam. Open late is never tagged; it comes from the hours.
 * `hours` below is the OpenStreetMap text; `structured` overrides the conversion where the text says more
 * than the converter reads ("midnight Fri–Sat").
 */
const spot = (name, category, lat, lng, features = [], extra = {}) => ({ name, category, lat, lng, features, hours: '', description: '', ...extra });
const HOURS_CHECKED = new Date('2026-12-06T12:00:00Z');
const range = (open, close) => ({ mode: 'hours', ranges: [{ open, close }] });

/*
 * Which building a starter spot is in, and where in it (shown as "Spots inside" when the map's place card is for
 * that building). Only what the spot's own name or description already says: "Doe Library North Reading Room",
 * "Morrison Library ... inside Doe", "Gardner Main Stacks ... below Doe", "Engineering & Mathematical Sciences Library ... B120 Grimes Engineering Center".
 */
const SEED_PLACES = {
  'Moffitt Library, 4th floor': { building: 'Moffitt Library', floorOrRoom: '4th floor' },
  'Doe Library North Reading Room': { building: 'Doe Library', floorOrRoom: 'North Reading Room' },
  'Gardner Main Stacks, level C': { building: 'Doe Library', floorOrRoom: 'Gardner Main Stacks, level C' },
  'Morrison Library': { building: 'Doe Library', floorOrRoom: 'Morrison Library' },
  'Social Research Library': { building: 'Haviland Hall' },
  'Engineering & Mathematical Sciences Library': { building: 'Grimes Engineering Center', floorOrRoom: 'B120' },
  'Chemistry, Astronomy & Physics Library': { building: 'Hildebrand Hall' },
  'Earth Sciences & Map Library': { building: 'McCone Hall' },
  'Environmental Design Library': { building: 'Wurster Hall' },
  'Ethnic Studies Library': { building: 'Stephens Hall' },
  'Bioscience & Natural Resources Library': { building: 'Valley Life Sciences Building' },
  'Thomas J. Long Business Library': { building: 'Haas School of Business' },
  'Berkeley Law Library': { building: 'Berkeley Law' },
  'Free Speech Movement Café': { building: 'Moffitt Library' },
  'Qualcomm Cafe': { building: 'Sutardja Dai Hall' },
  'Café Zeb': { building: 'Berkeley Law' },
  'Goldie’s Coffee': { building: 'Martin Luther King Jr. Student Union' },
  'Wurster Hall, 2nd floor lounge': { building: 'Wurster Hall', floorOrRoom: '2nd floor lounge' },
  'Sutardja Dai Hall (CITRIS)': { building: 'Sutardja Dai Hall' },
  'Soda Hall': { building: 'Soda Hall' },
  'Hearst Memorial Mining Building': { building: 'Hearst Memorial Mining Building' },
  'Chou Hall': { building: 'Chou Hall' },
  'Jacobs Hall': { building: 'Jacobs Hall' },
  'Martin Luther King Jr. Student Union': { building: 'Martin Luther King Jr. Student Union' },
  'Eshleman Hall': { building: 'Eshleman Hall' },
  'BAMPFA Library and Study Center': { building: 'BAMPFA' },
  'Kopi Bar and Bakery': { building: 'BAMPFA', floorOrRoom: '2nd floor' },
  'Institute of Governmental Studies Library': { building: 'Philosophy Hall', floorOrRoom: 'Room 109' },
  'Institute of Transportation Studies Library': { building: 'McLaughlin Hall', floorOrRoom: 'Room 412' },
};

export const SEED_SPOTS = [
  // Libraries
  spot('Moffitt Library, 4th floor', 'library', 37.8728, -122.2607, ['talking', 'outlets', 'wifi'], { description: 'The undergraduate library, next to Memorial Glade.' }),
  spot('Doe Library North Reading Room', 'library', 37.87244, -122.2595, ['silent', 'outlets', 'wifi'], { description: 'Long tables under a skylit ceiling.' }),
  spot('Gardner Main Stacks, level C', 'library', 37.87284, -122.25948, ['silent', 'outlets'], { description: 'Underground floors below Doe; very quiet.' }),
  spot('Morrison Library', 'library', 37.87246, -122.25995, ['silent'], { hours: 'Weekdays noon–5pm', description: 'Reading room with armchairs inside Doe. No laptops.' }),
  spot('Bancroft Library Reading Room', 'library', 37.87224, -122.25888, ['silent', 'wifi'], { description: 'Pencils only. Free lockers for bags.' }),
  spot('C.V. Starr East Asian Library', 'library', 37.87354, -122.26034, ['silent', 'wifi']),
  spot('Social Research Library', 'library', 37.87361, -122.26112, ['silent', 'wifi'], { description: 'In Haviland Hall.' }),
  spot('Engineering & Mathematical Sciences Library', 'library', 37.87424, -122.25819, ['outlets', 'wifi', 'talking'], { description: 'In Grimes Engineering Center (formerly Bechtel).' }),
  spot('Chemistry, Astronomy & Physics Library', 'library', 37.8725, -122.25577, ['silent', 'wifi'], { description: 'In Hildebrand Hall.' }),
  spot('Earth Sciences & Map Library', 'library', 37.87403, -122.25966, ['silent', 'wifi'], { description: 'In McCone Hall.' }),
  spot('Hargrove Music Library', 'library', 37.87045, -122.25614, ['silent', 'wifi']),
  spot('Environmental Design Library', 'library', 37.8708, -122.25458, ['silent', 'wifi'], { description: 'In Wurster Hall.' }),
  spot('Ethnic Studies Library', 'library', 37.87157, -122.25743, ['silent', 'wifi'], { description: 'In Stephens Hall.' }),
  spot('Bioscience & Natural Resources Library', 'library', 37.87137, -122.26268, ['silent', 'wifi'], { description: 'In the Valley Life Sciences Building.' }),
  spot('Thomas J. Long Business Library', 'library', 37.87148, -122.25374, ['silent', 'wifi'], { description: 'At Haas School of Business.' }),
  spot('Berkeley Law Library', 'library', 37.86977, -122.25337, ['silent', 'wifi']),
  spot('Graduate Theological Union Library', 'library', 37.87554, -122.26187, ['silent', 'wifi'], { description: 'Flora Lamson Hewlett Library, on Holy Hill.' }),
  spot('Berkeley Public Library, Central', 'library', 37.86796, -122.26866, ['silent', 'wifi'], { hours: 'Mon 12–8pm, Tue 10am–8pm, Wed–Sat 10am–6pm', description: 'City library downtown; open to everyone.' }),

  // Cafés
  spot('Free Speech Movement Café', 'cafe', 37.87242, -122.26101, ['wifi', 'talking'], { description: 'At the entrance to Moffitt.' }),
  spot('Golden Bear Café', 'cafe', 37.86983, -122.2597, ['wifi', 'talking'], { description: 'Outdoor tables on Sproul Plaza.' }),
  spot('Caffe Strada', 'cafe', 37.86911, -122.25486, ['wifi', 'talking'], { description: 'Big patio at College and Bancroft.' }),
  spot('The Coffee Lab', 'cafe', 37.87279, -122.25585, ['wifi'], { description: 'In the Chemistry plaza.' }),
  spot('Qualcomm Cafe', 'cafe', 37.8748, -122.2587, ['wifi'], { description: 'Inside Sutardja Dai Hall.' }),
  spot('Yali’s Cafe', 'cafe', 37.87344, -122.26638, ['wifi'], { hours: 'Weekdays 8am–4pm', description: 'On Oxford Street, across from campus.' }),
  spot('Abe’s Cafe', 'cafe', 37.87548, -122.26037, [], { hours: 'Weekdays 7:30am–4pm', description: 'On Holy Hill.' }),
  spot('Café Zeb', 'cafe', 37.86968, -122.25315, ['wifi'], { description: 'Inside Berkeley Law.' }),
  spot('Goldie’s Coffee', 'cafe', 37.86905, -122.2595, ['wifi', 'talking'], { description: 'In the MLK Jr. Student Union.' }),
  spot('Romeo’s Coffee', 'cafe', 37.86526, -122.25834, ['wifi']),
  spot('1951 Coffee Company', 'cafe', 37.86659, -122.26001, ['wifi'], { description: 'On Channing Way.' }),
  spot('Blue Bottle Coffee', 'cafe', 37.87207, -122.26761, ['wifi'], { hours: 'Closes 6pm' }),
  spot('Berkeley Espresso', 'cafe', 37.87371, -122.26877, ['wifi'], { hours: 'Daily 6am–9pm' }),
  spot('Victory Point Café', 'cafe', 37.87529, -122.26855, ['wifi', 'talking'], { hours: 'Open until 11pm or midnight' }),
  spot('Roast & Toast Cafe', 'cafe', 37.87583, -122.269, ['wifi'], { hours: 'Open until 10pm, midnight Fri–Sat', structured: { mon: range('07:00', '22:00'), tue: range('07:00', '22:00'), wed: range('07:00', '22:00'), thu: range('07:00', '22:00'), fri: range('07:00', '00:00'), sat: range('07:00', '00:00'), sun: range('07:00', '22:00') } }),
  spot('Way Station Brew', 'cafe', 37.86396, -122.26667, ['wifi'], { hours: 'Daily 8am–6pm' }),

  // Boba shops
  spot('Asha Tea House', 'boba', 37.87193, -122.26883, ['talking'], { hours: 'Open until 7pm' }),
  spot('Sharetea', 'boba', 37.86817, -122.25921, ['talking'], { hours: 'Open until 1am' }),
  spot('Sweetheart Cafe', 'boba', 37.86808, -122.25792, ['talking'], { hours: 'Open until 2am or later' }),
  spot('Yi Fang Taiwan Fruit Tea', 'boba', 37.86863, -122.2586, ['talking'], { hours: 'Daily 11am–9pm' }),

  // Lounges in campus buildings
  spot('Wurster Hall, 2nd floor lounge', 'lounge', 37.87058, -122.2549, ['outlets', 'talking', 'wifi']),
  spot('Sutardja Dai Hall (CITRIS)', 'lounge', 37.87487, -122.25834, ['outlets', 'wifi', 'talking'], { description: 'Open seating along the atrium.' }),
  spot('Soda Hall', 'lounge', 37.87562, -122.25871, ['outlets', 'wifi', 'talking'], { description: 'Computer science building; lounges on several floors.' }),
  spot('Hearst Memorial Mining Building', 'lounge', 37.87443, -122.25727, ['silent', 'wifi'], { description: 'Tables in the grand atrium.' }),
  spot('Chou Hall', 'lounge', 37.87235, -122.25432, ['outlets', 'wifi', 'talking'], { description: 'Haas building with study areas.' }),
  spot('Jacobs Hall', 'lounge', 37.87602, -122.25881, ['outlets', 'wifi', 'talking'], { description: 'Design and making building.' }),

  // Student unions (lounges)
  spot('Martin Luther King Jr. Student Union', 'lounge', 37.86911, -122.25969, ['outlets', 'wifi', 'talking'], { description: 'Study lounges and the Bear’s Lair.' }),
  spot('Eshleman Hall', 'lounge', 37.86876, -122.2604, ['outlets', 'wifi', 'talking'], { description: 'Student organization offices and open seating.' }),

  // Outdoor
  spot('Memorial Glade', 'outdoor', 37.87316, -122.25939, ['talking'], { hours: 'Open 24 hours' }),
  spot('Faculty Glade', 'outdoor', 37.87139, -122.25656, ['talking'], { hours: 'Open 24 hours', description: 'Shady lawn by Strawberry Creek.' }),
  spot('Haas Courtyard tables', 'courtyard', 37.87193, -122.25376, ['wifi', 'talking'], { hours: 'Open 24 hours' }),
  spot('Lower Sproul Plaza', 'outdoor', 37.8692, -122.26023, ['talking'], { hours: 'Open 24 hours', description: 'Tables and steps between the student union buildings.' }),
  spot('Cherry Tree Grove', 'outdoor', 37.87192, -122.26444, ['silent'], { hours: 'Open 24 hours', description: 'Japanese American Alumni Cherry Tree Grove, west campus.' }),

  // Office space (paid coworking)
  spot('NextSpace Berkeley', 'office', 37.87033, -122.26888, ['outlets', 'wifi', 'silent'], { description: 'Paid coworking space downtown.' }),

  // ---- Downtown and south Berkeley (added 2026-12-08). Positions from OpenStreetMap; hours and details in featured/info-downtown.js.
  // Libraries
  spot('Claremont Branch, Berkeley Public Library', 'library', 37.85653, -122.25447, ['silent', 'wifi']),
  spot('Tarea Hall Pittman South Branch, Berkeley Public Library', 'library', 37.85636, -122.27099, ['silent', 'wifi']),
  spot('BAMPFA Library and Study Center', 'library', 37.87111, -122.26613, ['silent', 'wifi']),
  spot('Institute of Governmental Studies Library', 'library', 37.87104, -122.25792, ['silent', 'wifi']),
  spot('Institute of Transportation Studies Library', 'library', 37.87382, -122.25893, ['silent', 'wifi']),
  // Office space
  spot('WeWork Berkeley', 'office', 37.87211, -122.26753, ['outlets', 'wifi', 'silent']),
  // Cafés downtown and south of campus
  spot('Sightglass Coffee', 'cafe', 37.87258, -122.26634, ['talking']),
  spot('Cafe Étoile', 'cafe', 37.87225, -122.27327, ['talking']),
  spot('Cafe Rio', 'cafe', 37.87189, -122.26919, ['talking']),
  spot('MY Coffee Roastery', 'cafe', 37.87069, -122.27317, ['talking']),
  spot('Coffee Hut', 'cafe', 37.86986, -122.26816, ['talking']),
  spot('Elaichi', 'cafe', 37.86970, -122.26655, ['talking']),
  spot('Royal Ground Coffee', 'cafe', 37.86569, -122.26721, ['talking']),
  spot('Kopi Bar and Bakery', 'cafe', 37.87070, -122.26622, ['talking']),
  spot('Sasha Coffee', 'cafe', 37.87017, -122.27003, ['talking']),
  spot('Penelope’s Coffee and Tea', 'cafe', 37.86842, -122.26756, ['talking']),
  spot('Signal Coffee', 'cafe', 37.87031, -122.26704, ['talking']),
  spot('Jazzcaffè', 'cafe', 37.87120, -122.26881, ['talking']),
  spot('Cafe Brusco', 'cafe', 37.87172, -122.27058, ['talking']),
  spot('Binge Coffee House', 'cafe', 37.86793, -122.26618, ['talking']),
  spot('Quargo Coffee', 'cafe', 37.86792, -122.25915, ['talking']),
  spot('Bagel Street Cafe', 'cafe', 37.86731, -122.25875, ['talking']),
  spot('SoDoI Coffee Tasting House', 'cafe', 37.86721, -122.25948, ['talking']),
  spot('Mudrakers Cafe', 'cafe', 37.85946, -122.25904, ['talking']),
  spot('Souvenir Coffee', 'cafe', 37.86201, -122.25340, ['talking']),
  spot('Baker & Commons', 'cafe', 37.85835, -122.25333, ['talking']),
  spot('Cafenated Coffee Co.', 'cafe', 37.85685, -122.25322, ['talking']),
  spot('Peet’s Coffee, Elmwood', 'cafe', 37.85113, -122.25266, ['talking']),
  spot('el Tiny Cafe', 'cafe', 37.85004, -122.27059, ['talking']),
  spot('Cafe Buenos Aires', 'cafe', 37.85544, -122.26639, ['talking']),
  spot('Cafe Adeline', 'cafe', 37.85462, -122.26959, ['talking']),
  spot('Mey Cafe and Bakery', 'cafe', 37.85867, -122.26801, ['talking']),
  spot('Ada Cafe', 'cafe', 37.85268, -122.26948, ['talking']),
  spot('Starbucks, Shattuck Ave', 'cafe', 37.86884, -122.26823, ['talking']),
  spot('Lox Stock & Bagel', 'cafe', 37.86931, -122.26946, ['talking']),
  spot('Gadani', 'cafe', 37.87070, -122.26797, ['talking']),
  spot('Sana’a Cafe', 'cafe', 37.86504, -122.25830, ['talking']),
  // Boba and tea shops downtown and south of campus
  spot('ChaHalo', 'boba', 37.87216, -122.26964, ['talking']),
  spot('Heytea', 'boba', 37.87091, -122.26797, ['talking']),
  spot('Teaspoon', 'boba', 37.87242, -122.26748, ['talking']),
  spot('De Matcha', 'boba', 37.86824, -122.25894, ['talking']),
  spot('Purple Kow', 'boba', 37.86685, -122.25825, ['talking']),
  spot('Taiwan Professional Tea', 'boba', 37.86722, -122.25872, ['talking']),
  spot('The Alley', 'boba', 37.86833, -122.25918, ['talking']),
  spot('Chicha San Chen', 'boba', 37.86833, -122.26129, ['talking']),
  spot('RareTea', 'boba', 37.86845, -122.26038, ['talking']),
  spot('Forest Tea Bar', 'boba', 37.86107, -122.26737, ['talking']),
  spot('Cha Thai Tea', 'boba', 37.87491, -122.26890, ['talking']),
].map((s) => ({ ...s, ...(SEED_PLACES[s.name] || {}) })).map((s, i) => ({ ...s, createdAt: daysAgo(((i * 37) % 89) + 1) })); // spread out so "recently added" shows a mix

/** Structured hours for a seed spot: its override, else converted from the OpenStreetMap text, else null. */
export const seedHours = (s) => s.structured || (s.hours ? hoursFromText(s.hours) : null);

/** What a seed spot's editable details look like (students can change these through POST /api/spots/:id/edits). */
export function seedDetails(s) {
  const base = {
    features: s.features,
    description: s.description || '',
    building: s.building || '',
    floorOrRoom: s.floorOrRoom || '',
    hours: seedHours(s),
    hoursText: s.hours || '',
    hoursCheckedAt: s.hours ? HOURS_CHECKED : null,
  };
  // Researched details (server/src/featured) win wherever an official source confirmed them.
  const info = FEATURED_INFO[s.name];
  if (!info) return base;
  if (info.hours) Object.assign(base, { hours: info.hours, hoursText: '', hoursCheckedAt: FEATURED_CHECKED });
  if (info.description) base.description = info.description;
  if (info.address) base.address = info.address;
  if (info.accessNotes) base.accessNotes = info.accessNotes;
  if (info.website) base.website = info.website;
  return base;
}

/**
 * Keeps the starter spots in the database in step with the list above: adds any that are missing and
 * updates the details of ones it added before (marked source "official", or "seed" before the source migration). Spots students add are never touched.
 * Once a student has updated a starter spot's hours or features (communityEditedAt), those details stay theirs.
 * Returns how many spots were added.
 */
/*
 * Featured spots whose real-world place was renamed or replaced (research 2026-12-08). The existing spot is renamed in
 * place, so its saves, reviews and Discussion post carry over instead of a duplicate being added.
 */
export const SEED_RENAMES = {
  'Equator Coffee': 'Goldie’s Coffee', // the Student Union café is now Goldie's
  'Kresge Engineering Library': 'Engineering & Mathematical Sciences Library', // moved to Grimes Engineering Center
};
/** Featured spots that closed: hidden (status removed), never deleted. */
export const SEED_REMOVED = ['Impact Hub Berkeley'];

const OWNED = { source: { $in: ['official', 'seed', null] }, createdBy: null };

/** Renames and removals, run before the normal sync (part of the sync fingerprint through seedOps). */
function lifecycleOps() {
  return [
    ...Object.entries(SEED_RENAMES).map(([from, to]) => ({ updateMany: { filter: { ...OWNED, name: from }, update: { $set: { name: to } } } })),
    ...SEED_REMOVED.map((name) => ({ updateMany: { filter: { ...OWNED, name, status: { $ne: 'removed' } }, update: { $set: { status: 'removed' } } } })),
  ];
}

/**
 * Showcase mode (lib/showcase.js): featured spots (also ones only in the database) outside SHOWCASE_SPOTS get inactive: true,
 * the showcase ones false; with the mode off every featured spot is active again. Community spots are never touched.
 */
function showcaseOps() {
  if (!showcaseOn()) return [{ updateMany: { filter: { ...OWNED, inactive: true }, update: { $set: { inactive: false } }, timestamps: false } }];
  return [
    { updateMany: { filter: { ...OWNED, name: { $nin: SHOWCASE_SPOTS }, inactive: { $ne: true } }, update: { $set: { inactive: true } }, timestamps: false } },
    { updateMany: { filter: { ...OWNED, name: { $in: SHOWCASE_SPOTS }, inactive: { $ne: false } }, update: { $set: { inactive: false } }, timestamps: false } },
  ];
}

export async function syncSeedSpots() {
  await Spot.bulkWrite(lifecycleOps(), { ordered: true });
  // Their 'New spot' posts keep the old name in the title: follow the rename.
  for (const [from, to] of Object.entries(SEED_RENAMES)) {
    await Thread.collection.updateMany({ type: 'new_spot', title: `New spot: ${from}` }, { $set: { title: `New spot: ${to}` } });
  }
  const res = await Spot.bulkWrite(seedOps(), { ordered: true });
  await Spot.bulkWrite(showcaseOps(), { ordered: true });
  return res.upsertedCount;
}

/**
 * syncSeedSpots for serverless cold starts: skipped when the starter-spot list is exactly what was last synced
 * (lib/bootState.js). When it does run, the migrations run again too (new starter spots need their Discussion
 * posts). Returns how many spots were added (0 when skipped).
 */
export async function syncSeedSpotsIfChanged() {
  // createdAt is only set on insert and is relative to now, so it stays out of the hash
  const hash = hashOf(JSON.stringify([...lifecycleOps(), ...seedOps(), ...showcaseOps()], (k, v) => (k === 'createdAt' || k === 'updatedAt' ? undefined : v)));
  if (await bootJobDone('seedSpots', hash)) return 0;
  const added = await syncSeedSpots();
  await clearBootJob('migrations');
  await markBootJob('seedSpots', hash);
  return added;
}

/** The bulkWrite operations that bring the starter spots in line with SEED_SPOTS. */
function seedOps() {
  return SEED_SPOTS.flatMap((s) => {
    const { name, category, lat, lng, createdAt } = s;
    const filter = { name, source: { $in: ['official', 'seed', null] }, createdBy: null };
    const details = seedDetails(s);
    return [
      {
        updateOne: {
          filter,
          update: {
            $set: { name, category, source: 'official', location: { type: 'Point', coordinates: [lng, lat] } },
            $unset: { note: '' },
            $setOnInsert: { ...details, createdAt, updatedAt: createdAt, status: 'active' },
          },
          upsert: true,
          timestamps: false,
        },
      },
      { updateOne: { filter: { ...filter, communityEditedAt: null }, update: { $set: details }, timestamps: false } },
    ];
  });
}
