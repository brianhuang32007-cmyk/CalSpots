import mongoose from 'mongoose';
import { SOURCE_OFFICIAL } from '../../../shared/spotSource.js';
import { User } from '../models/User.js';
import { Spot } from '../models/Spot.js';
import { Table, TableMember, ModAction, GENERAL_HANDLE, DEFAULT_LABELS, initialsOfName } from '../models/Table.js';
import { Follow, PostView, PostHide, PostFollow } from '../models/Social.js';
import { Thread, Comment, Vote, TOPICS } from '../models/Post.js';
import { Save } from '../models/Save.js';
import { insertSaves } from '../lib/saves.js';
import { Event, Friendship } from '../models/Discover.js';
import { runDiscussMigrations, ensureGeneralTable, recountPost } from '../lib/migrations.js';
import { normalizeClassTag } from '../lib/posts.js';
import { hotScore, childPath, depthOfPath, wilsonLowerBound, controversy } from '../discuss/contract.js';
import { buildingKey } from '../recommend/util.js';
import { DEMO_PHOTOS } from './photos.js';
import { DEMO_TABLES, GENERAL_MEMBERS, DEMO_DISCUSS_POSTS, DEMO_SPOT_POST_COMMENTS, THREAD_TABLE_RULES } from './discussContent.js';

/*
 * Demo world for Discussion: 12 Tables (+ t/general) with owners, moderators, members, a ban, a join request and
 * an invite; follows between demo students; about 50 posts written for the Tables (photos, spot links,
 * crossposts, answered questions, pinned / locked / removed posts, comment trees up to 7 levels with deleted and
 * removed comments, uneven votes); the posting feature's 30 demo threads (demo/posts.js) moved into matching
 * Tables; comments and votes on a few seed spots' new_spot posts; and post / table / follow events plus seen,
 * hidden and followed posts, different for every student so For You differs per person.
 *
 * Every record is isDemo: true, except changes to real records (t/general's member count, new_spot posts' counts
 * and Tables), which clearDiscuss() / clearPosts() undo.
 *
 *   await seedPosts(world)              // demo/posts.js, first
 *   await seedDiscuss(world, { seed })  // then this. world: { now? } (users are read from the database)
 *   await clearDiscuss()                // in clearDemo, before demo users are deleted (looks up their ids);
 *                                       // clearPosts() removes the demo posts, comments and votes
 */

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const idStr = (v) => String(v?._id ?? v);

/** Deterministic generator (mulberry32), same as the other demo files. */
function rng(seed = 7) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const r = { next, int: (a, b) => a + Math.floor(next() * (b - a + 1)), chance: (p) => next() < p };
  r.shuffle = (list) => list.map((x) => [r.next(), x]).sort((a, b) => a[0] - b[0]).map(([, x]) => x);
  return r;
}

// ------------------------------------------------------------------ Tables, members, follows (pure)

/**
 * Builds the demo Tables and memberships in memory.
 * people: Map firstName → user ({ _id }). spotsByName: Map name → spot. general: the t/general Table (lean).
 * Returns { tables, members, modActions } (t/general itself is not in `tables`; its demo members are in `members`).
 */
