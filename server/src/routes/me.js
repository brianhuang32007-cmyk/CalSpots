import { decorateSpots } from '../lib/spotSaves.js';
import { isOfficialSource } from '../../../shared/spotSource.js';
import express, { Router } from 'express';
import rateLimit from 'express-rate-limit';
import mongoose from 'mongoose';
import { User, AVATAR_COLORS, BANNER_COLORS, RESIDENCES, SPOT_TYPES, LOOK_FOR, STUDY_TIMES } from '../models/User.js';
import { Spot, ACTIVE } from '../models/Spot.js';
import { Session, LoginEvent, Image, Review, Notification, Feedback } from '../models/Activity.js';
import { Save } from '../models/Save.js';
import { Collection } from '../models/Collection.js';
import { saveTarget, unsaveTarget, deleteSavesOf } from '../lib/saves.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { logEvent } from '../lib/events.js';
import { isTest } from '../config.js';
import { SETTINGS_SCHEMAS } from '../lib/settings.js';
import { profileSchema, backupEmailSchema, changePasswordSchema, fieldErrors, passwordContainsIdentity } from '../lib/validation.js';
import { hashPassword, verifyPassword, clearSessionCookie, newEmailCode, hashToken } from '../lib/auth.js';
import { revokeSessions } from '../lib/sessions.js';
import { sendMail } from '../lib/mailer.js';
import { Friendship } from '../models/Discover.js';
import { leaveAllGroups } from '../lib/groups.js';
import { leaveAllTables } from '../lib/tables.js';
import { deletePostsOf } from './threads.js';
import { blockUser, unblockUser } from '../lib/friends.js';
import { removeAllFollowsOf } from '../lib/follows.js';
import { findConflict } from '../../../shared/taxonomy.js';

export const meRouter = Router();
meRouter.use(requireAuth);

const { ObjectId } = mongoose.Types;
const bad = (res, error, fields) => res.status(400).json({ error, ...(fields ? { fields } : {}) });
const invalid = (res, zerr) => bad(res, 'Check the highlighted fields.', fieldErrors(zerr));
const sensitiveLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false, skip: () => isTest, message: { error: 'Too many tries. Wait 15 minutes and try again.' } });

export async function statsFor(userId) {
  const id = new ObjectId(String(userId));
  const [spotsPosted, reviewAgg] = await Promise.all([
    Spot.countDocuments({ createdBy: id }),
    Review.aggregate([
      { $match: { user: id } },
      { $group: { _id: null, count: { $sum: 1 }, avg: { $avg: '$rating' }, helpful: { $sum: { $size: '$helpfulBy' } } } },
    ]),
  ]);
  const r = reviewAgg[0] || { count: 0, avg: null, helpful: 0 };
  return { spotsPosted, reviewsWritten: r.count, averageRatingGiven: r.avg ? Math.round(r.avg * 10) / 10 : null, helpfulVotes: r.helpful };
}

const self = async (user) => ({ user: user.toPublic(), stats: await statsFor(user._id) });

meRouter.get('/', async (req, res) => res.json(await self(req.user)));

