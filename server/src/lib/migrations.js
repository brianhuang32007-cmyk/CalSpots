import mongoose from 'mongoose';
import { Group, GroupMember, JoinRequest } from '../models/Group.js';
import { initialsOf } from './groups.js';
import { Table, GENERAL_HANDLE } from '../models/Table.js';
import { Thread, Comment } from '../models/Post.js';
import { Spot } from '../models/Spot.js';
import { hotScore, pathSegment, childPath, wilsonLowerBound, controversy } from '../discuss/contract.js';
import { buildingKey } from '../recommend/util.js';
import { migrateTaxonomy } from '../migrations/2026-12-taxonomy.js';
import { migrateSaves } from '../migrations/2026-12-saves.js';
import { migrateNoCrowd } from '../migrations/2026-12-no-crowd.js';
import { migrateSource } from '../migrations/2026-12-source.js';
import { hashOf, bootJobDone, markBootJob } from './bootState.js';

/*
 * One-off data migrations. Each is idempotent (safe to run on every start) and runs at most once per process.
 */

/** The old study groups collection (model StudyGroup, removed). Read raw so no model is needed. */
export const LEGACY_STUDY_GROUPS = 'studygroups';

/**
 * Old StudyGroup docs → Group + GroupMember (+ pending JoinRequest). Old 'private' meant "joining needs a member's
 * OK", which is now 'invite_only'. The first member becomes the owner. Demo study groups are skipped (the demo
 * seeder makes its own groups). Each new Group remembers its source in legacyStudyGroup, so reruns skip it.
 * Returns { migrated, skipped }.
 */
export async function migrateStudyGroups() {
  const db = mongoose.connection.db;
  if (!db) return { migrated: 0, skipped: 0 };
  const exists = await db.listCollections({ name: LEGACY_STUDY_GROUPS }, { nameOnly: true }).toArray();
  if (!exists.length) return { migrated: 0, skipped: 0 };
  const old = await db.collection(LEGACY_STUDY_GROUPS).find({ isDemo: { $ne: true } }).toArray();
  if (!old.length) return { migrated: 0, skipped: 0 };
  const done = new Set((await Group.find({ legacyStudyGroup: { $in: old.map((g) => g._id) } }, { legacyStudyGroup: 1 }).lean()).map((g) => String(g.legacyStudyGroup)));
  let migrated = 0;
  for (const sg of old) {
    if (done.has(String(sg._id))) continue;
    const members = [...new Map((sg.members || []).map((m) => [String(m), m])).values()];
    const name = String(sg.name || 'Study group').slice(0, 60);
    const createdAt = sg.createdAt || sg._id.getTimestamp();
    let group;
    try {
      group = await Group.create({
        name,
        topic: String(sg.course || '').slice(0, 40),
        homeSpot: sg.spot || null,
        privacy: sg.visibility === 'private' ? 'invite_only' : 'public',
        meets: (sg.meets || []).map((m) => ({ day: m.day, time: m.time, minutes: m.minutes || 120 })),
        photo: { color: 'blue', initials: initialsOf(name) },
        createdBy: members[0] || null,
        memberCount: members.length,
        legacyStudyGroup: sg._id,
        createdAt,
        updatedAt: sg.updatedAt || createdAt,
      });
    } catch (err) {
      if (err?.code === 11000) continue; // another instance migrated it at the same moment
      throw err;
    }
    if (members.length) {
      await GroupMember.bulkWrite(members.map((user, i) => ({
        updateOne: {
          filter: { group: group._id, user },
          update: { $setOnInsert: { group: group._id, user, role: i === 0 ? 'owner' : 'member', joinedAt: createdAt, lastReadAt: new Date(), notify: 'all', pinned: false, sessionReminders: true } },
          upsert: true,
        },
      })), { ordered: false });
    }
    const memberSet = new Set(members.map(String));
    const requests = [...new Set((sg.joinRequests || []).map(String))].filter((u) => !memberSet.has(u));
    for (const user of requests) {
      await JoinRequest.updateOne({ group: group._id, user, status: 'pending' }, { $setOnInsert: { at: new Date() } }, { upsert: true }).catch(() => {});
    }
    migrated += 1;
  }
  return { migrated, skipped: old.length - migrated };
}