export function buildDiscussTables({ people, spotsByName, general, now = new Date(), seed = 7, makeId = () => new mongoose.Types.ObjectId() }) {
  const r = rng(seed);
  const who = (name) => people.get(name);
  const tables = [];
  const members = [];
  const modActions = [];
  const ago = (minDays, maxDays) => new Date(now.getTime() - r.int(minDays * 24, maxDays * 24) * HOUR);

  const addMember = (table, user, fields) => {
    if (!user || members.some((m) => idStr(m.table) === idStr(table._id) && idStr(m.user) === idStr(user._id))) return;
    const joinedAt = fields.joinedAt || ago(1, 80);
    members.push({
      table: table._id, user: user._id, role: 'member', status: 'active', invitedBy: null, banUntil: null, banReason: '',
      notifyLevel: r.chance(0.2) ? 'all' : r.chance(0.1) ? 'none' : 'popular', canPost: false, isDemo: true,
      ...fields, joinedAt, createdAt: joinedAt, updatedAt: joinedAt,
    });
  };

  for (const spec of DEMO_TABLES) {
    const owner = who(spec.owner);
    const createdAt = ago(60, 120);
    const homeSpot = spec.homeSpot ? spotsByName.get(spec.homeSpot) || null : null;
    const table = {
      _id: makeId(), handle: spec.handle, handleLower: spec.handle.toLowerCase(), displayName: spec.displayName,
      description: spec.description || '', about: spec.about || '',
      icon: { imageId: null, url: null, color: spec.icon || 'blue', initials: initialsOfName(spec.displayName) },
      banner: { imageId: null, url: null, color: spec.banner || 'blue' },
      category: spec.category, type: spec.type, homeSpot: homeSpot?._id || null,
      homeBuilding: spec.homeBuilding || (homeSpot ? buildingKey(homeSpot) : ''),
      rules: spec.rules || [], labels: (spec.labels || DEFAULT_LABELS).map((l) => ({ ...l })),
      owner: owner?._id || null, isSystem: false, memberCount: 0, onlineCount: 0, postCount: 0, weeklyGrowth: 0,
      lastPostAt: null, status: 'active', reportCount: 0, isDemo: true, createdAt, updatedAt: createdAt,
    };
    tables.push(table);
    addMember(table, owner, { role: 'owner', canPost: true, joinedAt: createdAt, notifyLevel: 'all' });
    for (const name of spec.mods || []) {
      const at = new Date(createdAt.getTime() + r.int(1, 72) * HOUR);
      addMember(table, who(name), { role: 'moderator', canPost: true, joinedAt: at });
      if (who(name) && owner) modActions.push({ table: table._id, moderator: owner._id, action: 'add_moderator', targetType: 'user', targetId: who(name)._id, reason: '', detail: null, isDemo: true, createdAt: at });
    }
    for (const b of spec.banned || []) {
      const u = who(b.who);
      const mod = who((spec.mods || [])[0]) || owner;
      const at = ago(1, 4);
      addMember(table, u, { status: 'banned', banUntil: b.days ? new Date(at.getTime() + b.days * DAY) : null, banReason: b.reason, joinedAt: ago(20, 50) });
      if (u && mod) modActions.push({ table: table._id, moderator: mod._id, action: 'ban', targetType: 'user', targetId: u._id, reason: b.reason, detail: { banDays: b.days }, isDemo: true, createdAt: at });
    }
    for (const name of spec.posters || []) {
      const at = ago(10, 40);
      addMember(table, who(name), { canPost: true, joinedAt: at });
      if (who(name) && owner) modActions.push({ table: table._id, moderator: owner._id, action: 'approve_poster', targetType: 'user', targetId: who(name)._id, reason: '', detail: null, isDemo: true, createdAt: at });
    }
    // Recent joins make weeklyGrowth differ between Tables (Trending).
    for (const name of spec.members || []) addMember(table, who(name), { joinedAt: r.chance(0.25) ? ago(0, 6) : ago(8, 90) });
    for (const name of spec.pending || []) addMember(table, who(name), { status: 'pending', joinedAt: ago(0, 3) });
    for (const name of spec.invited || []) addMember(table, who(name), { status: 'invited', invitedBy: owner?._id || null, joinedAt: ago(0, 5) });
  }
  if (general) for (const name of GENERAL_MEMBERS) addMember({ _id: general._id }, who(name), { joinedAt: ago(5, 100) });

  // Counts on the demo Tables.
  const weekAgo = now.getTime() - 7 * DAY;
  for (const t of tables) {
    const active = members.filter((m) => idStr(m.table) === idStr(t._id) && m.status === 'active');
    const recent = active.filter((m) => m.joinedAt.getTime() >= weekAgo).length;
    t.memberCount = active.length;
    t.weeklyGrowth = Math.round((recent / Math.max(1, active.length - recent)) * 1000) / 1000;
  }
  return { tables, members, modActions };
}

/**
 * Follows between demo students: some friends follow each other, and a few active posters get followed more.
 * friendPairs: [[idA, idB]]. Returns follow docs.
 */
export function buildDemoFollows({ people, friendPairs = [], now = new Date(), seed = 7 }) {
  const r = rng(seed + 1);
  const users = [...people.values()];
  const popular = new Set(['Ethan', 'Kwame', 'Sofia', 'Aaliyah', 'Priya'].map((n) => idStr(people.get(n))).filter((x) => x !== 'undefined'));
  const out = new Map();
  const add = (a, b) => {
    if (!a || !b || idStr(a) === idStr(b)) return;
    const key = `${idStr(a)}>${idStr(b)}`;
    if (out.has(key)) return;
    const at = new Date(now.getTime() - r.int(1, 60 * 24) * HOUR);
    out.set(key, { follower: a, following: b, isDemo: true, createdAt: at });
  };
  for (const [a, b] of friendPairs) {
    if (r.chance(0.35)) add(a, b);
    if (r.chance(0.35)) add(b, a);
  }
  for (const u of users) {
    for (const p of popular) if (r.chance(0.3)) add(u._id, new mongoose.Types.ObjectId(p));
    if (r.chance(0.3)) add(u._id, users[r.int(0, users.length - 1)]._id);
  }
  return [...out.values()];
}

// ------------------------------------------------------------------ posts (pure)

