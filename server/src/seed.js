import { Spot } from './models/Spot.js';

const daysAgo = (n) => new Date(Date.now() - n * 24 * 60 * 60 * 1000);

// Real places on and near campus. Ratings, counts and hours are sample data until students add their own.
export const SEED_SPOTS = [
  { name: 'Moffitt Library, 4th floor', category: 'library', features: ['quiet', 'outlets', 'wifi', 'late'], lat: 37.87265, lng: -122.2609, hours: 'Open until 2am', avgRating: 4.6, ratingCount: 128, createdAt: daysAgo(80) },
  { name: 'Doe Library North Reading Room', category: 'library', features: ['quiet', 'outlets', 'wifi'], lat: 37.87228, lng: -122.25925, hours: 'Closes 10pm', avgRating: 4.8, ratingCount: 96, createdAt: daysAgo(74) },
  { name: 'Gardner Main Stacks, level C', category: 'library', features: ['quiet', 'outlets'], lat: 37.87205, lng: -122.25975, hours: 'Closes 10pm', avgRating: 4.5, ratingCount: 147, createdAt: daysAgo(70) },
  { name: 'C.V. Starr East Asian Library', category: 'library', features: ['quiet', 'outlets', 'wifi'], lat: 37.87366, lng: -122.26015, hours: 'Closes 8pm', avgRating: 4.7, ratingCount: 54, createdAt: daysAgo(61) },
  { name: 'Kresge Engineering Library', category: 'library', features: ['outlets', 'wifi', 'group'], lat: 37.87459, lng: -122.25818, hours: 'Closes 11pm', avgRating: 4.3, ratingCount: 211, createdAt: daysAgo(55) },
  { name: 'Free Speech Movement Café', category: 'cafe', features: ['outlets', 'wifi', 'group'], lat: 37.87232, lng: -122.26045, hours: 'Closes 8pm', avgRating: 3.9, ratingCount: 73, createdAt: daysAgo(40) },
  { name: 'Bancroft Library Reading Room', category: 'library', features: ['quiet'], lat: 37.87237, lng: -122.25872, hours: 'Closes 5pm', note: 'Pencils only. Free lockers for bags.', avgRating: 4.9, ratingCount: 31, createdAt: daysAgo(21) },
  { name: 'Caffe Strada', category: 'cafe', features: ['wifi', 'group'], lat: 37.86902, lng: -122.25462, hours: 'Closes 10pm', avgRating: 4.1, ratingCount: 88, createdAt: daysAgo(12) },
  { name: 'Memorial Glade', category: 'outdoor', features: ['group'], lat: 37.87314, lng: -122.25955, hours: 'Open 24 hours', avgRating: 4.4, ratingCount: 41, createdAt: daysAgo(6) },
  { name: 'Wurster Hall, 2nd floor lounge', category: 'lounge', features: ['outlets', 'group', 'late'], lat: 37.87063, lng: -122.25474, hours: 'Open until midnight', avgRating: 4.0, ratingCount: 12, createdAt: daysAgo(3) },
  { name: 'Haas Courtyard tables', category: 'outdoor', features: ['wifi', 'group'], lat: 37.87164, lng: -122.25333, hours: 'Open 24 hours', avgRating: 4.2, ratingCount: 19, createdAt: daysAgo(1) },
];

export async function seedSpotsIfEmpty() {
  if (await Spot.estimatedDocumentCount()) return 0;
  await Spot.insertMany(
    SEED_SPOTS.map(({ lat, lng, ...s }) => ({ ...s, location: { type: 'Point', coordinates: [lng, lat] } })),
    { timestamps: false }
  );
  return SEED_SPOTS.length;
}
