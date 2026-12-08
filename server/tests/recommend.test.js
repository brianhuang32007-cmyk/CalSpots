import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { User } from '../src/models/User.js';
import { Spot } from '../src/models/Spot.js';
import { Review } from '../src/models/Activity.js';
import { insertSaves } from '../src/lib/saves.js';
import { Event, Friendship, HiddenSpot } from '../src/models/Discover.js';
import { Group, GroupMember } from '../src/models/Group.js';
import { syncSeedSpots } from '../src/seed.js';
import {
  forYou, explain, runPipeline, params,
  friendsSource, groupsSource, similarSource, popularSource, nearbySource, newSource, backfillSource, strongestSource, candidate, mergeCandidates, candidateKey,
  CANDIDATE_HYDRATORS, derivePreferences, buildGlobalStats, buildSocialGraph,
  duplicatesFilter, hiddenFilter, blockedAuthorFilter, chipsFilter, searchFilter, fatigueFilter, matchesSearch,
  valueModelScorer, adjustmentsScorer, applyDiversity, decayFactor, predictActions, weightedScore,
  topKSelector, paginate, encodeCursor, decodeCursor,
  interleave, buildCollection, nextSession, COLLECTIONS, reasonFor,
} from '../src/recommend/index.js';
import { buildingKey, shrunkRating } from '../src/recommend/util.js';

/** A group with members (first one owns it), like the old StudyGroup.create. */
async function makeGroup({ members = [], ...fields }) {
  const g = await Group.create({ privacy: 'public', ...fields, memberCount: members.length });
  await GroupMember.insertMany(members.map((user, i) => ({ group: g._id, user, role: i === 0 ? 'owner' : 'member' })));
  return g;
}

const DAY = 24 * 60 * 60 * 1000;
const DOE = { lat: 37.8724, lng: -122.2595 }; // standing outside Doe Library

// ---- Plain-object helpers for stage unit tests ---------------------------------------------------

let nextId = 0;
const spotObj = (name, category, features = [], extra = {}) => {
  nextId += 1;
  const { lat = 37.872 + nextId * 0.001, lng = -122.259, ...rest } = extra;
  return { _id: `s${nextId}`, name, category, features, location: { type: 'Point', coordinates: [lng, lat] }, hours: '', note: '', address: '', photos: [], source: 'seed', createdBy: null, createdAt: new Date(Date.now() - 60 * DAY), ...rest };
};
const emptyHistory = () => ({ saved: new Map(), ratings: new Map(), opens: new Map(), impressions: new Map(), interactedRecent: new Set(), hidden: new Set(), hiddenLater: new Set() });

function plainQuery(spots, over = {}) {
  const history = over.history || emptyHistory();
  const viewer = over.viewer || { id: 'viewer', study: { spotTypes: [], lookFor: [], times: [] } };
  const spotsById = new Map(spots.map((s) => [s._id, s]));
  return {
    viewerId: 'viewer', now: new Date(), snapshotAt: new Date(), seed: 'seed', filters: [], q: '', location: null, limit: 18,
    viewer, history, spots, spotsById, blockedIds: new Set(),
    friends: { ids: new Set(), users: new Map(), reviews: [], saves: [] },
    groups: { all: [], mine: [] },
    stats: buildGlobalStats({}),
    prefs: derivePreferences(viewer, history, spotsById),
    ...over,
  };
}
async function hydrate(query, candidates) {
  for (const h of CANDIDATE_HYDRATORS) await h.hydrate(query, candidates);
  return candidates;
}
const allCandidates = (q) => q.spots.map((s) => candidate(s, 'backfill', 0, { kind: 'backfill' }));

// ---- Stage unit tests ----------------------------------------------------------------------------

describe('pipeline runner', () => {
  it('runs stages in order, merges sources by key and records a summary', async () => {
    const order = [];
    const pipeline = {
      name: 'test',
      queryHydrators: [
        { name: 'a', hydrate: async () => { order.push('qa'); return { a: 1 }; } },
        { name: 'b', hydrate: async () => { order.push('qb'); return { b: 2 }; } },
      ],
      dependentQueryHydrators: [{ name: 'c', hydrate: (q) => ({ c: q.a + q.b }) }],
      sources: [
        { name: 'one', fetch: () => [{ id: 'x', from: ['one'] }, { id: 'y', from: ['one'] }] },
        { name: 'two', fetch: () => [{ id: 'x', from: ['two'] }] },
        { name: 'off', enabled: () => false, fetch: () => [{ id: 'z', from: ['off'] }] },
        { name: 'broken', fetch: () => { throw new Error('down'); } },
      ],
      key: (c) => c.id,
      merge: (a, b) => ({ ...a, from: [...a.from, ...b.from] }),
      hydrators: [{ name: 'h', hydrate: (q, cs) => cs.map((c) => ({ ...c, v: c.id === 'x' ? q.c : 0 })) }],
      filters: [{ name: 'f', filter: (q, cs) => ({ kept: cs.filter((c) => c.id !== 'y'), removed: cs.filter((c) => c.id === 'y') }) }],
      scorers: [{ name: 's', score: (q, cs) => cs.map((c) => ({ ...c, score: c.v })) }],
      selector: { name: 'sel', select: (q, cs) => ({ selected: cs, nonSelected: [] }) },
      blender: { name: 'bl', blend: (q, cs) => [...cs, { id: 'extra' }] },
      finalize: (q, items) => items.map((i) => i.id),
    };
    const run = await runPipeline(pipeline, { req: true });
    expect(run.query).toMatchObject({ req: true, a: 1, b: 2, c: 3 });
    expect(run.result).toEqual(['x', 'extra']);
    expect(run.candidates[0]).toMatchObject({ id: 'x', from: ['one', 'two'], score: 3 });
    expect(run.removed).toEqual([{ candidate: expect.objectContaining({ id: 'y' }), filter: 'f' }]);
    const stages = Object.fromEntries(run.summary.stages.map((s) => [s.stage, s]));
    expect(Object.keys(stages)).toEqual(['query_hydrators', 'dependent_query_hydrators', 'sources', 'hydrators', 'filters', 'scorers', 'selector', 'blender', 'finalize']);
    expect(stages.sources).toMatchObject({ fetched: 3, size: 2 });
    expect(stages.sources.components.find((c) => c.name === 'broken')).toMatchObject({ error: 'down', fetched: 0 });
    expect(stages.sources.components.some((c) => c.name === 'off')).toBe(false);
    expect(stages.filters).toMatchObject({ kept: 1, removed: 1 });
    expect(typeof run.summary.totalMs).toBe('number');
  });
});

