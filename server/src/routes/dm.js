import { Router } from 'express';
import { User } from '../models/User.js';
import { Group, GroupMember } from '../models/Group.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { friendIdsOf } from '../lib/friends.js';
import { resolveSettings } from '../lib/settings.js';
import { HttpError, groupErrors, groupDetail, publish } from '../lib/groups.js';

/*
 * /api/dm: direct messages. A DM is a Group with isDirect: true and exactly two members; directKey (sorted ids
 * "a_b") makes it one per pair. Messages then go through the normal group message routes.
 */
export const dmRouter = Router();
dmRouter.use(requireAuth);

const NO_USER = 'There’s no CalSpots profile with that username.';
export const directKeyOf = (a, b) => [String(a), String(b)].sort().join('_');

/**
 * POST /api/dm { username } → { group: GroupDetail } (201 when new, 200 when it already existed)
 * Friends only, unless the other person's privacy.messages is 'everyone'. Blocked either way → 403 / 404.
 */
dmRouter.post('/', async (req, res) => {
  const me = req.user;
  const username = String(req.body?.username || '').trim().toLowerCase().replace(/^@/, '');
  if (!username) throw new HttpError(400, 'Pick someone to message.', { fields: { username: 'Pick someone to message' } });
  const other = await User.findOne({ usernameLower: username });
  // Someone who blocked you reads exactly like someone who doesn't exist.
  if (!other || other.deactivatedAt || (other.blocked || []).some((b) => b.equals(me._id))) throw new HttpError(404, NO_USER, { code: 'not_found' });
  if (other._id.equals(me._id)) throw new HttpError(400, 'You can’t message yourself.', { code: 'self' });
  if ((me.blocked || []).some((b) => b.equals(other._id))) throw new HttpError(403, 'You blocked this person. Unblock them to message them.', { code: 'blocked' });

  const directKey = directKeyOf(me._id, other._id);
  const existing = await Group.findOne({ directKey }).lean();
  if (existing) return res.json({ group: await groupDetail(me, existing) });

  const friends = await friendIdsOf(me._id);
  const allowed = friends.includes(String(other._id)) || resolveSettings(other.settings).privacy.messages === 'everyone';
  if (!allowed) throw new HttpError(403, 'Only their friends can message this person. Send a friend request first.', { code: 'privacy' });

  let group;
  try {
    group = await Group.create({ isDirect: true, directKey, privacy: 'private', createdBy: me._id, memberCount: 2, name: '' });
  } catch (err) {
    if (err?.code !== 11000) throw err;
    return res.json({ group: await groupDetail(me, await Group.findOne({ directKey }).lean()) }); // made at the same moment
  }
  const now = new Date();
  await GroupMember.insertMany([
    { group: group._id, user: me._id, role: 'member', joinedAt: now, lastReadAt: now },
    { group: group._id, user: other._id, role: 'member', joinedAt: now, lastReadAt: now },
  ]);
  for (const u of [me._id, other._id]) {
    publish(`user:${u}`, 'member:update', { groupId: String(group._id), userId: String(u), action: 'joined', role: 'member', isDirect: true });
  }
  res.status(201).json({ group: await groupDetail(me, group.toObject()) });
});

dmRouter.use(groupErrors);
