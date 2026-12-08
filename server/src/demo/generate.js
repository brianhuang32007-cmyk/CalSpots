import crypto from 'node:crypto';
import { SOURCE_OFFICIAL } from '../../../shared/spotSource.js';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { User } from '../models/User.js';
import { Spot } from '../models/Spot.js';
import { Review } from '../models/Activity.js';
import { insertSaves } from '../lib/saves.js';
import { Event, Friendship, HiddenSpot, pairKey } from '../models/Discover.js';
import { DEMO_PEOPLE, REVIEW_LINES } from './people.js';
import { buildDemoGroups, insertDemoGroups, clearDemoGroups } from './groups.js';
import { seedPosts, clearPosts } from './posts.js';
import { seedDiscuss, clearDiscuss } from './discuss.js';
import { seedDemoSaves, clearDemoSaves } from './saves.js';
import { seedCommunitySpots, addCommunitySpotsToDemoCollections, clearCommunitySpots } from './communitySpots.js';
import { LEGACY_STUDY_GROUPS } from '../lib/migrations.js';
import { DEMO_PHOTOS } from './photos.js';

/*
 * Demo world for Discover: about 20 fictional students with uneven, realistic activity at the real
 * seed spots (saves, spread-out ratings, short reviews, hidden spots, friendships, groups with chat) and
 * a few weeks of view / open / save events, heavier at popular spots like Moffitt and Main Stacks.
 * Every record is marked isDemo: true. Deterministic: the same seed gives the same world.
 */

/** Small seeded random generator (mulberry32), so demo data is the same on every run. */
export function rng(seed = 42) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const r = {
    next,
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    pick: (list) => list[Math.floor(next() * list.length)],
    chance: (p) => next() < p,
    /** Weighted pick without replacement of n items. */
    sample(items, weights, n) {
      const pool = items.map((it, i) => ({ it, w: Math.max(0, weights[i]) }));
      const out = [];
      while (out.length < n && pool.some((p) => p.w > 0)) {
        const total = pool.reduce((s, p) => s + p.w, 0);
        let x = next() * total;
        const idx = pool.findIndex((p) => (x -= p.w) <= 0);
        out.push(pool[idx].it);
        pool.splice(idx, 1);
      }
      return out;
    },
  };
  return r;
}

/** How much students in general use each spot (relative). Unlisted spots get 1. */
const POPULARITY = {
  'Moffitt Library, 4th floor': 10,
  'Gardner Main Stacks, level C': 9,
  'Doe Library North Reading Room': 8,
  'Free Speech Movement Café': 8,
  'Caffe Strada': 7,
  'Engineering & Mathematical Sciences Library': 5,
  'Martin Luther King Jr. Student Union': 5,
  'Memorial Glade': 5,
  'Soda Hall': 4,
  'Sutardja Dai Hall (CITRIS)': 4,
  'Golden Bear Café': 4,
  'Sharetea': 3,
  'Chou Hall': 3,
  'Goldie’s Coffee': 3,
  'Sweetheart Cafe': 3,
  'Bancroft Library Reading Room': 3,
  'C.V. Starr East Asian Library': 3,
  'Victory Point Café': 3,
  'Faculty Glade': 3,
  'Morrison Library': 2,
  'Hearst Memorial Mining Building': 2,
};
const pop = (name) => POPULARITY[name] ?? 1;

/** A spot's "true" quality (3.3–4.8), fixed per spot, so ratings cluster believably around it. */
function qualityOf(name) {
  const h = crypto.createHash('sha1').update(name).digest();
  const base = 3.3 + (h[0] / 255) * 1.5;
  return Math.min(4.8, base + Math.min(0.4, pop(name) * 0.04));
}

function styleMatch(person, spot) {
  let m = 0.4;
  if (person.style.spotTypes.includes(spot.category)) m += 1.6;
  m += spot.features.filter((f) => person.style.lookFor.includes(f)).length * 0.5;
  if (person.likes.includes(spot.name)) m += 4;
  return m;
}