describe('sources', () => {
  const lib = spotObj('Quiet Library', 'library', ['silent', 'outlets']);
  const lib2 = spotObj('Other Library', 'library', ['silent', 'outlets'], { lat: lib.location.coordinates[1] + 0.0005 });
  const cafe = spotObj('Loud Cafe', 'cafe', ['wifi', 'talking'], { lat: 37.86, lng: -122.25 });
  const tea = spotObj('Boba Place', 'boba', ['talking'], { lat: 37.861, lng: -122.25 });
  const fresh = spotObj('Brand New Nook', 'lounge', ['outlets'], { createdAt: new Date(Date.now() - 2 * DAY), source: 'student' });
  const spots = [lib, lib2, cafe, tea, fresh];

  it('friends: rated 4+ or saved (visible only), strength grows with more friends', () => {
    const raw = {
      users: [
        { _id: 'f1', username: 'alex', firstName: 'Alex', lastName: 'Kim', settings: {} },
        { _id: 'f2', username: 'bo', firstName: 'Bo', lastName: 'Li', settings: { privacy: { showSaved: true } } },
        { _id: 'f3', username: 'cy', firstName: 'Cy', lastName: 'Ng', settings: { privacy: { showReviews: false } } },
      ],
      reviews: [
        { _id: 'r1', spot: tea._id, user: 'f1', rating: 5, text: 'Great', createdAt: new Date() },
        { _id: 'r2', spot: cafe._id, user: 'f1', rating: 2, text: '', createdAt: new Date() },
        { _id: 'r3', spot: lib._id, user: 'f3', rating: 5, text: '', createdAt: new Date() }, // hidden by privacy
      ],
      saves: [{ _id: 'v1', spot: tea._id, user: 'f2', createdAt: new Date() }, { _id: 'v2', spot: lib2._id, user: 'f1', createdAt: new Date() }], // f1 hides saves (default)
    };
    const friends = buildSocialGraph(raw, new Set());
    const out = friendsSource.fetch(plainQuery(spots, { friends }));
    expect(out.map((c) => c.spot.name)).toEqual(['Boba Place']);
    expect(out[0].sources[0]).toMatchObject({ name: 'friends', friendIds: ['f1', 'f2'], lead: { userId: 'f1', rating: 5 } });
    // blocked friends drop out entirely
    expect(buildSocialGraph(raw, new Set(['f1'])).ids.has('f1')).toBe(false);
  });

  it('groups: where the viewer’s groups meet', () => {
    const q = plainQuery(spots, { groups: { all: [], mine: [{ _id: 'g1', name: 'ECON 101A study group', course: 'ECON 101A', spot: lib._id, meets: [] }] } });
    expect(groupsSource.fetch(q)).toEqual([expect.objectContaining({ id: lib._id, sources: [expect.objectContaining({ name: 'groups', groupLabel: 'ECON 101A' })] })]);
  });

  it('similar: anchored on saved spots, and stated study style without history', () => {
    const history = emptyHistory();
    history.saved.set(lib._id, new Date());
    const q = plainQuery(spots, { history });
    const out = similarSource.fetch(q);
    expect(out[0]).toMatchObject({ id: lib2._id, sources: [expect.objectContaining({ kind: 'anchor', anchorName: 'Quiet Library', how: 'saved' })] });
    expect(out.some((c) => c.id === lib._id)).toBe(false); // the anchor itself isn't "similar"

    const viewer = { id: 'v', study: { spotTypes: ['boba'], lookFor: [], times: ['late_night'] } };
    const fresh2 = plainQuery(spots, { viewer });
    expect(similarSource.fetch(fresh2).map((c) => c.spot.name)).toContain('Boba Place');
  });

  it('popular: trending this week and top rated (shrunk)', () => {
    const stats = buildGlobalStats({
      reviews: [{ _id: lib._id, n: 30, sum: 138, recent: 1 }, { _id: cafe._id, n: 1, sum: 5, recent: 1 }],
      events: [{ _id: { spot: tea._id, type: 'open' }, users7: 9, n14: 20 }],
    });
    const out = popularSource.fetch(plainQuery(spots, { stats }));
    const kinds = Object.fromEntries(out.map((c) => [c.spot.name, c.sources[0].kind]));
    expect(kinds).toEqual({ 'Boba Place': 'trending', 'Quiet Library': 'top_rated' }); // one 5-star cafe isn't "top rated"
  });

  it('nearby only with a location; new = recently added; backfill = everything', () => {
    expect(nearbySource.enabled(plainQuery(spots))).toBe(false);
    const near = nearbySource.fetch(plainQuery(spots, { location: { lat: 37.86, lng: -122.25 } }));
    expect(near[0].spot.name).toBe('Loud Cafe');
    expect(near.every((c) => c.sources[0].miles <= params.SOURCES.nearby.radiusMi)).toBe(true);
    expect(newSource.fetch(plainQuery(spots)).map((c) => c.spot.name)).toEqual(['Brand New Nook']);
    expect(backfillSource.fetch(plainQuery(spots))).toHaveLength(spots.length);
  });

  it('merged candidates keep every source; the strongest decides', () => {
    const a = candidate(lib, 'popular', 0.9, { kind: 'trending' });
    const b = candidate(lib, 'friends', 0.2, { friendIds: ['f1'], lead: {} });
    const merged = mergeCandidates(a, b);
    expect(candidateKey(merged)).toBe(lib._id);
    expect(merged.sources.map((s) => s.name)).toEqual(['popular', 'friends']);
    expect(strongestSource(merged).name).toBe('friends');
  });
});

