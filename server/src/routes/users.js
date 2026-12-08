import { decorateSpots } from '../lib/spotSaves.js';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { User } from '../models/User.js';
import { Spot } from '../models/Spot.js';
import { Review } from '../models/Activity.js';
import { Save } from '../models/Save.js';
import { Group, GroupMember, JoinRequest } from '../models/Group.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { isTest } from '../config.js';
import { statsFor } from './me.js';
import { friendIdsOf, relationshipsFor, mutualFriends, blockedEitherWay, personCards, displayNameOf } from '../lib/friends.js';
import { searchUsers, suggestionsFor, CARD_FIELDS } from '../lib/userSearch.js';
import { followsRouter } from './follows.js';
import { isFollowing, canFollowBool } from '../lib/follows.js';
import { profileStats } from '../lib/profileActivity.js';
import { resolveSettings } from '../lib/settings.js';

export const usersRouter = Router();

const imageUrl = (id) => (id ? `/api/images/${id}` : null);
const NOT_FOUND = 'There’s no CalSpots profile with that username.';

// One limit per signed-in student, so search can't be used to page through everyone.
const perUser = (limit, error) => rateLimit({
  windowMs: 60 * 1000, limit, standardHeaders: 'draft-8', legacyHeaders: false,
  keyGenerator: (req) => `u:${req.user._id}`, skip: () => isTest, message: { error },
});
const searchLimit = perUser(60, 'You’re searching very fast. Wait a minute and try again.');
const suggestionsLimit = perUser(30, 'Too many refreshes. Wait a minute and try again.');

// ---------------------------------------------------------------- People search + suggestions
// Registered before /:username so "search" and "suggestions" are never read as usernames.

/** GET /api/users/search?q=&cursor= → { results: PersonCard[], nextCursor } */
usersRouter.get('/search', requireAuth, searchLimit, async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : null;
  res.json(await searchUsers(req.user, q, cursor));
});

/** GET /api/users/suggestions → { people: (PersonCard & { why })[] } */
usersRouter.get('/suggestions', requireAuth, suggestionsLimit, async (req, res) => {
  res.json(await suggestionsFor(req.user));
});

// ---------------------------------------------------------------- Discussion: follows, follower lists, activity
// /:username/follow, /:username/followers, /:username/following, /:username/activity (routes/follows.js).
// Mounted here, before /:username/:tab, so those paths are never read as profile tabs.
usersRouter.use(followsRouter);

// ---------------------------------------------------------------- Profiles

/**
 * Loads a profile for a viewer and works out what they may see.
 * Returns { owner, privacy, isSelf, relationship, isFriend, viewerBlocked, limited } or { status, error }.
 * limited: the viewer only gets the basics (private profile and not friends, or the viewer blocked them).
 * Someone who blocked the viewer reads as not found.
 */
async function loadProfile(req) {
  const owner = await User.findOne({ usernameLower: String(req.params.username).trim().toLowerCase().replace(/^@/, '') });
  const notFound = { status: 404, error: NOT_FOUND };
  if (!owner || owner.deactivatedAt) return notFound;
  const viewer = req.user;
  const isSelf = !!viewer && viewer._id.equals(owner._id);
  if (!isSelf && viewer && owner.blocked.some((id) => id.equals(viewer._id))) return notFound;
  const privacy = owner.resolvedSettings().privacy;
  const viewerBlocked = !!viewer && !isSelf && viewer.blocked.some((id) => id.equals(owner._id));
  let relationship = { status: 'none', requestId: null };
  if (isSelf) relationship = { status: 'self', requestId: null };
  else if (viewer) relationship = (await relationshipsFor(viewer._id, [owner._id])).get(owner._id.toString()) || relationship;
  const isFriend = relationship.status === 'friends';
  const limited = !isSelf && (viewerBlocked || (privacy.profileVisibility === 'only_me' && !isFriend));
  return { owner, privacy, isSelf, relationship, isFriend, viewerBlocked, limited };
}

