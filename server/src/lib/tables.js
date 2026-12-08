import mongoose from 'mongoose';
import { isOfficialSource } from '../../../shared/spotSource.js';
import { Table, TableMember, ModAction, MOD_ACTIONS, handleProblem } from '../models/Table.js';
import { User } from '../models/User.js';
import { Post } from '../models/Post.js';
import { Spot } from '../models/Spot.js';
import { tableRef } from '../discuss/contract.js';
import { personCard, personCards } from './friends.js';
import { onlineUserIds, HttpError } from './groups.js';

/*
 * Tables (Discussion communities, t/handle): the permission helpers every Discussion module uses, plus the
 * TableCard / TableDetail serializers, bans and the mod log. docs/discussion-plan.md 1.1, 1.2, 1.6, 2.2, 2.3, 2.6.
 *
 * Who may do what (one place, so posts, comments, votes, feeds, search and profiles agree):
 *
 *   type        view (read posts, comments, counts)       post                                  comment / vote
 *   public      everyone                                  anyone signed in, not banned          anyone signed in, not banned
 *   restricted  everyone                                  owner, mods, approved posters          anyone signed in, not banned
 *   private     active members only (others: 404)         active members, not banned            active members, not banned
 *
 *   - A ban (TableMember status 'banned') blocks posting, commenting and voting in that Table. banUntil null = forever;
 *     an expired ban is lifted the next time membershipOf() reads it (the row is deleted: they may join again).
 *   - A Table a site admin removed (status 'removed') is gone for everyone (404); 'hidden' (waiting for review) can
 *     still be opened by its members, but leaves listings, feeds and search, and takes no new posts.
 *   - Private Tables answer exactly like a missing Table to non-members: callers use notFoundTable() for both.
 *
 * Every function takes lean documents or Mongoose docs; ids may be ObjectIds or strings.
 */

const { ObjectId } = mongoose.Types;
const idStr = (v) => (v == null ? null : String(v._id ?? v));
const toOid = (v) => (v instanceof ObjectId ? v : new ObjectId(idStr(v)));

export const TABLE_NOT_FOUND = 'That Table doesn’t exist, or you don’t have access to it.';
/** The 404 for a missing Table and for a private Table the viewer isn't in (same text, same code). */
export const notFoundTable = () => new HttpError(404, TABLE_NOT_FOUND, { code: 'not_found' });

const MOD_ROLES = new Set(['owner', 'moderator']);
export const isSiteAdmin = (user) => user?.role === 'admin';

// ------------------------------------------------------------------ handles

/** Words used as paths under /api/tables (GET /api/tables/check …), so no Table can be called them. */
export const ROUTE_HANDLES = ['check', 'mine', 'suggested', 'trending', 'invites'];

/** handleProblem() plus the route words above: the message to show, or null when the handle may be claimed. */
export function createHandleProblem(handle) {
  const p = handleProblem(handle);
  if (p) return p;
  return ROUTE_HANDLES.includes(String(handle).toLowerCase()) ? 'That name is reserved.' : null;
}

// ------------------------------------------------------------------ lookups