/**
 * Builds the Discussion demo posts (DEMO_DISCUSS_POSTS) with comments, votes, saves and the moderation log.
 * tablesByHandle: Map handle → table (demo Tables + t/general). activeMembers: Map tableId → user ids (active).
 * Returns { posts, comments, votes, saves, modActions, postFollows }.
 */
export function buildDiscussPosts({ people, tablesByHandle, activeMembers, spotsByName, now = new Date(), seed = 7, makeId = () => new mongoose.Types.ObjectId() }) {
  const r = rng(seed + 2);
  const everyone = [...people.values()];
  let fallback = 0;
  const person = (name) => people.get(name) || everyone[(fallback++) % everyone.length];
  const posts = [];
  const comments = [];
  const votes = [];
  const saves = [];
  const modActions = [];
  const postFollows = [];
  const byKey = new Map();
  const modsOf = (table) => (activeMembers.get(`mods:${idStr(table._id)}`) || []);

  /** Voters for something in `table`: members first, then (public Tables only) anyone. */
  const voterPool = (table, exclude) => {
    const memberIds = new Set((activeMembers.get(idStr(table._id)) || []).map(idStr));
    const members = everyone.filter((u) => memberIds.has(idStr(u)) && idStr(u) !== idStr(exclude));
    const others = table.type === 'private' ? [] : everyone.filter((u) => !memberIds.has(idStr(u)) && idStr(u) !== idStr(exclude));
    return [...r.shuffle(members), ...r.shuffle(others)];
  };
  const castVotes = (targetType, targetId, table, author, [up, down], at) => {
    const pool = voterPool(table, author);
    const u = Math.min(up, pool.length);
    const d = Math.min(down, pool.length - u);
    pool.slice(0, u).forEach((v) => votes.push({ user: v._id, targetType, targetId, value: 1, isDemo: true, createdAt: at, updatedAt: at }));
    pool.slice(u, u + d).forEach((v) => votes.push({ user: v._id, targetType, targetId, value: -1, isDemo: true, createdAt: at, updatedAt: at }));
    return [u, d];
  };

  for (const spec of DEMO_DISCUSS_POSTS) {
    const table = tablesByHandle.get(spec.table.toLowerCase());
    if (!table) continue;
    const op = person(spec.by);
    const createdAt = new Date(now.getTime() - spec.hours * HOUR - r.int(0, 50) * 60000);
    const original = spec.crosspostOf ? byKey.get(spec.crosspostOf) : null;
    if (spec.crosspostOf && !original) continue;
    const photo = spec.photo ? DEMO_PHOTOS[spec.photo]?.[0] : null;
    const label = spec.label || original?.label || 'general';
    const post = {
      _id: makeId(),
      type: original ? 'crosspost' : 'thread',
      tables: [table._id, ...(spec.tables || []).map((h) => tablesByHandle.get(h.toLowerCase())?._id).filter(Boolean)],
      label,
      topic: TOPICS.includes(label) ? label : 'general',
      title: spec.title || original?.title,
      body: original ? '' : spec.body || '',
      ...normalizeClassTag(spec.classTag || ''),
      spots: original ? [] : (spec.spots || []).map((n) => spotsByName.get(n)?._id).filter(Boolean).slice(0, 3),
      photos: photo ? [{ url: photo.url, width: photo.width, height: photo.height }] : [],
      location: null,
      spot: null,
      crosspostOf: original?._id || null,
      author: op._id,
      isAnonymous: !!spec.anonymous,
      pinnedIn: spec.pinned ? [table._id] : [],
      lockedAt: null,
      lockedBy: null,
      bestAnswer: null,
      score: 0, upvotes: 0, downvotes: 0, hotScore: 0, risingScore: 0,
      commentCount: 0, shareCount: 0, crosspostCount: 0,
      lastActivityAt: createdAt,
      status: 'active',
      removed: null,
      reportCount: 0,
      editedAt: null,
      editHistory: [],
      isDemo: true,
      createdAt,
      updatedAt: createdAt,
    };
    if (spec.key) byKey.set(spec.key, post);
    if (original) original.crosspostCount += 1;
    postFollows.push({ user: op._id, post: post._id, isDemo: true, createdAt });

    // Comments: each a little after its parent, never in the future.
    let clock = createdAt.getTime();
    const end = Math.max(now.getTime() - 5 * 60000, createdAt.getTime() + 10 * 60000);
    const step = () => { clock = Math.min(clock + r.int(3, 80) * 60000, end); return new Date(clock); };
    const add = (node, parent) => {
      const author = node.by === 'OP' ? op : person(node.by);
      const at = step();
      const id = makeId();
      const path = childPath(parent?.path || '', id);
      const doc = {
        _id: id, parentType: 'thread', parentId: post._id, post: post._id, replyTo: parent?._id || null, parent: parent?._id || null,
        path, depth: depthOfPath(path), author: author._id, isAnonymous: node.by === 'OP' && !!spec.anonymous && !!node.anonymous,
        text: node.deleted ? '' : node.text, photo: null, spot: null, mentions: [],
        upvotes: 0, downvotes: 0, score: 0, bestScore: 0, controversy: 0,
        status: node.deleted ? 'deleted' : node.removed ? 'removed' : 'active', removed: null, reportCount: 0,
        editedAt: null, editHistory: [], isDemo: true, createdAt: at, updatedAt: at,
      };
      if (node.removed) {
        const mod = person(node.removed.by);
        doc.removed = { by: mod._id, reason: node.removed.reason, at: new Date(at.getTime() + 40 * 60000) };
        modActions.push({ table: table._id, moderator: mod._id, action: 'remove', targetType: 'comment', targetId: id, reason: node.removed.reason, detail: null, isDemo: true, createdAt: doc.removed.at });
      }
      if (!node.deleted) {
        const want = node.votes || [r.int(0, 6), r.chance(0.2) ? 1 : 0];
        const [u, d] = castVotes('comment', id, table, author._id, want, at);
        Object.assign(doc, { upvotes: u, downvotes: d, score: u - d, bestScore: wilsonLowerBound(u, d), controversy: controversy(u, d) });
      }
      if (node.best) post.bestAnswer = id;
      comments.push(doc);
      (node.replies || []).forEach((child) => add(child, doc));
    };
    (spec.comments || []).forEach((node) => add(node, null));
    const mine = comments.filter((x) => idStr(x.post) === idStr(post._id));
    post.commentCount = mine.filter((x) => x.status === 'active').length;
    post.lastActivityAt = mine.reduce((m, x) => (x.createdAt > m ? x.createdAt : m), createdAt);

    const [up, down] = castVotes('thread', post._id, table, op._id, spec.votes || [r.int(1, 8), 0], createdAt);
    Object.assign(post, { upvotes: up, downvotes: down, score: up - down, hotScore: hotScore(up, down, createdAt) });
    post.shareCount = up > 20 ? r.int(2, 9) : up > 8 ? r.int(0, 3) : 0;

    const mods = modsOf(table);
    const mod = mods.length ? mods[r.int(0, mods.length - 1)] : op._id;
    if (spec.pinned) modActions.push({ table: table._id, moderator: table.owner || mod, action: 'pin', targetType: 'post', targetId: post._id, reason: '', detail: null, isDemo: true, createdAt: new Date(createdAt.getTime() + 10 * 60000) });
    if (spec.locked) {
      const by = person(spec.locked.by);
      post.lockedAt = new Date(Math.min(post.lastActivityAt.getTime() + 20 * 60000, now.getTime()));
      post.lockedBy = by._id;
      modActions.push({ table: table._id, moderator: by._id, action: 'lock', targetType: 'post', targetId: post._id, reason: 'Going in circles', detail: null, isDemo: true, createdAt: post.lockedAt });
    }
    if (spec.removed) {
      const by = person(spec.removed.by);
      post.status = 'removed';
      post.removed = { by: by._id, reason: spec.removed.reason, at: new Date(createdAt.getTime() + 25 * 60000) };
      modActions.push({ table: table._id, moderator: by._id, action: 'remove', targetType: 'post', targetId: post._id, reason: spec.removed.reason, detail: null, isDemo: true, createdAt: post.removed.at });
    }
    // A few members save the posts they liked.
    if (post.status === 'active' && up >= 8) {
      votes.filter((v) => idStr(v.targetId) === idStr(post._id) && v.value === 1).slice(0, r.int(1, 3))
        .forEach((v) => saves.push({ user: v.user, thread: post._id, isDemo: true, createdAt: new Date(createdAt.getTime() + r.int(1, 30) * HOUR), updatedAt: createdAt }));
    }
    posts.push(post);
  }
  for (const s of saves) if (s.createdAt > now) s.createdAt = now;
  return { posts, comments, votes, saves, modActions, postFollows };
}