/** What t/general looks like when the migration creates it. */
export const GENERAL_TABLE = {
  handle: GENERAL_HANDLE,
  displayName: 'General',
  description: 'Everything posted on CalSpots that isn\u2019t in another Table: new spots, questions, anything Berkeley.',
  about: 'The default Table. Posts land here when no other Table is picked, and every new spot gets a post here.',
  category: 'campus_life',
  type: 'public',
  owner: null,
  isSystem: true,
  icon: { color: 'blue', initials: 'G' },
  banner: { color: 'blue' },
  rules: [
    { title: 'Be kind', description: 'No harassment, hate or personal attacks.' },
    { title: 'Keep it about Berkeley', description: 'Study spots, classes and campus life.' },
    { title: 'No spam or ads', description: '' },
  ],
};

/** Creates t/general when it's missing (idempotent: upsert on handleLower). Returns the Table. */
export async function ensureGeneralTable() {
  const found = await Table.findOne({ handleLower: GENERAL_HANDLE });
  if (found) return found;
  try {
    return await Table.create(GENERAL_TABLE);
  } catch (err) {
    if (err?.code === 11000) return Table.findOne({ handleLower: GENERAL_HANDLE }); // created by another instance just now
    throw err;
  }
}

// ------------------------------------------------------------------ Discussion (docs/discussion-plan.md 1.12)

const idStr = (v) => String(v?._id ?? v);
const chunked = async (ops, write, size = 500) => {
  for (let i = 0; i < ops.length; i += size) await write(ops.slice(i, i + size));
};

/**
 * Threads → Posts: every post gets `type` (thread), `tables` (t/general when empty), `label` (= topic),
 * `hotScore` (from `hot`, recomputed with the Discussion formula; `hot` is removed) and `lastActivityAt`.
 * Raw collection writes, so schema hooks don't run. Returns { updated }.
 */
export async function migrateThreadsToPosts() {
  const general = await ensureGeneralTable();
  const col = Thread.collection;
  const rows = await col.find(
    {
      $or: [
        { type: { $exists: false } }, { tables: { $exists: false } }, { tables: { $size: 0 } },
        { label: { $in: [null, ''] } }, { hot: { $exists: true } }, { hotScore: { $exists: false } }, { lastActivityAt: null },
      ],
    },
    { projection: { type: 1, tables: 1, label: 1, topic: 1, hot: 1, hotScore: 1, upvotes: 1, downvotes: 1, createdAt: 1, lastActivityAt: 1 } }
  ).toArray();
  const ops = rows.map((t) => {
    const set = {};
    if (!t.type) set.type = 'thread';
    if (!t.tables?.length) set.tables = [general._id];
    if (!t.label) set.label = t.topic || 'general';
    if (t.hot !== undefined || t.hotScore === undefined) set.hotScore = hotScore(t.upvotes || 0, t.downvotes || 0, t.createdAt || t._id.getTimestamp());
    if (!t.lastActivityAt) set.lastActivityAt = t.createdAt || t._id.getTimestamp();
    const update = { $set: set };
    if (t.hot !== undefined) update.$unset = { hot: '' };
    return { updateOne: { filter: { _id: t._id }, update } };
  });
  await chunked(ops, (part) => col.bulkWrite(part, { ordered: false }));
  return { updated: ops.length };
}

/**
 * One new_spot post per spot (seed and student), in t/general plus Tables whose home spot or home building
 * matches. Seed spots have no poster: author null ("CalSpots"). Then every spot comment moves under its spot's
 * post (parentType 'thread', parentId = post), so a spot has one conversation. Returns { created, movedComments }.
 */