const DAY = 24 * 60 * 60 * 1000;
/** A time in the last `days` days, leaning recent, at a plausible study hour for the person. */
function when(r, now, days, person) {
  const ago = Math.floor(Math.pow(r.next(), 1.6) * days);
  const d = new Date(now.getTime() - ago * DAY);
  const hours = { morning: [8, 11], afternoon: [12, 17], evening: [18, 21], late_night: [22, 25] }[r.pick(person.style.times)] || [10, 20];
  const h = r.int(hours[0], hours[1]) % 24;
  d.setUTCHours(h + 8, r.int(0, 59), r.int(0, 59), 0); // Pacific → UTC (close enough for demo data)
  return d.getTime() > now.getTime() ? new Date(now.getTime() - r.int(5, 300) * 60000) : d;
}

const usernameOf = (p) => `${p.first}.${p.last}`.toLowerCase().normalize('NFD').replace(/[^a-z.]/g, '').slice(0, 20);

/**
 * Builds every demo document in memory (no database writes), given the seed spots.
 * Returns { users, saves, reviews, hidden, friendships, events, groups, groupMembers, messages, studySessions, polls }
 * with ids assigned.
 */
export function buildDemo(spots, { now = new Date(), seed = 2026, makeId = () => new mongoose.Types.ObjectId() } = {}) {
  const r = rng(seed);
  const byName = new Map(spots.map((s) => [s.name, s]));
  const people = DEMO_PEOPLE.map((p, i) => ({ ...p, index: i, likes: p.likes.filter((n) => byName.has(n)) }));

  const users = people.map((p, i) => ({
    _id: makeId(),
    isDemo: true,
    firstName: p.first,
    lastName: p.last,
    username: usernameOf(p),
    usernameLower: usernameOf(p),
    email: `${usernameOf(p)}@demo.calspots.invalid`, // not a real inbox; demo accounts never get email
    birthday: new Date(Date.UTC(2004 + (i % 4), i % 12, 1 + (i % 27))),
    gradYear: p.year,
    major: p.major,
    residence: p.residence,
    bio: '',
    avatar: { color: p.color },
    study: { ...p.style, favoriteSpot: byName.get(p.likes[0])?._id || null },
    acceptedTermsAt: new Date(now.getTime() - r.int(20, 120) * DAY),
    createdAt: new Date(now.getTime() - r.int(25, 120) * DAY),
  }));

  const saves = [];
  const reviews = [];
  const hidden = [];
  const events = [];
  const ev = (user, spot, type, at, extra = {}) => events.push({ user, spot, type, at, isDemo: true, surface: extra.surface || 'discover', ms: extra.ms ?? null });

  people.forEach((p, i) => {
    const u = users[i];
    const activity = 0.5 + r.next() * 1.5; // some students use the app a lot more than others
    const weights = spots.map((s) => pop(s.name) * styleMatch(p, s));

    // Saves: the places they like, plus a few others that fit their style.
    const saveN = Math.round(3 + activity * 3);
    const saved = [...new Set([...p.likes.map((n) => byName.get(n)), ...r.sample(spots, weights, saveN)])].slice(0, saveN + 1);
    saved.forEach((s) => {
      const at = when(r, now, 40, p);
      saves.push({ user: u._id, spot: s._id, isDemo: true, createdAt: at, updatedAt: at });
      ev(u._id, s._id, 'open', new Date(at.getTime() - 60000));
      ev(u._id, s._id, 'save', at);
    });

    // Ratings: spread around each spot's quality, with personal taste; ~45% come with a short review.
    const rateN = Math.round(2 + activity * 4);
    r.sample(spots, weights, rateN).forEach((s) => {
      const taste = styleMatch(p, s) > 2 ? 0.4 : -0.5;
      const raw = qualityOf(s.name) + taste + (r.next() - 0.5) * 1.6;
      const rating = Math.max(1, Math.min(5, Math.round(raw)));
      const mood = rating >= 4 ? 'high' : rating === 3 ? 'mid' : 'low';
      const lines = REVIEW_LINES[s.category]?.[mood] || REVIEW_LINES.library[mood];
      const at = when(r, now, 45, p);
      reviews.push({ spot: s._id, user: u._id, rating, text: r.chance(0.45) ? r.pick(lines) : '', anonymous: false, isDemo: true, createdAt: at, updatedAt: at });
      ev(u._id, s._id, 'rate', at, { surface: 'details' });
    });

    // Not interested: a spot or two that doesn't fit how they study.
    const misfits = spots.filter((s) => styleMatch(p, s) < 0.6);
    r.sample(misfits, misfits.map((s) => pop(s.name)), r.int(0, 2)).forEach((s) => {
      const at = when(r, now, 30, p);
      hidden.push({ user: u._id, spot: s._id, isDemo: true, createdAt: at, updatedAt: at });
      ev(u._id, s._id, 'hide', at);
    });

    // Browsing over the past four weeks: impressions, opens and time on details pages.
    const sessions = Math.round(6 + activity * 10);
    for (let k = 0; k < sessions; k += 1) {
      const at = when(r, now, 28, p);
      const shown = r.sample(spots, spots.map((s) => pop(s.name) + styleMatch(p, s)), r.int(6, 14));
      shown.forEach((s, j) => {
        const t = new Date(at.getTime() + j * 4000);
        ev(u._id, s._id, 'impression', t);
        if (r.chance(0.12 + styleMatch(p, s) * 0.04 + pop(s.name) * 0.01)) {
          ev(u._id, s._id, 'open', new Date(t.getTime() + 2000));
          ev(u._id, s._id, 'dwell', new Date(t.getTime() + 30000), { surface: 'details', ms: r.int(4, 90) * 1000 });
        }
      });
    }
  });

  // Friendships: everyone in a circle, plus a few links across circles. One accepted record per pair.
  const pairs = new Set();
  const link = (a, b) => { if (a !== b) pairs.add(a < b ? `${a}-${b}` : `${b}-${a}`); };
  people.forEach((a) => people.forEach((b) => { if (a.circle === b.circle && r.chance(0.8)) link(a.index, b.index); }));
  for (let k = 0; k < 12; k += 1) link(r.int(0, people.length - 1), r.int(0, people.length - 1));
  const friendships = [];
  for (const key of pairs) {
    const [a, b] = key.split('-').map(Number);
    const at = new Date(now.getTime() - r.int(10, 90) * DAY);
    const [requester, recipient] = r.chance(0.5) ? [users[a], users[b]] : [users[b], users[a]];
    const answered = new Date(at.getTime() + r.int(1, 48) * 3600 * 1000);
    friendships.push({ requester: requester._id, recipient: recipient._id, pair: pairKey(requester._id, recipient._id), status: 'accepted', respondedAt: answered, isDemo: true, createdAt: at, updatedAt: answered });
  }

  // Groups with two weeks of chat, sessions, a poll and a couple of DMs (demo/groups.js).
  const chat = buildDemoGroups({ users, spotsByName: byName, now, r, makeId });

  return { users, saves, reviews, hidden, friendships, events, ...chat };
}

