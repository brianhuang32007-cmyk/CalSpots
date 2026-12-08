import crypto from 'node:crypto';
import express, { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { User, foldText } from '../models/User.js';
import { Spot } from '../models/Spot.js';
import { Image, Feedback } from '../models/Activity.js';
import { spotSaveRows } from '../lib/saves.js';
import {
  Group, GroupMember, GroupBan, Invite, JoinRequest, GROUP_COLORS, GROUP_PRIVACY, SLOW_MODES, MUTED_FOREVER, topicKeyOf,
} from '../models/Group.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { config } from '../config.js';
import { publicOrigin } from '../lib/origin.js';
import { fieldErrors } from '../lib/validation.js';
import { notify } from '../lib/notify.js';
import { resolveSettings } from '../lib/settings.js';
import { friendIdsOf, personCard, personCards, relationshipsFor, blockedEitherWay, displayNameOf } from '../lib/friends.js';
import {
  HttpError, groupErrors, requireMember, can, visibleGroupFilter, groupCards, groupDetail, isBanned, isId,
  addMember, removeMember, deleteGroupData, systemMessage, publish, onlineUserIds, groupUpdatePayload, initialsOf, roleAtLeast,
} from '../lib/groups.js';

/*
 * /api/groups: groups and their members, invites, invite links and join requests.
 * Messages, uploads, sessions and polls live in routes/messages.js (also under /api/groups/:id/…).
 * Every handler checks membership / role on the server (lib/groups.js). Private groups and DMs answer 404 to
 * anyone who isn't in them, with the same body as a group that doesn't exist.
 */
export const groupsRouter = Router();
groupsRouter.use(requireAuth);

const { ObjectId } = mongoose.Types;
const DAY_MS = 24 * 60 * 60 * 1000;
const idStr = (v) => String(v?._id ?? v);
const usernameOf = (v) => String(v || '').trim().toLowerCase().replace(/^@/, '');
const NO_USER = 'There’s no CalSpots profile with that username.';
const LINK_INVALID = 'This invite link has expired or was turned off.';
const PAGE = 20;

export const INVITES_PER_DAY = 50;
export const JOIN_REQUESTS_PER_DAY = 20;
export const GROUPS_CREATED_PER_DAY = 10;

const parse = (schema, body) => {
  const r = schema.safeParse(body ?? {});
  if (!r.success) throw new HttpError(400, 'Check the highlighted fields.', { fields: fieldErrors(r.error) });
  return r.data;
};
const full = (group) => (group.memberCount || 0) >= (group.maxSize || 200);
const FULL = () => new HttpError(409, 'This group is full.', { code: 'full' });
const BANNED = () => new HttpError(403, 'You can’t join this group.', { code: 'banned' });
const noDirect = (group) => {
  if (group.isDirect) throw new HttpError(400, 'Direct messages don’t have group settings.', { code: 'direct' });
};
const linkUrl = (req, code) => `${config.clientOrigin || publicOrigin(req)}/groups/join/${code}`;

async function loadSpot(id) {
  if (id == null || id === '') return null;
  if (!isId(String(id))) throw new HttpError(400, 'Check the highlighted fields.', { fields: { homeSpot: 'Pick a spot from the list' } });
  const spot = await Spot.findById(id, { _id: 1 }).lean();
  if (!spot) throw new HttpError(400, 'Check the highlighted fields.', { fields: { homeSpot: 'That spot doesn’t exist anymore' } });
  return spot._id;
}

/** Bulk-resolves usernames to active users who haven't blocked the viewer. Returns Map username → user (lean). */
async function usersByUsername(viewer, usernames) {
  const names = [...new Set((usernames || []).map(usernameOf).filter(Boolean))];
  if (!names.length) return new Map();
  const users = await User.find({ usernameLower: { $in: names }, deactivatedAt: null }).lean();
  return new Map(users.filter((u) => !(u.blocked || []).some((b) => b.equals(viewer._id))).map((u) => [u.usernameLower, u]));
}

/**
 * Brings people into a group on the viewer's behalf. Friends (and people whose privacy.messages is 'everyone')
 * are added directly; anyone else gets an invite they can accept or decline. Never adds people who are blocked
 * either way, banned, already in, or past the group's size.
 * Returns { added: PersonCard[], invited: PersonCard[], skipped: [{ username, reason }] }.
 */
async function bringIn(req, group, usernames) {
  const viewer = req.user;
  const names = [...new Set((usernames || []).map(usernameOf).filter(Boolean))];
  const out = { added: [], invited: [], skipped: [] };
  if (!names.length) return out;
  const [byName, friends] = await Promise.all([usersByUsername(viewer, names), friendIdsOf(viewer._id)]);
  const friendSet = new Set(friends);
  const ids = [...byName.values()].map((u) => u._id);
  const [members, bans, pending] = await Promise.all([
    GroupMember.find({ group: group._id, user: { $in: ids } }, { user: 1 }).lean(),
    GroupBan.find({ group: group._id, user: { $in: ids } }, { user: 1 }).lean(),
    Invite.find({ group: group._id, invitedUser: { $in: ids }, status: 'pending' }, { invitedUser: 1 }).lean(),
  ]);
  const inSet = new Set(members.map((m) => idStr(m.user)));
  const banSet = new Set(bans.map((b) => idStr(b.user)));
  const pendingSet = new Set(pending.map((p) => idStr(p.invitedUser)));
  let count = (await Group.findById(group._id, { memberCount: 1 }).lean())?.memberCount || 0;
  let invitesLeft = INVITES_PER_DAY - (await Invite.countDocuments({ invitedBy: viewer._id, invitedUser: { $ne: null }, createdAt: { $gt: new Date(Date.now() - DAY_MS) } }));
  const addedUsers = [];
  const invitedUsers = [];
  for (const name of names) {
    const u = byName.get(name);
    const skip = (reason) => out.skipped.push({ username: u?.username || name, reason });
    if (!u) { skip('not_found'); continue; }
    const id = idStr(u);
    if (id === idStr(viewer)) { skip('self'); continue; }
    if ((viewer.blocked || []).some((b) => idStr(b) === id)) { skip('blocked'); continue; }
    if (inSet.has(id)) { skip('already_member'); continue; }
    if (banSet.has(id)) { skip('banned'); continue; }
    const allowed = friendSet.has(id) || resolveSettings(u.settings).privacy.messages === 'everyone';
    if (allowed) {
      if (count >= (group.maxSize || 200)) { skip('full'); continue; }
      const { added } = await addMember(group, u._id, { by: viewer._id, system: 'added' });
      if (added) { count += 1; addedUsers.push(u); }
      continue;
    }
    if (pendingSet.has(id)) { skip('already_invited'); continue; }
    if (invitesLeft <= 0) { skip('invite_limit'); continue; }
    await createInvite(req, group, u);
    invitesLeft -= 1;
    invitedUsers.push(u);
  }
  const cards = await personCards(viewer._id, [...addedUsers, ...invitedUsers]);
  out.added = cards.slice(0, addedUsers.length);
  out.invited = cards.slice(addedUsers.length);
  return out;
}

/** A pending invite for one person, with a notification and a realtime `invite` event. */
async function createInvite(req, group, user) {
  const invite = await Invite.create({ group: group._id, invitedBy: req.user._id, invitedUser: user._id, status: 'pending' });
  const fromName = displayNameOf(req.user);
  await notify(user._id, 'group_invite', { title: `${fromName} invited you to ${group.name}`, link: '/groups?tab=invites' });
  const [card] = await groupCards(await User.findById(user._id), [group]);
  const rel = (await relationshipsFor(user._id, [req.user._id])).get(idStr(req.user));
  publish(`user:${idStr(user)}`, 'invite', { invite: { id: idStr(invite), group: card, from: personCard(req.user, { relationship: rel }), at: invite.createdAt } });
  return invite;
}

// ================================================================ Lists (before /:id)

/** GET /api/groups/mine → { groups: GroupCard[] } (pinned first, then latest activity; DMs included) */
groupsRouter.get('/mine', async (req, res) => {
  const memberships = await GroupMember.find({ user: req.user._id }).limit(500).lean();
  const groups = memberships.length ? await Group.find({ _id: { $in: memberships.map((m) => m.group) } }).lean() : [];
  const byGroup = new Map(memberships.map((m) => [idStr(m.group), m]));
  const cards = await groupCards(req.user, groups, { memberships: byGroup });
  const activity = new Map(groups.map((g) => [idStr(g), new Date(g.lastMessageAt || g.createdAt).getTime()]));
  cards.sort((a, b) => (b.pinned - a.pinned) || activity.get(b.id) - activity.get(a.id) || a.name.localeCompare(b.name));
  res.json({ groups: cards });
});

const SIZE_RANGES = { small: { $lte: 10 }, medium: { $gt: 10, $lte: 50 }, large: { $gt: 50 } };
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** GET /api/groups/discover?topic=&spot=&size=&q=&cursor= → { groups: GroupCard[], nextCursor } (public + invite only) */
groupsRouter.get('/discover', async (req, res) => {
  const filter = await visibleGroupFilter(req.user._id);
  const { topic, spot, size, q } = req.query;
  if (typeof topic === 'string' && topic.trim()) filter.topicKey = topicKeyOf(topic);
  if (typeof spot === 'string' && spot) {
    if (!isId(spot)) return res.json({ groups: [], nextCursor: null });
    filter.homeSpot = new ObjectId(spot);
  }
  if (typeof size === 'string' && SIZE_RANGES[size]) filter.memberCount = SIZE_RANGES[size];
  if (typeof q === 'string' && foldText(q)) filter.nameSearch = { $regex: escapeRe(foldText(q).slice(0, 60)) };
  const offset = Math.max(0, Math.min(1000, Number.parseInt(req.query.cursor, 10) || 0));
  const rows = await Group.find(filter).sort({ lastMessageAt: -1, memberCount: -1, _id: -1 }).skip(offset).limit(PAGE + 1).lean();
  const page = rows.slice(0, PAGE);
  res.json({ groups: await groupCards(req.user, page), nextCursor: rows.length > PAGE ? String(offset + PAGE) : null });
});

/** "Economics" → keys a course topic in that major would start with ("econ"). */
const MAJOR_KEYS = {
  'computer science': ['cs', 'compsci'], 'electrical engineering and computer sciences': ['eecs', 'cs', 'ee'], economics: ['econ'],
  mathematics: ['math'], 'applied mathematics': ['math'], statistics: ['stat'], 'data science': ['data', 'stat', 'cs'],
  'molecular and cell biology': ['mcb', 'bio'], 'integrative biology': ['integbi', 'bio'], chemistry: ['chem'], physics: ['physics'],
  'business administration': ['ugba'], 'political science': ['polsci'], psychology: ['psych'], 'cognitive science': ['cogsci'],
  history: ['history'], english: ['english'], 'mechanical engineering': ['meceng', 'me'], 'civil engineering': ['civeng', 'ce'],
  'bioengineering': ['bioeng'], 'chemical engineering': ['chmeng'], sociology: ['sociol'], philosophy: ['philos'], architecture: ['arch'],
};
function majorKeys(major) {
  const m = foldText(major);
  if (!m) return [];
  return MAJOR_KEYS[m] || [m.replace(/[^a-z]/g, '').slice(0, 4)];
}

/** GET /api/groups/suggested → { groups: (GroupCard & { why })[] } */
groupsRouter.get('/suggested', async (req, res) => {
  const viewer = req.user;
  const [filter, mine, friends, saved] = await Promise.all([
    visibleGroupFilter(viewer._id),
    GroupMember.find({ user: viewer._id }, { group: 1 }).lean(),
    friendIdsOf(viewer._id),
    spotSaveRows({ user: viewer._id }, { limit: 300 }),
  ]);
  const mineIds = mine.map((m) => m.group);
  filter._id = { ...(filter._id || {}), $nin: [...(filter._id?.$nin || []), ...mineIds] };
  const candidates = await Group.find(filter).sort({ lastMessageAt: -1 }).limit(300).lean();
  if (!candidates.length) return res.json({ groups: [] });
  const friendRows = friends.length
    ? await GroupMember.find({ group: { $in: candidates.map((g) => g._id) }, user: { $in: friends.map((f) => new ObjectId(f)) } }, { group: 1 }).lean()
    : [];
  const friendCount = new Map();
  for (const r of friendRows) friendCount.set(idStr(r.group), (friendCount.get(idStr(r.group)) || 0) + 1);
  const savedSet = new Set(saved.map((s) => idStr(s.spot)));
  const favorite = viewer.study?.favoriteSpot ? idStr(viewer.study.favoriteSpot) : null;
  const keys = [...majorKeys(viewer.major), ...majorKeys(viewer.secondMajor)];
  const spotIds = candidates.map((g) => g.homeSpot).filter(Boolean);
  const spotNames = new Map((spotIds.length ? await Spot.find({ _id: { $in: spotIds } }, { name: 1 }).lean() : []).map((s) => [idStr(s), s.name]));
  const scored = candidates.filter((g) => !full(g)).map((g) => {
    const friendsIn = friendCount.get(idStr(g)) || 0;
    const spot = g.homeSpot ? idStr(g.homeSpot) : null;
    const spotFit = spot && (spot === favorite || savedSet.has(spot));
    const topicFit = !!g.topicKey && keys.some((k) => g.topicKey.startsWith(k));
    const score = friendsIn * 3 + (topicFit ? 2 : 0) + (spotFit ? 2 : 0);
    let why = '';
    if (friendsIn) why = friendsIn === 1 ? '1 friend is in it' : `${friendsIn} friends are in it`;
    else if (topicFit) why = `For ${g.topic}, in your major`;
    else if (spotFit) why = `Meets at ${spotNames.get(spot) || 'a spot'}, one of your ${spot === favorite ? 'favorite' : 'saved'} spots`;
    return { g, score, why };
  }).filter((s) => s.score > 0);
  scored.sort((a, b) => b.score - a.score || (b.g.memberCount || 0) - (a.g.memberCount || 0));
  const top = scored.slice(0, 8);
  const cards = await groupCards(viewer, top.map((s) => s.g));
  res.json({ groups: cards.map((c, i) => ({ ...c, why: top[i].why })) });
});

/** GET /api/groups/topics → { topics: { key, label, count }[] } (public + invite only) */
groupsRouter.get('/topics', async (req, res) => {
  const filter = await visibleGroupFilter(req.user._id);
  const rows = await Group.aggregate([
    { $match: { ...filter, topicKey: { $nin: ['', null] } } },
    { $group: { _id: { key: '$topicKey', label: '$topic' }, n: { $sum: 1 } } },
    { $sort: { n: -1 } },
    { $group: { _id: '$_id.key', label: { $first: '$_id.label' }, count: { $sum: '$n' } } },
    { $sort: { count: -1, _id: 1 } },
    { $limit: 30 },
  ]);
  res.json({ topics: rows.map((r) => ({ key: r._id, label: r.label, count: r.count })) });
});

// ================================================================ Invites and requests (mine)

/** GET /api/groups/invites → { received: [{ id, group, from, at }], requests: [{ id, group, at }] } */
groupsRouter.get('/invites', async (req, res) => {
  const viewer = req.user;
  const [invites, requests, hidden] = await Promise.all([
    Invite.find({ invitedUser: viewer._id, status: 'pending' }).sort({ createdAt: -1 }).limit(100).lean(),
    JoinRequest.find({ user: viewer._id, status: 'pending' }).sort({ at: -1 }).limit(100).lean(),
    blockedEitherWay(viewer),
  ]);
  const visibleInvites = invites.filter((i) => !hidden.has(idStr(i.invitedBy)));
  const groupIds = [...visibleInvites.map((i) => i.group), ...requests.map((r) => r.group)];
  const groups = groupIds.length ? await Group.find({ _id: { $in: groupIds } }).lean() : [];
  const cards = new Map((await groupCards(viewer, groups)).map((c) => [c.id, c]));
  const senders = await User.find({ _id: { $in: visibleInvites.map((i) => i.invitedBy).filter(Boolean) } }).lean();
  const senderCards = new Map((await personCards(viewer._id, senders)).map((c) => [c.id, c]));
  res.json({
    received: visibleInvites.filter((i) => cards.has(idStr(i.group))).map((i) => ({
      id: idStr(i), group: cards.get(idStr(i.group)), from: senderCards.get(idStr(i.invitedBy)) || null, at: i.createdAt,
    })),
    requests: requests.filter((r) => cards.has(idStr(r.group))).map((r) => ({ id: idStr(r), group: cards.get(idStr(r.group)), at: r.at })),
  });
});

async function myPendingInvite(req) {
  if (!isId(req.params.inviteId)) throw new HttpError(404, 'That invite doesn’t exist anymore.');
  const invite = await Invite.findOne({ _id: req.params.inviteId, invitedUser: req.user._id, status: 'pending' }).lean();
  if (!invite) throw new HttpError(404, 'That invite doesn’t exist anymore.');
  const group = await Group.findById(invite.group).lean();
  if (!group) throw new HttpError(404, 'That invite doesn’t exist anymore.');
  return { invite, group };
}

/** POST /api/groups/invites/:inviteId/accept → { group: GroupDetail } */
groupsRouter.post('/invites/:inviteId/accept', async (req, res) => {
  const { invite, group } = await myPendingInvite(req);
  if (await isBanned(group._id, req.user._id)) throw BANNED();
  if (full(group)) throw FULL();
  await addMember(group, req.user._id, { by: invite.invitedBy, system: 'joined' });
  await Invite.updateOne({ _id: invite._id }, { $set: { status: 'accepted' } });
  res.json({ group: await groupDetail(req.user, await Group.findById(group._id).lean()) });
});

/** POST /api/groups/invites/:inviteId/decline → { ok } */
groupsRouter.post('/invites/:inviteId/decline', async (req, res) => {
  const { invite } = await myPendingInvite(req);
  await Invite.updateOne({ _id: invite._id }, { $set: { status: 'declined' } });
  res.json({ ok: true });
});

/** DELETE /api/groups/requests/:requestId → cancels my pending join request */
groupsRouter.delete('/requests/:requestId', async (req, res) => {
  if (!isId(req.params.requestId)) throw new HttpError(404, 'That request doesn’t exist anymore.');
  const r = await JoinRequest.findOneAndUpdate({ _id: req.params.requestId, user: req.user._id, status: 'pending' }, { $set: { status: 'cancelled', decidedAt: new Date() } });
  if (!r) throw new HttpError(404, 'That request doesn’t exist anymore.');
  res.json({ ok: true });
});

// ================================================================ Invite links (by code)

/** A usable link and its group, or a 404 with one message for every way a link can be dead. */
async function liveLink(code) {
  if (typeof code !== 'string' || !/^[A-Za-z0-9]{6,20}$/.test(code)) throw new HttpError(404, LINK_INVALID, { code: 'link_invalid' });
  const link = await Invite.findOne({ code, invitedUser: null }).lean();
  const now = new Date();
  if (!link || link.revokedAt || (link.expiresAt && link.expiresAt <= now) || (link.maxUses != null && link.uses >= link.maxUses)) {
    throw new HttpError(404, LINK_INVALID, { code: 'link_invalid' });
  }
  const group = await Group.findById(link.group).lean();
  if (!group || group.isDirect || group.allowInviteLinks === false) throw new HttpError(404, LINK_INVALID, { code: 'link_invalid' });
  return { link, group };
}

/** GET /api/groups/join/:code → { group: GroupCard, member } (a preview; works for private groups: the link is the access) */
groupsRouter.get('/join/:code', async (req, res) => {
  const { group } = await liveLink(req.params.code);
  if (await isBanned(group._id, req.user._id)) throw BANNED();
  const [card] = await groupCards(req.user, [group]);
  res.json({ group: card, member: !!card.role, full: full(group) });
});

/** POST /api/groups/join/:code → { status: 'member', group: GroupDetail } */
groupsRouter.post('/join/:code', async (req, res) => {
  const { link, group } = await liveLink(req.params.code);
  if (await isBanned(group._id, req.user._id)) throw BANNED();
  const existing = await GroupMember.exists({ group: group._id, user: req.user._id });
  if (!existing) {
    if (full(group)) throw FULL();
    // Count the use only if the link still has one left (two people racing for the last use: one wins).
    const used = await Invite.findOneAndUpdate(
      { _id: link._id, revokedAt: null, $or: [{ maxUses: null }, { $expr: { $lt: ['$uses', '$maxUses'] } }] },
      { $inc: { uses: 1 } }
    );
    if (!used) throw new HttpError(404, LINK_INVALID, { code: 'link_invalid' });
    await addMember(group, req.user._id, { system: 'joined' });
  }
  res.json({ status: 'member', group: await groupDetail(req.user, await Group.findById(group._id).lean()) });
});

// ================================================================ Create

const nameField = z.string().trim().min(1, 'Give the group a name').max(60, 'Keep the name under 60 characters');
const createSchema = z.object({
  name: nameField,
  description: z.string().trim().max(300, 'Keep the description under 300 characters').optional().default(''),
  topic: z.string().trim().max(40, 'Keep the course or topic under 40 characters').optional().default(''),
  homeSpot: z.string().nullable().optional(),
  privacy: z.enum(GROUP_PRIVACY, { message: 'Pick who can find and join the group' }).optional().default('public'),
  color: z.enum(GROUP_COLORS, { message: 'Pick one of the colors' }).optional().default('blue'),
  memberUsernames: z.array(z.string().max(40)).max(50, 'Add up to 50 people at a time').optional().default([]),
});

/** POST /api/groups → 201 { group: GroupDetail, added, invited, skipped } */
groupsRouter.post('/', async (req, res) => {
  const d = parse(createSchema, req.body);
  const homeSpot = await loadSpot(d.homeSpot);
  const today = await Group.countDocuments({ createdBy: req.user._id, isDirect: { $ne: true }, createdAt: { $gt: new Date(Date.now() - DAY_MS) } });
  if (today >= GROUPS_CREATED_PER_DAY) throw new HttpError(429, 'You’ve made a lot of groups today. Try again tomorrow.');
  const group = await Group.create({
    name: d.name, description: d.description, topic: d.topic, homeSpot, privacy: d.privacy,
    photo: { color: d.color, initials: initialsOf(d.name) }, createdBy: req.user._id, memberCount: 0,
  });
  await addMember(group.toObject(), req.user._id, { role: 'owner', system: null });
  await systemMessage(group, 'created', { actor: req.user._id, detail: d.name });
  const lean = await Group.findById(group._id).lean();
  const brought = await bringIn(req, lean, d.memberUsernames);
  res.status(201).json({ group: await groupDetail(req.user, await Group.findById(group._id).lean()), ...brought });
});

// ================================================================ One group

/** GET /api/groups/:id → { group: GroupDetail } */
groupsRouter.get('/:id', async (req, res) => {
  const { group, member } = await requireMember(req, req.params.id, { role: null });
  res.json({ group: await groupDetail(req.user, group, { member }) });
});

const permissionValue = z.enum(['everyone', 'admins']);
const patchSchema = z.object({
  name: nameField,
  description: z.string().trim().max(300, 'Keep the description under 300 characters'),
  topic: z.string().trim().max(40, 'Keep the course or topic under 40 characters'),
  homeSpot: z.string().nullable(),
  color: z.enum(GROUP_COLORS, { message: 'Pick one of the colors' }),
  privacy: z.enum(GROUP_PRIVACY),
  permissions: z.object({ send: permissionValue, addMembers: permissionValue, editInfo: permissionValue, pin: permissionValue, createSessions: permissionValue }).partial().strict(),
  allowInviteLinks: z.boolean(),
  slowModeSec: z.number().refine((n) => SLOW_MODES.includes(n), 'Pick off, 10, 30 or 60 seconds'),
  maxSize: z.number().int().min(2, 'A group needs room for at least 2 people').max(500, 'Groups can have up to 500 people'),
}).partial().strict();
const INFO_FIELDS = ['name', 'description', 'topic', 'homeSpot', 'color'];

/** PATCH /api/groups/:id → { group: GroupDetail }. Info needs permission editInfo; settings need an admin. */
groupsRouter.patch('/:id', async (req, res) => {
  const { group, member } = await requireMember(req, req.params.id);
  noDirect(group);
  const d = parse(patchSchema, req.body);
  const keys = Object.keys(d);
  if (keys.some((k) => INFO_FIELDS.includes(k)) && !can(group, member, 'editInfo')) throw new HttpError(403, 'Only group admins can edit the group info.', { code: 'forbidden' });
  if (keys.some((k) => !INFO_FIELDS.includes(k)) && !roleAtLeast(member.role, 'admin')) throw new HttpError(403, 'Only group admins can change group settings.', { code: 'forbidden' });
  if (d.maxSize !== undefined && d.maxSize < (group.memberCount || 0)) {
    throw new HttpError(400, 'Check the highlighted fields.', { fields: { maxSize: `The group already has ${group.memberCount} people` } });
  }
  const set = {};
  if (d.name !== undefined) { set.name = d.name; if (!group.photo?.initials || group.photo.initials === initialsOf(group.name)) set['photo.initials'] = initialsOf(d.name); }
  if (d.description !== undefined) set.description = d.description;
  if (d.topic !== undefined) { set.topic = d.topic; set.topicKey = topicKeyOf(d.topic); }
  if (d.homeSpot !== undefined) set.homeSpot = await loadSpot(d.homeSpot);
  if (d.color !== undefined) set['photo.color'] = d.color;
  if (d.privacy !== undefined) set.privacy = d.privacy;
  if (d.permissions) for (const [k, v] of Object.entries(d.permissions)) set[`permissions.${k}`] = v;
  for (const k of ['allowInviteLinks', 'slowModeSec', 'maxSize']) if (d[k] !== undefined) set[k] = d[k];
  if (set.name !== undefined || set.topic !== undefined) set.nameSearch = foldText([set.name ?? group.name, set.topic ?? group.topic].filter(Boolean).join(' '));
  const updated = await Group.findByIdAndUpdate(group._id, { $set: set }, { returnDocument: 'after' }).lean();
  if (d.name !== undefined && d.name !== group.name) await systemMessage(updated, 'renamed', { actor: req.user._id, detail: d.name });
  if (d.privacy !== undefined && d.privacy !== group.privacy) await systemMessage(updated, 'privacy', { actor: req.user._id, detail: d.privacy });
  publish(`group:${idStr(group)}`, 'group:update', groupUpdatePayload(updated));
  res.json({ group: await groupDetail(req.user, await Group.findById(group._id).lean(), { member }) });
});

const IMAGE_TYPES = { 'image/jpeg': [0xff, 0xd8, 0xff], 'image/png': [0x89, 0x50, 0x4e, 0x47], 'image/webp': [0x52, 0x49, 0x46, 0x46] };
const looksLike = (buf, type) => IMAGE_TYPES[type]?.every((b, i) => buf[i] === b) && (type !== 'image/webp' || buf.slice(8, 12).toString() === 'WEBP');

/** POST /api/groups/:id/photo (raw JPG/PNG/WebP body, cropped in the browser, ≤ 2 MB) → { group: GroupDetail } */
groupsRouter.post('/:id/photo', express.raw({ type: Object.keys(IMAGE_TYPES), limit: '2mb' }), async (req, res) => {
  const { group, member } = await requireMember(req, req.params.id);
  noDirect(group);
  if (!can(group, member, 'editInfo')) throw new HttpError(403, 'Only group admins can change the group photo.', { code: 'forbidden' });
  const type = (req.get('content-type') || '').split(';')[0];
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw new HttpError(400, 'Choose a JPG, PNG or WebP image.');
  if (!looksLike(req.body, type)) throw new HttpError(400, 'That file isn’t a JPG, PNG or WebP image.');
  const img = await Image.create({ owner: req.user._id, kind: 'group', contentType: type, data: req.body, size: req.body.length });
  const updated = await Group.findByIdAndUpdate(group._id, { $set: { 'photo.imageId': img._id, 'photo.url': null } }, { returnDocument: 'after' }).lean();
  if (group.photo?.imageId) await Image.deleteOne({ _id: group.photo.imageId, kind: 'group' });
  await systemMessage(updated, 'photo', { actor: req.user._id });
  publish(`group:${idStr(group)}`, 'group:update', groupUpdatePayload(updated));
  res.status(201).json({ group: await groupDetail(req.user, updated, { member }) });
});

/** DELETE /api/groups/:id/photo → { group: GroupDetail } */
groupsRouter.delete('/:id/photo', async (req, res) => {
  const { group, member } = await requireMember(req, req.params.id);
  noDirect(group);
  if (!can(group, member, 'editInfo')) throw new HttpError(403, 'Only group admins can change the group photo.', { code: 'forbidden' });
  const updated = await Group.findByIdAndUpdate(group._id, { $set: { 'photo.imageId': null, 'photo.url': null } }, { returnDocument: 'after' }).lean();
  if (group.photo?.imageId) {
    await Image.deleteOne({ _id: group.photo.imageId, kind: 'group' });
    await systemMessage(updated, 'photo', { actor: req.user._id, detail: 'removed' });
  }
  publish(`group:${idStr(group)}`, 'group:update', groupUpdatePayload(updated));
  res.json({ group: await groupDetail(req.user, updated, { member }) });
});

/** DELETE /api/groups/:id { confirmName } (owner) → { ok } */
groupsRouter.delete('/:id', async (req, res) => {
  const { group } = await requireMember(req, req.params.id, { role: 'owner' });
  noDirect(group);
  const typed = foldText(req.body?.confirmName);
  if (!typed || typed !== foldText(group.name)) {
    throw new HttpError(400, 'Type the group’s name to delete it.', { fields: { confirmName: 'Type the group name exactly' } });
  }
  await deleteGroupData(group._id);
  res.json({ ok: true });
});

/**
 * POST /api/groups/:id/join
 * public → member { status: 'member', group } ; invite only → a request admins approve { status: 'requested' }
 * (or straight in when the viewer has a pending invite) ; private / unknown → 404 ; banned → 403 ; full → 409
 */
groupsRouter.post('/:id/join', async (req, res) => {
  const { group, member } = await requireMember(req, req.params.id, { role: null });
  if (member) return res.json({ status: 'member', group: await groupDetail(req.user, group, { member }) });
  if (group.privacy === 'invite_only') {
    const invited = await Invite.findOne({ group: group._id, invitedUser: req.user._id, status: 'pending' }).lean();
    if (!invited) {
      const pending = await JoinRequest.exists({ group: group._id, user: req.user._id, status: 'pending' });
      if (!pending) {
        const today = await JoinRequest.countDocuments({ user: req.user._id, at: { $gt: new Date(Date.now() - DAY_MS) } });
        if (today >= JOIN_REQUESTS_PER_DAY) throw new HttpError(429, 'You’ve asked to join a lot of groups today. Try again tomorrow.');
        if (full(group)) throw FULL();
        try {
          await JoinRequest.create({ group: group._id, user: req.user._id });
        } catch (err) {
          if (err?.code !== 11000) throw err;
        }
        // Only admins see requests: tell their personal rooms, not the whole group.
        const [pendingCount, admins] = await Promise.all([
          JoinRequest.countDocuments({ group: group._id, status: 'pending' }),
          GroupMember.find({ group: group._id, role: { $in: ['owner', 'admin'] } }, { user: 1 }).lean(),
        ]);
        for (const a of admins) publish(`user:${idStr(a.user)}`, 'group:update', { groupId: idStr(group), pendingRequests: pendingCount });
      }
      return res.json({ status: 'requested' });
    }
  }
  if (full(group)) throw FULL();
  await addMember(group, req.user._id, { system: 'joined' });
  res.json({ status: 'member', group: await groupDetail(req.user, await Group.findById(group._id).lean()) });
});

/** POST /api/groups/:id/leave → { ok, deleted, newOwnerId } */
groupsRouter.post('/:id/leave', async (req, res) => {
  const { group } = await requireMember(req, req.params.id);
  if (group.isDirect) {
    // Leaving a DM deletes it for both (there's no one left to talk to); a new one can be started any time.
    await deleteGroupData(group._id);
    return res.json({ ok: true, deleted: true, newOwnerId: null });
  }
  const r = await removeMember(group, req.user._id, { action: 'left' });
  res.json({ ok: true, ...r });
});

// ---------------------------------------------------------------- Members

const ROLE_ORDER = { owner: 0, admin: 1, member: 2 };

/** GET /api/groups/:id/members → { members: (PersonCard & { role, joinedAt, online })[] } (online first) */
groupsRouter.get('/:id/members', async (req, res) => {
  const { group } = await requireMember(req, req.params.id);
  const rows = await GroupMember.find({ group: group._id }).sort({ joinedAt: 1 }).limit(500).lean();
  const users = await User.find({ _id: { $in: rows.map((r) => r.user) }, deactivatedAt: null }).lean();
  const [cards, online] = await Promise.all([personCards(req.user._id, users), onlineUserIds(users)]);
  online.add(idStr(req.user)); // you are online to yourself
  const byId = new Map(cards.map((c) => [c.id, c]));
  const members = rows.filter((r) => byId.has(idStr(r.user))).map((r) => ({
    ...byId.get(idStr(r.user)), role: r.role, joinedAt: r.joinedAt, online: online.has(idStr(r.user)),
  }));
  members.sort((a, b) => (b.online - a.online) || ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.name.localeCompare(b.name));
  res.json({ members });
});

const usernamesSchema = z.object({ usernames: z.array(z.string().max(40)).min(1, 'Pick at least one person').max(50, 'Add up to 50 people at a time') });

/** POST /api/groups/:id/members { usernames[] } → { added, invited, skipped } (permission addMembers) */
groupsRouter.post('/:id/members', async (req, res) => {
  const { group, member } = await requireMember(req, req.params.id);
  noDirect(group);
  if (!can(group, member, 'addMembers')) throw new HttpError(403, 'Only group admins can add people.', { code: 'forbidden' });
  const { usernames } = parse(usernamesSchema, req.body);
  res.json(await bringIn(req, group, usernames));
});

/** The target member of /:id/members/:userId, checked against the viewer's role. */
async function targetMember(req, { minRole = 'admin' } = {}) {
  const { group, member } = await requireMember(req, req.params.id, { role: minRole });
  noDirect(group);
  if (!isId(req.params.userId)) throw new HttpError(404, 'That person isn’t in this group.');
  const target = await GroupMember.findOne({ group: group._id, user: req.params.userId }).lean();
  return { group, member, target };
}

/** PATCH /api/groups/:id/members/:userId { role: 'admin'|'member' }. Admins can promote; only the owner can demote. */
groupsRouter.patch('/:id/members/:userId', async (req, res) => {
  const { role } = parse(z.object({ role: z.enum(['admin', 'member'], { message: 'Pick admin or member' }) }), req.body);
  const { group, member, target } = await targetMember(req);
  if (!target) throw new HttpError(404, 'That person isn’t in this group.');
  if (target.role === 'owner') throw new HttpError(400, 'Transfer ownership to change the owner’s role.');
  if (role === 'member' && target.role === 'admin' && member.role !== 'owner' && idStr(target.user) !== idStr(req.user)) {
    throw new HttpError(403, 'Only the owner can remove an admin.', { code: 'forbidden' });
  }
  if (target.role !== role) {
    await GroupMember.updateOne({ _id: target._id }, { $set: { role } });
    publish(`group:${idStr(group)}`, 'member:update', { groupId: idStr(group), userId: idStr(target.user), action: 'role', role });
    await systemMessage(group, 'role', { actor: req.user._id, target: target.user, detail: role });
  }
  res.json({ ok: true, role });
});

/** Admins remove members; only the owner removes admins; nobody removes the owner. */
function checkCanRemove(member, target) {
  if (target.role === 'owner') throw new HttpError(403, 'The owner can’t be removed.', { code: 'forbidden' });
  if (target.role === 'admin' && member.role !== 'owner') throw new HttpError(403, 'Only the owner can remove an admin.', { code: 'forbidden' });
}

/** DELETE /api/groups/:id/members/:userId → { ok } (remove; to leave, use /leave) */
groupsRouter.delete('/:id/members/:userId', async (req, res) => {
  const { group, member, target } = await targetMember(req);
  if (!target) throw new HttpError(404, 'That person isn’t in this group.');
  if (idStr(target.user) === idStr(req.user)) throw new HttpError(400, 'Use Leave group to leave.');
  checkCanRemove(member, target);
  await removeMember(group, target.user, { action: 'removed', by: req.user._id });
  res.json({ ok: true });
});

/** POST /api/groups/:id/members/:userId/ban → { ok } (removes them too; they can't rejoin by link, request or invite) */
groupsRouter.post('/:id/members/:userId/ban', async (req, res) => {
  const { group, member, target } = await targetMember(req);
  if (idStr(req.params.userId) === idStr(req.user)) throw new HttpError(400, 'You can’t ban yourself.');
  if (target) checkCanRemove(member, target);
  else if (!(await User.exists({ _id: req.params.userId }))) throw new HttpError(404, 'That person doesn’t exist.');
  await GroupBan.updateOne({ group: group._id, user: req.params.userId }, { $setOnInsert: { by: req.user._id, at: new Date() } }, { upsert: true });
  await Promise.all([
    JoinRequest.updateMany({ group: group._id, user: req.params.userId, status: 'pending' }, { $set: { status: 'declined', decidedBy: req.user._id, decidedAt: new Date() } }),
    Invite.updateMany({ group: group._id, invitedUser: req.params.userId, status: 'pending' }, { $set: { status: 'cancelled' } }),
  ]);
  if (target) await removeMember(group, target.user, { action: 'banned', by: req.user._id });
  res.json({ ok: true });
});

/** GET /api/groups/:id/bans → { bans: [{ user: PersonCard, at }] } (admins) */
groupsRouter.get('/:id/bans', async (req, res) => {
  const { group } = await requireMember(req, req.params.id, { role: 'admin' });
  const bans = await GroupBan.find({ group: group._id }).sort({ at: -1 }).limit(200).lean();
  const users = await User.find({ _id: { $in: bans.map((b) => b.user) } }).lean();
  const cards = new Map((await personCards(req.user._id, users)).map((c) => [c.id, c]));
  res.json({ bans: bans.filter((b) => cards.has(idStr(b.user))).map((b) => ({ user: cards.get(idStr(b.user)), at: b.at })) });
});

/** DELETE /api/groups/:id/bans/:userId → { ok } (admins) */
groupsRouter.delete('/:id/bans/:userId', async (req, res) => {
  const { group } = await requireMember(req, req.params.id, { role: 'admin' });
  if (isId(req.params.userId)) await GroupBan.deleteOne({ group: group._id, user: req.params.userId });
  res.json({ ok: true });
});

/** POST /api/groups/:id/transfer { userId } (owner) → { ok }. The old owner stays on as an admin. */
groupsRouter.post('/:id/transfer', async (req, res) => {
  const { group } = await requireMember(req, req.params.id, { role: 'owner' });
  noDirect(group);
  const userId = String(req.body?.userId || '');
  if (!isId(userId)) throw new HttpError(400, 'Pick someone in the group.');
  if (userId === idStr(req.user)) throw new HttpError(400, 'You already own this group.');
  const target = await GroupMember.findOne({ group: group._id, user: userId }).lean();
  if (!target) throw new HttpError(404, 'That person isn’t in this group.');
  await GroupMember.updateOne({ _id: target._id }, { $set: { role: 'owner' } });
  await GroupMember.updateOne({ group: group._id, user: req.user._id }, { $set: { role: 'admin' } });
  const room = `group:${idStr(group)}`;
  publish(room, 'member:update', { groupId: idStr(group), userId, action: 'role', role: 'owner' });
  publish(room, 'member:update', { groupId: idStr(group), userId: idStr(req.user), action: 'role', role: 'admin' });
  await systemMessage(group, 'role', { actor: req.user._id, target: userId, detail: 'owner' });
  res.json({ ok: true });
});

// ---------------------------------------------------------------- My settings in a group

const myView = (m) => ({
  role: m.role, notify: m.notify, mutedUntil: m.mutedUntil, pinned: !!m.pinned, sessionReminders: m.sessionReminders !== false,
  lastReadMessageId: m.lastReadMessageId ? idStr(m.lastReadMessageId) : null,
});

/** GET /api/groups/:id/me → { me } */
groupsRouter.get('/:id/me', async (req, res) => {
  const { member } = await requireMember(req, req.params.id);
  res.json({ me: myView(member) });
});

const MUTE_FOR = { '1h': 3600e3, '8h': 8 * 3600e3, '1d': DAY_MS, '1w': 7 * DAY_MS };
const meSchema = z.object({
  notify: z.enum(['all', 'mentions', 'none']),
  mutedUntil: z.union([z.null(), z.literal('forever'), z.enum(Object.keys(MUTE_FOR)), z.iso.datetime()]),
  pinned: z.boolean(),
  sessionReminders: z.boolean(),
}).partial().strict();

/** PATCH /api/groups/:id/me { notify, mutedUntil (null | ISO | 'forever' | '1h' | '8h' | '1d' | '1w'), pinned, sessionReminders } → { me } */
groupsRouter.patch('/:id/me', async (req, res) => {
  const { group, member } = await requireMember(req, req.params.id);
  const d = parse(meSchema, req.body);
  const set = {};
  if (d.notify !== undefined) set.notify = d.notify;
  if (d.pinned !== undefined) set.pinned = d.pinned;
  if (d.sessionReminders !== undefined) set.sessionReminders = d.sessionReminders;
  if (d.mutedUntil !== undefined) {
    set.mutedUntil = d.mutedUntil === null ? null : d.mutedUntil === 'forever' ? MUTED_FOREVER : MUTE_FOR[d.mutedUntil] ? new Date(Date.now() + MUTE_FOR[d.mutedUntil]) : new Date(d.mutedUntil);
  }
  const updated = await GroupMember.findOneAndUpdate({ _id: member._id }, { $set: set }, { returnDocument: 'after' }).lean();
  publish(`user:${idStr(req.user)}`, 'member:update', { groupId: idStr(group), userId: idStr(req.user), action: 'settings', me: myView(updated) });
  res.json({ me: myView(updated) });
});

// ---------------------------------------------------------------- Invites (people) and links

/** POST /api/groups/:id/invites { usernames[] } → { invited: PersonCard[], skipped } (permission addMembers) */
groupsRouter.post('/:id/invites', async (req, res) => {
  const { group, member } = await requireMember(req, req.params.id);
  noDirect(group);
  if (!can(group, member, 'addMembers')) throw new HttpError(403, 'Only group admins can invite people.', { code: 'forbidden' });
  const { usernames } = parse(usernamesSchema, req.body);
  const names = [...new Set(usernames.map(usernameOf).filter(Boolean))];
  const byName = await usersByUsername(req.user, names);
  const ids = [...byName.values()].map((u) => u._id);
  const [members, bans, pending, sentToday] = await Promise.all([
    GroupMember.find({ group: group._id, user: { $in: ids } }, { user: 1 }).lean(),
    GroupBan.find({ group: group._id, user: { $in: ids } }, { user: 1 }).lean(),
    Invite.find({ group: group._id, invitedUser: { $in: ids }, status: 'pending' }, { invitedUser: 1 }).lean(),
    Invite.countDocuments({ invitedBy: req.user._id, invitedUser: { $ne: null }, createdAt: { $gt: new Date(Date.now() - DAY_MS) } }),
  ]);
  const skipSet = (rows, key) => new Set(rows.map((r) => idStr(r[key])));
  const inSet = skipSet(members, 'user');
  const banSet = skipSet(bans, 'user');
  const pendingSet = skipSet(pending, 'invitedUser');
  let left = INVITES_PER_DAY - sentToday;
  const invited = [];
  const skipped = [];
  for (const name of names) {
    const u = byName.get(name);
    const skip = (reason) => skipped.push({ username: u?.username || name, reason });
    if (!u) { skip('not_found'); continue; }
    const id = idStr(u);
    if (id === idStr(req.user)) skip('self');
    else if ((req.user.blocked || []).some((b) => idStr(b) === id)) skip('blocked');
    else if (inSet.has(id)) skip('already_member');
    else if (banSet.has(id)) skip('banned');
    else if (pendingSet.has(id)) skip('already_invited');
    else if (left <= 0) skip('invite_limit');
    else {
      await createInvite(req, group, u);
      left -= 1;
      invited.push(u);
    }
  }
  if (!invited.length && skipped.some((s) => s.reason === 'invite_limit')) {
    throw new HttpError(429, `You can send up to ${INVITES_PER_DAY} invites a day. Try again tomorrow.`);
  }
  res.json({ invited: await personCards(req.user._id, invited), skipped });
});

/** DELETE /api/groups/:id/invites/:inviteId → cancels a pending invite (the person who sent it, or an admin) */
groupsRouter.delete('/:id/invites/:inviteId', async (req, res) => {
  const { group, member } = await requireMember(req, req.params.id);
  if (!isId(req.params.inviteId)) throw new HttpError(404, 'That invite doesn’t exist anymore.');
  const invite = await Invite.findOne({ _id: req.params.inviteId, group: group._id, status: 'pending', invitedUser: { $ne: null } }).lean();
  if (!invite) throw new HttpError(404, 'That invite doesn’t exist anymore.');
  if (idStr(invite.invitedBy) !== idStr(req.user) && !roleAtLeast(member.role, 'admin')) throw new HttpError(403, 'Only the person who sent it or an admin can cancel this invite.', { code: 'forbidden' });
  await Invite.updateOne({ _id: invite._id }, { $set: { status: 'cancelled' } });
  res.json({ ok: true });
});

const linkView = (req, l) => ({
  code: l.code, url: linkUrl(req, l.code), expiresAt: l.expiresAt, maxUses: l.maxUses, uses: l.uses, createdAt: l.createdAt,
  createdBy: l.invitedBy ? idStr(l.invitedBy) : null,
});
const EXPIRES = { '1d': DAY_MS, '7d': 7 * DAY_MS, never: null };
const linkSchema = z.object({
  expiresIn: z.enum(['1d', '7d', 'never']).optional().default('7d'),
  maxUses: z.number().int().min(1, 'At least 1 use').max(500, 'Up to 500 uses').nullable().optional().default(null),
}).strict();
const newCode = () => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(10);
  return [...bytes].map((b) => chars[b % chars.length]).join('');
};

