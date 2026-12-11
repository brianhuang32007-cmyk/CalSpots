/*
 * Showcase mode (temporary, for the simpler version of the app): only these 10 featured spots are visible.
 * The rest are flagged `inactive` by the seed sync (never deleted). Set SHOWCASE_ON = false to show every
 * featured spot again; the next server start re-runs the seed sync and clears the flags.
 * Tests run with env SHOWCASE=off by default; env SHOWCASE=on / off overrides the constant (see showcaseOn()).
 */
export const SHOWCASE_ON = false;

export const SHOWCASE_SPOTS = [
  'Moffitt Library, 4th floor',
  'Doe Library North Reading Room',
  'Gardner Main Stacks, level C',
  'Morrison Library',
  'C.V. Starr East Asian Library',
  'Free Speech Movement Café',
  'Golden Bear Café',
  'Caffe Strada',
  'Victory Point Café',
  'Berkeley Espresso',
];

/** The effective switch: env SHOWCASE=on|off wins (tests), else SHOWCASE_ON. */
export const showcaseOn = () => (process.env.SHOWCASE === 'off' ? false : process.env.SHOWCASE === 'on' ? true : SHOWCASE_ON);