/** The Table for a handle (any case, with or without "t/"), or null. Lean. Removed Tables are returned too. */
export async function tableByHandle(handle) {
  const h = String(handle ?? '').trim().replace(/^t\//i, '').toLowerCase();
  if (!/^[a-z0-9_]{1,21}$/.test(h)) return null;
  return Table.findOne({ handleLower: h }).lean();
}

/**
 * A Table by handle together with one user's membership row, in one round trip (pages load both first).
 * Returns { table, member } (member null when signed out, not a member, or the ban expired: lifted as in
 * membershipOf); table null when there's no such Table.
 */
export async function tableWithMembership(handle, userId) {
  const h = String(handle ?? '').trim().replace(/^t\//i, '').toLowerCase();
  if (!/^[a-z0-9_]{1,21}$/.test(h)) return { table: null, member: null };
  if (!userId) return { table: await Table.findOne({ handleLower: h }).lean(), member: null };
  const [row] = await Table.aggregate([
    { $match: { handleLower: h } },
    { $limit: 1 },
    { $lookup: { from: TableMember.collection.name, as: '_member', let: { t: '$_id' }, pipeline: [{ $match: { $expr: { $eq: ['$table', '$$t'] }, user: toOid(userId) } }, { $limit: 1 }] } },
  ]);
  if (!row) return { table: null, member: null };
  const { _member: [member = null] = [], ...table } = row;
  if (member?.status === 'banned' && !isBanActive(member)) {
    await TableMember.deleteOne({ _id: member._id, status: 'banned' });
    return { table, member: null };
  }
  return { table, member };
}

/** A ban that is still running at `now` (banUntil null = forever). */
export function isBanActive(member, now = new Date()) {
  if (!member || member.status !== 'banned') return false;
  return !member.banUntil || new Date(member.banUntil).getTime() > now.getTime();
}

/**
 * The user's TableMember row (lean) in a Table, or null. Any status: active, pending, invited, banned.
 * An expired ban is lifted here: the row is deleted and null is returned (the person may join again).
 */
export async function membershipOf(tableId, userId) {
  if (!tableId || !userId) return null;
  const row = await TableMember.findOne({ table: toOid(tableId), user: toOid(userId) }).lean();
  if (row?.status === 'banned' && !isBanActive(row)) {
    await TableMember.deleteOne({ _id: row._id, status: 'banned' });
    return null;
  }
  return row;
}

/** Map tableId → TableMember row (lean) for one user and many Tables. Expired bans are left out (and lifted). */
export async function membershipsOf(userId, tableIds) {
  const out = new Map();
  if (!userId || !tableIds?.length) return out;
  const rows = await TableMember.find({ user: toOid(userId), table: { $in: tableIds.map(toOid) } }).lean();
  const expired = [];
  for (const r of rows) {
    if (r.status === 'banned' && !isBanActive(r)) expired.push(r._id);
    else out.set(idStr(r.table), r);
  }
  if (expired.length) await TableMember.deleteMany({ _id: { $in: expired }, status: 'banned' });
  return out;
}

// ------------------------------------------------------------------ permissions

const isActiveMember = (m) => !!m && m.status === 'active';

/** Owner or moderator (active). */
export const isMod = (member) => isActiveMember(member) && MOD_ROLES.has(member.role);
export const isOwner = (member) => isActiveMember(member) && member.role === 'owner';

/**
 * May the viewer read this Table's posts, comments, member list and counts?
 * Private: active members only (owner and mods are active members). Removed Tables: nobody.
 * Banned people can still read public and restricted Tables (not private ones).
 */
export function canView(table, viewer, member) {
  if (!table || table.status === 'removed') return false;
  if (table.type !== 'private') return true;
  return !!viewer?._id && isActiveMember(member) && idStr(member.user) === idStr(viewer);
}

/** May the viewer write a post in this Table? (restricted: approved posters, owner and mods; banned: never) */
export function canPost(table, viewer, member) {
  if (!viewer?._id || !table || table.status !== 'active') return false;
  if (isBanActive(member)) return false;
  if (member && idStr(member.user) !== idStr(viewer)) return false;
  if (table.type === 'public') return true;
  if (!isActiveMember(member)) return false;
  if (table.type === 'private') return true;
  return MOD_ROLES.has(member.role) || !!member.canPost; // restricted
}

/** May the viewer comment on (and vote in) posts of this Table? Like canView, plus signed in and not banned. */
export function canComment(table, viewer, member) {
  if (!viewer?._id || !table || table.status === 'removed') return false;
  if (isBanActive(member)) return false;
  return canView(table, viewer, member);
}
/** Votes follow the comment rule (banned people can't vote). */
export const canVote = canComment;

/**
 * May the viewer use this Table's mod tools? Its owner and moderators; site admins only on system Tables
 * (t/general has no owner). Everything else site admins do goes through /api/admin.
 */
export function canModerate(table, viewer, member) {
  if (!viewer?._id || !table || table.status === 'removed') return false;
  if (isMod(member) && idStr(member.user) === idStr(viewer)) return true;
  return !!table.isSystem && isSiteAdmin(viewer);
}

/**
 * Ids (ObjectIds) of the Tables whose posts may show up for the viewer in feeds, search and profiles:
 * every active public and restricted Table, plus private Tables the viewer is an active member of,
 * minus Tables the viewer is banned from. Signed out: public and restricted only.
 * Use it as `{ tables: { $in: ids } }` (a post is shown when any of its Tables is visible), or use
 * hiddenTableIds() for the (usually much shorter) complement with $nin.
 */
export async function visibleTableIds(viewer) {
  const [open, mine] = await Promise.all([
    Table.find({ type: { $in: ['public', 'restricted'] }, status: 'active' }, { _id: 1 }).lean(),
    viewer?._id ? TableMember.find({ user: viewer._id, status: { $in: ['active', 'banned'] } }, { table: 1, status: 1, banUntil: 1 }).lean() : [],
  ]);
  const banned = new Set(mine.filter((m) => isBanActive(m)).map((m) => idStr(m.table)));
  const ids = new Map(open.map((t) => [idStr(t), t._id]));
  const joined = mine.filter((m) => m.status === 'active').map((m) => m.table);
  if (joined.length) {
    const priv = await Table.find({ _id: { $in: joined }, type: 'private', status: 'active' }, { _id: 1 }).lean();
    priv.forEach((t) => ids.set(idStr(t), t._id));
  }
  for (const b of banned) ids.delete(b);
  return [...ids.values()];
}

/**
 * The complement of visibleTableIds: Tables whose posts must not show for the viewer (private Tables they aren't
 * in, Tables they are banned from, hidden or removed Tables). Use as `{ tables: { $nin: ids } }` — note that $nin
 * also drops a post that is in a visible and a hidden Table at once, which is what privacy wants.
 */
export async function hiddenTableIds(viewer) {
  const [closed, mine] = await Promise.all([
    Table.find({ $or: [{ type: 'private' }, { status: { $ne: 'active' } }] }, { _id: 1, type: 1, status: 1 }).lean(),
    viewer?._id ? TableMember.find({ user: viewer._id, status: { $in: ['active', 'banned'] } }, { table: 1, status: 1, banUntil: 1 }).lean() : [],
  ]);
  const activeIn = new Set(mine.filter((m) => m.status === 'active').map((m) => idStr(m.table)));
  const out = new Map();
  for (const t of closed) {
    if (t.status !== 'active' || !activeIn.has(idStr(t))) out.set(idStr(t), t._id);
  }
  for (const m of mine) if (isBanActive(m)) out.set(idStr(m.table), toOid(m.table));
  return [...out.values()];
}

/** Ids (ObjectIds) of the Tables the user is an active member of (any role). */
export async function joinedTableIds(userId) {
  if (!userId) return [];
  const rows = await TableMember.find({ user: toOid(userId), status: 'active' }, { table: 1 }).lean();
  return rows.map((r) => r.table);
}

/** Ids (strings) of the Tables the user moderates — for contract postView(ctx.moderatorOf). */
export async function moderatedTableIds(userId) {
  if (!userId) return new Set();
  const rows = await TableMember.find({ user: toOid(userId), status: 'active', role: { $in: [...MOD_ROLES] } }, { table: 1 }).lean();
  return new Set(rows.map((r) => idStr(r.table)));
}

// ------------------------------------------------------------------ serializers

/** contract Membership for the viewer's row (null when none). */
export function membershipView(member, table) {
  if (!member) return null;
  const banned = member.status === 'banned';
  return {
    role: member.role,
    status: member.status,
    notifyLevel: member.notifyLevel || 'popular',
    canPost: !banned && member.status === 'active' && (table?.type !== 'restricted' || MOD_ROLES.has(member.role) || !!member.canPost),
    banUntil: banned && member.banUntil ? new Date(member.banUntil).toISOString() : null,
    inviteId: member.status === 'invited' ? idStr(member) : null,
  };
}

/**
 * contract TableCard. Call only for Tables the viewer may see (canView, or a pending / invited private Table the
 * caller deliberately shows to that person). `member`: the viewer's row (or null). onlineCount: the cached count
 * unless `online` is given. `reason`: why it was suggested.
 */
export function tableCard(table, viewer, { member = null, online, reason } = {}) {
  const card = {
    ...tableRef(table),
    description: table.description || '',
    category: table.category || 'other',
    memberCount: table.memberCount || 0,
    onlineCount: online ?? table.onlineCount ?? 0,
    membership: viewer?._id ? membershipView(member, table) : null,
  };
  if (reason) card.reason = reason;
  return card;
}

/** TableCards for many Tables at once (one membership query). `reasons`: Map tableId → reason. */
export async function tableCards(viewer, tables, { reasons } = {}) {
  if (!tables.length) return [];
  const members = viewer?._id ? await membershipsOf(viewer._id, tables.map((t) => t._id)) : new Map();
  return tables.map((t) => tableCard(t, viewer, { member: members.get(idStr(t)) || null, reason: reasons?.get(idStr(t)) }));
}

const USER_CARD_FIELDS = { username: 1, firstName: 1, lastName: 1, displayName: 1, avatar: 1, major: 1, gradYear: 1, settings: 1, deactivatedAt: 1, blocked: 1 };

/** PersonCards for user ids, in the given order, skipping deactivated / missing users and `skip` ids. */
export async function cardsFor(viewer, ids, { skip = new Set() } = {}) {
  const uniq = [...new Set(ids.map(idStr))].filter((id) => !skip.has(id));
  if (!uniq.length) return [];
  const users = await User.find({ _id: { $in: uniq.map(toOid) }, deactivatedAt: null }, USER_CARD_FIELDS).lean();
  const byId = new Map(users.map((u) => [idStr(u), u]));
  const ordered = uniq.map((id) => byId.get(id)).filter(Boolean);
  if (!viewer?._id) return ordered.map((u) => personCard(u));
  return personCards(viewer._id, ordered);
}

/**
 * Live online count: active members with a socket connected in the last 60 s who let others see that
 * (privacy.showOnline), like the groups code. Caches the value on Table.onlineCount. Caps the lookup at 5000 members.
 */
export async function liveOnlineCount(table) {
  // Members and their privacy settings in one round trip.
  const users = await TableMember.aggregate([
    { $match: { table: toOid(table), status: 'active' } },
    { $sort: { joinedAt: -1 } },
    { $limit: 5000 },
    { $lookup: { from: User.collection.name, localField: 'user', foreignField: '_id', as: 'u', pipeline: [{ $match: { deactivatedAt: null } }, { $project: { settings: 1 } }] } },
    { $unwind: '$u' },
    { $replaceRoot: { newRoot: '$u' } },
  ]);
  if (!users.length) return 0;
  const n = (await onlineUserIds(users)).size;
  if (n !== table.onlineCount) { // the cache is best effort: don't make the page wait for the write
    Table.updateOne({ _id: table._id }, { $set: { onlineCount: n } }).catch((err) => console.error('[tables] online count not cached:', err.message));
  }
  return n;
}

const spotRef = (s) => {
  if (!s) return null;
  const p = s.photos?.[0];
  return { id: idStr(s), name: s.name, category: s.category, isOfficial: isOfficialSource(s.source), photo: p ? { url: p.url, width: p.width ?? null, height: p.height ?? null } : null };
};

/**
 * contract TableDetail (GET /api/tables/:handle). `blocked`: Set (or a Promise of one) of ids blocked either way (left out of the
 * moderator list; a blocked owner still shows as null). Computes the live online count.
 */
export async function tableDetail(table, viewer, member, { blocked = new Set() } = {}) {
  const ownerId = table.owner ? idStr(table.owner) : null;
  // The moderator cards, the home spot and the live online count load side by side.
  const modCards = (async () => {
    const modRows = await TableMember.find({ table: table._id, status: 'active', role: { $in: [...MOD_ROLES] } }, { user: 1, role: 1, joinedAt: 1 })
      .sort({ joinedAt: 1 }).limit(50).lean();
    const modIds = [ownerId, ...modRows.filter((r) => r.role !== 'owner').map((r) => idStr(r.user))].filter(Boolean);
    return cardsFor(viewer, modIds, { skip: await blocked });
  })();
  const [cards, spot, online] = await Promise.all([
    modCards,
    table.homeSpot ? Spot.findById(table.homeSpot, { name: 1, category: 1, source: 1, photos: { $slice: 1 } }).lean() : null,
    canView(table, viewer, member) ? liveOnlineCount(table) : 0,
  ]);
  const owner = ownerId ? cards.find((c) => c.id === ownerId) || null : null;
  const mod = canModerate(table, viewer, member);
  const viewable = canView(table, viewer, member);
  return {
    ...tableCard(table, viewer, { member, online }),
    about: table.about || '',
    banner: {
      url: table.banner?.url || (table.banner?.imageId ? `/api/media/${table.banner.imageId}` : null),
      color: table.banner?.color || 'blue',
    },
    rules: (table.rules || []).map((r) => ({ title: r.title, description: r.description || '' })),
    labels: (table.labels || []).map((l) => ({ key: l.key, name: l.name })),
    homeSpot: spotRef(spot),
    homeBuilding: table.homeBuilding || '',
    owner,
    moderators: cards,
    postCount: table.postCount || 0,
    weeklyGrowth: table.weeklyGrowth || 0,
    isSystem: !!table.isSystem,
    status: table.status || 'active',
    createdAt: new Date(table.createdAt).toISOString(),
    permissions: {
      canView: viewable,
      canPost: canPost(table, viewer, member),
      canComment: canComment(table, viewer, member),
      canModerate: mod,
      canEdit: mod,
      isOwner: isOwner(member) && idStr(member.user) === idStr(viewer),
    },
  };
}

// ------------------------------------------------------------------ mod log and bans

/**
 * Writes one ModAction. Every moderator action goes through here (routes/tables.js, routes/admin.js).
 * table: Table or id (null for site-admin actions outside a Table). Returns the lean record.
 */
export async function logModAction({ table = null, moderator, action, targetType, targetId, reason = '', detail = null }) {
  if (!MOD_ACTIONS.includes(action)) throw new Error(`Unknown mod action: ${action}`);
  const doc = await ModAction.create({
    table: table ? toOid(table) : null,
    moderator: toOid(moderator),
    action,
    targetType,
    targetId: toOid(targetId),
    reason: String(reason || '').slice(0, 500),
    detail,
  });
  return doc.toObject();
}

export const MAX_BAN_DAYS = 3650;
const DAY_MS = 24 * 60 * 60 * 1000;

/** banUntil for `days` (null / 0 / missing = forever). */
export const banUntilFor = (days, now = new Date()) => (days ? new Date(now.getTime() + Math.min(days, MAX_BAN_DAYS) * DAY_MS) : null);

/**
 * Bans `userId` from the Table: the row becomes status 'banned' (role member, no posting approval) with banUntil and
 * reason; memberCount drops when they were an active member. Logs the ModAction. Returns the lean row.
 * Checks (owner can't be banned, mods only by the owner, not yourself) are the route's job.
 */
export async function banMember(table, userId, { by, days = null, reason = '' }) {
  const banUntil = banUntilFor(days);
  const before = await TableMember.findOneAndUpdate(
    { table: table._id, user: toOid(userId) },
    { $set: { status: 'banned', role: 'member', canPost: false, banUntil, banReason: String(reason || '').slice(0, 500) }, $setOnInsert: { joinedAt: new Date() } },
    { upsert: true, returnDocument: 'before' }
  ).lean();
  if (before?.status === 'active') await Table.updateOne({ _id: table._id, memberCount: { $gt: 0 } }, { $inc: { memberCount: -1 } });
  await logModAction({ table, moderator: by, action: 'ban', targetType: 'user', targetId: userId, reason, detail: { banDays: days || null, banUntil } });
  return TableMember.findOne({ table: table._id, user: toOid(userId) }).lean();
}

/** Lifts a ban (the row is deleted; they may join again). Logs the ModAction. Returns true when a ban was lifted. */
export async function unbanMember(table, userId, { by, reason = '' }) {
  const r = await TableMember.deleteOne({ table: table._id, user: toOid(userId), status: 'banned' });
  if (!r.deletedCount) return false;
  await logModAction({ table, moderator: by, action: 'unban', targetType: 'user', targetId: userId, reason });
  return true;
}

// ------------------------------------------------------------------ deleting and handing over

/** Why posts that were only in a deleted Table are removed (shown to their authors on the post). */
export const TABLE_DELETED_REASON = 'Table deleted';

/**
 * Soft-deletes a Table: status 'removed' (404 for everyone). Posts also in other Tables drop this one (and its pins)
 * and stay there; active / hidden posts only in this Table get status 'removed' with reason "Table deleted".
 * Memberships are kept. by: the user id doing it, or null (the system, e.g. the last member deleted their account).
 * Returns { postsRemoved, postsKept } or null when it was already removed.
 */
export async function softDeleteTable(table, by = null, now = new Date()) {
  const tableId = toOid(table);
  const res = await Table.updateOne({ _id: tableId, status: { $ne: 'removed' } }, { $set: { status: 'removed' } });
  if (!res.modifiedCount) return null;
  const [only, shared] = await Promise.all([
    Post.updateMany(
      { tables: { $eq: tableId, $size: 1 }, status: { $in: ['active', 'hidden'] } },
      { $set: { status: 'removed', removed: { by: by ? toOid(by) : null, reason: TABLE_DELETED_REASON, at: now } }, $pull: { pinnedIn: tableId } }
    ),
    Post.updateMany({ tables: tableId, 'tables.1': { $exists: true } }, { $pull: { tables: tableId, pinnedIn: tableId } }),
  ]);
  return { postsRemoved: only.modifiedCount, postsKept: shared.modifiedCount };
}

/**
 * Account deletion: removes every TableMember row of the user (memberCounts recounted). Each Table they own passes to
 * the longest-serving active moderator, else the longest-serving active member (logged as add_moderator by the new
 * owner, detail { ownerFrom: 'deleted_account' }); a Table with nobody left is soft-deleted (softDeleteTable).
 * Returns { transferred: [{ table, to }], deleted: [tableId] }.
 */
export async function leaveAllTables(userId) {
  const uid = toOid(userId);
  const rows = await TableMember.find({ user: uid }, { table: 1, role: 1 }).lean();
  const ownedIds = new Set([
    ...rows.filter((r) => r.role === 'owner').map((r) => idStr(r.table)),
    ...(await Table.find({ owner: uid, status: { $ne: 'removed' } }, { _id: 1 }).lean()).map((t) => idStr(t)),
  ]);
  await TableMember.deleteMany({ user: uid });
  const out = { transferred: [], deleted: [] };
  for (const tid of ownedIds) {
    const table = await Table.findById(tid, { status: 1, isSystem: 1 }).lean();
    if (!table || table.status === 'removed' || table.isSystem) continue;
    const next = await TableMember.findOne({ table: table._id, status: 'active', role: 'moderator' }).sort({ joinedAt: 1, _id: 1 }).lean()
      || await TableMember.findOne({ table: table._id, status: 'active' }).sort({ joinedAt: 1, _id: 1 }).lean();
    if (next) {
      await Promise.all([
        TableMember.updateOne({ _id: next._id }, { $set: { role: 'owner', canPost: true } }),
        Table.updateOne({ _id: table._id }, { $set: { owner: next.user } }),
      ]);
      await logModAction({ table: table._id, moderator: next.user, action: 'add_moderator', targetType: 'user', targetId: next.user, detail: { ownerFrom: 'deleted_account' } });
      out.transferred.push({ table: tid, to: idStr(next.user) });
    } else {
      await softDeleteTable(table._id, null);
      await logModAction({ table: table._id, moderator: uid, action: 'delete_table', targetType: 'table', targetId: table._id, detail: { reason: 'owner_deleted_account' } });
      out.deleted.push(tid);
    }
  }
  await Promise.all([...new Set(rows.map((r) => idStr(r.table)))].map((t) => recountMembers(t)));
  return out;
}

// ------------------------------------------------------------------ counts

/** Recounts memberCount (active rows) for a Table. Returns the count. */
export async function recountMembers(tableId) {
  const n = await TableMember.countDocuments({ table: toOid(tableId), status: 'active' });
  await Table.updateOne({ _id: toOid(tableId) }, { $set: { memberCount: n } });
  return n;
}

/**
 * Trending cache: weeklyGrowth = members who joined in the last 7 days / members a week ago (at least 1), for every
 * active public / restricted Table. Cheap at campus scale; routes call refreshWeeklyGrowthIfStale().
 */
export async function refreshWeeklyGrowth(now = new Date()) {
  const since = new Date(now.getTime() - 7 * DAY_MS);
  const tables = await Table.find({ type: { $in: ['public', 'restricted'] }, status: 'active' }, { memberCount: 1, weeklyGrowth: 1 }).lean();
  if (!tables.length) return 0;
  const recent = await TableMember.aggregate([
    { $match: { table: { $in: tables.map((t) => t._id) }, status: 'active', joinedAt: { $gte: since } } },
    { $group: { _id: '$table', n: { $sum: 1 } } },
  ]);
  const joined = new Map(recent.map((r) => [idStr(r._id), r.n]));
  const ops = [];
  for (const t of tables) {
    const n = joined.get(idStr(t)) || 0;
    const before = Math.max(1, (t.memberCount || 0) - n);
    const growth = Math.round((n / before) * 1000) / 1000;
    if (growth !== (t.weeklyGrowth || 0)) ops.push({ updateOne: { filter: { _id: t._id }, update: { $set: { weeklyGrowth: growth } } } });
  }
  if (ops.length) await Table.bulkWrite(ops);
  return ops.length;
}

let growthAt = 0;
/** Refreshes the Trending cache at most every 10 minutes per process. */
export async function refreshWeeklyGrowthIfStale(maxAgeMs = 10 * 60 * 1000) {
  if (Date.now() - growthAt < maxAgeMs) return;
  growthAt = Date.now();
  try {
    await refreshWeeklyGrowth();
  } catch (err) {
    growthAt = 0;
    console.error('[tables] weekly growth failed:', err.message);
  }
}
/** Tests: forget when the Trending cache was refreshed. */
export const resetWeeklyGrowthClock = () => { growthAt = 0; };