// ---------------------------------------------------------------- Profile
meRouter.patch('/profile', async (req, res) => {
  const parsed = profileSchema.safeParse(req.body ?? {});
  if (!parsed.success) return invalid(res, parsed.error);
  const d = parsed.data;
  const u = req.user;
  const fields = {};
  if (d.residence !== undefined && !RESIDENCES.includes(d.residence)) fields.residence = 'Pick a place from the list';
  if (d.avatarColor !== undefined && !AVATAR_COLORS.includes(d.avatarColor)) fields.avatarColor = 'Pick one of the colors';
  if (d.bannerColor !== undefined && !BANNER_COLORS.includes(d.bannerColor)) fields.bannerColor = 'Pick one of the colors';
  const s = d.study || {};
  if (s.spotTypes?.some((x) => !SPOT_TYPES.includes(x))) fields.study = 'Unknown spot type';
  if (s.lookFor?.some((x) => !LOOK_FOR.includes(x))) fields.study = 'Unknown feature';
  else if (s.lookFor && findConflict(s.lookFor)) fields.study = 'Pick Silent or Talking allowed, not both';
  if (s.times?.some((x) => !STUDY_TIMES.includes(x))) fields.study = 'Unknown study time';
  if (s.favoriteSpot && !(await Spot.exists({ _id: s.favoriteSpot }))) fields.study = 'That spot no longer exists';
  if (d.username !== undefined && d.username.toLowerCase() !== u.usernameLower) {
    if (await User.exists({ usernameLower: d.username.toLowerCase() })) fields.username = 'That username is taken';
  }
  if (Object.keys(fields).length) return bad(res, 'Check the highlighted fields.', fields);

  for (const k of ['firstName', 'lastName', 'displayName', 'pronouns', 'bio', 'major', 'secondMajor', 'gradYear', 'residence']) {
    if (d[k] !== undefined) u[k] = d[k];
  }
  if (d.username !== undefined) { u.username = d.username; u.usernameLower = d.username.toLowerCase(); }
  if (d.avatarColor !== undefined) u.avatar.color = d.avatarColor;
  if (d.bannerColor !== undefined) u.banner.color = d.bannerColor;
  for (const [k, v] of Object.entries(s)) u.study[k] = k === 'favoriteSpot' ? (v ? new ObjectId(v) : null) : v;
  try {
    await u.save();
  } catch (err) {
    if (err?.code === 11000) return bad(res, 'Check the highlighted fields.', { username: 'That username is taken' });
    throw err;
  }
  res.json(await self(u));
});

const IMAGE_TYPES = { 'image/jpeg': [0xff, 0xd8, 0xff], 'image/png': [0x89, 0x50, 0x4e, 0x47], 'image/webp': [0x52, 0x49, 0x46, 0x46] };
const looksLike = (buf, type) => IMAGE_TYPES[type]?.every((b, i) => buf[i] === b) && (type !== 'image/webp' || buf.slice(8, 12).toString() === 'WEBP');

meRouter.post('/images/:kind', express.raw({ type: Object.keys(IMAGE_TYPES), limit: '2mb' }), async (req, res) => {
  const { kind } = req.params;
  if (!['avatar', 'banner', 'screenshot'].includes(kind)) return res.status(404).json({ error: 'Not found.' });
  const type = (req.get('content-type') || '').split(';')[0];
  if (!Buffer.isBuffer(req.body) || !req.body.length) return bad(res, 'Choose a JPG, PNG or WebP image.');
  if (!looksLike(req.body, type)) return bad(res, 'That file isn’t a JPG, PNG or WebP image.');
  const img = await Image.create({ owner: req.user._id, kind, contentType: type, data: req.body, size: req.body.length });
  if (kind !== 'screenshot') {
    const old = req.user[kind].imageId;
    req.user[kind].imageId = img._id;
    await req.user.save();
    if (old) await Image.deleteOne({ _id: old, owner: req.user._id });
    return res.status(201).json(await self(req.user));
  }
  res.status(201).json({ id: img._id.toString() });
});

meRouter.delete('/images/:kind', async (req, res) => {
  const { kind } = req.params;
  if (!['avatar', 'banner'].includes(kind)) return res.status(404).json({ error: 'Not found.' });
  const old = req.user[kind].imageId;
  req.user[kind].imageId = null;
  await req.user.save();
  if (old) await Image.deleteOne({ _id: old, owner: req.user._id });
  res.json(await self(req.user));
});

// ---------------------------------------------------------------- Settings
/** {a: {b: 1}, c: [2]} -> {'a.b': 1, c: [2]} so each changed field is set on its own. */
function toDotPaths(obj, prefix = '') {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) Object.assign(out, toDotPaths(v, path));
    else out[path] = v;
  }
  return out;
}

meRouter.patch('/settings/:section', async (req, res) => {
  const { section } = req.params;
  const schema = SETTINGS_SCHEMAS[section];
  if (!schema) return res.status(404).json({ error: 'Not found.' });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) return invalid(res, parsed.error);
  // Atomic per-field update: two quick changes (theme, then text size) can't overwrite each other.
  const update = { $set: toDotPaths(parsed.data, `settings.${section}`) };
  if (section === 'privacy' && parsed.data.rememberMapPosition === false) update.$unset = { lastMapPosition: 1 };
  if (Object.keys(update.$set).length) await User.updateOne({ _id: req.user._id }, update);
  const fresh = await User.findById(req.user._id);
  res.json({ settings: fresh.resolvedSettings() });
});