/** May this member make / see links? Admins always; others when the group allows links and lets them add people. */
function linkAccess(group, member) {
  noDirect(group);
  if (roleAtLeast(member.role, 'admin')) return;
  if (group.allowInviteLinks === false) throw new HttpError(403, 'Invite links are turned off for this group.', { code: 'links_off' });
  if (!can(group, member, 'addMembers')) throw new HttpError(403, 'Only group admins can make invite links.', { code: 'forbidden' });
}

/** POST /api/groups/:id/links { expiresIn, maxUses } → 201 { link } */
groupsRouter.post('/:id/links', async (req, res) => {
  const { group, member } = await requireMember(req, req.params.id);
  linkAccess(group, member);
  const d = parse(linkSchema, req.body);
  const active = await Invite.countDocuments({ group: group._id, invitedUser: null, revokedAt: null, $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }] });
  if (active >= 20) throw new HttpError(429, 'This group has 20 active links. Turn some off first.');
  let link;
  for (let attempt = 0; attempt < 3 && !link; attempt += 1) {
    try {
      link = await Invite.create({
        group: group._id, invitedBy: req.user._id, invitedUser: null, code: newCode(),
        expiresAt: EXPIRES[d.expiresIn] ? new Date(Date.now() + EXPIRES[d.expiresIn]) : null, maxUses: d.maxUses ?? null,
      });
    } catch (err) {
      if (err?.code !== 11000) throw err;
    }
  }
  res.status(201).json({ link: linkView(req, link) });
});