describe('filters', () => {
  const blocker = 'u-blocked';
  const spots = [
    spotObj('Main Library', 'library', ['silent', 'outlets'], { lat: DOE.lat, lng: DOE.lng, description: 'Long tables.' }),
    spotObj('Café Zeb', 'cafe', ['wifi'], { description: 'Inside Berkeley Law.', lat: 37.8697, lng: -122.2531 }),
    spotObj('Sharetea', 'boba', ['talking'], { hours: 'Open until 1am', lat: 37.8682, lng: -122.2592 }),
    spotObj('Faculty Glade', 'outdoor', ['talking'], { hours: 'Open 24 hours', lat: 37.8714, lng: -122.2566 }),
    spotObj('Posted By Blocked', 'lounge', ['outlets'], { createdBy: blocker, lat: 37.876, lng: -122.2587 }),
    spotObj('Far Coworking', 'office', ['silent', 'outlets'], { lat: 37.85, lng: -122.27, address: '2150 Shattuck Ave' }),
  ];
  const run = async (filter, over = {}) => {
    const q = plainQuery(spots, { location: DOE, ...over });
    const cs = await hydrate(q, allCandidates(q));
    return filter.filter(q, cs).kept.map((c) => c.spot.name);
  };

  it('removes duplicates', async () => {
    const q = plainQuery(spots);
    const cs = allCandidates(q);
    expect(duplicatesFilter.filter(q, [...cs, cs[0]]).kept).toHaveLength(cs.length);
  });

  it('removes hidden spots and spots from blocked users', async () => {
    const history = emptyHistory();
    history.hidden.add(spots[0]._id);
    expect(await run(hiddenFilter, { history })).not.toContain('Main Library');
    expect(await run(blockedAuthorFilter, { blockedIds: new Set([blocker]) })).not.toContain('Posted By Blocked');
    expect(await run(blockedAuthorFilter)).toContain('Posted By Blocked');
  });

  it('applies each chip', async () => {
    const chip = (...filters) => run(chipsFilter, { filters });
    expect(await chip('library')).toEqual(['Main Library']);
    expect(await chip('cafe')).toEqual(['Café Zeb', 'Sharetea']); // Cafes include boba shops
    expect(await chip('outdoor')).toEqual(['Faculty Glade']);
    expect(await chip('silent')).toEqual(['Main Library', 'Far Coworking']);
    expect(await chip('quiet')).toEqual(['Main Library', 'Far Coworking']); // old name still works
    expect(await chip('boba')).toEqual(['Sharetea']); // any category key filters exactly
    expect(await chip('outlets')).toEqual(['Main Library', 'Posted By Blocked', 'Far Coworking']);
    expect(await chip('open_now')).toContain('Faculty Glade'); // 24 hours
    expect(await chip('open_now')).not.toContain('Main Library'); // hours not listed
    expect(await chip('open_late')).toEqual(['Sharetea', 'Faculty Glade']);
    expect(await run(chipsFilter, { filters: ['near_me'], location: { lat: 37.8501, lng: -122.2701 } })).toEqual(['Far Coworking']);
    expect(await chip('talking')).toEqual(['Sharetea', 'Faculty Glade']);
    expect(await chip('open_24h')).toEqual(['Faculty Glade']);
    expect(await chip('library', 'cafe')).toEqual(['Main Library', 'Café Zeb', 'Sharetea']); // categories are alternatives
    expect(await chip('silent', 'outlets', 'library')).toEqual(['Main Library']); // the rest must all hold
  });

  it('searches name, category, features, address and note, ignoring accents', async () => {
    const search = (q) => run(searchFilter, { q });
    expect(await search('cafe')).toEqual(['Café Zeb']);
    expect(await search('berkeley law')).toEqual(['Café Zeb']);
    expect(await search('shattuck')).toEqual(['Far Coworking']);
    expect(await search('quiet library')).toEqual(['Main Library']);
    expect(await search('open late')).toEqual(['Sharetea', 'Faculty Glade']); // computed from hours
    expect(await search('boba')).toEqual(['Sharetea']);
    expect(await search('quiet library')).toEqual(['Main Library']); // quiet still finds Silent
    expect(matchesSearch(spots[0], '')).toBe(true);
  });

  it('drops spots ignored many times, but never below the minimum feed size', async () => {
    const many = Array.from({ length: 40 }, (_, i) => spotObj(`Spot ${i}`, 'library'));
    const history = emptyHistory();
    many.slice(0, 15).forEach((s) => history.impressions.set(s._id, 8)); // ignored
    history.impressions.set(many[15]._id, 9);
    history.interactedRecent.add(many[15]._id); // seen a lot but opened: kept
    const q = plainQuery(many, { history });
    const cs = await hydrate(q, allCandidates(q));
    const { kept, removed } = fatigueFilter.filter(q, cs);
    expect(kept).toHaveLength(params.FILTERS.fatigueMinKeep);
    expect(removed).toHaveLength(10);
    expect(kept.map((c) => c.id)).toContain(many[15]._id);
    // A small feed is left alone.
    const small = plainQuery(many.slice(0, 12), { history });
    expect(fatigueFilter.filter(small, await hydrate(small, allCandidates(small))).removed).toHaveLength(0);
  });
});