/** Which demo Tables a posting-feature demo thread belongs in (handles, lowercase). Empty → t/general. */
export function tablesForThread(thread, spotNameById) {
  const out = [];
  const add = (h) => { if (h && !out.includes(h.toLowerCase())) out.push(h.toLowerCase()); };
  add(THREAD_TABLE_RULES.classTag[thread.classTagKey]);
  for (const s of thread.spots || []) add(THREAD_TABLE_RULES.spots[spotNameById.get(idStr(s))]);
  add(THREAD_TABLE_RULES.topic[thread.topic]);
  return out;
}

// ------------------------------------------------------------------ activity (pure)

/**
 * Events, seen posts and hidden posts, so each student's history (and For You) differs:
 * impressions and opens lean toward their Tables, votes / comments / saves mirror the stored ones,
 * and each student hides a post or two from Tables they're not in.
 * posts: lean posts (with tables). memberOf: Map userId → Set(tableIds). Returns { events, views, hides }.
 */
export function buildDiscussActivity({ users, posts, memberOf, votes, comments, saves, members, follows, now = new Date(), seed = 7 }) {
  const r = rng(seed + 3);
  const events = [];
  const views = new Map();
  const hides = [];
  const viewFloor = now.getTime() - 25 * DAY; // PostView expires after 30 days
  const after = (from, minMin, maxMin) => new Date(Math.min(new Date(from).getTime() + r.int(minMin, maxMin) * 60000, now.getTime() - 60000));
  const homeTable = new Map(posts.map((p) => [idStr(p._id), p.tables?.[0] || null]));
  const ev = (user, type, at, extra = {}) => events.push({ user, type, at, surface: extra.surface || 'feed', spot: null, post: extra.post || null, table: extra.table || null, targetUser: extra.targetUser || null, value: extra.value ?? null, ms: extra.ms ?? null, isDemo: true });
  const see = (user, post, at, opened) => {
    if (at.getTime() < viewFloor) return;
    const key = `${idStr(user)}:${idStr(post)}`;
    const prev = views.get(key);
    if (!prev || prev.seenAt < at) views.set(key, { user, post, seenAt: at, opened: opened || !!prev?.opened, isDemo: true });
  };

  const visible = posts.filter((p) => p.status === 'active');
  for (const u of users) {
    const mine = memberOf.get(idStr(u._id)) || new Set();
    const appetite = 0.4 + r.next() * 0.6;
    for (const p of visible) {
      if (idStr(p.author) === idStr(u._id)) continue;
      const inMine = (p.tables || []).some((t) => mine.has(idStr(t)));
      const isPrivate = p._private;
      if (isPrivate && !inMine) continue;
      if (!r.chance((inMine ? 0.75 : 0.18) * appetite)) continue;
      const at = after(p.createdAt, 5, 36 * 60);
      const table = homeTable.get(idStr(p._id));
      ev(u._id, 'post_impression', at, { post: p._id, table });
      const opened = r.chance(inMine ? 0.45 : 0.2);
      if (opened) {
        ev(u._id, 'post_open', new Date(at.getTime() + 3000), { post: p._id, table, surface: 'post' });
        ev(u._id, 'post_dwell', new Date(at.getTime() + 40000), { post: p._id, table, surface: 'post', ms: r.int(6, 180) * 1000 });
      }
      see(u._id, p._id, at, opened);
    }
    // Hide a post or two from Tables they don't follow.
    const strangers = visible.filter((p) => idStr(p.author) !== idStr(u._id) && !p._private && !(p.tables || []).some((t) => mine.has(idStr(t))));
    r.shuffle(strangers).slice(0, r.int(0, 2)).forEach((p) => {
      const at = after(p.createdAt, 10, 600);
      hides.push({ user: u._id, post: p._id, isDemo: true, createdAt: at });
      ev(u._id, 'post_hide', at, { post: p._id, table: homeTable.get(idStr(p._id)) });
    });
  }
  // Mirror what's stored: votes, comments, saves, joins, follows.
  for (const v of votes) {
    if (v.targetType !== 'thread' || !homeTable.has(idStr(v.targetId))) continue;
    ev(v.user, 'post_vote', after(v.createdAt, 1, 600), { post: v.targetId, table: homeTable.get(idStr(v.targetId)), value: v.value });
    see(v.user, v.targetId, after(v.createdAt, 1, 600), true);
  }
  for (const c of comments) {
    if (!homeTable.has(idStr(c.post))) continue;
    ev(c.author, 'post_comment', new Date(c.createdAt), { post: c.post, table: homeTable.get(idStr(c.post)), surface: 'post' });
  }
  for (const s of saves) if (homeTable.has(idStr(s.thread))) ev(s.user, 'post_save', new Date(s.createdAt), { post: s.thread, table: homeTable.get(idStr(s.thread)) });
  for (const m of members) if (m.status === 'active') ev(m.user, 'table_join', new Date(m.joinedAt), { table: m.table, surface: 'table' });
  for (const f of follows) ev(f.follower, 'user_follow', new Date(f.createdAt), { targetUser: f.following, surface: 'profile' });
  for (const e of events) if (e.at > now) e.at = new Date(now.getTime() - 60000);
  return { events, views: [...views.values()], hides };
}

