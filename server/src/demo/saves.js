import { User } from '../models/User.js';
import { Save } from '../models/Save.js';
import { Collection } from '../models/Collection.js';
import { Spot } from '../models/Spot.js';
import { Thread, Comment } from '../models/Post.js';
import { Table } from '../models/Table.js';
import { insertSaves, insertCollections, deleteSavesWhere } from '../lib/saves.js';

/*
 * Demo Saved data (docs/saved-plan.md 5, stage 1): runs after the demo students, their spot saves
 * (generate.js) and post saves (posts.js, discuss.js) exist. Adds:
 *   - notes on about a quarter of the demo spot saves (short, the way a student writes them)
 *   - saved comments: 0–3 per demo student, from active comments on posts in public Tables
 *   - 1–3 collections per demo student from their saved spots, about 40% public
 * Everything is isDemo and written through lib/saves.js (both sides of collection membership, Spot.saveCount).
 */

const DAY = 24 * 60 * 60 * 1000;

function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    pick: (list) => list[Math.floor(next() * list.length)],
    shuffle: (list) => {
      const out = [...list];
      for (let i = out.length - 1; i > 0; i -= 1) {
        const j = Math.floor(next() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    },
  };
}

const NOTES = {
  library: [
    'Fourth floor by the windows is the quietest',
    'Outlets along the back wall, get there before 10',
    'Cold in the afternoon, bring a hoodie',
    'Good for reading, not for calls',
    'Big tables upstairs if you need room to spread out',
    'Wi-Fi drops near the stacks',
  ],
  cafe: [
    'Oat latte is worth it. Loud after 3',
    'Only a few outlets, by the counter',
    'Fine for an hour, gets packed at lunch',
    'Back patio is calmer',
  ],
  boba: ['Two tables with outlets. Brown sugar milk tea', 'Good for a quick break between classes'],
  outdoor: ['Shade until about 2pm', 'Bring a blanket, the benches fill up', 'No Wi-Fi out here, download readings first'],
  any: [
    'Midterm spot',
    'Where I met my CS 61B group',
    'Ask the front desk about study rooms',
    'Open late on weekdays, check weekends',
    'Close to Dwinelle for 9am sections',
    'Quiet enough to actually finish problem sets',
  ],
};

const COLLECTIONS = [
  { name: 'Late night', description: 'Open past 10 when the libraries close' },
  { name: 'Finals week', description: 'Places that don’t fill up in December' },
  { name: 'Quiet floors', description: '' },
  { name: 'Coffee and a laptop', description: 'Cafés where nobody minds you staying a while' },
  { name: 'Between classes', description: 'Ten minutes from Wheeler or less' },
  { name: 'Group study', description: 'Room to talk without getting shushed' },
  { name: 'Sunny days', description: 'Outside when it isn’t foggy' },
  { name: 'Weekend spots', description: '' },
  { name: 'Near Unit 2', description: 'Short walk from the dorms' },
  { name: 'Try these next', description: 'Saved from friends, haven’t been yet' },
];

/** Notes, comment saves and collections for the demo students. Returns counts. */
export async function seedDemoSaves({ now = new Date(), seed = 2026 } = {}) {
  const r = rng(seed + 11);
  const users = await User.find({ isDemo: true }, { _id: 1 }).sort({ _id: 1 }).lean();
  if (!users.length) return { notes: 0, comments: 0, collections: 0, publicCollections: 0 };
  const ids = users.map((u) => u._id);

  // Notes on about a quarter of the demo spot saves.
  const spotSaves = await Save.find({ user: { $in: ids }, targetType: 'spot', isDemo: true }, { user: 1, target: 1, createdAt: 1 }).sort({ _id: 1 }).lean();
  const spots = await Spot.find({ _id: { $in: [...new Set(spotSaves.map((s) => String(s.target)))] } }, { category: 1 }).lean();
  const categoryOf = new Map(spots.map((s) => [String(s._id), s.category]));
  const noteOps = [];
  for (const s of spotSaves) {
    if (r.next() > 0.25) continue;
    const cat = categoryOf.get(String(s.target));
    const pool = r.next() < 0.6 && NOTES[cat] ? NOTES[cat] : NOTES.any;
    noteOps.push({ updateOne: { filter: { _id: s._id }, update: { $set: { note: r.pick(pool) } } } });
  }
  if (noteOps.length) await Save.bulkWrite(noteOps, { ordered: false, timestamps: false });

  // Saved comments: active comments on active posts in public Tables, never the student's own.
  const publicTables = await Table.find({ type: 'public' }, { _id: 1 }).lean();
  const posts = await Thread.find({ status: 'active', tables: { $in: publicTables.map((t) => t._id) }, isDemo: true }, { _id: 1 }).lean();
  const comments = posts.length
    ? await Comment.find({ post: { $in: posts.map((p) => p._id) }, status: 'active', isDemo: true }, { author: 1, createdAt: 1 }).sort({ _id: 1 }).limit(2000).lean()
    : [];
  const commentSaves = [];
  if (comments.length) {
    for (const u of users) {
      const k = r.int(0, 3);
      const mine = String(u._id);
      for (const c of r.shuffle(comments).filter((x) => String(x.author) !== mine).slice(0, k)) {
        const at = new Date(Math.min(now.getTime(), new Date(c.createdAt).getTime() + r.int(1, 72) * 60 * 60 * 1000));
        commentSaves.push({ user: u._id, targetType: 'comment', target: c._id, isDemo: true, createdAt: at, updatedAt: at });
      }
    }
  }
  const commentsSaved = await insertSaves(commentSaves);

  // 1–3 collections per student from their saved spots (2+ saved spots needed), about 40% public.
  const savedBy = new Map();
  for (const s of spotSaves) {
    if (!savedBy.has(String(s.user))) savedBy.set(String(s.user), []);
    savedBy.get(String(s.user)).push(s.target);
  }
  const cols = [];
  for (const u of users) {
    const mine = savedBy.get(String(u._id)) || [];
    if (mine.length < 2) continue;
    const count = r.int(1, Math.min(3, Math.max(1, Math.floor(mine.length / 2))));
    const names = r.shuffle(COLLECTIONS).slice(0, count);
    for (const def of names) {
      const size = r.int(2, Math.min(6, mine.length));
      const picked = r.shuffle(mine).slice(0, size);
      const at = new Date(now.getTime() - r.int(1, 30) * DAY - r.int(0, 23) * 60 * 60 * 1000);
      cols.push({
        user: u._id, name: def.name, description: r.next() < 0.7 ? def.description : '', isPublic: r.next() < 0.4,
        spots: picked, coverSpot: r.next() < 0.3 ? picked[picked.length - 1] : null, isDemo: true, createdAt: at, updatedAt: at,
      });
    }
  }
  const inserted = await insertCollections(cols);
  return { notes: noteOps.length, comments: commentsSaved, collections: inserted.length, publicCollections: inserted.filter((c) => c.isPublic).length };
}

/**
 * Removes demo saves and collections: every isDemo save and collection, and anything demo students saved.
 * demoUserIds: ids of the demo students (look them up before deleting the users).
 */
export async function clearDemoSaves(demoUserIds = []) {
  const collections = await Collection.deleteMany({ $or: [{ isDemo: true }, { user: { $in: demoUserIds } }] });
  await Save.updateMany({ collections: { $ne: [] } }, { $pull: { collections: { $nin: await Collection.distinct('_id') } } }, { timestamps: false });
  const saves = await deleteSavesWhere({ $or: [{ isDemo: true }, { user: { $in: demoUserIds } }] });
  return { saves, collections: collections.deletedCount };
}
