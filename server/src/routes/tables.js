import { hideInactiveNewSpots } from '../lib/showcaseFilter.js';
import mongoose from 'mongoose';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import {
  Table, TableMember, ModAction, TABLE_CATEGORIES, TABLE_TYPES, TABLE_LIMITS, NOTIFY_LEVELS, DEFAULT_LABELS, LABEL_KEY_RE, HANDLE_RE,
} from '../models/Table.js';
import { User, AVATAR_COLORS, BANNER_COLORS } from '../models/User.js';
import { Spot } from '../models/Spot.js';
import { Post, Comment, Report, PostMedia } from '../models/Post.js';
import { PostHide } from '../models/Social.js';
import { Event } from '../models/Discover.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { isTest } from '../config.js';
import { fieldErrors } from '../lib/validation.js';
import {
  idStr, isId, bad, forbidden, notFound, cleanText, cleanLine, assertUnderCap, blockedSetFor, threadViews, notifyPerson,
  snippet, ANONYMOUS, notBlockedFilter,
} from '../lib/posts.js';
import { friendIdsOf, displayNameOf } from '../lib/friends.js';
import { HttpError } from '../lib/groups.js';
import { recountPost } from '../lib/migrations.js';
import { buildingKey } from '../recommend/util.js';
import { mediaIdFromUrl } from './uploads.js';
import {
  tableByHandle, tableWithMembership, membershipOf, membershipsOf, canView, canPost, canModerate, isOwner, isBanActive, isSiteAdmin,
  tableCard, tableCards, tableDetail, membershipView, cardsFor, logModAction, banMember, unbanMember, notFoundTable,
  createHandleProblem, hiddenTableIds, recountMembers, refreshWeeklyGrowthIfStale, MAX_BAN_DAYS, softDeleteTable,
} from '../lib/tables.js';
import {
  tableRef, postUrl, bodyPreview, encodeCursor, decodeCursor, timeWindowStart, TABLE_POST_SORTS, TIME_WINDOWS,
  FEED_PAGE_SIZE, RISING_MAX_AGE_HOURS,
} from '../discuss/contract.js';

/*
 * Tables, membership and moderation (docs/discussion-plan.md 2.2, 2.3, 2.6). Mounted at /api/tables.
 * Permission rules live in lib/tables.js. A private Table answers exactly like a missing one (404, same text)
 * to anyone who isn't an active member.
 *
 * Tables
 *   POST   /                         create (5 per person per day)                    → 201 { table: TableDetail }
 *   GET    /?category=&sort=trending|popular|new&cursor=                              → { tables: TableCard[], nextCursor }
 *   GET    /trending                                                                  → { tables: TableCard[] }
 *   GET    /suggested                "Tables you might like"                          → { tables: (TableCard & { reason })[] }
 *   GET    /mine                     Tables I'm an active member of                   → { tables: TableCard[] }
 *   GET    /invites                  my pending invites                               → { invites: [{ id, table, invitedBy, at }] }
 *   GET    /check?handle=            live availability                                → { handle, available, reason }
 *   GET    /:handle                                                                   → { table: TableDetail }
 *   PATCH  /:handle                  mods; handle can't change                        → { table: TableDetail }
 *   DELETE /:handle                  owner or site admin; { confirmHandle }           → { ok, postsRemoved, postsKept }
 *   POST   /:handle/icon|banner      mods; { imageId | url } (from /api/uploads?kind=table_icon|table_banner) and/or { color }
 *   DELETE /:handle/icon|banner      mods; back to the color                          → { table: TableDetail }
 *   GET    /:handle/posts?sort=hot|new|top|rising&time=&label=&cursor=                → { items: PostCard[], nextCursor }
 * Membership
 *   POST   /:handle/membership       join (public / restricted), request (private), accept a pending invite
 *   DELETE /:handle/membership       leave / cancel request / decline invite         → { membership: null }
 *   PATCH  /:handle/membership       { notifyLevel }                                  → { membership }
 *   POST   /:handle/invites          mods; { usernames[] }                            → { invited[], skipped[] }
 *   POST   /invites/:id/accept|decline                                               → { membership, table } | { ok }
 *   GET    /:handle/requests         mods                                             → { requests: [{ id, user, requestedAt }] }
 *   POST   /:handle/requests/:userId/approve|decline  mods                           → { ok, membership? }
 *   POST   /:handle/posters/:userId  mods, restricted: approve poster (DELETE: revoke) → { ok, membership }
 *   GET    /:handle/members?role=owner|moderator|member&status=banned&cursor=         → { members[], nextCursor }
 * Moderation
 *   GET    /:handle/mod/queue        reported / hidden posts and comments             → { items[], requests }
 *   POST   /:handle/mod/actions      { action, targetType, targetId, reason, banDays } → { ok, action, target }
 *   GET    /:handle/mod/log?cursor=  remove rows of posts / comments carry undone (restored since) → { actions[], nextCursor }
 *   PUT    /:handle/moderators       owner; { add[], remove[] } usernames             → { moderators, added, removed, skipped }
 */
export const tablesRouter = Router();

const { ObjectId } = mongoose.Types;
const DAY = 24 * 60 * 60 * 1000;
export const CAPS = { invitesPerDay: 100, requestsPerDay: 30, pageSize: 25, membersPage: 50, logPage: 50 };

const perUser = (limit, error) => rateLimit({
  windowMs: 60 * 1000, limit, standardHeaders: 'draft-8', legacyHeaders: false,
  keyGenerator: (req) => `u:${req.user._id}`, skip: () => isTest, message: { error },
});
const writeLimit = perUser(60, 'You’re doing that very fast. Wait a minute and try again.');
const checkLimit = perUser(120, 'You’re checking names very fast. Wait a minute and try again.');

const TABLE_FIELDS = 'Check the highlighted fields.';

// ------------------------------------------------------------------ loading + permission guards

/** { table, member } for :handle. 404 (same as missing) when the viewer may not see it. */
async function load(req, { view = true } = {}) {
  const { table, member } = await tableWithMembership(req.params.handle, req.user?._id); // one round trip
  if (!table || table.status === 'removed') throw notFoundTable();
  if (view && !canView(table, req.user, member)) throw notFoundTable();
  return { table, member };
}

async function loadMod(req) {
  const ctx = await load(req);
  if (!canModerate(ctx.table, req.user, ctx.member)) throw forbidden(`Only moderators of t/${ctx.table.handle} can do that.`);
  return ctx;
}

/** Owner of the Table (or a site admin on a system Table, which has no owner). */
const actsAsOwner = (table, viewer, member) => (isOwner(member) && idStr(member.user) === idStr(viewer)) || (!!table.isSystem && isSiteAdmin(viewer));

async function logEvent(user, type, table, surface = 'table') {
  try {
    await Event.create({ user: user._id, type, table: table._id, surface });
  } catch (err) {
    console.error('[tables] event not logged:', err.message);
  }
}

const detail = (req, table, member, blocked = blockedSetFor(req.user)) => tableDetail(table, req.user, member, { blocked });
const fresh = (id) => Table.findById(id).lean();

// ------------------------------------------------------------------ input

const idString = z.string().regex(/^[a-f0-9]{24}$/i, 'That isn’t a valid id');
const line = (max, label) => z.preprocess(cleanLine, z.string().max(max, `Keep the ${label} under ${max} characters`));
const ruleSchema = z.object({
  title: z.preprocess(cleanLine, z.string().min(1, 'Give the rule a title').max(TABLE_LIMITS.ruleTitle, `Keep rule titles under ${TABLE_LIMITS.ruleTitle} characters`)),
  description: z.preprocess(cleanText, z.string().max(TABLE_LIMITS.ruleDescription, `Keep rule descriptions under ${TABLE_LIMITS.ruleDescription} characters`)).optional().default(''),
}).strict();
const labelSchema = z.object({
  key: z.string().regex(LABEL_KEY_RE, 'Label keys use lowercase letters, numbers and _').optional(),
  name: z.preprocess(cleanLine, z.string().min(1, 'Name the label').max(TABLE_LIMITS.labelName, `Keep label names under ${TABLE_LIMITS.labelName} characters`)),
}).strict();
const imageInput = (colors) => z.object({
  color: z.enum(colors, { error: 'Pick one of the colors' }).optional(),
  imageId: idString.nullable().optional(),
  url: z.string().max(200).nullable().optional(),
}).strict();