export async function migrateSpotPosts() {
  const general = await ensureGeneralTable();
  const col = Thread.collection;
  const have = new Set((await col.distinct('spot', { type: 'new_spot' })).map(idStr));
  const spots = await Spot.find({}, { name: 1, note: 1, description: 1, location: 1, createdBy: 1, createdAt: 1 }).lean();
  const missing = spots.filter((s) => !have.has(idStr(s)));
  let created = 0;
  if (missing.length) {
    // Only public/restricted Tables: a post that also sat in a private Table would vanish from everyone else's feeds.
    const homes = await Table.find({ type: { $in: ['public', 'restricted'] }, $or: [{ homeSpot: { $ne: null } }, { homeBuilding: { $nin: ['', null] } }] }, { homeSpot: 1, homeBuilding: 1 }).lean();
    const ops = missing.map((s) => {
      const building = buildingKey(s);
      const tables = [general._id, ...homes.filter((t) => (t.homeSpot && idStr(t.homeSpot) === idStr(s)) || (t.homeBuilding && t.homeBuilding === building)).map((t) => t._id)];
      const at = s.createdAt || s._id.getTimestamp();
      const doc = {
        type: 'new_spot', spot: s._id, title: String(s.name).slice(0, 120), body: String(s.description || s.note || '').slice(0, 2000),
        topic: 'general', label: 'general', classTag: '', classTagKey: '', tables: [...new Map(tables.map((x) => [idStr(x), x])).values()],
        spots: [], photos: [], location: null, author: s.createdBy || null, isAnonymous: false, crosspostOf: null, pinnedIn: [],
        lockedAt: null, lockedBy: null, bestAnswer: null, score: 0, upvotes: 0, downvotes: 0, hotScore: hotScore(0, 0, at), risingScore: 0,
        commentCount: 0, shareCount: 0, crosspostCount: 0, lastActivityAt: at, status: 'active', removed: null, reportCount: 0,
        editedAt: null, editHistory: [], isDemo: false, createdAt: at, updatedAt: at,
      };
      return { updateOne: { filter: { type: 'new_spot', spot: s._id }, update: { $setOnInsert: doc }, upsert: true } };
    });
    await chunked(ops, async (part) => {
      try {
        const r = await col.bulkWrite(part, { ordered: false });
        created += r.upsertedCount || 0;
      } catch (err) {
        if (err?.code !== 11000 && !err?.writeErrors?.every?.((e) => e.code === 11000)) throw err; // a parallel start made some
        created += err?.result?.upsertedCount || 0;
      }
    });
  }

  // Spot comments → the spot's post.
  const spotIds = await Comment.collection.distinct('parentId', { parentType: 'spot' });
  let movedComments = 0;
  if (spotIds.length) {
    const posts = await col.find({ type: 'new_spot', spot: { $in: spotIds } }, { projection: { spot: 1 } }).toArray();
    for (const p of posts) {
      const r = await Comment.collection.updateMany({ parentType: 'spot', parentId: p.spot }, { $set: { parentType: 'thread', parentId: p._id, post: p._id } });
      movedComments += r.modifiedCount;
      if (r.modifiedCount) await recountPost(p._id);
    }
  }
  return { created, movedComments };
}

/** commentCount (active comments) and lastActivityAt (newest comment) of one post. */
export async function recountPost(postId) {
  const [count, last] = await Promise.all([
    Comment.countDocuments({ parentType: 'thread', parentId: postId, status: 'active' }),
    Comment.findOne({ parentType: 'thread', parentId: postId }, { createdAt: 1 }).sort({ createdAt: -1 }).lean(),
  ]);
  const post = await Thread.collection.findOne({ _id: postId }, { projection: { createdAt: 1 } });
  if (!post) return;
  const lastAt = last?.createdAt && last.createdAt > post.createdAt ? last.createdAt : post.createdAt;
  await Thread.collection.updateOne({ _id: postId }, { $set: { commentCount: count, lastActivityAt: lastAt } });
}

/**
 * Comment trees: `post` (= parentId for post comments), `parent` (= replyTo) and `path` for every comment of a
 * conversation that has a comment missing any of them, plus bestScore / controversy. Paths follow replyTo
 * (the real parent; stored depth was capped at 2). A reply whose parent is gone becomes top level.
 * Returns { conversations, updated }.
 */
export async function backfillCommentPaths() {
  const col = Comment.collection;
  const incomplete = { $or: [{ path: { $in: ['', null] } }, { path: { $exists: false } }, { parentType: 'thread', post: { $in: [null] } }, { bestScore: { $exists: false } }] };
  const convs = await col.aggregate([{ $match: incomplete }, { $group: { _id: { t: '$parentType', id: '$parentId' } } }]).toArray();
  let updated = 0;
  for (const { _id: conv } of convs) {
    const rows = await col.find({ parentType: conv.t, parentId: conv.id }, { projection: { replyTo: 1, parent: 1, path: 1, post: 1, upvotes: 1, downvotes: 1, bestScore: 1, controversy: 1 } }).toArray();
    const byId = new Map(rows.map((c) => [idStr(c), c]));
    const paths = new Map();
    const pathOf = (c, guard = 0) => {
      const key = idStr(c);
      if (paths.has(key)) return paths.get(key);
      const parent = c.replyTo ? byId.get(idStr(c.replyTo)) : null;
      const p = parent && guard < 200 ? childPath(pathOf(parent, guard + 1), c._id) : pathSegment(c._id);
      paths.set(key, p);
      return p;
    };
    const ops = [];
    for (const c of rows) {
      const path = pathOf(c);
      const parent = c.replyTo && byId.has(idStr(c.replyTo)) ? c.replyTo : null;
      const set = {};
      if (c.path !== path) set.path = path;
      if (idStr(c.parent ?? null) !== idStr(parent)) set.parent = parent;
      if (conv.t === 'thread' && idStr(c.post ?? null) !== idStr(conv.id)) set.post = conv.id;
      const best = wilsonLowerBound(c.upvotes || 0, c.downvotes || 0);
      const contro = controversy(c.upvotes || 0, c.downvotes || 0);
      if (c.bestScore !== best) set.bestScore = best;
      if (c.controversy !== contro) set.controversy = contro;
      if (Object.keys(set).length) ops.push({ updateOne: { filter: { _id: c._id }, update: { $set: set } } });
    }
    await chunked(ops, (part) => col.bulkWrite(part, { ordered: false }));
    updated += ops.length;
  }
  return { conversations: convs.length, updated };
}