/** Removes every demo record (and demo photos on spots). Real students' data is never touched. */
export async function clearDemo() {
  const demoIds = (await User.find({ isDemo: true }, { _id: 1 }).lean()).map((u) => u._id);
  const communitySpots = await clearCommunitySpots(demoIds); // demo community spots and all that hangs on them (official spots stay)
  const discuss = await clearDiscuss(); // Tables, follows, views; needs the demo users to still exist
  const posts = await clearPosts(); // needs the demo users to still exist (looks up their ids)
  const demoUsers = await User.find({ isDemo: true }, { _id: 1 }).lean();
  const ids = demoUsers.map((u) => u._id);
  const results = await Promise.all([
    Event.deleteMany({ $or: [{ isDemo: true }, { user: { $in: ids } }] }),
    Review.deleteMany({ $or: [{ isDemo: true }, { user: { $in: ids } }] }),
    clearDemoSaves(ids), // saves (spot, post, comment) and collections
    HiddenSpot.deleteMany({ $or: [{ isDemo: true }, { user: { $in: ids } }] }),
    Friendship.deleteMany({ $or: [{ isDemo: true }, { requester: { $in: ids } }, { recipient: { $in: ids } }] }),
    clearDemoGroups(ids),
    Spot.updateMany({ 'photos.isDemo': true }, { $pull: { photos: { isDemo: true } } }),
  ]);
  // Real students who blocked or friended demo users: drop those references too.
  await User.updateMany({ blocked: { $in: ids } }, { $pull: { blocked: { $in: ids } } });
  // Demo study groups from before groups had chat (old collection): remove them too.
  await mongoose.connection.db?.collection(LEGACY_STUDY_GROUPS).deleteMany({ isDemo: true }).catch(() => {});
  const users = await User.deleteMany({ isDemo: true });
  return {
    posts,
    discuss,
    communitySpots,
    users: users.deletedCount,
    events: results[0].deletedCount,
    reviews: results[1].deletedCount,
    saves: results[2].saves,
    collections: results[2].collections,
    hidden: results[3].deletedCount,
    friendships: results[4].deletedCount,
    groups: results[5].groups,
    messages: results[5].messages,
    spotsWithPhotosRemoved: results[6].modifiedCount,
  };
}