const limitedError = (p) => ({ status: 403, error: p.viewerBlocked ? 'You blocked this person.' : 'This profile is private.', private: true });

const photoOf = (spot) => {
  const p = spot?.photos?.[0];
  return p ? { url: p.url, width: p.width, height: p.height, credit: p.credit || '', isPlaceholder: !!p.isPlaceholder } : null;
};

/**
 * Groups the owner is in, with where the viewer stands in each. Only public and invite-only groups:
 * private groups and direct messages never appear on a profile (not even your own).
 * visibility keeps the old two values for older clients: 'private' means joining needs approval (invite only).
 */
async function groupsOf(ownerId, viewer) {
  const memberships = await GroupMember.find({ user: ownerId }, { group: 1 }).limit(500).lean();
  if (!memberships.length) return [];
  const groups = await Group.find({ _id: { $in: memberships.map((m) => m.group) }, isDirect: { $ne: true }, privacy: { $in: ['public', 'invite_only'] } })
    .sort({ name: 1 }).limit(50).populate('homeSpot', 'name').lean();
  const ids = groups.map((g) => g._id);
  const [mine, requested] = viewer && ids.length
    ? await Promise.all([
      GroupMember.find({ group: { $in: ids }, user: viewer._id }, { group: 1 }).lean(),
      JoinRequest.find({ group: { $in: ids }, user: viewer._id, status: 'pending' }, { group: 1 }).lean(),
    ])
    : [[], []];
  const mineSet = new Set(mine.map((m) => m.group.toString()));
  const reqSet = new Set(requested.map((r) => r.group.toString()));
  return groups.map((g) => {
    const id = g._id.toString();
    return {
      id,
      name: g.name,
      course: g.topic || null,
      spot: g.homeSpot ? { id: g.homeSpot._id.toString(), name: g.homeSpot.name } : null,
      memberCount: g.memberCount || 0,
      visibility: g.privacy === 'invite_only' ? 'private' : 'public',
      privacy: g.privacy,
      viewerStatus: mineSet.has(id) ? 'member' : reqSet.has(id) ? 'requested' : 'none',
    };
  });
}

/**
 * Discussion fields on the full profile response (the private / blocked-by-viewer one stays basics only):
 * followerCount, followingCount, isFollowing, canFollow (a new follow would be allowed: privacy.whoCanFollow, blocks),
 * canMessage (POST /api/dm would be allowed: signed in, not self, not blocked either way, friends or privacy.messages
 * 'everyone').
 */
async function socialFields(viewer, u, p) {
  const other = !!viewer && !p.isSelf;
  const [following, canFollow] = await Promise.all([
    other ? isFollowing(viewer._id, u._id) : false,
    other ? canFollowBool(viewer, u) : false,
  ]);
  const canMessage = other && !p.viewerBlocked
    && (p.relationship.status === 'friends' || resolveSettings(u.settings).privacy.messages === 'everyone');
  return {
    followerCount: Math.max(0, u.followerCount || 0),
    followingCount: Math.max(0, u.followingCount || 0),
    isFollowing: following,
    canFollow,
    canMessage,
  };
}

const friendsListVisible = (p) => p.isSelf || ((p.privacy.showFriends || 'friends') === 'friends' && p.isFriend);