const editable = {
  displayName: z.preprocess(cleanLine, z.string().min(1, 'Give the Table a name').max(TABLE_LIMITS.displayName, `Keep the name under ${TABLE_LIMITS.displayName} characters`)),
  description: line(TABLE_LIMITS.description, 'description'),
  about: z.preprocess(cleanText, z.string().max(TABLE_LIMITS.about, `Keep the About text under ${TABLE_LIMITS.about.toLocaleString('en-US')} characters`)),
  category: z.enum(TABLE_CATEGORIES, { error: 'Pick a category' }),
  type: z.enum(TABLE_TYPES, { error: 'Pick public, restricted or private' }),
  homeSpot: idString.nullable(),
  rules: z.array(ruleSchema).max(TABLE_LIMITS.rules, `Up to ${TABLE_LIMITS.rules} rules`),
  labels: z.array(labelSchema).min(1, 'Keep at least one label').max(TABLE_LIMITS.labels, `Up to ${TABLE_LIMITS.labels} labels`),
  icon: imageInput(AVATAR_COLORS),
  banner: imageInput(BANNER_COLORS),
};
const createSchema = z.object({
  handle: z.string({ error: 'Pick a handle' }).trim(),
  displayName: editable.displayName,
  description: editable.description.optional().default(''),
  about: editable.about.optional().default(''),
  category: editable.category.optional().default('other'),
  type: editable.type.optional().default('public'),
  homeSpot: editable.homeSpot.optional().default(null),
  rules: editable.rules.optional().default([]),
  labels: editable.labels.optional(),
  icon: editable.icon.optional(),
  banner: editable.banner.optional(),
}).strict();
const patchSchema = z.object({
  handle: z.string().optional(),
  displayName: editable.displayName.optional(),
  description: editable.description.optional(),
  about: editable.about.optional(),
  category: editable.category.optional(),
  type: editable.type.optional(),
  homeSpot: editable.homeSpot.optional(),
  rules: editable.rules.optional(),
  labels: editable.labels.optional(),
  icon: editable.icon.optional(),
  banner: editable.banner.optional(),
}).strict();

const parse = (schema, body) => {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) throw bad(TABLE_FIELDS, { fields: fieldErrors(parsed.error) });
  return parsed.data;
};

/** "Spot reviews!" → "spot_reviews". Keys stay unique within the Table. */
function normalizeLabels(labels) {
  const out = [];
  const seen = new Set();
  for (const l of labels) {
    let key = l.key || l.name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24);
    if (!key) key = 'label';
    let k = key;
    for (let i = 2; seen.has(k); i += 1) k = `${key.slice(0, 21)}_${i}`;
    seen.add(k);
    out.push({ key: k, name: l.name });
  }
  return out;
}

/** The PostMedia id for an icon / banner input, checked: uploaded by this person for this kind. */
async function mediaFor(user, input, kind) {
  const id = input.imageId ?? (input.url ? mediaIdFromUrl(input.url) : undefined);
  if (id === undefined) return undefined;
  if (id === null) return null;
  if (!isId(id)) throw bad('Upload the picture again.', { fields: { [kind === 'table_icon' ? 'icon' : 'banner']: 'Upload the picture again.' } });
  const media = await PostMedia.findOne({ _id: id, owner: user._id, kind: { $in: [kind, 'table_icon', 'table_banner'] } }, { _id: 1 }).lean();
  if (!media) throw bad('Upload the picture again.', { fields: { [kind === 'table_icon' ? 'icon' : 'banner']: 'That picture isn’t available. Upload it again.' } });
  return media._id;
}

async function homeSpotFields(spotId) {
  if (spotId === undefined) return {};
  if (spotId === null) return { homeSpot: null, homeBuilding: '' };
  const spot = await Spot.findById(spotId, { name: 1, note: 1 }).lean();
  if (!spot) throw bad(TABLE_FIELDS, { fields: { homeSpot: 'That spot isn’t available.' } });
  return { homeSpot: spot._id, homeBuilding: buildingKey(spot) };
}

// ------------------------------------------------------------------ create + check

tablesRouter.get('/check', requireAuth, checkLimit, async (req, res) => {
  const handle = typeof req.query.handle === 'string' ? req.query.handle.trim().replace(/^t\//i, '') : '';
  const problem = createHandleProblem(handle);
  if (problem) return res.json({ handle, available: false, reason: problem });
  const taken = await Table.exists({ handleLower: handle.toLowerCase() });
  res.json({ handle, available: !taken, reason: taken ? 'That name is taken.' : null });
});

tablesRouter.post('/', requireAuth, writeLimit, async (req, res) => {
  const d = parse(createSchema, req.body);
  const problem = createHandleProblem(d.handle);
  if (problem) throw bad(TABLE_FIELDS, { fields: { handle: problem } });
  if (await Table.exists({ handleLower: d.handle.toLowerCase() })) throw new HttpError(409, 'That name is taken.', { fields: { handle: 'That name is taken.' } });
  await assertUnderCap(Table, { owner: req.user._id }, TABLE_LIMITS.createPerDay, DAY, `You can create up to ${TABLE_LIMITS.createPerDay} Tables a day. Try again tomorrow.`);

  const icon = { color: d.icon?.color || 'blue', imageId: d.icon ? (await mediaFor(req.user, d.icon, 'table_icon')) ?? null : null };
  const banner = { color: d.banner?.color || 'blue', imageId: d.banner ? (await mediaFor(req.user, d.banner, 'table_banner')) ?? null : null };
  let table;
  try {
    table = await Table.create({
      handle: d.handle,
      displayName: d.displayName,
      description: d.description,
      about: d.about,
      category: d.category,
      type: d.type,
      ...(await homeSpotFields(d.homeSpot)),
      rules: d.rules,
      labels: d.labels ? normalizeLabels(d.labels) : DEFAULT_LABELS.map((l) => ({ ...l })),
      icon,
      banner,
      owner: req.user._id,
      memberCount: 1,
    });
  } catch (err) {
    if (err?.code === 11000) throw new HttpError(409, 'That name is taken.', { fields: { handle: 'That name is taken.' } });
    throw err;
  }
  let member;
  try {
    member = (await TableMember.create({ table: table._id, user: req.user._id, role: 'owner', status: 'active', canPost: true })).toObject();
  } catch (err) {
    await Table.deleteOne({ _id: table._id });
    throw err;
  }
  await logEvent(req.user, 'table_join', table, 'create');
  res.status(201).json({ table: await detail(req, table.toObject(), member) });
});

// ------------------------------------------------------------------ lists

const LIST_FILTER = { type: { $in: ['public', 'restricted'] }, status: 'active' };
const LIST_SORTS = {
  trending: { weeklyGrowth: -1, memberCount: -1, _id: -1 },
  popular: { memberCount: -1, _id: -1 },
  new: { createdAt: -1, _id: -1 },
};
const offsetOf = (cursor) => {
  const c = decodeCursor(cursor);
  return Number.isInteger(c?.o) && c.o > 0 && c.o < 10000 ? c.o : 0;
};

tablesRouter.get('/', async (req, res) => {
  const sort = LIST_SORTS[req.query.sort] ? req.query.sort : 'popular';
  const filter = { ...LIST_FILTER };
  if (req.query.category) {
    if (!TABLE_CATEGORIES.includes(req.query.category)) throw bad('Pick a category.');
    filter.category = req.query.category;
  }
  if (sort === 'trending') await refreshWeeklyGrowthIfStale();
  const offset = offsetOf(req.query.cursor);
  const rows = await Table.find(filter).sort(LIST_SORTS[sort]).skip(offset).limit(CAPS.pageSize + 1).lean();
  const page = rows.slice(0, CAPS.pageSize);
  res.json({
    tables: await tableCards(req.user, page),
    nextCursor: rows.length > CAPS.pageSize ? encodeCursor({ o: offset + CAPS.pageSize }) : null,
  });
});

tablesRouter.get('/trending', async (req, res) => {
  await refreshWeeklyGrowthIfStale();
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 5, 1), 20);
  const rows = await Table.find({ ...LIST_FILTER, isSystem: { $ne: true } }).sort(LIST_SORTS.trending).limit(limit).lean();
  res.json({ tables: await tableCards(req.user, rows) });
});