// ---------------------------------------------------------------- Account
meRouter.patch('/account', async (req, res) => {
  const body = req.body ?? {};
  const fields = {};
  if (body.backupEmail !== undefined) {
    const parsed = backupEmailSchema.safeParse(body.backupEmail);
    if (!parsed.success) fields.backupEmail = parsed.error.issues[0].message;
    else if (parsed.data && parsed.data === req.user.email) fields.backupEmail = 'Use a different address from your Berkeley email';
    else if (parsed.data && (await User.exists({ $or: [{ email: parsed.data }, { backupEmail: parsed.data }], _id: { $ne: req.user._id } }))) fields.backupEmail = 'That address is already used by another account';
    else req.user.backupEmail = parsed.data;
  }
  if (body.language !== undefined) {
    if (body.language !== 'en') fields.language = 'Only English is available for now';
    else req.user.language = 'en';
  }
  if (Object.keys(fields).length) return bad(res, 'Check the highlighted fields.', fields);
  await req.user.save();
  res.json(await self(req.user));
});

meRouter.post('/password', sensitiveLimit, async (req, res) => {
  const parsed = changePasswordSchema.safeParse(req.body ?? {});
  if (!parsed.success) return invalid(res, parsed.error);
  const { currentPassword, newPassword } = parsed.data;
  if (!(await verifyPassword(currentPassword, req.user.passwordHash))) return bad(res, 'Check the highlighted fields.', { currentPassword: 'That isn’t your current password' });
  if (passwordContainsIdentity(newPassword, req.user.username, req.user.email)) return bad(res, 'Check the highlighted fields.', { newPassword: 'Your password can’t include your username or email' });
  if (await verifyPassword(newPassword, req.user.passwordHash)) return bad(res, 'Check the highlighted fields.', { newPassword: 'Choose a password you haven’t used here' });
  req.user.passwordHash = await hashPassword(newPassword);
  await req.user.save();
  const signedOut = await revokeSessions(req.user._id, { except: req.session.sid });
  res.json({ ok: true, signedOutOtherDevices: signedOut });
});

// Two-step verification by email code
async function emailCode(user, purpose) {
  const { code, codeHash, challengeId } = newEmailCode();
  Object.assign(user.twoFactor, { codeHash, challengeId, purpose, expiresAt: new Date(Date.now() + 10 * 60 * 1000), attempts: 0 });
  await user.save();
  await sendMail({
    to: user.email,
    subject: { enable: 'Your CalSpots code to turn on two-step verification', verify: 'Your CalSpots code to verify your email', signin: 'Your CalSpots sign-in code' }[purpose],
    text: [`Your code is ${code}`, '', 'It expires in 10 minutes. If you didn’t ask for it, you can ignore this email; someone would still need your password.', '', 'CalSpots'].join('\n'),
  });
  return challengeId;
}

/** Checks a code against the pending challenge; returns an error message or null. */
export async function checkEmailCode(user, code, purpose) {
  const t = user.twoFactor;
  if (!t?.codeHash || t.purpose !== purpose || !t.expiresAt || t.expiresAt < new Date()) return 'That code has expired. Send a new one.';
  if (t.attempts >= 5) return 'Too many wrong codes. Send a new one.';
  if (hashToken(String(code || '').trim()) !== t.codeHash) {
    t.attempts += 1;
    await user.save();
    return 'That code isn’t right. Check the latest email.';
  }
  t.codeHash = null; t.challengeId = null; t.purpose = null; t.expiresAt = null; t.attempts = 0;
  return null;
}
export { emailCode };

meRouter.post('/2fa/start', sensitiveLimit, async (req, res) => {
  if (req.user.twoFactor.enabled) return bad(res, 'Two-step verification is already on.');
  await emailCode(req.user, 'enable');
  res.json({ ok: true, sentTo: req.user.email });
});

meRouter.post('/2fa/confirm', sensitiveLimit, async (req, res) => {
  const err = await checkEmailCode(req.user, req.body?.code, 'enable');
  if (err) return bad(res, err, { code: err });
  req.user.twoFactor.enabled = true;
  req.user.emailVerifiedAt ||= new Date();
  await req.user.save();
  res.json(await self(req.user));
});