/** GET /api/groups/:id/links → { links } (admins see every active link; others their own) */
groupsRouter.get('/:id/links', async (req, res) => {
  const { group, member } = await requireMember(req, req.params.id);
  linkAccess(group, member);
  const filter = { group: group._id, invitedUser: null, code: { $type: 'string' }, revokedAt: null, $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }] };
  if (!roleAtLeast(member.role, 'admin')) filter.invitedBy = req.user._id;
  const links = await Invite.find(filter).sort({ createdAt: -1 }).limit(50).lean();
  res.json({ links: links.filter((l) => l.maxUses == null || l.uses < l.maxUses).map((l) => linkView(req, l)) });
});

/** DELETE /api/groups/:id/links/:code → turns the link off (its creator or an admin) */
groupsRouter.delete('/:id/links/:code', async (req, res) => {
  const { group, member } = await requireMember(req, req.params.id);
  const link = await Invite.findOne({ group: group._id, code: String(req.params.code), invitedUser: null }).lean();
  if (!link) throw new HttpError(404, LINK_INVALID, { code: 'link_invalid' });
  if (idStr(link.invitedBy) !== idStr(req.user) && !roleAtLeast(member.role, 'admin')) throw new HttpError(403, 'Only the person who made it or an admin can turn this link off.', { code: 'forbidden' });
  await Invite.updateOne({ _id: link._id }, { $set: { revokedAt: new Date() } });
  res.json({ ok: true });
});

