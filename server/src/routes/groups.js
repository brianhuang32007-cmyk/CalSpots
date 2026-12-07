import { Router } from 'express';
import mongoose from 'mongoose';
import { StudyGroup } from '../models/Discover.js';
import { requireAuth } from '../middleware/requireAuth.js';

export const groupsRouter = Router();
groupsRouter.use(requireAuth);

/**
 * POST /api/groups/:id/join
 * Public group → you're a member: { status: 'member' }.
 * Private group → a request the members can accept: { status: 'requested' }.
 */
groupsRouter.post('/:id/join', async (req, res) => {
  const notFound = () => res.status(404).json({ error: 'That study group doesn’t exist anymore.' });
  if (!mongoose.isValidObjectId(req.params.id)) return notFound();
  const group = await StudyGroup.findById(req.params.id, { visibility: 1, members: 1, joinRequests: 1 }).lean();
  if (!group) return notFound();
  const me = req.user._id;
  if ((group.members || []).some((id) => id.equals(me))) return res.json({ status: 'member' });
  if (group.visibility === 'private') {
    await StudyGroup.updateOne({ _id: group._id }, { $addToSet: { joinRequests: me } });
    return res.json({ status: 'requested' });
  }
  await StudyGroup.updateOne({ _id: group._id }, { $addToSet: { members: me }, $pull: { joinRequests: me } });
  res.json({ status: 'member' });
});