meRouter.post('/verify-email/start', sensitiveLimit, async (req, res) => {
  if (req.user.emailVerifiedAt) return res.json({ ok: true, alreadyVerified: true });
  await emailCode(req.user, 'verify');
  res.json({ ok: true, sentTo: req.user.email });
});

meRouter.post('/verify-email/confirm', sensitiveLimit, async (req, res) => {
  const err = await checkEmailCode(req.user, req.body?.code, 'verify');
  if (err) return bad(res, err, { code: err });
  req.user.emailVerifiedAt = new Date();
  await req.user.save();
  res.json(await self(req.user));
});

meRouter.post('/2fa/disable', sensitiveLimit, async (req, res) => {
  if (!(await verifyPassword(String(req.body?.password || ''), req.user.passwordHash))) return bad(res, 'Check the highlighted fields.', { password: 'That isn’t your password' });
  req.user.twoFactor.enabled = false;
  await req.user.save();
  res.json(await self(req.user));
});

// Sessions and sign-in history
meRouter.get('/sessions', async (req, res) => {
  const sessions = await Session.find({ user: req.user._id, revokedAt: null }).sort({ lastActiveAt: -1 }).limit(50);
  res.json({
    sessions: sessions.map((s) => ({
      id: s._id.toString(), device: s.device, browser: s.browser, location: s.location,
      lastActiveAt: s.lastActiveAt, createdAt: s.createdAt, current: s.sid === req.session.sid,
    })),
  });
});

meRouter.delete('/sessions/:id', async (req, res) => {
  if (!ObjectId.isValid(req.params.id)) return res.status(404).json({ error: 'That device isn’t signed in.' });
  const s = await Session.findOne({ _id: req.params.id, user: req.user._id, revokedAt: null });
  if (!s) return res.status(404).json({ error: 'That device isn’t signed in.' });
  s.revokedAt = new Date();
  await s.save();
  if (s.sid === req.session.sid) clearSessionCookie(res);
  res.json({ ok: true, current: s.sid === req.session.sid });
});

meRouter.post('/sessions/revoke-others', async (req, res) => {
  res.json({ ok: true, signedOut: await revokeSessions(req.user._id, { except: req.session.sid }) });
});

meRouter.get('/logins', async (req, res) => {
  const events = await LoginEvent.find({ user: req.user._id }).sort({ at: -1 }).limit(10);
  res.json({ logins: events.map((e) => ({ at: e.at, success: e.success, method: e.method, device: e.device, browser: e.browser, location: e.location })) });
});

// Deactivate / delete
meRouter.post('/deactivate', sensitiveLimit, async (req, res) => {
  if (!(await verifyPassword(String(req.body?.password || ''), req.user.passwordHash))) return bad(res, 'Check the highlighted fields.', { password: 'That isn’t your password' });
  req.user.deactivatedAt = new Date();
  await req.user.save();
  await revokeSessions(req.user._id);
  clearSessionCookie(res);
  res.json({ ok: true });
});

meRouter.post('/delete', sensitiveLimit, async (req, res) => {
  const { username, password, keepContent } = req.body ?? {};
  const fields = {};
  if (String(username || '').trim().toLowerCase() !== req.user.usernameLower) fields.username = `Type ${req.user.username} to confirm`;
  if (!(await verifyPassword(String(password || ''), req.user.passwordHash))) fields.password = 'That isn’t your password';
  if (typeof keepContent !== 'boolean') fields.keepContent = 'Choose what happens to your spots and reviews';
  if (Object.keys(fields).length) return bad(res, 'Check the highlighted fields.', fields);
  await deleteAccount(req.user, { keepContent });
  clearSessionCookie(res);
  res.json({ ok: true });
});