describe('scoring', () => {
  it('shrinks ratings so one 5-star review does not beat 4.6 from 80', () => {
    const { priorWeight, fallbackMean } = params.RATING;
    expect(shrunkRating(5, 1, fallbackMean, priorWeight)).toBeLessThan(shrunkRating(4.6 * 80, 80, fallbackMean, priorWeight));
    const one = spotObj('One Review', 'library');
    const many = spotObj('Eighty Reviews', 'library');
    const stats = buildGlobalStats({ reviews: [{ _id: one._id, n: 1, sum: 5, recent: 0 }, { _id: many._id, n: 80, sum: 368, recent: 0 }] });
    const q = plainQuery([one, many], { stats });
    q.seed = '';
    return hydrate(q, allCandidates(q)).then((cs) => {
      valueModelScorer.score(q, cs);
      const byName = Object.fromEntries(cs.map((c) => [c.spot.name, c]));
      expect(byName['Eighty Reviews'].score).toBeGreaterThan(byName['One Review'].score);
      expect(byName['One Review'].hyd.avgRating).toBe(5);
      expect(byName['Eighty Reviews'].hyd.avgRating).toBe(4.6);
    });
  });

  it('predicts per-action probabilities and sums them with the action weights', () => {
    const zero = Object.fromEntries(['category', 'features', 'proximity', 'quality', 'popular', 'friends', 'openNow', 'group', 'ignored', 'saved', 'opened', 'rated', 'mismatch', 'timeFit'].map((k) => [k, 0]));
    const base = predictActions(zero);
    const liked = predictActions({ ...zero, category: 1, features: 1, friends: 1 });
    const ignored = predictActions({ ...zero, ignored: 1 });
    expect(liked.open).toBeGreaterThan(base.open);
    expect(liked.save).toBeGreaterThan(base.save);
    expect(ignored.hide).toBeGreaterThan(base.hide);
    expect(weightedScore(ignored)).toBeLessThan(weightedScore(base));
    expect(predictActions({ ...zero, saved: 1 }).save).toBeLessThan(base.save); // already saved
    const manual = Object.entries(params.ACTION_WEIGHTS).reduce((s, [a, w]) => s + w * base[a], 0);
    expect(weightedScore(base)).toBeCloseTo(manual, 10);
  });

  it('discounts popular-only candidates and boosts new spots', async () => {
    const a = spotObj('From Friends', 'library');
    const b = spotObj('From Popular', 'library');
    const c = spotObj('New Spot', 'library', [], { createdAt: new Date(Date.now() - DAY), source: 'student' });
    const q = plainQuery([a, b, c]);
    q.seed = 'x';
    const cs = [candidate(a, 'friends', 0.5, { friendIds: ['f'], lead: {} }), candidate(b, 'popular', 0.5, { kind: 'trending' }), candidate(c, 'new', 1, { ageDays: 1 })];
    await hydrate(q, cs);
    valueModelScorer.score(q, cs);
    adjustmentsScorer.score(q, cs);
    expect(cs[0].breakdown.multipliers.outOfNetwork).toBeUndefined();
    expect(cs[1].breakdown.multipliers.outOfNetwork).toBe(params.MULTIPLIERS.popularOnly);
    expect(cs[2].breakdown.multipliers.newSpot).toBe(params.MULTIPLIERS.newSpot);
    for (const x of cs) expect(Math.abs(x.breakdown.multipliers.jitter - 1)).toBeLessThanOrEqual(params.MULTIPLIERS.jitter);
  });
});

describe('diversity', () => {
  it('decays repeated categories so ten cafés never come in a row', () => {
    const cafes = Array.from({ length: 10 }, (_, i) => ({ id: `c${i}`, score: 10 - i * 0.1, spot: spotObj(`Cafe ${i}`, 'cafe', [], { lat: 37.86 + i * 0.002 }) }));
    const libs = Array.from({ length: 4 }, (_, i) => ({ id: `l${i}`, score: 7 - i * 0.1, spot: spotObj(`Lib ${i}`, 'library', [], { lat: 37.88 + i * 0.002 }) }));
    const out = applyDiversity([...cafes, ...libs]);
    const firstFive = out.slice(0, 5).map((c) => c.spot.category);
    expect(firstFive).toContain('library');
    let run = 0;
    let longest = 0;
    for (const c of out.slice(0, 8)) { run = c.spot.category === 'cafe' ? run + 1 : 0; longest = Math.max(longest, run); }
    expect(longest).toBeLessThan(4);
    expect(decayFactor(0, 0.5, 0.2)).toBe(1);
    expect(decayFactor(1, 0.5, 0.2)).toBeCloseTo(0.6);
  });

  it('treats spots in one building (by name, note or 40 m) as a group', () => {
    const doe = spotObj('Doe Library North Reading Room', 'library');
    const gardner = spotObj('Gardner Main Stacks, level C', 'library', [], { note: 'Underground floors below Doe; very quiet.' });
    const morrison = spotObj('Morrison Library', 'library', [], { note: 'Reading room with armchairs inside Doe.' });
    expect(new Set([buildingKey(doe), buildingKey(gardner), buildingKey(morrison)]).size).toBe(1);
    expect(buildingKey(spotObj('Social Research Library', 'library', [], { note: 'In Haviland Hall.' }))).toBe('haviland');
    expect(buildingKey(spotObj('Some Lab', 'lounge', [], { note: 'In Evans Hall.' }))).toBe('b:evans_hall');
    // Two unrelated names 20 m apart are one building; equal scores, so the second is pushed down.
    const a = { id: 'a', score: 5, spot: spotObj('Room A', 'lounge', [], { lat: 37.9, lng: -122.25 }), hyd: { building: 'spot:a' } };
    const b = { id: 'b', score: 4.9, spot: spotObj('Room B', 'classroom', [], { lat: 37.90018, lng: -122.25 }), hyd: { building: 'spot:b' } };
    const c = { id: 'c', score: 4.5, spot: spotObj('Far Room', 'outdoor', [], { lat: 37.95, lng: -122.25 }), hyd: { building: 'spot:c' } };
    expect(applyDiversity([a, b, c]).map((x) => x.id)).toEqual(['a', 'c', 'b']);
  });
});