tablesRouter.get('/mine', requireAuth, async (req, res) => {
  const rows = await TableMember.find({ user: req.user._id, status: 'active' }, { table: 1 }).lean();
  const tables = await Table.find({ _id: { $in: rows.map((r) => r.table) }, status: { $ne: 'removed' } }).lean();
  tables.sort((a, b) => a.handleLower.localeCompare(b.handleLower));
  res.json({ tables: await tableCards(req.user, tables) });
});

/**
 * "Tables you might like": Tables that share members with mine (member overlap), Tables my friends are in, and class
 * Tables matching class tags I've posted with. Public and restricted only, never ones I'm in, asked for, invited to or
 * banned from. Topped up with popular Tables. Signed out: popular Tables.
 */
tablesRouter.get('/suggested', async (req, res) => {
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 6, 1), 20);
  const score = new Map(); // tableId → { s, reason }
  const add = (id, s, reason) => {
    const k = idStr(id);
    const cur = score.get(k) || { s: 0, reason: null, best: 0 };
    cur.s += s;
    if (s > cur.best) { cur.best = s; cur.reason = reason; }
    score.set(k, cur);
  };
  const exclude = new Set();
  if (req.user) {
    const mine = await TableMember.find({ user: req.user._id }, { table: 1, status: 1 }).lean();
    mine.forEach((m) => exclude.add(idStr(m.table)));
    const joined = mine.filter((m) => m.status === 'active').map((m) => m.table);

    const [overlap, friends, tags] = await Promise.all([
      (async () => {
        if (!joined.length) return [];
        const peers = await TableMember.find({ table: { $in: joined }, status: 'active', user: { $ne: req.user._id } }, { user: 1 }).sort({ joinedAt: -1 }).limit(1000).lean();
        if (!peers.length) return [];
        return TableMember.aggregate([
          { $match: { user: { $in: [...new Set(peers.map((p) => idStr(p.user)))].map((id) => new ObjectId(id)) }, status: 'active' } },
          { $group: { _id: '$table', n: { $sum: 1 } } },
          { $sort: { n: -1 } },
          { $limit: 100 },
        ]);
      })(),
      (async () => {
        const ids = await friendIdsOf(req.user._id);
        if (!ids.length) return [];
        return TableMember.aggregate([
          { $match: { user: { $in: ids.map((id) => new ObjectId(id)) }, status: 'active' } },
          { $group: { _id: '$table', n: { $sum: 1 } } },
          { $sort: { n: -1 } },
          { $limit: 100 },
        ]);
      })(),
      Post.distinct('classTagKey', { author: req.user._id, classTagKey: { $nin: ['', null] } }),
    ]);
    overlap.forEach((r) => add(r._id, Math.min(r.n, 10), 'Members of your Tables joined'));
    friends.forEach((r) => add(r._id, 3 * r.n, r.n === 1 ? '1 friend is a member' : `${r.n} friends are members`));
    if (tags.length) {
      const classTables = await Table.find({ ...LIST_FILTER, category: 'class' }, { handleLower: 1, nameSearch: 1 }).limit(500).lean();
      for (const t of classTables) {
        const flat = String(t.nameSearch || '').replace(/[^a-z0-9]/g, '');
        const tag = tags.find((k) => t.handleLower === k || flat.includes(k));
        if (tag) add(t._id, 8, 'Matches a class you posted about');
      }
    }
  }
  const candidates = [...score.keys()].filter((id) => !exclude.has(id));
  const found = candidates.length
    ? await Table.find({ _id: { $in: candidates.map((id) => new ObjectId(id)) }, ...LIST_FILTER, isSystem: { $ne: true } }).lean()
    : [];
  found.sort((a, b) => score.get(idStr(b)).s - score.get(idStr(a)).s || (b.memberCount || 0) - (a.memberCount || 0));
  const picked = found.slice(0, limit);
  const reasons = new Map(picked.map((t) => [idStr(t), score.get(idStr(t)).reason]));
  if (picked.length < limit) {
    const skip = [...exclude, ...picked.map(idStr)].map((id) => new ObjectId(id));
    const popular = await Table.find({ ...LIST_FILTER, isSystem: { $ne: true }, _id: { $nin: skip } }).sort(LIST_SORTS.popular).limit(limit - picked.length).lean();
    popular.forEach((t) => { picked.push(t); reasons.set(idStr(t), 'Popular on CalSpots'); });
  }
  res.json({ tables: await tableCards(req.user, picked, { reasons }) });
});

// ------------------------------------------------------------------ invites (mine)

tablesRouter.get('/invites', requireAuth, async (req, res) => {
  const rows = await TableMember.find({ user: req.user._id, status: 'invited' }).sort({ updatedAt: -1 }).limit(50).lean();
  const tables = new Map((await Table.find({ _id: { $in: rows.map((r) => r.table) }, status: { $ne: 'removed' } }).lean()).map((t) => [idStr(t), t]));
  const blocked = await blockedSetFor(req.user);
  const inviters = new Map((await cardsFor(req.user, rows.map((r) => r.invitedBy).filter(Boolean), { skip: blocked })).map((c) => [c.id, c]));
  res.json({
    invites: rows.filter((r) => tables.has(idStr(r.table))).map((r) => ({
      id: idStr(r),
      table: tableCard(tables.get(idStr(r.table)), req.user, { member: r }),
      invitedBy: r.invitedBy ? inviters.get(idStr(r.invitedBy)) || null : null,
      at: r.updatedAt,
    })),
  });
});

async function myInvite(req) {
  if (!isId(req.params.id)) throw notFound('That invite isn’t available anymore.');
  const row = await TableMember.findOne({ _id: req.params.id, user: req.user._id, status: 'invited' }).lean();
  const table = row ? await Table.findById(row.table).lean() : null;
  if (!row || !table || table.status === 'removed') throw notFound('That invite isn’t available anymore.');
  return { row, table };
}

tablesRouter.post('/invites/:id/accept', requireAuth, writeLimit, async (req, res) => {
  const { row, table } = await myInvite(req);
  const done = await TableMember.findOneAndUpdate({ _id: row._id, status: 'invited' }, { $set: { status: 'active', joinedAt: new Date() } }, { returnDocument: 'after' }).lean();
  if (!done) throw notFound('That invite isn’t available anymore.');
  await Table.updateOne({ _id: table._id }, { $inc: { memberCount: 1 } });
  await logEvent(req.user, 'table_join', table, 'invite');
  const t = await fresh(table._id);
  res.json({ membership: membershipView(done, t), table: tableCard(t, req.user, { member: done }) });
});

tablesRouter.post('/invites/:id/decline', requireAuth, writeLimit, async (req, res) => {
  const { row } = await myInvite(req);
  await TableMember.deleteOne({ _id: row._id, status: 'invited' });
  res.json({ ok: true });
});

// ------------------------------------------------------------------ one Table

tablesRouter.get('/:handle', async (req, res) => {
  const blocked = blockedSetFor(req.user); // starts now, alongside loading the Table
  blocked.catch(() => {});
  const { table, member } = await load(req);
  res.json({ table: await detail(req, table, member, blocked) });
});

