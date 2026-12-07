import { Router } from 'express';
import { User } from '../models/User.js';
import { Spot } from '../models/Spot.js';
import { Review, SavedSpot } from '../models/Activity.js';
import { statsFor } from './me.js';

export const usersRouter = Router();

const imageUrl = (id) => (id ? `/api/images/${id}` : null);

/**
 * Loads a profile for a viewer and works out what they may see.
 * Returns { owner, privacy, isSelf } or an { status, error } to send back.
 */
async function loadProfile(req) {
  const owner = await User.findOne({ usernameLower: String(req.params.username).toLowerCase() });
  const notFound = { status: 404, error: 'There’s no CalSpots profile with that username.' };
  if (!owner || owner.deactivatedAt) return notFound;
  const viewer = req.user;
  const isSelf = !!viewer && viewer._id.equals(owner._id);
  // Someone who blocked you is invisible to you, and you can't open a profile you blocked from their side.
  if (!isSelf && viewer && owner.blocked.some((id) => id.equals(viewer._id))) return notFound;
  const privacy = owner.resolvedSettings().privacy;
  if (!isSelf && privacy.profileVisibility === 'only_me') return { status: 403, error: 'This profile is private.', private: true };
  return { owner, privacy, isSelf, viewerBlocked: !!viewer && viewer.blocked.some((id) => id.equals(owner._id)) };
}

usersRouter.get('/:username', async (req, res) => {
  const p = await loadProfile(req);
  if (p.error) return res.status(p.status).json({ error: p.error, private: !!p.private });
  const { owner: u, privacy, isSelf } = p;
  const show = (flag) => isSelf || flag;
  const favorite = show(privacy.showStudyStyle) && u.study?.favoriteSpot ? await Spot.findById(u.study.favoriteSpot) : null;
  res.json({
    profile: {
      username: u.username,
      name: show(privacy.showRealName) ? `${u.firstName} ${u.lastName}` : null,
      displayName: u.displayName || null,
      pronouns: u.pronouns || null,
      bio: u.bio || null,
      major: show(privacy.showMajorYear) ? u.major || null : null,
      secondMajor: show(privacy.showMajorYear) ? u.secondMajor || null : null,
      gradYear: show(privacy.showMajorYear) ? u.gradYear : null,
      residence: show(privacy.showResidence) ? u.residence || null : null,
      avatar: { url: imageUrl(u.avatar?.imageId), color: u.avatar?.color || 'blue', initials: `${u.firstName[0]}${u.lastName[0]}` },
      banner: { url: imageUrl(u.banner?.imageId), color: u.banner?.color || 'blue' },
      study: show(privacy.showStudyStyle)
        ? { spotTypes: u.study.spotTypes, lookFor: u.study.lookFor, times: u.study.times, mode: u.study.mode, noise: u.study.noise, favoriteSpot: favorite ? { id: favorite._id.toString(), name: favorite.name, category: favorite.category } : null }
        : null,
      stats: show(privacy.showStats) ? await statsFor(u._id) : null,
      tabs: { spots: true, reviews: show(privacy.showReviews), saved: show(privacy.showSaved) },
      memberSince: u.createdAt,
      isSelf,
      viewerBlocked: p.viewerBlocked,
    },
  });
});

usersRouter.get('/:username/:tab', async (req, res) => {
  const p = await loadProfile(req);
  if (p.error) return res.status(p.status).json({ error: p.error });
  const { owner, privacy, isSelf } = p;
  const { tab } = req.params;
  if (tab === 'spots') {
    const spots = await Spot.find({ createdBy: owner._id }).sort({ createdAt: -1 }).limit(100);
    return res.json({ items: spots.map((s) => s.toPublic()) });
  }
  if (tab === 'reviews') {
    if (!isSelf && !privacy.showReviews) return res.status(403).json({ error: 'Reviews are hidden on this profile.' });
    const reviews = await Review.find({ user: owner._id, ...(isSelf ? {} : { anonymous: false }) }).sort({ createdAt: -1 }).limit(100).populate('spot', 'name category');
    return res.json({ items: reviews.filter((r) => r.spot).map((r) => ({ id: r._id.toString(), spot: { id: r.spot._id.toString(), name: r.spot.name, category: r.spot.category }, rating: r.rating, text: r.text, anonymous: r.anonymous, helpfulVotes: r.helpfulBy.length, createdAt: r.createdAt })) });
  }
  if (tab === 'saved') {
    if (!isSelf && !privacy.showSaved) return res.status(403).json({ error: 'Saved spots are hidden on this profile.' });
    const saved = await SavedSpot.find({ user: owner._id }).sort({ createdAt: -1 }).limit(100).populate('spot');
    return res.json({ items: saved.filter((s) => s.spot).map((s) => s.spot.toPublic()) });
  }
  res.status(404).json({ error: 'Not found.' });
});