describe('selection and paging', () => {
  it('sorts by score and gives every selected spot a source and reason', async () => {
    const s1 = spotObj('Low', 'library');
    const s2 = spotObj('High', 'cafe');
    const q = plainQuery([s1, s2]);
    const cs = await hydrate(q, allCandidates(q));
    cs[0].score = 1;
    cs[1].score = 2;
    const { selected } = topKSelector.select(q, cs);
    expect(selected.map((c) => c.spot.name)).toEqual(['High', 'Low']);
    expect(selected[0]).toMatchObject({ source: 'popular', reason: expect.any(String) });
  });

  it('pages without overlap or gaps', () => {
    const items = Array.from({ length: 23 }, (_, i) => i);
    const seen = [];
    let offset = 0;
    for (;;) {
      const { page, nextOffset } = paginate(items, offset, 7);
      seen.push(...page);
      if (nextOffset == null) break;
      offset = nextOffset;
    }
    expect(seen).toEqual(items);
  });

  it('round-trips the cursor and rejects tampered or mismatched ones', () => {
    const now = new Date('2026-12-08T15:00:00-08:00');
    const c = encodeCursor({ offset: 18, now, snapshotAt: now, seed: 'v|2026-12-08', key: 'k1', location: DOE });
    expect(c).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeCursor(c, 'k1')).toMatchObject({ offset: 18, now, seed: 'v|2026-12-08', location: DOE });
    expect(() => decodeCursor(c, 'other')).toThrow(expect.objectContaining({ code: 'bad_cursor' }));
    expect(() => decodeCursor('not-a-cursor', 'k1')).toThrow(expect.objectContaining({ code: 'bad_cursor' }));
  });

  it('writes short, true reasons', () => {
    const s = spotObj('Doe Library North Reading Room', 'library', ['silent']);
    const friends = { ids: new Set(['f1']), users: new Map([['f1', { user: { firstName: 'Alex', lastName: 'Kim', username: 'alex' }, settings: { privacy: {} } }]]), reviews: [], saves: [] };
    const q = plainQuery([s], { friends });
    const r = (src) => reasonFor(q, { spot: s, hyd: {}, sources: [src] });
    expect(r({ name: 'friends', strength: 0.5, friendIds: ['f1'], lead: { userId: 'f1', kind: 'rated', rating: 5 } }).reason).toBe('Alex rated it 5 stars');
    expect(r({ name: 'friends', strength: 0.8, friendIds: ['f1', 'f2'], lead: { userId: 'f1', kind: 'rated', rating: 5 } }).reason).toBe('Popular with your friends');
    expect(r({ name: 'groups', strength: 1, groupLabel: 'ECON 101A' }).reason).toBe('Your ECON 101A group meets here');
    expect(r({ name: 'similar', strength: 0.8, kind: 'anchor', anchorName: 'Moffitt Library, 4th floor', how: 'saved' }).reason).toBe('Because you saved Moffitt Library');
    expect(r({ name: 'similar', strength: 0.55, kind: 'anchor', anchorName: 'X', how: 'saved', learnedFeature: 'silent' }).reason).toBe('Silent, like the spots you like');
    expect(r({ name: 'new', strength: 1, ageDays: 3 }).reason).toBe('New this week');
    expect(r({ name: 'nearby', strength: 1, miles: 0.1 })).toEqual({ source: 'nearby', reason: 'Close to you', via: 'nearby' });
    expect(r({ name: 'popular', strength: 1, kind: 'trending' }).reason).toBe('Popular on campus this week');
    expect(r({ name: 'popular', strength: 1, kind: 'top_rated' }).reason).toBe('Highly rated by students');
    expect(r({ name: 'backfill', strength: 0, kind: 'backfill' })).toMatchObject({ source: 'popular', reason: 'Another library to try' });
  });
});

describe('blending', () => {
  it('puts the first blended card after 5 spots, then one every 7-9, never two in a row', () => {
    const spots = Array.from({ length: 40 }, (_, i) => ({ type: 'spot', id: `spot:${i}` }));
    const extras = Array.from({ length: 10 }, (_, i) => ({ type: 'collection', id: `collection:${i}` }));
    const out = interleave(spots, extras);
    const positions = out.map((c, i) => (c.type === 'spot' ? null : i)).filter((i) => i != null);
    expect(positions[0]).toBe(5);
    const gaps = positions.slice(1).map((p, i) => p - positions[i] - 1); // spot cards between blended cards
    for (const g of gaps) expect(params.BLEND.gaps).toContain(g);
    expect(out.filter((c) => c.type === 'spot')).toHaveLength(40);
    expect(interleave(spots.slice(0, 4), extras)).toHaveLength(4); // a short feed gets nothing blended
  });

  it('builds collections from matching spots with photos first, or not at all', async () => {
    const photo = { url: 'https://example.org/p.jpg', width: 800, height: 600 };
    const spots = [
      spotObj('Late A', 'boba', [], { hours: 'Open until 1am' }), spotObj('Late B', 'cafe', [], { hours: 'Open until 11pm', photos: [photo] }),
      spotObj('Late C', 'outdoor', [], { hours: 'Open 24 hours', photos: [photo] }), spotObj('Early', 'library'),
    ];
    const q = plainQuery(spots);
    const cs = await hydrate(q, allCandidates(q));
    const card = buildCollection(COLLECTIONS.find((c) => c.key === 'late_night'), cs);
    expect(card.collection).toMatchObject({ key: 'late_night', filters: ['open_late'] });
    expect(card.collection.spots.map((s) => s.name)).toEqual(['Late B', 'Late C', 'Late A']);
    expect(card.collection.spots[0].photo).toMatchObject({ url: photo.url });
    expect(buildCollection(COLLECTIONS.find((c) => c.key === 'finals'), cs)).toBeNull();
  });

  it('finds the next weekly session in Berkeley time', () => {
    const tue3pm = new Date('2026-12-08T15:00:00-08:00');
    expect(nextSession([{ day: 2, time: '19:00' }], tue3pm)).toMatchObject({ label: 'Tue 7pm', startsAt: new Date('2026-12-08T19:00:00-08:00') });
    expect(nextSession([{ day: 2, time: '13:30' }], tue3pm)).toMatchObject({ label: 'Tue 1:30pm', startsAt: new Date('2026-12-15T13:30:00-08:00') });
    expect(nextSession([{ day: 4, time: '18:00' }, { day: 0, time: '15:00' }], tue3pm).label).toBe('Thu 6pm');
    expect(nextSession([{ day: 0, time: '12:00' }], new Date('2027-03-13T12:00:00-08:00')).startsAt).toEqual(new Date('2027-03-14T12:00:00-07:00')); // across DST
  });
});