/** Puts the demo photos (src/demo/photos.js) on the seed spots, replacing earlier demo photos only. */
export async function applyDemoPhotos() {
  const spots = await Spot.find({ name: { $in: Object.keys(DEMO_PHOTOS) } });
  let n = 0;
  for (const s of spots) {
    const keep = (s.photos || []).filter((p) => !p.isDemo);
    s.photos = [...keep, ...DEMO_PHOTOS[s.name].map((p) => ({ ...p, isDemo: true }))];
    await s.save();
    n += 1;
  }
  return n;
}

/** Replaces any earlier demo data with a fresh demo world. */
export async function seedDemo({ now = new Date(), seed = 2026 } = {}) {
  await clearDemo();
  const photos = await applyDemoPhotos();
  const spots = await Spot.find({ source: SOURCE_OFFICIAL }).lean();
  if (!spots.length) throw new Error('No seed spots in the database. Start the server once so it adds them.');
  const world = buildDemo(spots.map((s) => ({ ...s, lat: s.location.coordinates[1], lng: s.location.coordinates[0] })), { now, seed });
  // Demo students can't sign in: their password is random and thrown away.
  const passwordHash = await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 10);
  await User.insertMany(world.users.map((u) => ({ ...u, passwordHash })), { ordered: false });
  await Promise.all([
    insertSaves(world.saves.map((s) => ({ user: s.user, targetType: 'spot', target: s.spot, isDemo: true, createdAt: s.createdAt, updatedAt: s.updatedAt }))),
    Review.insertMany(world.reviews, { ordered: false }),
    HiddenSpot.insertMany(world.hidden, { ordered: false }),
    Friendship.insertMany(world.friendships, { ordered: false }),
  ]);
  await insertDemoGroups(world);
  const posts = await seedPosts(world);
  const communitySpots = await seedCommunitySpots({ now, seed }); // before discuss/saves so they see these spots and posts
  const discuss = await seedDiscuss(world, { now });
  const saved = await seedDemoSaves({ now, seed });
  saved.communityInCollections = await addCommunitySpotsToDemoCollections({ seed });
  for (let i = 0; i < world.events.length; i += 1000) await Event.insertMany(world.events.slice(i, i + 1000), { ordered: false });
  return {
    posts,
    discuss,
    communitySpots,
    saved,
    users: world.users.length, saves: world.saves.length, reviews: world.reviews.length, hidden: world.hidden.length,
    friendships: world.friendships.length, groups: world.groups.length, messages: world.messages.length, events: world.events.length, spotsWithPhotos: photos,
  };
}