export async function deleteAccount(user, { keepContent }) {
  const id = user._id;
  if (keepContent) {
    await Promise.all([
      Review.updateMany({ user: id }, { user: null, anonymous: true }),
      Spot.updateMany({ createdBy: id }, { createdBy: null }),
    ]);
  } else {
    const spots = await Spot.find({ createdBy: id }, { _id: 1 });
    await Promise.all([
      Review.deleteMany({ $or: [{ user: id }, { spot: { $in: spots.map((s) => s._id) } }] }),
      Spot.deleteMany({ createdBy: id }),
    ]);
  }
  await Promise.all([
    Review.updateMany({ helpfulBy: id }, { $pull: { helpfulBy: id } }),
    deleteSavesOf(id), // Saved: every save and collection (Spot.saveCount lowered)
    Session.deleteMany({ user: id }),
    LoginEvent.deleteMany({ user: id }),
    Notification.deleteMany({ user: id }),
    Image.deleteMany({ owner: id, kind: { $ne: 'group' } }), // a group keeps the photo a member uploaded
    Feedback.updateMany({ user: id }, { user: null }),
    User.updateMany({ blocked: id }, { $pull: { blocked: id } }),
    Friendship.deleteMany({ $or: [{ requester: id }, { recipient: id }] }),
    removeAllFollowsOf(id), // Discussion follows, with the other side's counts fixed
  ]);
  await leaveAllGroups(id, { deleteMessages: !keepContent }); // ownership passes on; DMs and emptied groups are deleted
  await leaveAllTables(id); // Discussion Tables: memberships go (counts fixed); owned Tables pass on or, when empty, are deleted
  await deletePostsOf(id, { keepContent }); // threads, comments, votes, saves (kept as 'Deleted user' when keepContent)
  await User.deleteOne({ _id: id });
}

// ---------------------------------------------------------------- Privacy: people and data
meRouter.get('/blocked', async (req, res) => {
  const users = await User.find({ _id: { $in: req.user.blocked } }, { username: 1, firstName: 1, lastName: 1, displayName: 1, avatar: 1 });
  res.json({ blocked: users.map((u) => ({ id: u._id.toString(), username: u.username, name: u.displayName || `${u.firstName} ${u.lastName}`, avatar: { url: u.avatar?.imageId ? `/api/images/${u.avatar.imageId}` : null, color: u.avatar?.color || 'blue' } })) });
});

meRouter.post('/blocked', async (req, res) => {
  const target = await User.findOne({ usernameLower: String(req.body?.username || '').trim().toLowerCase().replace(/^@/, '') });
  if (!target) return bad(res, 'No one has that username.', { username: 'No one has that username' });
  if (target._id.equals(req.user._id)) return bad(res, 'You can’t block yourself.', { username: 'You can’t block yourself' });
  await blockUser(req.user, target); // same as POST /api/users/:username/block: also ends friendship and requests
  res.json({ ok: true });
});

meRouter.delete('/blocked/:id', async (req, res) => {
  if (ObjectId.isValid(req.params.id)) await unblockUser(req.user, req.params.id);
  res.json({ ok: true });
});

meRouter.post('/clear', async (req, res) => {
  const what = req.body?.what;
  if (what === 'search') req.user.searchHistory = [];
  else if (what === 'recent') req.user.recentSpots = [];
  else if (what === 'filters') {
    req.user.settings = { ...(req.user.settings || {}), map: { ...(req.user.settings?.map || {}), defaultFilters: [] } };
    req.user.markModified('settings');
  } else return bad(res, 'Unknown thing to clear.');
  await req.user.save();
  res.json({ ok: true, user: req.user.toPublic() });
});

meRouter.post('/history/search', async (req, res) => {
  const q = String(req.body?.q || '').trim().slice(0, 80);
  if (q) {
    req.user.searchHistory = [{ q, at: new Date() }, ...req.user.searchHistory.filter((h) => h.q.toLowerCase() !== q.toLowerCase())].slice(0, 20);
    await req.user.save();
  }
  res.json({ ok: true });
});