usersRouter.get('/:username', async (req, res) => {
  const p = await loadProfile(req);
  if (p.error) return res.status(p.status).json({ error: p.error, private: !!p.private });
  const { owner: u, privacy, isSelf, relationship } = p;
  const avatar = { url: imageUrl(u.avatar?.imageId), color: u.avatar?.color || 'blue', initials: `${u.firstName[0]}${u.lastName[0]}` };
  const banner = { url: imageUrl(u.banner?.imageId), color: u.banner?.color || 'blue' };

  if (p.limited) {
    // Private (or blocked by the viewer): just enough to show who it is and the relationship button.
    return res.json({ profile: { id: u._id.toString(), username: u.username, name: displayNameOf(u), avatar, banner, relationship, isPrivate: true, isSelf: false, viewerBlocked: p.viewerBlocked } }); // basics only: no follow / message fields (the client reads them as false)
  }

  const show = (flag) => isSelf || flag;
  const viewer = req.user;
  const [favorite, spotStats, discussStats, groups, mutualList, social] = await Promise.all([
    show(privacy.showStudyStyle) && u.study?.favoriteSpot ? Spot.findById(u.study.favoriteSpot) : null,
    show(privacy.showStats) ? statsFor(u._id) : null,
    show(privacy.showStats) ? profileStats(viewer, u) : null, // Discussion header: { posts, comments, spots, score }
    groupsOf(u._id, viewer),
    viewer && !isSelf ? mutualFriends(viewer._id, u._id, { limit: 0 }) : [],
    socialFields(viewer, u, p),
  ]);
  const stats = spotStats ? { ...spotStats, ...discussStats } : null;
  const favoriteSpot = favorite ? { id: favorite._id.toString(), name: favorite.name, category: favorite.category, photo: photoOf(favorite) } : null;
  res.json({
    profile: {
      id: u._id.toString(), // for POST /api/reports { targetType: 'user', targetId }
      username: u.username,
      name: show(privacy.showRealName) ? `${u.firstName} ${u.lastName}` : null,
      displayName: u.displayName || null,
      pronouns: u.pronouns || null,
      bio: u.bio || null,
      major: show(privacy.showMajorYear) ? u.major || null : null,
      secondMajor: show(privacy.showMajorYear) ? u.secondMajor || null : null,
      gradYear: show(privacy.showMajorYear) ? u.gradYear : null,
      residence: show(privacy.showResidence) ? u.residence || null : null,
      avatar,
      banner,
      study: show(privacy.showStudyStyle)
        ? { spotTypes: u.study.spotTypes, lookFor: u.study.lookFor, times: u.study.times, mode: u.study.mode, noise: u.study.noise, favoriteSpot: favorite ? { id: favorite._id.toString(), name: favorite.name, category: favorite.category } : null }
        : null,
      favoriteSpot,
      stats,
      tabs: { spots: true, reviews: show(privacy.showReviews), saved: show(privacy.showSaved) },
      // GET /:username/activity?type= tabs this viewer may open (saved and anonymous: self only).
      activityTabs: {
        overview: true, posts: true, comments: true, spots: true,
        reviews: show(privacy.showReviews), tables: show(privacy.showTables), upvoted: show(privacy.showUpvoted),
        saved: isSelf, anonymous: isSelf,
      },
      memberSince: u.createdAt,
      joinedAt: u.createdAt,
      ...social,
      isSelf,
      viewerBlocked: p.viewerBlocked,
      isPrivate: false,
      relationship,
      mutual: { count: mutualList.length, sample: viewer && mutualList.length ? await personCards(viewer._id, mutualList.slice(0, 5)) : [] },
      groups,
      friendsListVisible: friendsListVisible(p),
    },
  });
});

/** GET /api/users/:username/mutual → { people: PersonCard[] } (friends you share) */
usersRouter.get('/:username/mutual', requireAuth, async (req, res) => {
  const p = await loadProfile(req);
  if (p.error) return res.status(p.status).json({ error: p.error });
  if (p.limited) return res.status(403).json(limitedError(p));
  const list = p.isSelf ? [] : await mutualFriends(req.user._id, p.owner._id, { limit: 200 });
  res.json({ people: await personCards(req.user._id, list) });
});

/** GET /api/users/:username/friends → { people: PersonCard[] } (403 unless privacy.showFriends lets the viewer see it) */
usersRouter.get('/:username/friends', requireAuth, async (req, res) => {
  const p = await loadProfile(req);
  if (p.error) return res.status(p.status).json({ error: p.error });
  if (p.limited) return res.status(403).json(limitedError(p));
  if (!friendsListVisible(p)) return res.status(403).json({ error: 'Their friends list is hidden.' });
  const [ids, hidden] = await Promise.all([friendIdsOf(p.owner._id), blockedEitherWay(req.user)]);
  const visible = ids.filter((id) => !hidden.has(id));
  const users = visible.length ? await User.find({ _id: { $in: visible }, deactivatedAt: null }, CARD_FIELDS).limit(1000).lean() : [];
  users.sort((a, b) => displayNameOf(a).localeCompare(displayNameOf(b)));
  res.json({ people: await personCards(req.user._id, users) });
});