// ---------------------------------------------------------------- Join requests (admins)

/** GET /api/groups/:id/requests → { requests: [{ id, user: PersonCard, at }] } */
groupsRouter.get('/:id/requests', async (req, res) => {
  const { group } = await requireMember(req, req.params.id, { role: 'admin' });
  const rows = await JoinRequest.find({ group: group._id, status: 'pending' }).sort({ at: 1 }).limit(200).lean();
  const users = await User.find({ _id: { $in: rows.map((r) => r.user) }, deactivatedAt: null }).lean();
  const cards = new Map((await personCards(req.user._id, users)).map((c) => [c.id, c]));
  res.json({ requests: rows.filter((r) => cards.has(idStr(r.user))).map((r) => ({ id: idStr(r), user: cards.get(idStr(r.user)), at: r.at })) });
});

async function pendingRequest(req) {
  const { group } = await requireMember(req, req.params.id, { role: 'admin' });
  if (!isId(req.params.reqId)) throw new HttpError(404, 'That request doesn’t exist anymore.');
  const r = await JoinRequest.findOne({ _id: req.params.reqId, group: group._id, status: 'pending' }).lean();
  if (!r) throw new HttpError(404, 'That request doesn’t exist anymore.');
  return { group, r };
}

/** POST /api/groups/:id/requests/:reqId/approve → { ok } */
groupsRouter.post('/:id/requests/:reqId/approve', async (req, res) => {
  const { group, r } = await pendingRequest(req);
  if (await isBanned(group._id, r.user)) throw new HttpError(403, 'This person is banned from the group. Unban them first.', { code: 'banned' });
  if (full((await Group.findById(group._id, { memberCount: 1, maxSize: 1 }).lean()) || group)) throw FULL();
  await addMember(group, r.user, { by: req.user._id, system: 'joined' });
  await JoinRequest.updateOne({ _id: r._id }, { $set: { status: 'approved', decidedBy: req.user._id, decidedAt: new Date() } });
  await notify(r.user, 'group_invite', { title: `You’re in ${group.name}`, body: 'Your request to join was approved.', link: `/groups/${idStr(group)}` });
  res.json({ ok: true });
});

/** POST /api/groups/:id/requests/:reqId/decline → { ok } (the person isn't told) */
groupsRouter.post('/:id/requests/:reqId/decline', async (req, res) => {
  const { r } = await pendingRequest(req);
  await JoinRequest.updateOne({ _id: r._id }, { $set: { status: 'declined', decidedBy: req.user._id, decidedAt: new Date() } });
  res.json({ ok: true });
});

// ---------------------------------------------------------------- Report

/** POST /api/groups/:id/report { reason } → { ok } */
groupsRouter.post('/:id/report', async (req, res) => {
  const { group } = await requireMember(req, req.params.id, { role: null });
  const { reason } = parse(z.object({ reason: z.string().trim().min(1, 'Tell us what’s wrong').max(2000, 'Keep it under 2,000 characters') }), req.body);
  await Feedback.create({ user: req.user._id, kind: 'report', message: reason, subject: `group:${idStr(group)} ${group.isDirect ? 'direct message' : group.name}`.slice(0, 120), page: `/groups/${idStr(group)}` });
  res.json({ ok: true });
});

groupsRouter.use(groupErrors);
