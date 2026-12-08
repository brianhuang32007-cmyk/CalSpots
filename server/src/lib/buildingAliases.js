/*
 * Building names that mean the same place ("Doe" = "Doe Library" = OpenStreetMap's "Doe Memorial Library"), so the map's
 * "Spots inside" matches a tapped place to the spots' `building` field. Keys are normalized (buildingKeyOf).
 */
export const buildingKeyOf = (name) => String(name || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

const ALIASES = {
  'doe': 'doe library',
  'doe memorial library': 'doe library',
  'main library': 'doe library',
  'moffitt': 'moffitt library',
  'moffitt undergraduate library': 'moffitt library',
  'haas': 'haas school of business',
  'haas school': 'haas school of business',
  'wurster': 'wurster hall',
  'soda': 'soda hall',
  'sutardja dai': 'sutardja dai hall',
  'citris': 'sutardja dai hall',
  'bechtel': 'grimes engineering center', // renamed: Grimes Engineering Center, formerly Bechtel
  'bechtel engineering center': 'grimes engineering center',
  'grimes': 'grimes engineering center',
  'valley life sciences': 'valley life sciences building',
  'vlsb': 'valley life sciences building',
  'mlk student union': 'martin luther king jr student union',
  'mlk jr student union': 'martin luther king jr student union',
  'martin luther king jr student union': 'martin luther king jr student union',
  'mlk': 'martin luther king jr student union',
  'student union': 'martin luther king jr student union',
  'mining building': 'hearst memorial mining building',
  'hearst mining building': 'hearst memorial mining building',
  'law': 'berkeley law',
  'boalt hall': 'berkeley law',
};

/** Canonical key for a building name (alias applied). */
export const canonicalBuilding = (name) => {
  const k = buildingKeyOf(name);
  return ALIASES[k] || k;
};