// ------------------------------------------------------------------ database

const insert = async (Model, docs) => {
  for (let i = 0; i < docs.length; i += 1000) await Model.insertMany(docs.slice(i, i + 1000), { ordered: false });
};
/** Raw insert (no schema hooks: the demo builder already filled paths, scores and counts). */
const insertRaw = async (Model, docs) => {
  for (let i = 0; i < docs.length; i += 1000) await Model.collection.insertMany(docs.slice(i, i + 1000), { ordered: false });
};

/** Re-counts active members of the given Tables. */
async function recountMembers(tableIds) {
  for (const id of tableIds) {
    const n = await TableMember.countDocuments({ table: id, status: 'active' });
    await Table.updateOne({ _id: id }, { $set: { memberCount: n } });
  }
}
/** Re-counts followers / following of the given users. */
async function recountFollows(userIds) {
  for (const id of userIds) {
    const [followers, following] = await Promise.all([Follow.countDocuments({ following: id }), Follow.countDocuments({ follower: id })]);
    await User.updateOne({ _id: id }, { $set: { followerCount: followers, followingCount: following } });
  }
}
/** Score, hotScore, counts and lastActivityAt of a post from its stored votes and comments. */
async function recountPostVotes(postId) {
  const post = await Thread.collection.findOne({ _id: postId }, { projection: { createdAt: 1 } });
  if (!post) return;
  const [up, down] = await Promise.all([1, -1].map((value) => Vote.countDocuments({ targetType: 'thread', targetId: postId, value })));
  await Thread.collection.updateOne({ _id: postId }, { $set: { upvotes: up, downvotes: down, score: up - down, hotScore: hotScore(up, down, post.createdAt) } });
  await recountPost(postId);
}