// ---- End to end, against MongoDB -----------------------------------------------------------------

let mongo;
let u = 0;
async function makeUser(first, extra = {}) {
  u += 1;
  return User.create({
    firstName: first, lastName: 'Tester', username: `${first.toLowerCase()}_${u}`, usernameLower: `${first.toLowerCase()}_${u}`,
    email: `${first.toLowerCase()}${u}@berkeley.edu`, passwordHash: 'x', birthday: new Date('2005-01-01'), acceptedTermsAt: new Date(), ...extra,
  });
}
const byName = {};
const spotId = (name) => byName[name]._id;
const spotCards = (body) => body.cards.filter((c) => c.type === 'spot');

async function walk(opts, limit = 7) {
  const pages = [];
  let cursor = null;
  for (let i = 0; i < 40; i += 1) {
    const body = await forYou({ ...opts, cursor, limit });
    pages.push(body);
    if (!body.nextCursor) break;
    cursor = body.nextCursor;
  }
  return pages;
}

let world;
beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('calspots-recommend-test'));
  await syncSeedSpots();
  for (const s of await Spot.find().lean()) byName[s.name] = s;

  // A small campus: a crowd that makes the big libraries popular, plus three demo-like students.
  const crowd = await Promise.all(['Ana', 'Ben', 'Cal', 'Dee', 'Eli', 'Fay'].map((n) => makeUser(n)));
  const now = Date.now();
  const crowdReviews = [];
  for (const [i, c] of crowd.entries()) {
    crowdReviews.push({ spot: spotId('Moffitt Library, 4th floor'), user: c._id, rating: i % 3 ? 5 : 4 });
    crowdReviews.push({ spot: spotId('Gardner Main Stacks, level C'), user: c._id, rating: 4 + (i % 2) });
  }
  await Review.insertMany(crowdReviews);
  await Event.insertMany(crowd.flatMap((c) => ['Moffitt Library, 4th floor', 'Free Speech Movement Café'].map((name) => ({ user: c._id, spot: spotId(name), type: 'open', at: new Date(now - DAY) }))));

  const blocked = await makeUser('Blocked');
  const blocker = await makeUser('Blocker');
  const fromBlocked = await Spot.create({ name: 'Evans Hall corner tables', category: 'classroom', features: ['silent'], location: { type: 'Point', coordinates: [-122.2578, 37.8737] }, source: 'student', createdBy: blocked._id });
  const fromBlocker = await Spot.create({ name: 'Dwinelle courtyard bench', category: 'outdoor', features: [], location: { type: 'Point', coordinates: [-122.2606, 37.8705] }, source: 'student', createdBy: blocker._id });

  // Libby saves quiet libraries; Cass saves cafés for group work; Sam has friends who rate things.
  const libby = await makeUser('Libby', { study: { spotTypes: ['library'], lookFor: ['silent'], times: ['morning'] }, blocked: [blocked._id] });
  await User.updateOne({ _id: blocker._id }, { $set: { blocked: [libby._id] } });
  await insertSaves(['Doe Library North Reading Room', 'Bancroft Library Reading Room', 'Earth Sciences & Map Library'].map((n) => ({ user: libby._id, targetType: 'spot', target: spotId(n) })));
  await Review.create({ spot: spotId('Chemistry, Astronomy & Physics Library'), user: libby._id, rating: 5 });
  await HiddenSpot.create({ user: libby._id, spot: spotId('Blue Bottle Coffee') });

  const cass = await makeUser('Cass', { study: { spotTypes: ['cafe', 'boba'], lookFor: ['talking'], times: ['afternoon'] } });
  await insertSaves(['Caffe Strada', 'Golden Bear Café', 'Sharetea'].map((n) => ({ user: cass._id, targetType: 'spot', target: spotId(n) })));

  const sam = await makeUser('Sam');
  const alex = await makeUser('Alex');
  const bo = await makeUser('Bo');
  const quinn = await makeUser('Quinn');
  for (const f of [alex, bo, quinn]) await Friendship.create({ requester: sam._id, recipient: f._id, status: 'accepted', respondedAt: new Date() });
  await Review.insertMany([
    { spot: spotId('Cherry Tree Grove'), user: alex._id, rating: 5, text: 'Shady and calm.' },
    { spot: spotId('Asha Tea House'), user: alex._id, rating: 5 },
    { spot: spotId('Asha Tea House'), user: bo._id, rating: 4, text: 'Good for groups.' },
    { spot: spotId('Faculty Glade'), user: quinn._id, rating: 5, text: 'Secret note', anonymous: true },
  ]);
  const group = await makeGroup({ name: 'ECON 101A study group', topic: 'ECON 101A', homeSpot: spotId('Social Research Library'), members: [sam._id, alex._id, bo._id], meets: [{ day: 2, time: '19:00', minutes: 120 }] });

  const fresh = await makeUser('Newbie');
  world = { libby, cass, sam, alex, fresh, group, fromBlocked, fromBlocker, allSpots: await Spot.countDocuments() };
});
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });

describe('forYou end to end', () => {
  it('gives a brand-new student a full first page in the API shape', async () => {
    const body = await forYou({ viewerId: world.fresh._id, limit: 18 });
    expect(body.viewer).toEqual({ isNew: true, hasLocation: false, spotTypes: [] });
    expect(body.appliedFilters).toEqual([]);
    expect(body.cards).toHaveLength(18);
    expect(body.nextCursor).toEqual(expect.any(String));
    const ids = body.cards.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const card of body.cards) {
      expect(['spot', 'collection', 'friend_activity', 'group_session']).toContain(card.type);
      if (card.type !== 'spot') continue;
      expect(card.id).toBe(`spot:${card.spot.id}`);
      expect(['friends', 'groups', 'similar', 'popular', 'nearby', 'new']).toContain(card.source);
      expect(card.reason.length).toBeGreaterThan(3);
      expect(card.reason.length).toBeLessThanOrEqual(56);
      expect(Object.keys(card.spot).sort()).toEqual(['address', 'avgRating', 'building', 'category', 'categoryOther', 'distanceMi', 'features', 'id', 'isNew', 'isOfficial', 'name', 'open', 'photo', 'photos', 'ratingCount', 'saved', 'isSaved', 'saveCount', 'friendsSaved'].sort());
      expect(Object.keys(card.spot.open).sort()).toEqual(['closesSoon', 'label', 'labels', 'open24h', 'openLate', 'status']);
    }
    const moffitt = spotCards(body).find((c) => c.spot.name === 'Moffitt Library, 4th floor');
    expect(moffitt.spot).toMatchObject({ avgRating: 4.7, ratingCount: 6 });
    // The group-session card for a student with no groups doesn't claim the group is theirs.
    const session = body.cards.find((c) => c.type === 'group_session');
    if (session) expect(session.session.isMember).toBe(false);
  });

  it('never shows hidden spots or spots from blocked users (either direction), on any page', async () => {
    const pages = await walk({ viewerId: world.libby._id });
    const names = pages.flatMap((p) => spotCards(p).map((c) => c.spot.name));
    expect(names).not.toContain('Blue Bottle Coffee');
    expect(names).not.toContain(world.fromBlocked.name);
    expect(names).not.toContain(world.fromBlocker.name);
    const collectionSpots = pages.flatMap((p) => p.cards.filter((c) => c.type === 'collection').flatMap((c) => c.collection.spots.map((s) => s.name)));
    expect(collectionSpots).not.toContain('Blue Bottle Coffee');
    // Someone else still sees them.
    const other = (await walk({ viewerId: world.fresh._id }, 30)).flatMap((p) => spotCards(p).map((c) => c.spot.name));
    expect(other).toContain('Blue Bottle Coffee');
    expect(other).toContain(world.fromBlocked.name);
  });

  it('walks every eligible spot exactly once across pages, blended cards unique', async () => {
    const pages = await walk({ viewerId: world.libby._id, location: DOE }, 7);
    const spotsSeen = pages.flatMap((p) => spotCards(p).map((c) => c.spot.id));
    expect(new Set(spotsSeen).size).toBe(spotsSeen.length);
    expect(spotsSeen).toHaveLength(world.allSpots - 3); // all but the hidden spot and the two from blocked users
    const blended = pages.flatMap((p) => p.cards.filter((c) => c.type !== 'spot').map((c) => c.id));
    expect(new Set(blended).size).toBe(blended.length);
    expect(pages.at(-1).nextCursor).toBeNull();
    for (const p of pages.slice(0, -1)) expect(p.cards).toHaveLength(7);
  });

  it('gives different students visibly different top spots and reasons', async () => {
    const top = async (user) => spotCards(await forYou({ viewerId: user._id, limit: 12 })).slice(0, 6);
    const [libby, cass, sam] = await Promise.all([top(world.libby), top(world.cass), top(world.sam)]);
    const cats = (list) => list.map((c) => c.spot.category);

    expect(libby[0].spot.category).toBe('library');
    expect(cats(libby).filter((c) => c === 'library').length).toBeGreaterThanOrEqual(3);
    expect(libby.some((c) => /^Because you (saved|liked) |like the spots you like/.test(c.reason))).toBe(true);

    expect(['cafe', 'boba']).toContain(cass[0].spot.category);
    expect(cats(cass).filter((c) => c === 'cafe' || c === 'boba').length).toBeGreaterThanOrEqual(3);

    const samTop = Object.fromEntries(sam.map((c) => [c.spot.name, c]));
    expect(samTop['Asha Tea House']).toMatchObject({ source: 'friends', reason: 'Popular with your friends' });
    expect(samTop['Cherry Tree Grove']).toMatchObject({ source: 'friends', reason: 'Alex rated it 5 stars' });
    expect(samTop['Social Research Library']).toMatchObject({ source: 'groups', reason: 'Your ECON 101A group meets here' });

    const set = (list) => list.slice(0, 5).map((c) => c.spot.name).join('|');
    expect(new Set([set(libby), set(cass), set(sam)]).size).toBe(3);
  });

  it('blends friend activity and the viewer’s group session, never anonymous reviews', async () => {
    const pages = await walk({ viewerId: world.sam._id }, 18);
    const cards = pages.flatMap((p) => p.cards);
    expect(pages[0].cards[5].type).not.toBe('spot');
    const session = cards.find((c) => c.type === 'group_session');
    expect(session.session).toMatchObject({ groupId: String(world.group._id), course: 'ECON 101A', isMember: true, memberCount: 3, label: expect.stringMatching(/^Tue 7pm$/) });
    expect(new Date(session.session.startsAt).getTime()).toBeGreaterThan(Date.now() - 60000);
    expect(session.session.members.map((m) => m.name).sort()).toEqual(['Alex Tester', 'Bo Tester']);
    const activity = cards.filter((c) => c.type === 'friend_activity');
    expect(activity.length).toBeGreaterThanOrEqual(2);
    expect(activity.every((a) => a.activity.spot.name !== 'Faculty Glade')).toBe(true);
    expect(new Set(activity.map((a) => a.activity.user.username)).size).toBe(activity.length);
    expect(activity.find((a) => a.activity.user.name === 'Bo Tester').activity).toMatchObject({ kind: 'reviewed', rating: 4, text: 'Good for groups.', spot: { name: 'Asha Tea House' } });
  });

  it('applies each filter chip and the search, without blending unrelated cards', async () => {
    const all = async (filters, extra = {}) => (await walk({ viewerId: world.cass._id, filters, location: DOE, ...extra }, 30)).flatMap((p) => p.cards);
    const spotsOf = (cards) => cards.filter((c) => c.type === 'spot').map((c) => c.spot);

    const libs = await all(['library']);
    expect(spotsOf(libs).length).toBeGreaterThan(10);
    expect(spotsOf(libs).every((s) => s.category === 'library')).toBe(true);
    expect(libs.every((c) => c.type === 'spot')).toBe(true);

    const cafes = spotsOf(await all(['cafe']));
    expect(cafes.every((s) => ['cafe', 'boba'].includes(s.category))).toBe(true);
    expect(cafes.map((s) => s.name)).toContain('Sharetea');

    expect(spotsOf(await all(['outdoor'])).every((s) => ['outdoor', 'courtyard'].includes(s.category))).toBe(true);
    expect(spotsOf(await all(['silent'])).every((s) => s.features.includes('silent'))).toBe(true);
    expect(spotsOf(await all(['outlets'])).every((s) => s.features.includes('outlets'))).toBe(true);

    const openNow = spotsOf(await all(['open_now']));
    expect(openNow.every((s) => s.open.status === 'open')).toBe(true);
    expect(openNow.map((s) => s.name)).toContain('Faculty Glade'); // open 24 hours

    const late = await all(['open_late']);
    expect(spotsOf(late).map((s) => s.name)).not.toContain('Moffitt Library, 4th floor'); // no hours, so never open late
    expect(spotsOf(late).map((s) => s.name)).toEqual(expect.arrayContaining(['Sharetea', 'Faculty Glade']));
    expect(late.filter((c) => c.type !== 'spot').every((c) => c.type === 'collection' && c.collection.key === 'late_night')).toBe(true);

    const near = spotsOf(await all(['near_me']));
    expect(near.length).toBeGreaterThan(0);
    expect(near.every((s) => s.distanceMi <= 0.5)).toBe(true);
    await expect(forYou({ viewerId: world.cass._id, filters: ['near_me'] })).rejects.toMatchObject({ code: 'location_needed' });

    const search = await all([], { q: 'haviland' });
    expect(search.map((c) => c.spot?.name)).toEqual(['Social Research Library']);
    expect(spotsOf(await all([], { q: 'cafe zeb' })).map((s) => s.name)).toEqual(['Café Zeb']);
    const none = await forYou({ viewerId: world.cass._id, q: 'no such place anywhere' });
    expect(none).toMatchObject({ cards: [], nextCursor: null });

    const body = await forYou({ viewerId: world.cass._id, filters: ['library', 'nonsense', 'library'] });
    expect(body.appliedFilters).toEqual(['library']);
  });

  it('keeps later pages stable when a spot is hidden mid-scroll, and rejects a cursor for other filters', async () => {
    const first = await forYou({ viewerId: world.cass._id, limit: 10 });
    const firstIds = spotCards(first).map((c) => c.spot.id);
    const reference = (await walk({ viewerId: world.cass._id }, 10)).flatMap((p) => spotCards(p).map((c) => c.spot.id));
    // Hide a spot that would be on page 2 after page 1 was served.
    const hideId = reference[firstIds.length + 1];
    await HiddenSpot.create({ user: world.cass._id, spot: hideId });
    const rest = [];
    let cursor = first.nextCursor;
    while (cursor) {
      const page = await forYou({ viewerId: world.cass._id, cursor, limit: 10 });
      rest.push(...spotCards(page).map((c) => c.spot.id));
      cursor = page.nextCursor;
    }
    expect([...firstIds, ...rest]).toEqual(reference.filter((id) => id !== hideId));
    await HiddenSpot.deleteMany({ user: world.cass._id });
    await expect(forYou({ viewerId: world.cass._id, cursor: first.nextCursor, filters: ['quiet'] })).rejects.toMatchObject({ code: 'bad_cursor' });
  });

  it('explains scores and stays fast', async () => {
    await forYou({ viewerId: world.libby._id, location: DOE }); // warm up
    const t = performance.now();
    const res = await explain({ viewerId: world.libby._id, location: DOE });
    const elapsed = performance.now() - t;
    expect(res.debug.summary.stages.map((s) => s.stage)).toEqual(['query_hydrators', 'dependent_query_hydrators', 'sources', 'hydrators', 'filters', 'scorers', 'selector', 'blender', 'finalize']);
    const first = res.debug.ranked[0];
    expect(first).toMatchObject({ rank: 1, signals: expect.any(Object), p: expect.objectContaining({ open: expect.any(Number), save: expect.any(Number), rate: expect.any(Number), visit: expect.any(Number) }) });
    expect(res.debug.removed.map((r) => r.filter)).toEqual(expect.arrayContaining(['hidden', 'blocked_author']));
    expect(elapsed).toBeLessThan(1000); // target is < 150 ms on a small DB; generous here for CI noise
    expect((await forYou({ viewerId: world.libby._id })).debug).toBeUndefined();
  });
});

