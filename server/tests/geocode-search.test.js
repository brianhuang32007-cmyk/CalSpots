// Address search for the spot form (lib/geocode.js searchPlaces, GET /api/spots/geocode). No network: a fake fetch.
import { describe, it, expect } from 'vitest';
import { searchPlaces } from '../src/lib/geocode.js';

const BOX = { south: 37.835, north: 37.905, west: -122.32, east: -122.225 };

describe('address search', () => {
  it('maps Nominatim results, drops repeats, and sends our User-Agent and the Berkeley box', async () => {
    let seen;
    const fake = async (url, opts) => {
      seen = { url: String(url), ua: opts.headers['User-Agent'] };
      return {
        ok: true,
        json: async () => [
          { name: 'Doe Memorial Library', lat: '37.8722', lon: '-122.2595', address: { amenity: 'Doe Memorial Library', road: 'Campanile Way', city: 'Berkeley' } },
          { name: 'Doe Memorial Library', lat: '37.8722', lon: '-122.2595', address: { amenity: 'Doe Memorial Library', road: 'Campanile Way', city: 'Berkeley' } },
          { name: 'Broken', lat: 'x', lon: 'y', address: {} },
        ],
      };
    };
    const results = await searchPlaces('  Doe   Library ', BOX, { fetchImpl: fake });
    expect(results).toEqual([{ name: 'Doe Memorial Library', address: 'Doe Memorial Library, Campanile Way, Berkeley', lat: 37.8722, lng: -122.2595 }]);
    expect(seen.ua).toMatch(/^CalSpots/);
    expect(seen.url).toContain('bounded=1');
    expect(seen.url).toContain('q=Doe+Library');
    // Cached: the same search doesn't call out again.
    expect(await searchPlaces('doe library', BOX, { fetchImpl: async () => { throw new Error('should be cached'); } })).toHaveLength(1);
  });

  it('ignores short queries and survives a failed lookup', async () => {
    expect(await searchPlaces('do', BOX, { fetchImpl: async () => { throw new Error('no call'); } })).toEqual([]);
    expect(await searchPlaces('Moffitt offline', BOX, { fetchImpl: async () => { throw new Error('offline'); } })).toEqual([]);
  });
});