/**
 * Seeds the Discussion demo. Run after the demo users and seedPosts(). Replaces earlier Discussion demo data
 * (Tables, members, follows, seen / hidden / followed posts) but not posts: clearPosts() handles those.
 * Returns counts.
 */
export async function seedDiscuss(world = {}, { seed = 7, now: nowOpt } = {}) {
  const now = nowOpt || (world?.now instanceof Date ? world.now : new Date());
  await clearDiscuss();
  await runDiscussMigrations(); // t/general, new_spot posts, comment paths for seedPosts' comments
  const general = await ensureGeneralTable();
  const users = await User.find({ isDemo: true }, { firstName: 1, username: 1 }).sort({ createdAt: 1, _id: 1 }).lean();
  if (!users.length) return { tables: 0, members: 0, follows: 0, posts: 0, comments: 0, votes: 0, events: 0 };
  const people = new Map();
  for (const u of users) if (!people.has(u.firstName)) people.set(u.firstName, u);
  const spots = await Spot.find({ source: SOURCE_OFFICIAL }, { name: 1, note: 1, description: 1, building: 1, location: 1 }).lean();
  const spotsByName = new Map(spots.map((s) => [s.name, s]));
  const spotNameById = new Map(spots.map((s) => [idStr(s), s.name]));

  // 1. Tables, members, follows.
  const { tables, members, modActions } = buildDiscussTables({ people, spotsByName, general: general.toObject(), now, seed });
  await insert(Table, tables);
  await insert(TableMember, members);
  const userIds = new Set(users.map(idStr));
  const friendRows = await Friendship.find({ status: 'accepted', isDemo: true }, { requester: 1, recipient: 1 }).lean();
  const follows = buildDemoFollows({ people, friendPairs: friendRows.filter((f) => userIds.has(idStr(f.requester)) && userIds.has(idStr(f.recipient))).map((f) => [f.requester, f.recipient]), now, seed });
  await insertRaw(Follow, follows);
  await recountFollows(users.map((u) => u._id));
  await recountMembers([general._id]);

  const tablesByHandle = new Map([[GENERAL_HANDLE, general.toObject()], ...tables.map((t) => [t.handleLower, t])]);
  const activeMembers = new Map();
  const memberOf = new Map();
  for (const m of members) {
    if (m.status !== 'active') continue;
    const k = idStr(m.table);
    activeMembers.set(k, [...(activeMembers.get(k) || []), m.user]);
    if (m.role !== 'member') activeMembers.set(`mods:${k}`, [...(activeMembers.get(`mods:${k}`) || []), m.user]);
    memberOf.set(idStr(m.user), new Set([...(memberOf.get(idStr(m.user)) || []), k]));
  }

  // 2. The posting feature's demo threads move into matching Tables.
  const oldThreads = await Thread.find({ isDemo: true, type: { $in: ['thread', null] } }, { classTagKey: 1, spots: 1, topic: 1 }).lean();
  for (const t of oldThreads) {
    const handles = tablesForThread(t, spotNameById);
    const ids = handles.map((h) => tablesByHandle.get(h)?._id).filter(Boolean);
    await Thread.collection.updateOne({ _id: t._id }, { $set: { tables: ids.length ? ids : [general._id] } });
  }

  // 3. Posts written for the Tables.
  const built = buildDiscussPosts({ people, tablesByHandle, activeMembers, spotsByName, now, seed });
  await insertRaw(Thread, built.posts);
  await insertRaw(Comment, built.comments);
  await insertRaw(Vote, built.votes);
  if (built.saves.length) await insertSaves(built.saves.map((s) => ({ user: s.user, targetType: 'post', target: s.thread, isDemo: true, createdAt: s.createdAt, updatedAt: s.updatedAt })));
  await insertRaw(ModAction, [...modActions, ...built.modActions]);
  await insertRaw(PostFollow, built.postFollows);

  // 4. Demo Tables join the new_spot posts of their home spot / building; demo talk on a few spot posts.
  for (const t of tables) {
    if (!t.homeSpot && !t.homeBuilding) continue;
    const match = spots.filter((s) => (t.homeSpot && idStr(s) === idStr(t.homeSpot)) || (t.homeBuilding && buildingKey(s) === t.homeBuilding)).map((s) => s._id);
    if (match.length) await Thread.collection.updateMany({ type: 'new_spot', spot: { $in: match } }, { $addToSet: { tables: t._id } });
  }
  const spotPosts = await Thread.find({ type: 'new_spot', spot: { $in: Object.keys(DEMO_SPOT_POST_COMMENTS).map((n) => spotsByName.get(n)?._id).filter(Boolean) } }, { spot: 1, tables: 1, createdAt: 1 }).lean();
  const extra = { comments: [], votes: [] };
  {
    const r = rng(seed + 4);
    const everyone = [...people.values()];
    for (const p of spotPosts) {
      const spec = DEMO_SPOT_POST_COMMENTS[spotNameById.get(idStr(p.spot))];
      if (!spec) continue;
      const startAt = Math.max(p.createdAt.getTime(), now.getTime() - 20 * DAY);
      let clock = startAt;
      const add = (node, parent) => {
        const author = people.get(node.by) || everyone[0];
        clock = Math.min(clock + r.int(60, 60 * 30) * 60000, now.getTime() - 60000);
        const id = new mongoose.Types.ObjectId();
        const path = childPath(parent?.path || '', id);
        const voters = r.shuffle(everyone.filter((u) => idStr(u) !== idStr(author))).slice(0, (node.votes || [r.int(0, 5)])[0]);
        voters.forEach((v) => extra.votes.push({ user: v._id, targetType: 'comment', targetId: id, value: 1, isDemo: true, createdAt: new Date(clock), updatedAt: new Date(clock) }));
        const doc = {
          _id: id, parentType: 'thread', parentId: p._id, post: p._id, replyTo: parent?._id || null, parent: parent?._id || null, path, depth: depthOfPath(path),
          author: author._id, isAnonymous: false, text: node.text, photo: null, spot: null, mentions: [],
          upvotes: voters.length, downvotes: 0, score: voters.length, bestScore: wilsonLowerBound(voters.length, 0), controversy: 0,
          status: 'active', removed: null, reportCount: 0, editedAt: null, editHistory: [], isDemo: true, createdAt: new Date(clock), updatedAt: new Date(clock),
        };
        extra.comments.push(doc);
        (node.replies || []).forEach((child) => add(child, doc));
      };
      spec.comments.forEach((n) => add(n, null));
      const [up, down] = spec.votes;
      const pool = r.shuffle(everyone);
      pool.slice(0, up).forEach((v) => extra.votes.push({ user: v._id, targetType: 'thread', targetId: p._id, value: 1, isDemo: true, createdAt: new Date(startAt), updatedAt: new Date(startAt) }));
      pool.slice(up, up + down).forEach((v) => extra.votes.push({ user: v._id, targetType: 'thread', targetId: p._id, value: -1, isDemo: true, createdAt: new Date(startAt), updatedAt: new Date(startAt) }));
    }
  }
  await insertRaw(Comment, extra.comments);
  await insertRaw(Vote, extra.votes);
  for (const p of spotPosts) await recountPostVotes(p._id);

  // 5. Post counts per Table.
  for (const t of [general, ...tables]) {
    const [n, last] = await Promise.all([
      Thread.countDocuments({ tables: t._id, status: 'active' }),
      Thread.findOne({ tables: t._id, status: 'active' }, { createdAt: 1 }).sort({ createdAt: -1 }).lean(),
    ]);
    await Table.updateOne({ _id: t._id }, { $set: { postCount: n, lastPostAt: last?.createdAt || null } });
  }

  // 6. Activity: events, seen posts, hidden posts (from everything stored, so seedPosts' threads count too).
  const privateIds = new Set(tables.filter((t) => t.type === 'private').map((t) => idStr(t._id)));
  const allPosts = (await Thread.find({ $or: [{ isDemo: true }, { _id: { $in: spotPosts.map((p) => p._id) } }] }, { tables: 1, author: 1, createdAt: 1, status: 1 }).lean())
    .map((p) => ({ ...p, _private: (p.tables || []).some((t) => privateIds.has(idStr(t))) }));
  const allIds = allPosts.map((p) => p._id);
  const [storedVotes, storedComments, storedSaves] = await Promise.all([
    Vote.find({ targetType: 'thread', targetId: { $in: allIds }, isDemo: true }, { user: 1, targetType: 1, targetId: 1, value: 1, createdAt: 1 }).lean(),
    Comment.find({ post: { $in: allIds }, isDemo: true, status: 'active' }, { author: 1, post: 1, createdAt: 1 }).lean(),
    Save.find({ targetType: 'post', target: { $in: allIds }, isDemo: true }, { user: 1, target: 1, createdAt: 1 }).lean().then((rows) => rows.map((r) => ({ user: r.user, thread: r.target, createdAt: r.createdAt }))),
  ]);
  const activity = buildDiscussActivity({ users, posts: allPosts, memberOf, votes: storedVotes, comments: storedComments, saves: storedSaves, members, follows, now, seed });
  await insertRaw(Event, activity.events);
  await insertRaw(PostView, activity.views);
  await insertRaw(PostHide, activity.hides);

  return {
    tables: tables.length, members: members.length, follows: follows.length, posts: built.posts.length, threadsMoved: oldThreads.length,
    comments: built.comments.length + extra.comments.length, votes: built.votes.length + extra.votes.length, saves: built.saves.length,
    events: activity.events.length, views: activity.views.length, hides: activity.hides.length,
  };
}