/** Every Discussion migration, in order. Idempotent: a second run changes nothing. */
export async function runDiscussMigrations() {
  await ensureGeneralTable();
  const posts = await migrateThreadsToPosts();
  const spots = await migrateSpotPosts();
  const comments = await backfillCommentPaths();
  return { posts, spots, comments };
}

let once = null;
/**
 * Bump when a migration changes in a way its source hash wouldn't show (e.g. only a helper it calls changed).
 * The marker hash also covers the migration functions' source, so editing one re-runs them everywhere.
 */
const MIGRATIONS_VERSION = '2026-12-07.1';
const migrationsHash = () => hashOf([MIGRATIONS_VERSION, ...[migrateTaxonomy, migrateStudyGroups, runDiscussMigrations, ensureGeneralTable, migrateThreadsToPosts, migrateSpotPosts, backfillCommentPaths, migrateSaves, migrateNoCrowd, migrateSource].map(String)]);

/**
 * Runs every migration once per process, and (lib/bootState.js) only once per migration code across processes:
 * a cold start whose migrations already ran against this database waits for one read, not seconds of checks.
 * A failure is logged and retried on the next call (and not marked done).
 */
export function runMigrationsOnce() {
  if (mongoose.connection.readyState !== 1) return Promise.resolve(null); // not connected yet: try on a later request
  if (!once) {
    const hash = migrationsHash();
    once = bootJobDone('migrations', hash).then((done) => (done ? { alreadyRan: true } : runAllMigrations().then(async (r) => {
      if (r) await markBootJob('migrations', hash);
      return r;
    }))).catch((err) => {
      console.error('[migrations] failed:', err.message);
      once = null;
    });
  }
  return once;
}

/** Every migration in order. Returns the summary, or null when one failed (logged). */
function runAllMigrations() {
  return migrateTaxonomy()
    .then((t) => {
      const changed = t && (t.spots.categories + t.spots.features + t.spots.hours + t.spots.descriptions + t.users.users);
      if (changed) console.log(`[migrations] taxonomy: ${t.spots.categories} categories, ${t.spots.features} feature lists, ${t.spots.hours} hours, ${t.spots.descriptions} notes, ${t.users.users} users`);
      return migrateStudyGroups();
    })
    .then((r) => {
      if (r.migrated) console.log(`[migrations] study groups → groups: ${r.migrated} migrated`);
      return r;
    })
    .then(async (r) => {
      const d = await runDiscussMigrations();
      if (d.posts.updated || d.spots.created || d.spots.movedComments || d.comments.updated) {
        console.log(`[migrations] discussion: ${d.posts.updated} posts updated, ${d.spots.created} spot posts, ${d.spots.movedComments} spot comments moved, ${d.comments.updated} comment paths`);
      }
      return { ...r, discussion: d };
    })
    .then(async (r) => {
      const s = await migrateSaves(); // Saved: SavedSpot / SavedThread → saves, Spot.saveCount
      if (s && (s.spots || s.posts || s.saveCounts)) {
        console.log(`[migrations] saves: ${s.spots} spot saves and ${s.posts} post saves copied, ${s.saveCounts} spot save counts set`);
      }
      return { ...r, saves: s };
    })
    .then(async (r) => {
      const c = await migrateNoCrowd(); // crowd removal: stored check-in / crowd alert settings, crowd labels
      if (c && (c.users || c.notifications || c.tables || c.posts)) {
        console.log(`[migrations] crowd removal: ${c.users} users, ${c.notifications} notifications, ${c.tables} tables, ${c.posts} posts`);
      }
      return { ...r, noCrowd: c };
    })
    .then(async (r) => {
      const so = await migrateSource(); // Spot.source seed -> official, student -> community
      if (so && (so.official || so.community)) console.log(`[migrations] spot source: ${so.official} official, ${so.community} community`);
      return { ...r, source: so };
    })
    .catch((err) => {
      console.error('[migrations] failed:', err.message);
      once = null;
      return null;
    });
}
/** Tests: forget that migrations ran. */
export const resetMigrations = () => { once = null; };
