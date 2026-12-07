import { Spot } from './models/Spot.js';

const daysAgo = (n) => new Date(Date.now() - n * 24 * 60 * 60 * 1000);

// Real places on and near campus; coordinates come from OpenStreetMap.
// Ratings and counts are sample data until students add their own. Hours are only listed where we
// describe a campus building; for cafés they're left out rather than guessed.
export const SEED_SPOTS = [
  { name: 'Moffitt Library, 4th floor', category: 'library', features: ['quiet', 'outlets', 'wifi', 'late'], lat: 37.8728, lng: -122.2607, hours: 'Open until 2am', avgRating: 4.6, ratingCount: 128, createdAt: daysAgo(80) },
  { name: 'Doe Library North Reading Room', category: 'library', features: ['quiet', 'outlets', 'wifi'], lat: 37.87219, lng: -122.2595, hours: 'Closes 10pm', avgRating: 4.8, ratingCount: 96, createdAt: daysAgo(74) },
  { name: 'Gardner Main Stacks, level C', category: 'library', features: ['quiet', 'outlets'], lat: 37.87275, lng: -122.2595, hours: 'Closes 10pm', avgRating: 4.5, ratingCount: 147, createdAt: daysAgo(70) },
  { name: 'C.V. Starr East Asian Library', category: 'library', features: ['quiet', 'outlets', 'wifi'], lat: 37.87353, lng: -122.26034, hours: 'Closes 8pm', avgRating: 4.7, ratingCount: 54, createdAt: daysAgo(61) },
  { name: 'Kresge Engineering Library', category: 'library', features: ['outlets', 'wifi', 'group'], lat: 37.874, lng: -122.25819, hours: 'Closes 11pm', avgRating: 4.3, ratingCount: 211, createdAt: daysAgo(55) },
  { name: 'Free Speech Movement Café', category: 'cafe', features: ['outlets', 'wifi', 'group'], lat: 37.87242, lng: -122.26101, hours: '', avgRating: 3.9, ratingCount: 73, createdAt: daysAgo(40) },
  { name: 'Bancroft Library Reading Room', category: 'library', features: ['quiet'], lat: 37.87228, lng: -122.25888, hours: 'Closes 5pm', note: 'Pencils only. Free lockers for bags.', avgRating: 4.9, ratingCount: 31, createdAt: daysAgo(21) },
  { name: 'Caffe Strada', category: 'cafe', features: ['wifi', 'group'], lat: 37.86911, lng: -122.25486, hours: '', avgRating: 4.1, ratingCount: 88, createdAt: daysAgo(12) },
  { name: 'Memorial Glade', category: 'outdoor', features: ['group'], lat: 37.87316, lng: -122.25939, hours: 'Open 24 hours', avgRating: 4.4, ratingCount: 41, createdAt: daysAgo(6) },
  { name: 'Wurster Hall, 2nd floor lounge', category: 'lounge', features: ['outlets', 'group', 'late'], lat: 37.87058, lng: -122.2549, hours: 'Open until midnight', avgRating: 4.0, ratingCount: 12, createdAt: daysAgo(3) },
  { name: 'Haas Courtyard tables', category: 'outdoor', features: ['wifi', 'group'], lat: 37.87193, lng: -122.25376, hours: 'Open 24 hours', avgRating: 4.2, ratingCount: 19, createdAt: daysAgo(1) },
  { name: 'Golden Bear Café', category: 'cafe', features: ['wifi', 'group'], lat: 37.86983, lng: -122.2597, hours: '', note: 'Outdoor tables on Sproul Plaza.', avgRating: 3.8, ratingCount: 64, createdAt: daysAgo(9) },
  { name: 'The Coffee Lab', category: 'cafe', features: ['wifi', 'outlets'], lat: 37.87279, lng: -122.25585, hours: '', note: 'In the Chemistry plaza.', avgRating: 4.3, ratingCount: 27, createdAt: daysAgo(5) },
  { name: 'Romeo’s Coffee', category: 'cafe', features: ['wifi', 'outlets'], lat: 37.86526, lng: -122.25834, hours: '', avgRating: 4.4, ratingCount: 38, createdAt: daysAgo(4) },
  { name: 'Victory Point Café', category: 'cafe', features: ['wifi', 'group'], lat: 37.87529, lng: -122.26855, hours: '', avgRating: 4.5, ratingCount: 22, createdAt: daysAgo(2) },
];

/**
 * Adds any starter spot that isn't in the database yet and keeps their map positions current.
 * Ratings, notes and anything students change are only set when a spot is first inserted.
 * Returns how many spots were added.
 */
export async function syncSeedSpots() {
  const ops = SEED_SPOTS.map(({ lat, lng, ...s }) => ({
    updateOne: {
      filter: { name: s.name },
      update: {
        $set: { location: { type: 'Point', coordinates: [lng, lat] } },
        $setOnInsert: { ...s, updatedAt: s.createdAt },
      },
      upsert: true,
      timestamps: false,
    },
  }));
  const res = await Spot.bulkWrite(ops, { ordered: false });
  return res.upsertedCount;
}