/**
 * Removes the Discussion demo records: demo Tables (and everything in them that isn't a post), demo memberships
 * (also in real Tables, e.g. t/general), follows, seen / hidden / followed posts and the mod log, then fixes
 * counts on real Tables and users. Posts, comments and votes are removed by clearPosts() (demo/posts.js).
 * Real posts that were in a demo Table keep their other Tables (or move to t/general).
 */
export async function clearDiscuss() {
  const ids = (await User.find({ isDemo: true }, { _id: 1 }).lean()).map((u) => u._id);
  const demoTables = (await Table.find({ isDemo: true }, { _id: 1 }).lean()).map((t) => t._id);
  const inDemoTable = { table: { $in: demoTables } };
  const touchedTables = await TableMember.distinct('table', { user: { $in: ids }, table: { $nin: demoTables } });
  const touchedUsers = [
    ...(await Follow.distinct('follower', { following: { $in: ids }, follower: { $nin: ids } })),
    ...(await Follow.distinct('following', { follower: { $in: ids }, following: { $nin: ids } })),
  ];
  const results = await Promise.all([
    TableMember.deleteMany({ $or: [{ isDemo: true }, inDemoTable, { user: { $in: ids } }] }),
    ModAction.deleteMany({ $or: [{ isDemo: true }, inDemoTable, { moderator: { $in: ids } }] }),
    Follow.deleteMany({ $or: [{ isDemo: true }, { follower: { $in: ids } }, { following: { $in: ids } }] }),
    PostView.deleteMany({ $or: [{ isDemo: true }, { user: { $in: ids } }] }),
    PostHide.deleteMany({ $or: [{ isDemo: true }, { user: { $in: ids } }] }),
    PostFollow.deleteMany({ $or: [{ isDemo: true }, { user: { $in: ids } }] }),
    Event.deleteMany({ $or: [{ isDemo: true, type: { $in: ['table_join', 'table_leave', 'user_follow'] } }, inDemoTable] }),
  ]);
  if (demoTables.length) {
    await Thread.collection.updateMany({ tables: { $in: demoTables } }, { $pull: { tables: { $in: demoTables }, pinnedIn: { $in: demoTables } } });
    const general = await Table.findOne({ handleLower: GENERAL_HANDLE }, { _id: 1 }).lean();
    if (general) await Thread.collection.updateMany({ tables: { $size: 0 } }, { $set: { tables: [general._id] } });
  }
  const tables = await Table.deleteMany({ isDemo: true });
  await recountMembers(touchedTables);
  await recountFollows([...new Set(touchedUsers.map(idStr))]);
  return { tables: tables.deletedCount, members: results[0].deletedCount, modActions: results[1].deletedCount, follows: results[2].deletedCount, views: results[3].deletedCount, hides: results[4].deletedCount };
}