/** Spots I opened recently, newest first (the chat spot picker's Recent tab). */
meRouter.get('/recent-spots', async (req, res) => {
  const ids = (req.user.recentSpots || []).map((r) => r.spot);
  const spots = await Spot.find({ _id: { $in: ids }, ...ACTIVE }, { name: 1, category: 1, categoryOther: 1, source: 1, photos: 1, features: 1, hours: 1, hoursText: 1, location: 1 }).lean();
  const byId = new Map(spots.map((s) => [String(s._id), s]));
  res.json({
    spots: req.user.recentSpots
      .map((r) => ({ at: r.at, s: byId.get(String(r.spot)) }))
      .filter((x) => x.s)
      .map(({ at, s }) => ({ id: String(s._id), name: s.name, category: s.category, isOfficial: isOfficialSource(s.source), features: s.features || [], hours: s.hours && typeof s.hours === 'object' ? s.hours : null, hoursText: s.hoursText || (typeof s.hours === 'string' ? s.hours : ''), lat: s.location?.coordinates?.[1], lng: s.location?.coordinates?.[0], photo: s.photos?.[0] ? { url: s.photos[0].url, width: s.photos[0].width, height: s.photos[0].height, credit: s.photos[0].credit || '', isPlaceholder: !!s.photos[0].isPlaceholder } : null, viewedAt: at })),
  });
});

meRouter.post('/history/spot', async (req, res) => {
  const id = String(req.body?.spotId || '');
  if (ObjectId.isValid(id) && (await Spot.exists({ _id: id }))) {
    req.user.recentSpots = [{ spot: new ObjectId(id), at: new Date() }, ...req.user.recentSpots.filter((r) => String(r.spot) !== id)].slice(0, 20);
    await req.user.save();
  }
  res.json({ ok: true });
});