tablesRouter.patch('/:handle', requireAuth, writeLimit, async (req, res) => {
  const { table, member } = await loadMod(req);
  const d = parse(patchSchema, req.body);
  if (d.handle !== undefined && d.handle.trim().replace(/^t\//i, '').toLowerCase() !== table.handleLower) {
    throw bad('Handles can’t be changed.', { fields: { handle: 'Handles can’t be changed.' } });
  }
  if (table.isSystem && d.type && d.type !== table.type) throw bad(`t/${table.handle} stays public.`, { fields: { type: `t/${table.handle} stays public.` } });
  const set = {};
  for (const k of ['displayName', 'description', 'about', 'category', 'type', 'rules']) if (d[k] !== undefined) set[k] = d[k];
  if (d.labels) set.labels = normalizeLabels(d.labels);
  Object.assign(set, await homeSpotFields(d.homeSpot));
  for (const [k, kind] of [['icon', 'table_icon'], ['banner', 'table_banner']]) {
    if (!d[k]) continue;
    if (d[k].color) set[`${k}.color`] = d[k].color;
    const media = await mediaFor(req.user, d[k], kind);
    if (media !== undefined) { set[`${k}.imageId`] = media; set[`${k}.url`] = null; }
  }
  if (!Object.keys(set).length) return res.json({ table: await detail(req, table, member) });
  // Mongoose recomputes nameSearch / initials in pre('validate'), so save through the document.
  const doc = await Table.findById(table._id);
  doc.set(set);
  if (set.displayName) doc.icon.initials = '';
  await doc.save();

  const fields = Object.keys(set).map((k) => k.split('.')[0]);
  const general = fields.filter((f) => !['rules', 'labels'].includes(f));
  const log = (action, f) => logModAction({ table, moderator: req.user._id, action, targetType: 'table', targetId: table._id, detail: { fields: [...new Set(f)] } });
  if (fields.includes('rules')) await log('edit_rules', ['rules']);
  if (fields.includes('labels')) await log('edit_labels', ['labels']);
  if (general.length) await log('edit_table', general);
  res.json({ table: await detail(req, doc.toObject(), member) });
});

/**
 * DELETE /api/tables/:handle { confirmHandle } (owner, or a site admin) → { ok, postsRemoved, postsKept }
 * Soft delete: the Table becomes status 'removed' (404 for everyone, like a missing one). Posts that are also in
 * other Tables drop this one and stay there; posts only in this Table get status 'removed' with removed.reason
 * "Table deleted" (kept, not erased). Memberships are kept too. Logged as a delete_table ModAction. t/general
 * (the system Table) can't be deleted.
 */
tablesRouter.delete('/:handle', requireAuth, writeLimit, async (req, res) => {
  const table = await tableByHandle(req.params.handle);
  if (!table || table.status === 'removed') throw notFoundTable();
  const member = await membershipOf(table._id, req.user._id);
  const admin = isSiteAdmin(req.user);
  if (!admin && !canView(table, req.user, member)) throw notFoundTable();
  if (table.isSystem) throw forbidden(`t/${table.handle} can’t be deleted.`);
  if (!admin && !actsAsOwner(table, req.user, member)) throw forbidden(`Only the owner of t/${table.handle} can delete it.`);
  const typed = String(req.body?.confirmHandle ?? '').trim().replace(/^t\//i, '').toLowerCase();
  if (!typed || typed !== table.handleLower) {
    throw bad('Type the Table’s handle to delete it.', { fields: { confirmHandle: `Type ${table.handle} exactly` } });
  }
  const by = req.user._id;
  const done = await softDeleteTable(table, by);
  if (!done) throw notFoundTable(); // deleted at the same moment by someone else
  await Report.updateMany({ targetType: 'table', targetId: table._id, status: 'open' }, { $set: { status: 'resolved', action: 'remove', resolvedBy: by, resolvedAt: new Date() } });
  await logModAction({
    table, moderator: by, action: 'delete_table', targetType: 'table', targetId: table._id,
    detail: { ...done, ...(admin && !actsAsOwner(table, req.user, member) ? { siteAdmin: true } : {}) },
  });
  res.json({ ok: true, ...done });
});

for (const kind of ['icon', 'banner']) {
  const colors = kind === 'icon' ? AVATAR_COLORS : BANNER_COLORS;
  const schema = imageInput(colors);
  tablesRouter.post(`/:handle/${kind}`, requireAuth, writeLimit, async (req, res) => {
    const { table, member } = await loadMod(req);
    const d = parse(schema, req.body);
    const media = await mediaFor(req.user, d, `table_${kind}`);
    if (media === undefined && !d.color) throw bad('Upload a picture or pick a color.');
    const set = {};
    if (d.color) set[`${kind}.color`] = d.color;
    if (media !== undefined) { set[`${kind}.imageId`] = media; set[`${kind}.url`] = null; }
    await Table.updateOne({ _id: table._id }, { $set: set });
    await logModAction({ table, moderator: req.user._id, action: 'edit_table', targetType: 'table', targetId: table._id, detail: { fields: [kind] } });
    res.json({ table: await detail(req, await fresh(table._id), member) });
  });
  tablesRouter.delete(`/:handle/${kind}`, requireAuth, writeLimit, async (req, res) => {
    const { table, member } = await loadMod(req);
    await Table.updateOne({ _id: table._id }, { $set: { [`${kind}.imageId`]: null, [`${kind}.url`]: null } });
    await logModAction({ table, moderator: req.user._id, action: 'edit_table', targetType: 'table', targetId: table._id, detail: { fields: [kind] } });
    res.json({ table: await detail(req, await fresh(table._id), member) });
  });
}

// ------------------------------------------------------------------ posts of a Table

/**
 * PostCards come from the Discussion post serializer (lib/discussPosts.js `postCards(posts, viewer, { viewTable })`,
 * which also drops posts the viewer may not see); if that module isn't there, a minimal PostCard is built here from
 * the posting feature's threadViews.
 */
let postCardsImpl;
async function postCardsFor(viewer, posts, table) {
  if (postCardsImpl === undefined) {
    try {
      const mod = await import('../lib/discussPosts.js');
      postCardsImpl = typeof mod.postCards === 'function' ? mod.postCards : null;
    } catch {
      postCardsImpl = null;
    }
  }
  if (postCardsImpl) return postCardsImpl(posts, viewer, { viewTable: table._id });
  const views = await threadViews(viewer, posts);
  const labelOf = new Map((table.labels || []).map((l) => [l.key, l]));
  return views.map((v, i) => {
    const p = posts[i];
    const preview = bodyPreview(p.body);
    const l = labelOf.get(p.label);
    return {
      kind: 'post',
      id: v.id,
      type: p.type || 'thread',
      url: postUrl(table.handle, p._id),
      table: tableRef(table),
      tables: [tableRef(table)],
      label: l ? { key: l.key, name: l.name } : null,
      topic: v.topic,
      title: v.title,
      bodyPreview: preview.text,
      hasMoreBody: preview.more,
      classTag: v.classTag,
      photos: v.photos,
      spots: v.spots,
      spot: null,
      location: v.location,
      crosspostOf: null,
      author: v.author,
      isAnonymous: v.isAnonymous,
      isMine: v.isMine,
      score: v.score,
      commentCount: v.commentCount,
      shareCount: p.shareCount || 0,
      crosspostCount: p.crosspostCount || 0,
      myVote: v.myVote,
      saved: v.saved,
      hidden: false,
      following: false,
      pinned: (p.pinnedIn || []).some((id) => idStr(id) === idStr(table)),
      locked: !!p.lockedAt,
      answered: !!p.bestAnswer,
      bestAnswerId: p.bestAnswer ? idStr(p.bestAnswer) : null,
      status: p.status,
      edited: v.edited,
      createdAt: p.createdAt,
      lastActivityAt: p.lastActivityAt || p.createdAt,
    };
  });
}

const POST_SORT_FIELD = { hot: 'hotScore', new: 'createdAt', top: 'score', rising: 'risingScore' };

tablesRouter.get('/:handle/posts', async (req, res) => {
  // What the viewer may see loads alongside the Table itself (none of it depends on which Table).
  const viewerParts = Promise.all([
    blockedSetFor(req.user),
    req.user ? PostHide.find({ user: req.user._id }, { post: 1 }).lean().then((r) => r.map((x) => x.post)) : [],
    hiddenTableIds(req.user),
  ]);
  viewerParts.catch(() => {});
  const { table } = await load(req);
  const sort = TABLE_POST_SORTS.includes(req.query.sort) ? req.query.sort : 'hot';
  const time = TIME_WINDOWS.includes(req.query.time) ? req.query.time : 'all';
  const field = POST_SORT_FIELD[sort];
  const [blocked, hidden, hiddenTables] = await viewerParts;
  const others = hiddenTables.filter((id) => idStr(id) !== idStr(table));
  const filter = { tables: table._id, status: 'active' };
  const and = [];
  if (others.length) and.push({ tables: { $nin: others } });
  if (blocked.size) and.push(notBlockedFilter(blocked)); // named posts only: anonymous ones always show
  const noInactive = await hideInactiveNewSpots();
  if (noInactive) and.push(noInactive);
  if (hidden.length) filter._id = { $nin: hidden };
  if (req.query.label) filter.label = String(req.query.label).slice(0, 24);
  if (sort === 'top') {
    const start = timeWindowStart(time);
    if (start) filter.createdAt = { $gte: start };
  }
  if (sort === 'rising') {
    filter.createdAt = { $gte: new Date(Date.now() - RISING_MAX_AGE_HOURS * 3600 * 1000) };
    // Stored risingScore is only refreshed by this (cached 60 s); without it a Table page could show stale order.
    const { risingScores } = await import('../lib/discussFeed.js');
    await risingScores();
  }

  const cursor = decodeCursor(req.query.cursor);
  const first = !cursor;
  const pinnedQuery = first && !req.query.label
    ? (() => {
      const { createdAt, ...base } = filter; // eslint-disable-line no-unused-vars
      return Post.find({ ...base, pinnedIn: table._id, ...(and.length ? { $and: [...and] } : {}) }).sort({ updatedAt: -1 }).limit(TABLE_LIMITS.pinsPerTable).lean();
    })()
    : [];
  if (cursor && isId(cursor.id) && cursor.v !== undefined) {
    const v = field === 'createdAt' ? new Date(cursor.v) : cursor.v;
    and.push({ $or: [{ [field]: { $lt: v } }, { [field]: v, _id: { $lt: new ObjectId(cursor.id) } }] });
  }
  if (and.length) filter.$and = and;
  // The pins and the page load together; the page reads a few extra rows so leaving the pins out still fills it.
  const extra = first && !req.query.label ? TABLE_LIMITS.pinsPerTable : 0;
  const [pinned, fetched] = await Promise.all([pinnedQuery, Post.find(filter).sort({ [field]: -1, _id: -1 }).limit(FEED_PAGE_SIZE + 1 + extra).lean()]);
  const pinnedIds = new Set(pinned.map(idStr));
  const rows = fetched.filter((p) => !pinnedIds.has(idStr(p)));
  const page = rows.slice(0, FEED_PAGE_SIZE);
  const last = page[page.length - 1];
  const nextCursor = rows.length > FEED_PAGE_SIZE && last
    ? encodeCursor({ v: field === 'createdAt' ? new Date(last.createdAt).getTime() : last[field] ?? 0, id: idStr(last) })
    : null;
  const cards = await postCardsFor(req.user, [...pinned, ...page], table);
  cards.forEach((c) => { if (pinnedIds.has(c.id)) c.pinned = true; });
  res.json({ items: cards, nextCursor });
});

// ------------------------------------------------------------------ membership

tablesRouter.post('/:handle/membership', requireAuth, writeLimit, async (req, res) => {
  const table = await tableByHandle(req.params.handle);
  // A private Table answers like a missing one: "requested" either way, so nobody learns it exists.
  const requested = () => res.status(202).json({ requested: true, membership: null });
  if (!table || table.status === 'removed') {
    if (HANDLE_RE.test(String(req.params.handle))) return requested();
    throw notFoundTable();
  }
  const member = await membershipOf(table._id, req.user._id);
  if (isBanActive(member)) {
    if (table.type === 'private') return requested();
    throw new HttpError(403, member.banUntil ? `You’re banned from t/${table.handle} until ${new Date(member.banUntil).toDateString()}.` : `You’re banned from t/${table.handle}.`, { code: 'banned', banUntil: member.banUntil });
  }
  if (member?.status === 'active') return res.json({ membership: membershipView(member, table), table: tableCard(table, req.user, { member }) });
  if (table.status !== 'active') throw forbidden(`t/${table.handle} isn’t taking new members right now.`);

  if (member?.status === 'invited' || table.type !== 'private') {
    const row = await TableMember.findOneAndUpdate(
      { table: table._id, user: req.user._id, status: { $in: ['invited', 'pending'] } },
      { $set: { status: 'active', joinedAt: new Date() } },
      { returnDocument: 'after' }
    ).lean() || await (async () => {
      try {
        return (await TableMember.create({ table: table._id, user: req.user._id, role: 'member', status: 'active' })).toObject();
      } catch (err) {
        if (err?.code === 11000) return TableMember.findOne({ table: table._id, user: req.user._id }).lean();
        throw err;
      }
    })();
    if (row.status !== 'active') return requested();
    await Table.updateOne({ _id: table._id }, { $inc: { memberCount: 1 } });
    await logEvent(req.user, 'table_join', table);
    const t = await fresh(table._id);
    return res.status(201).json({ membership: membershipView(row, t), table: tableCard(t, req.user, { member: row }) });
  }
  // Private: a join request for the moderators.
  if (!member) {
    await assertUnderCap(TableMember, { user: req.user._id, status: 'pending' }, CAPS.requestsPerDay, DAY, 'You’ve asked to join a lot of Tables today. Try again tomorrow.');
    try {
      await TableMember.create({ table: table._id, user: req.user._id, role: 'member', status: 'pending' });
    } catch (err) {
      if (err?.code !== 11000) throw err;
    }
  }
  return requested();
});

tablesRouter.delete('/:handle/membership', requireAuth, writeLimit, async (req, res) => {
  const table = await tableByHandle(req.params.handle);
  if (!table) throw notFoundTable();
  const member = await membershipOf(table._id, req.user._id);
  if (!member) {
    if (table.type === 'private' || table.status === 'removed') throw notFoundTable();
    return res.json({ membership: null });
  }
  if (member.status === 'banned') throw forbidden(`You’re banned from t/${table.handle}.`);
  if (member.role === 'owner' && member.status === 'active') throw bad(`You own t/${table.handle}, so you can’t leave it.`);
  await TableMember.deleteOne({ _id: member._id });
  if (member.status === 'active') {
    await Table.updateOne({ _id: table._id, memberCount: { $gt: 0 } }, { $inc: { memberCount: -1 } });
    await logEvent(req.user, 'table_leave', table);
  }
  res.json({ membership: null });
});

const notifySchema = z.object({ notifyLevel: z.enum(NOTIFY_LEVELS, { error: 'Pick all, popular or none' }) }).strict();
tablesRouter.patch('/:handle/membership', requireAuth, writeLimit, async (req, res) => {
  const { table, member } = await load(req);
  const d = parse(notifySchema, req.body);
  if (member?.status !== 'active') throw bad(`Join t/${table.handle} first.`);
  const row = await TableMember.findOneAndUpdate({ _id: member._id }, { $set: { notifyLevel: d.notifyLevel } }, { returnDocument: 'after' }).lean();
  res.json({ membership: membershipView(row, table) });
});

const usernamesSchema = z.object({ usernames: z.array(z.string().trim().min(1).max(40)).min(1, 'Add at least one person').max(20, 'Invite up to 20 people at a time') }).strict();
const usernameKey = (u) => String(u).trim().replace(/^@/, '').toLowerCase();

tablesRouter.post('/:handle/invites', requireAuth, writeLimit, async (req, res) => {
  const { table } = await loadMod(req);
  const d = parse(usernamesSchema, req.body);
  await assertUnderCap(ModAction, { table: table._id, moderator: req.user._id, action: 'invite' }, CAPS.invitesPerDay, DAY, 'You’ve sent a lot of invites today. Try again tomorrow.');
  const names = [...new Set(d.usernames.map(usernameKey))];
  const users = await User.find({ usernameLower: { $in: names }, deactivatedAt: null });
  const byName = new Map(users.map((u) => [u.usernameLower, u]));
  const blocked = await blockedSetFor(req.user);
  const invited = [];
  const skipped = [];
  for (const name of names) {
    const u = byName.get(name);
    if (!u || blocked.has(idStr(u))) { skipped.push({ username: name, reason: 'not_found' }); continue; }
    const row = await membershipOf(table._id, u._id);
    if (row?.status === 'active') { skipped.push({ username: u.username, reason: 'member' }); continue; }
    if (row?.status === 'banned') { skipped.push({ username: u.username, reason: 'banned' }); continue; }
    if (row?.status === 'invited') { skipped.push({ username: u.username, reason: 'already_invited' }); continue; }
    if (row?.status === 'pending') {
      // They already asked: an invite from a moderator approves the request.
      await TableMember.updateOne({ _id: row._id, status: 'pending' }, { $set: { status: 'active', joinedAt: new Date(), invitedBy: req.user._id } });
      await Table.updateOne({ _id: table._id }, { $inc: { memberCount: 1 } });
      await logModAction({ table, moderator: req.user._id, action: 'approve_member', targetType: 'user', targetId: u._id });
      await notifyPerson(u, req.user, 'table_request_approved', { title: `You’re in t/${table.handle}`, body: `${displayNameOf(req.user)} approved your request to join ${table.displayName}.`, link: `/t/${table.handle}` });
      invited.push(u.username);
      continue;
    }
    try {
      await TableMember.create({ table: table._id, user: u._id, role: 'member', status: 'invited', invitedBy: req.user._id });
    } catch (err) {
      if (err?.code === 11000) { skipped.push({ username: u.username, reason: 'already_invited' }); continue; }
      throw err;
    }
    await logModAction({ table, moderator: req.user._id, action: 'invite', targetType: 'user', targetId: u._id });
    await notifyPerson(u, req.user, 'table_mod_invite', { title: `${displayNameOf(req.user)} invited you to t/${table.handle}`, body: table.description || table.displayName, link: '/discuss/tables?invites=1' });
    invited.push(u.username);
  }
  res.json({ invited, skipped });
});

tablesRouter.get('/:handle/requests', requireAuth, async (req, res) => {
  const { table } = await loadMod(req);
  const rows = await TableMember.find({ table: table._id, status: 'pending' }).sort({ createdAt: 1 }).limit(200).lean();
  const blocked = await blockedSetFor(req.user);
  const cards = new Map((await cardsFor(req.user, rows.map((r) => r.user), { skip: blocked })).map((c) => [c.id, c]));
  res.json({ requests: rows.filter((r) => cards.has(idStr(r.user))).map((r) => ({ id: idStr(r), user: cards.get(idStr(r.user)), requestedAt: r.createdAt })) });
});

async function pendingRow(table, userId) {
  if (!isId(userId)) throw notFound('That request isn’t there anymore.');
  const row = await TableMember.findOne({ table: table._id, user: userId, status: 'pending' }).lean();
  if (!row) throw notFound('That request isn’t there anymore.');
  return row;
}

tablesRouter.post('/:handle/requests/:userId/approve', requireAuth, writeLimit, async (req, res) => {
  const { table } = await loadMod(req);
  const row = await pendingRow(table, req.params.userId);
  const done = await TableMember.findOneAndUpdate({ _id: row._id, status: 'pending' }, { $set: { status: 'active', joinedAt: new Date() } }, { returnDocument: 'after' }).lean();
  if (!done) throw notFound('That request isn’t there anymore.');
  await Table.updateOne({ _id: table._id }, { $inc: { memberCount: 1 } });
  await logModAction({ table, moderator: req.user._id, action: 'approve_member', targetType: 'user', targetId: row.user });
  await notifyPerson(row.user, req.user, 'table_request_approved', {
    title: `You’re in t/${table.handle}`, body: `Your request to join ${table.displayName} was approved.`, link: `/t/${table.handle}`,
  });
  res.json({ ok: true, membership: membershipView(done, table) });
});

tablesRouter.post('/:handle/requests/:userId/decline', requireAuth, writeLimit, async (req, res) => {
  const { table } = await loadMod(req);
  const row = await pendingRow(table, req.params.userId);
  await TableMember.deleteOne({ _id: row._id, status: 'pending' });
  await logModAction({ table, moderator: req.user._id, action: 'decline_member', targetType: 'user', targetId: row.user });
  res.json({ ok: true });
});

/** Restricted Tables: approve (POST) or revoke (DELETE) a poster. Approving someone who hasn't joined adds them. */
async function setPoster(req, res, allow) {
  const { table } = await loadMod(req);
  if (table.type !== 'restricted') throw bad('Only restricted Tables approve posters. Everyone who can see this Table can post.');
  if (!isId(req.params.userId)) throw notFound('There’s no CalSpots profile with that username.');
  const user = await User.findOne({ _id: req.params.userId, deactivatedAt: null }, { _id: 1 }).lean();
  if (!user) throw notFound('There’s no CalSpots profile with that username.');
  const row = await applyPoster(table, user._id, allow);
  await logModAction({ table, moderator: req.user._id, action: allow ? 'approve_poster' : 'revoke_poster', targetType: 'user', targetId: user._id });
  res.json({ ok: true, membership: membershipView(row, table) });
}

async function applyPoster(table, userId, allow) {
  const row = await membershipOf(table._id, userId);
  if (isBanActive(row)) throw bad('Unban them first.');
  if (row?.status === 'active') {
    return TableMember.findOneAndUpdate({ _id: row._id }, { $set: { canPost: allow } }, { returnDocument: 'after' }).lean();
  }
  if (!allow) return row ? { ...row, canPost: false } : null;
  const updated = await TableMember.findOneAndUpdate(
    { table: table._id, user: userId },
    { $set: { status: 'active', canPost: true, joinedAt: new Date() }, $setOnInsert: { role: 'member' } },
    { upsert: true, returnDocument: 'after' }
  ).lean();
  await Table.updateOne({ _id: table._id }, { $inc: { memberCount: 1 } });
  return updated;
}

tablesRouter.post('/:handle/posters/:userId', requireAuth, writeLimit, (req, res) => setPoster(req, res, true));
tablesRouter.delete('/:handle/posters/:userId', requireAuth, writeLimit, (req, res) => setPoster(req, res, false));

tablesRouter.get('/:handle/members', async (req, res) => {
  const { table, member } = await load(req);
  const banned = req.query.status === 'banned';
  if (banned && !canModerate(table, req.user, member)) throw forbidden(`Only moderators of t/${table.handle} can see bans.`);
  const filter = { table: table._id, status: banned ? 'banned' : 'active' };
  if (!banned && ['owner', 'moderator', 'member'].includes(req.query.role)) filter.role = req.query.role;
  const blocked = await blockedSetFor(req.user);
  if (blocked.size) filter.user = { $nin: [...blocked].map((id) => new ObjectId(id)) };
  const offset = offsetOf(req.query.cursor);
  const rows = await TableMember.find(filter).sort({ joinedAt: -1, _id: -1 }).skip(offset).limit(CAPS.membersPage + 1).lean();
  const page = rows.slice(0, CAPS.membersPage);
  const cards = new Map((await cardsFor(req.user, page.map((r) => r.user))).map((c) => [c.id, c]));
  const now = new Date();
  res.json({
    members: page.filter((r) => cards.has(idStr(r.user)) && (!banned || isBanActive(r, now))).map((r) => ({
      ...cards.get(idStr(r.user)),
      role: r.role,
      joinedAt: r.joinedAt,
      canPost: table.type !== 'restricted' || r.role !== 'member' || !!r.canPost,
      ...(banned ? { banUntil: r.banUntil, banReason: r.banReason || '' } : {}),
    })),
    nextCursor: rows.length > CAPS.membersPage ? encodeCursor({ o: offset + CAPS.membersPage }) : null,
  });
});

// ------------------------------------------------------------------ moderation

/** Posts and comments of this Table that were reported or auto-hidden, with report reasons. */
tablesRouter.get('/:handle/mod/queue', requireAuth, async (req, res) => {
  const { table } = await loadMod(req);
  const flagged = { $or: [{ reportCount: { $gt: 0 } }, { status: 'hidden' }] };
  const posts = await Post.find({ tables: table._id, status: { $in: ['active', 'hidden'] }, ...flagged }).sort({ reportCount: -1, createdAt: -1 }).limit(100).lean();
  const comments = await Comment.find({ post: { $ne: null }, status: { $in: ['active', 'hidden'] }, ...flagged }).sort({ reportCount: -1, createdAt: -1 }).limit(500).lean();
  const parents = new Map((await Post.find({ _id: { $in: comments.map((c) => c.post) }, tables: table._id }, { title: 1, tables: 1 }).lean()).map((p) => [idStr(p), p]));
  const inTable = comments.filter((c) => parents.has(idStr(c.post))).slice(0, 100);

  const reports = await Report.aggregate([
    { $match: { status: 'open', $or: [{ targetType: 'thread', targetId: { $in: posts.map((p) => p._id) } }, { targetType: 'comment', targetId: { $in: inTable.map((c) => c._id) } }] } },
    { $group: { _id: { t: '$targetType', id: '$targetId' }, reasons: { $push: '$reason' }, notes: { $push: { reason: '$reason', note: '$note', at: '$createdAt' } }, last: { $max: '$createdAt' } } },
  ]);
  const byTarget = new Map(reports.map((r) => [`${r._id.t}:${idStr(r._id.id)}`, r]));
  const authors = [...posts.filter((p) => !p.isAnonymous && p.author), ...inTable.filter((c) => !c.isAnonymous)].map((x) => x.author);
  const cards = new Map((await cardsFor(req.user, authors)).map((c) => [c.id, c]));
  const reportInfo = (key) => {
    const r = byTarget.get(key);
    const reasons = {};
    (r?.reasons || []).forEach((x) => { reasons[x] = (reasons[x] || 0) + 1; });
    return { reasons, notes: (r?.notes || []).filter((n) => n.note), lastReportedAt: r?.last || null };
  };
  // Moderators never see who wrote anonymous content.
  const who = (x) => (x.isAnonymous ? { ...ANONYMOUS } : cards.get(idStr(x.author)) || { anonymous: false, deleted: true, name: 'Deleted user' });
  const items = [
    ...posts.map((p) => ({
      kind: 'post', id: idStr(p), title: p.title, text: snippet(p.body, 280), author: who(p), status: p.status,
      reportCount: p.reportCount || 0, ...reportInfo(`thread:${idStr(p)}`),
      post: { id: idStr(p), title: p.title, url: postUrl(table.handle, p._id) }, createdAt: p.createdAt,
    })),
    ...inTable.map((c) => {
      const parent = parents.get(idStr(c.post));
      return {
        kind: 'comment', id: idStr(c), title: '', text: snippet(c.text, 280), author: who(c), status: c.status,
        reportCount: c.reportCount || 0, ...reportInfo(`comment:${idStr(c)}`),
        post: { id: idStr(parent), title: parent.title, url: postUrl(table.handle, parent._id) }, createdAt: c.createdAt,
      };
    }),
  ].sort((a, b) => b.reportCount - a.reportCount || new Date(b.lastReportedAt || b.createdAt) - new Date(a.lastReportedAt || a.createdAt));
  const requests = table.type === 'private' ? await TableMember.countDocuments({ table: table._id, status: 'pending' }) : 0;
  res.json({ items, requests });
});

const MOD_ROUTE_ACTIONS = ['remove', 'restore', 'pin', 'unpin', 'lock', 'unlock', 'approve', 'ban', 'unban', 'approve_poster', 'revoke_poster'];
const TARGETS_FOR = {
  remove: ['post', 'comment'], restore: ['post', 'comment'], approve: ['post', 'comment'],
  pin: ['post'], unpin: ['post'], lock: ['post'], unlock: ['post'],
  ban: ['user'], unban: ['user'], approve_poster: ['user'], revoke_poster: ['user'],
};
const actionSchema = z.object({
  action: z.enum(MOD_ROUTE_ACTIONS, { error: 'Pick an action' }),
  targetType: z.preprocess((v) => (v === 'thread' ? 'post' : v), z.enum(['post', 'comment', 'user'], { error: 'Say what the action is on' })),
  targetId: idString,
  reason: z.preprocess(cleanLine, z.string().max(500, 'Keep the reason under 500 characters')).optional().default(''),
  banDays: z.number().int().min(0).max(MAX_BAN_DAYS).nullable().optional(),
}).strict();

const resolveReports = (targetType, targetId, action, by) => Report.updateMany(
  { targetType, targetId, status: 'open' },
  { $set: { status: 'resolved', action, resolvedBy: by, resolvedAt: new Date() } }
);

async function moderatePost(req, table, d) {
  const post = await Post.findOne({ _id: d.targetId, tables: table._id }).lean();
  if (!post) throw notFound(`That post isn’t in t/${table.handle}.`);
  if (post.status === 'deleted') throw bad('The author deleted this post.');
  const now = new Date();
  const by = req.user._id;
  let update;
  switch (d.action) {
    case 'remove':
      update = { $set: { status: 'removed', removed: { by, reason: d.reason, at: now } }, $pull: { pinnedIn: table._id } };
      break;
    case 'restore':
    case 'approve':
      update = { $set: { status: 'active', removed: null, reportCount: 0 } };
      break;
    case 'pin': {
      if (post.status !== 'active') throw bad('Only visible posts can be pinned.');
      const already = (post.pinnedIn || []).some((id) => idStr(id) === idStr(table));
      if (!already && (await Post.countDocuments({ pinnedIn: table._id, status: 'active' })) >= TABLE_LIMITS.pinsPerTable) {
        throw bad(`You can pin up to ${TABLE_LIMITS.pinsPerTable} posts. Unpin one first.`);
      }
      update = { $addToSet: { pinnedIn: table._id } };
      break;
    }
    case 'unpin': update = { $pull: { pinnedIn: table._id } }; break;
    case 'lock': update = { $set: { lockedAt: now, lockedBy: by } }; break;
    case 'unlock': update = { $set: { lockedAt: null, lockedBy: null } }; break;
    default: throw bad('Pick an action.');
  }
  const after = await Post.findOneAndUpdate({ _id: post._id }, update, { returnDocument: 'after' }).lean();
  if (d.action === 'remove') await resolveReports('thread', post._id, 'remove', by);
  if (d.action === 'restore' || d.action === 'approve') await resolveReports('thread', post._id, 'restore', by);
  await logModAction({ table, moderator: by, action: d.action, targetType: 'post', targetId: post._id, reason: d.reason });
  if (d.action === 'remove' && post.author) {
    await notifyPerson(post.author, req.user, 'post_removed', {
      title: `Your post in t/${table.handle} was removed`,
      body: d.reason ? `“${snippet(post.title, 80)}”. Reason: ${d.reason}` : `“${snippet(post.title, 80)}” was removed by the moderators.`,
      link: postUrl(table.handle, post._id),
    });
  }
  return {
    id: idStr(after), status: after.status, removed: after.removed ? { reason: after.removed.reason, at: after.removed.at } : null,
    pinned: (after.pinnedIn || []).some((id) => idStr(id) === idStr(table)), locked: !!after.lockedAt,
  };
}

async function moderateComment(req, table, d) {
  const comment = await Comment.findById(d.targetId).lean();
  const post = comment?.post ? await Post.findOne({ _id: comment.post, tables: table._id }, { title: 1 }).lean() : null;
  if (!comment || !post) throw notFound(`That comment isn’t in t/${table.handle}.`);
  if (comment.status === 'deleted') throw bad('The author deleted this comment.');
  const by = req.user._id;
  const set = d.action === 'remove'
    ? { status: 'removed', removed: { by, reason: d.reason, at: new Date() } }
    : { status: 'active', removed: null, reportCount: 0 };
  const after = await Comment.findOneAndUpdate({ _id: comment._id }, { $set: set }, { returnDocument: 'after' }).lean();
  await resolveReports('comment', comment._id, d.action === 'remove' ? 'remove' : 'restore', by);
  await recountPost(post._id);
  await logModAction({ table, moderator: by, action: d.action, targetType: 'comment', targetId: comment._id, reason: d.reason });
  if (d.action === 'remove') {
    await notifyPerson(comment.author, req.user, 'post_removed', {
      title: `Your comment in t/${table.handle} was removed`,
      body: d.reason ? `On “${snippet(post.title, 80)}”. Reason: ${d.reason}` : `On “${snippet(post.title, 80)}”.`,
      link: `${postUrl(table.handle, post._id)}?comment=${idStr(comment)}`,
    });
  }
  return { id: idStr(after), status: after.status, removed: after.removed ? { reason: after.removed.reason, at: after.removed.at } : null };
}

async function moderateUser(req, table, member, d) {
  const user = await User.findById(d.targetId, { _id: 1, deactivatedAt: 1 }).lean();
  if (!user) throw notFound('There’s no CalSpots profile with that username.');
  const by = req.user._id;
  if (d.action === 'approve_poster' || d.action === 'revoke_poster') {
    if (table.type !== 'restricted') throw bad('Only restricted Tables approve posters.');
    const allow = d.action === 'approve_poster';
    const row = await applyPoster(table, user._id, allow);
    await logModAction({ table, moderator: by, action: d.action, targetType: 'user', targetId: user._id, reason: d.reason });
    return { id: idStr(user), membership: membershipView(row, table) };
  }
  if (d.action === 'unban') {
    if (!(await unbanMember(table, user._id, { by, reason: d.reason }))) throw bad('They aren’t banned.');
    return { id: idStr(user), membership: null };
  }
  // ban
  if (idStr(user) === idStr(req.user)) throw bad('You can’t ban yourself.');
  const target = await membershipOf(table._id, user._id);
  if (target?.role === 'owner' && target.status === 'active') throw forbidden('The owner can’t be banned.');
  if (target?.role === 'moderator' && target.status === 'active' && !actsAsOwner(table, req.user, member)) throw forbidden('Only the owner can ban a moderator.');
  const row = await banMember(table, user._id, { by, days: d.banDays || null, reason: d.reason });
  return { id: idStr(user), membership: membershipView(row, table) };
}

tablesRouter.post('/:handle/mod/actions', requireAuth, writeLimit, async (req, res) => {
  const { table, member } = await loadMod(req);
  const d = parse(actionSchema, req.body);
  if (!TARGETS_FOR[d.action].includes(d.targetType)) throw bad(`“${d.action}” works on ${TARGETS_FOR[d.action].join(' or ')}s.`);
  let target;
  if (d.targetType === 'post') target = await moderatePost(req, table, d);
  else if (d.targetType === 'comment') target = await moderateComment(req, table, d);
  else target = await moderateUser(req, table, member, d);
  res.json({ ok: true, action: d.action, targetType: d.targetType, target });
});

tablesRouter.get('/:handle/mod/log', requireAuth, async (req, res) => {
  const { table } = await loadMod(req);
  const filter = { table: table._id };
  const c = decodeCursor(req.query.cursor);
  if (c && typeof c.v === 'number' && isId(c.id)) {
    filter.$or = [{ createdAt: { $lt: new Date(c.v) } }, { createdAt: new Date(c.v), _id: { $lt: new ObjectId(c.id) } }];
  }
  const rows = await ModAction.find(filter).sort({ createdAt: -1, _id: -1 }).limit(CAPS.logPage + 1).lean();
  const page = rows.slice(0, CAPS.logPage);
  const ids = (type) => page.filter((r) => r.targetType === type).map((r) => r.targetId);
  const removals = page.filter((r) => r.action === 'remove' && (r.targetType === 'post' || r.targetType === 'comment'));
  const [mods, posts, comments, users, restores] = await Promise.all([
    cardsFor(req.user, page.map((r) => r.moderator)),
    Post.find({ _id: { $in: ids('post') } }, { title: 1, status: 1 }).lean(),
    Comment.find({ _id: { $in: ids('comment') } }, { text: 1, post: 1, status: 1 }).lean(),
    User.find({ _id: { $in: ids('user') } }, { username: 1 }).lean(),
    removals.length
      ? ModAction.find({ table: table._id, action: { $in: ['restore', 'approve'] }, targetId: { $in: removals.map((r) => r.targetId) } }, { targetId: 1, createdAt: 1 }).lean()
      : [],
  ]);
  // A removal is undone when the target was restored after it (by a mod, or brought back another way, e.g. by a
  // site admin: then it simply isn't removed any more). The client hides Restore on undone rows.
  const lastRestore = new Map();
  for (const r of restores) {
    const k = idStr(r.targetId);
    if (!lastRestore.has(k) || r.createdAt > lastRestore.get(k)) lastRestore.set(k, r.createdAt);
  }
  const statusOf = new Map([...posts, ...comments].map((x) => [idStr(x), x.status]));
  const undone = (r) => {
    if (r.action !== 'remove' || !(r.targetType === 'post' || r.targetType === 'comment')) return undefined;
    const k = idStr(r.targetId);
    const restoredLater = lastRestore.has(k) && lastRestore.get(k) >= r.createdAt;
    const status = statusOf.get(k);
    return restoredLater || (status !== undefined && status !== 'removed');
  };
  const modBy = new Map(mods.map((m) => [m.id, m]));
  const labels = new Map([
    ...posts.map((p) => [idStr(p), { label: p.title, url: postUrl(table.handle, p._id) }]),
    ...comments.map((x) => [idStr(x), { label: snippet(x.text, 80), url: x.post ? `${postUrl(table.handle, x.post)}?comment=${idStr(x)}` : null }]),
    ...users.map((u) => [idStr(u), { label: `@${u.username}`, url: `/u/${u.username}` }]),
  ]);
  const last = page[page.length - 1];
  res.json({
    actions: page.map((r) => ({
      id: idStr(r),
      action: r.action,
      targetType: r.targetType,
      targetId: idStr(r.targetId),
      target: r.targetType === 'table' ? { label: `t/${table.handle}`, url: `/t/${table.handle}` } : labels.get(idStr(r.targetId)) || { label: 'Deleted', url: null },
      reason: r.reason || '',
      detail: r.detail || null,
      moderator: modBy.get(idStr(r.moderator)) || null,
      createdAt: r.createdAt,
      ...(undone(r) !== undefined ? { undone: undone(r) } : {}),
    })),
    nextCursor: rows.length > CAPS.logPage && last ? encodeCursor({ v: new Date(last.createdAt).getTime(), id: idStr(last) }) : null,
  });
});

const modsSchema = z.object({
  add: z.array(z.string().trim().min(1).max(40)).max(20).optional().default([]),
  remove: z.array(z.string().trim().min(1).max(40)).max(20).optional().default([]),
}).strict();

tablesRouter.put('/:handle/moderators', requireAuth, writeLimit, async (req, res) => {
  const { table, member } = await load(req);
  if (!actsAsOwner(table, req.user, member)) throw forbidden(`Only the owner of t/${table.handle} can change its moderators.`);
  const d = parse(modsSchema, req.body);
  const lookup = async (list) => {
    const keys = list.map(usernameKey);
    const users = await User.find({ $or: [{ usernameLower: { $in: keys } }, { _id: { $in: keys.filter(isId).map((k) => new ObjectId(k)) } }], deactivatedAt: null });
    return keys.map((k) => [k, users.find((u) => u.usernameLower === k || idStr(u) === k) || null]);
  };
  const blocked = await blockedSetFor(req.user);
  const added = [];
  const removed = [];
  const skipped = [];
  for (const [key, u] of await lookup(d.add)) {
    if (!u || blocked.has(idStr(u))) { skipped.push({ username: key, reason: 'not_found' }); continue; }
    const row = await membershipOf(table._id, u._id);
    if (isBanActive(row)) { skipped.push({ username: u.username, reason: 'banned' }); continue; }
    if (row?.status === 'active' && row.role !== 'member') { skipped.push({ username: u.username, reason: row.role === 'owner' ? 'owner' : 'already_moderator' }); continue; }
    await TableMember.findOneAndUpdate(
      { table: table._id, user: u._id },
      { $set: { role: 'moderator', status: 'active', canPost: true, ...(row?.status === 'active' ? {} : { joinedAt: new Date() }) } },
      { upsert: true }
    );
    if (row?.status !== 'active') await Table.updateOne({ _id: table._id }, { $inc: { memberCount: 1 } });
    await logModAction({ table, moderator: req.user._id, action: 'add_moderator', targetType: 'user', targetId: u._id });
    await notifyPerson(u, req.user, 'table_mod_invite', {
      title: `You’re now a moderator of t/${table.handle}`, body: `${displayNameOf(req.user)} added you to the mod team of ${table.displayName}.`, link: `/t/${table.handle}/mod`,
    });
    added.push(u.username);
  }
  for (const [key, u] of await lookup(d.remove)) {
    if (!u) { skipped.push({ username: key, reason: 'not_found' }); continue; }
    const row = await membershipOf(table._id, u._id);
    if (row?.role === 'owner') throw bad('The owner can’t be removed from the moderators.');
    if (row?.role !== 'moderator') { skipped.push({ username: u.username, reason: 'not_moderator' }); continue; }
    await TableMember.updateOne({ _id: row._id }, { $set: { role: 'member' } });
    await logModAction({ table, moderator: req.user._id, action: 'remove_moderator', targetType: 'user', targetId: u._id });
    removed.push(u.username);
  }
  if (added.length) await recountMembers(table._id);
  const t = await fresh(table._id);
  const full = await detail(req, t, await membershipOf(table._id, req.user._id));
  res.json({ moderators: full.moderators, added, removed, skipped });
});