usersRouter.get('/:username/:tab', async (req, res) => {
  const p = await loadProfile(req);
  if (p.error) return res.status(p.status).json({ error: p.error });
  if (p.limited) return res.status(403).json(limitedError(p));
  const { owner, privacy, isSelf } = p;
  const { tab } = req.params;
  if (tab === 'spots') {
    // E2E fix (flow 8): a spot hidden because others reviewed it (or removed) only shows on its poster's own
    // profile, the same rule as the activity Spots tab (lib/profileActivity.js) and profile stats.
    const spots = await Spot.find({ createdBy: owner._id, ...(isSelf ? {} : { status: { $nin: ['hidden', 'removed'] } }) }).sort({ createdAt: -1 }).limit(100);
    return res.json({ items: await decorateSpots(req.user, spots.map((s) => s.toPublic())) });
  }
  if (tab === 'reviews') {
    if (!isSelf && !privacy.showReviews) return res.status(403).json({ error: 'Reviews are hidden on this profile.' });
    const reviews = await Review.find({ user: owner._id, ...(isSelf ? {} : { anonymous: false }) }).sort({ createdAt: -1 }).limit(100).populate('spot', 'name category');
    return res.json({ items: reviews.filter((r) => r.spot).map((r) => ({ id: r._id.toString(), spot: { id: r.spot._id.toString(), name: r.spot.name, category: r.spot.category }, rating: r.rating, text: r.text, anonymous: r.anonymous, helpfulVotes: r.helpfulBy.length, createdAt: r.createdAt })) });
  }
  if (tab === 'saved') {
    if (!isSelf && !privacy.showSaved) return res.status(403).json({ error: 'Saved spots are hidden on this profile.' });
    // Spots only; never the owner's notes or collections (those stay private: docs/saved-plan.md 2).
    const saved = await Save.find({ user: owner._id, targetType: 'spot' }, { target: 1 }).sort({ createdAt: -1 }).limit(100).lean();
    const spots = await Spot.find({ _id: { $in: saved.map((s) => s.target) }, ...(isSelf ? {} : { status: { $nin: ['hidden', 'removed'] }, hiddenAt: null }) });
    const byId = new Map(spots.map((s) => [String(s._id), s]));
    return res.json({ items: await decorateSpots(req.user, saved.filter((s) => byId.has(String(s.target))).map((s) => byId.get(String(s.target)).toPublic())) });
  }
  res.status(404).json({ error: 'Not found.' });
});

// ---------------------------------------------------------------- Block / unblock (Friends backend A)
// Self-contained: its imports use aliases so they can't clash with the rest of this file.
// Same behavior as /api/me/blocked: blocking also ends any friendship or requests between the two.
import { requireAuth as blockAuth } from '../middleware/requireAuth.js';
import { User as BlockUserModel } from '../models/User.js';
import { blockUser as blockPerson, unblockUser as unblockPerson } from '../lib/friends.js';

const blockTarget = (req) => BlockUserModel.findOne({ usernameLower: String(req.params.username || '').trim().toLowerCase().replace(/^@/, '') });

usersRouter.post('/:username/block', blockAuth, async (req, res) => {
  const target = await blockTarget(req);
  if (!target) return res.status(404).json({ error: 'There’s no CalSpots profile with that username.' });
  if (target._id.equals(req.user._id)) return res.status(400).json({ error: 'You can’t block yourself.' });
  await blockPerson(req.user, target);
  res.json({ ok: true });
});

usersRouter.delete('/:username/block', blockAuth, async (req, res) => {
  const target = await blockTarget(req);
  if (!target) return res.status(404).json({ error: 'There’s no CalSpots profile with that username.' });
  await unblockPerson(req.user, target._id);
  res.json({ ok: true });
});