meRouter.put('/map-position', async (req, res) => {
  const { lat, lng, zoom } = req.body ?? {};
  if (!req.user.resolvedSettings().privacy.rememberMapPosition) return res.json({ ok: true, saved: false });
  if (![lat, lng, zoom].every((n) => typeof n === 'number' && Number.isFinite(n)) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return bad(res, 'Invalid map position.');
  req.user.lastMapPosition = { lat, lng, zoom };
  await req.user.save();
  res.json({ ok: true, saved: true });
});

/** The Saved part of the data export: saved spots (with notes), posts, comments and collections. */
async function exportSaves(userId, saves) {
  const ids = (type) => saves.filter((s) => s.targetType === type).map((s) => s.target);
  const [spots, cols] = await Promise.all([
    Spot.find({ _id: { $in: ids('spot') } }, { name: 1 }).lean(),
    Collection.find({ user: userId }).sort({ createdAt: 1 }).lean(),
  ]);
  const spotName = new Map(spots.map((s) => [String(s._id), s.name]));
  const colName = new Map(cols.map((c) => [String(c._id), c.name]));
  return {
    savedSpots: saves.filter((s) => s.targetType === 'spot').map((s) => ({
      spot: spotName.get(String(s.target)) ?? null, spotId: String(s.target), note: s.note || '', collections: (s.collections || []).map((c) => colName.get(String(c))).filter(Boolean), savedAt: s.createdAt,
    })),
    savedPosts: saves.filter((s) => s.targetType === 'post').map((s) => ({ postId: String(s.target), savedAt: s.createdAt })),
    savedComments: saves.filter((s) => s.targetType === 'comment').map((s) => ({ commentId: String(s.target), savedAt: s.createdAt })),
    collections: cols.map((c) => ({ name: c.name, description: c.description || '', isPublic: !!c.isPublic, spots: (c.spots || []).map((id) => spotName.get(String(id)) ?? String(id)), createdAt: c.createdAt })),
  };
}

meRouter.get('/export', async (req, res) => {
  const u = req.user;
  const [spots, reviews, saved, sessions, logins, notifications] = await Promise.all([
    Spot.find({ createdBy: u._id }),
    Review.find({ user: u._id }).populate('spot', 'name'),
    Save.find({ user: u._id }).sort({ createdAt: -1 }).lean(),
    Session.find({ user: u._id }),
    LoginEvent.find({ user: u._id }).sort({ at: -1 }),
    Notification.find({ user: u._id }).sort({ createdAt: -1 }),
  ]);
  const data = {
    exportedAt: new Date().toISOString(),
    profile: u.toPublic(),
    searchHistory: u.searchHistory,
    recentlyViewed: u.recentSpots,
    spotsPosted: spots.map((s) => s.toPublic()),
    reviews: reviews.map((r) => ({ spot: r.spot?.name, rating: r.rating, text: r.text, anonymous: r.anonymous, helpfulVotes: r.helpfulBy.length, createdAt: r.createdAt })),
    ...(await exportSaves(u._id, saved)),
    sessions: sessions.map((s) => ({ device: s.device, browser: s.browser, location: s.location, startedAt: s.createdAt, lastActiveAt: s.lastActiveAt, signedOutAt: s.revokedAt })),
    signIns: logins.map((l) => ({ at: l.at, success: l.success, method: l.method, device: l.device, browser: l.browser, location: l.location })),
    notifications: notifications.map((n) => ({ type: n.type, title: n.title, body: n.body, at: n.createdAt, readAt: n.readAt })),
  };
  res.setHeader('Content-Disposition', `attachment; filename="calspots-data-${u.username}.json"`);
  res.json(data);
});

// ---------------------------------------------------------------- Saved spots and notifications
// Aliases kept for older clients (docs/saved-plan.md 2): the new API is /api/saves (routes/saves.js).
meRouter.get('/saved', async (req, res) => {
  const saved = await Save.find({ user: req.user._id, targetType: 'spot' }).sort({ createdAt: -1 }).limit(500).lean();
  const spots = await Spot.find({ _id: { $in: saved.map((s) => s.target) } });
  const byId = new Map(spots.map((s) => [String(s._id), s]));
  res.json({
    spots: await decorateSpots(req.user, saved.filter((s) => byId.has(String(s.target))).map((s) => ({ ...byId.get(String(s.target)).toPublic(), savedAt: s.createdAt, note: s.note || '', isSaved: true }))),
  });
});

meRouter.put('/saved/:spotId', async (req, res) => {
  await saveTarget(req.user, 'spot', req.params.spotId);
  res.json({ ok: true, saved: true, isSaved: true });
});

meRouter.delete('/saved/:spotId', async (req, res) => {
  await unsaveTarget(req.user, 'spot', req.params.spotId);
  res.json({ ok: true, saved: false, isSaved: false });
});

const unreadCount = (userId) => Notification.countDocuments({ user: userId, readAt: null });

meRouter.get('/notifications', async (req, res) => {
  const [list, unread] = await Promise.all([
    Notification.find({ user: req.user._id }).sort({ createdAt: -1, _id: -1 }).limit(30),
    unreadCount(req.user._id),
  ]);
  const items = list.map((n) => ({ id: n._id.toString(), type: n.type, title: n.title, body: n.body, link: n.link, readAt: n.readAt, createdAt: n.createdAt }));
  // Notifications about a spot (link /spots/:id) carry a small spot card so the bell can offer Save: isSaved, saveCount,
  // friendsSaved. One batch for the whole list.
  const spotIds = [...new Set(items.map((n) => /^\/spots\/([a-f0-9]{24})/.exec(n.link || '')?.[1]).filter(Boolean))];
  const cards = new Map();
  if (spotIds.length) {
    const spots = await Spot.find({ _id: { $in: spotIds }, ...ACTIVE }, { name: 1, category: 1, source: 1 }).lean();
    spots.forEach((s) => cards.set(String(s._id), { id: String(s._id), name: s.name, category: s.category, isOfficial: isOfficialSource(s.source) }));
    await decorateSpots(req.user, [...cards.values()]);
  }
  for (const n of items) n.spot = cards.get(/^\/spots\/([a-f0-9]{24})/.exec(n.link || '')?.[1]) || null; // null when it isn't about a spot, or the spot is gone
  res.json({ unread, notifications: items });
});

/** Just the number for the bell badge: cheap enough to ask for every minute. */
meRouter.get('/notifications/unread', async (req, res) => {
  res.json({ unread: await unreadCount(req.user._id) });
});

meRouter.post('/notifications/:id/read', async (req, res) => {
  if (!ObjectId.isValid(req.params.id)) return res.status(404).json({ error: 'That notification doesn’t exist.' });
  await Notification.updateOne({ _id: req.params.id, user: req.user._id, readAt: null }, { readAt: new Date() });
  res.json({ ok: true, unread: await unreadCount(req.user._id) });
});

meRouter.post('/notifications/read', async (req, res) => {
  await Notification.updateMany({ user: req.user._id, readAt: null }, { readAt: new Date() });
  res.json({ ok: true });
});