describe('group session card privacy', () => {
  it('never shows a private group to someone outside it', async () => {
    const { buildGroupSession } = await import('../src/recommend/blender.js');
    const spot = { _id: new mongoose.Types.ObjectId(), name: 'Soda Hall', location: { coordinates: [-122.2587, 37.8756] } };
    const viewer = { id: String(new mongoose.Types.ObjectId()) };
    const meets = [{ day: 2, time: '19:00', minutes: 120 }];
    const group = (visibility) => ({ _id: new mongoose.Types.ObjectId(), name: `${visibility} group`, spot: spot._id, members: [], meets, visibility });
    const base = { viewer, now: new Date('2026-12-07T12:00:00-08:00'), blockedIds: new Set(), spotsById: new Map([[String(spot._id), spot]]), history: { hidden: new Set(), hiddenLater: new Set() }, location: null };
    const priv = group('private');
    expect(await buildGroupSession({ ...base, groups: { all: [priv], mine: [] } })).toBeNull();
    const card = await buildGroupSession({ ...base, groups: { all: [priv], mine: [priv] } });
    expect(card.session).toMatchObject({ name: 'private group', isMember: true });
    const pub = group('public');
    expect((await buildGroupSession({ ...base, groups: { all: [priv, pub], mine: [] } })).session).toMatchObject({ name: 'public group', isMember: false });
  });
});
