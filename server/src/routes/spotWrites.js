/*
 * Writing spots (Posting Phase B). Mounted on the spots router by routes/spots.js (before GET /:id):
 *
 *   GET    /api/spots/nearby?lat=&lng=&name=   → { matches: [{ spot, distanceM, nameSimilarity }] }
 *          Spots within 30 m, or with a very similar name within 300 m (the form's "Is it one of these?").
 *   POST   /api/spots                          the full spot form → 201 { spot, postId, skippedTables }
 *          ≥ 1 photo from POST /api/uploads?kind=spot, category / features from shared/taxonomy.js (Silent and
 *          Talking allowed not both), structured hours, optional first review, "Also share to" Table ids.
 *          5 spots a day per student. Spot + its "New spot" Discussion post are one write (createSpotWithPost).
 *   PATCH  /api/spots/:id                      the poster changes anything except the location → { spot }
 *   DELETE /api/spots/:id                      the poster deletes it; hidden instead when others reviewed it
 *          → { deleted: true } | { hidden: true }
 *   POST   /api/spots/:id/edits { field, value }   anyone signed in:
 *          hours / features apply now (SpotEdit 'applied', the poster is notified "Maya updated the hours of
 *          Moffitt"); photos are appended; closed / location become pending suggestions for admins.
 *          → 201 { edit: { id, field, status }, spot }
 */
import mongoose from 'mongoose';
import { requireAuth } from '../middleware/requireAuth.js';
import { Spot, ACTIVE } from '../models/Spot.js';
import { SpotEdit } from '../models/Post.js';
import { Review } from '../models/Activity.js';
import { HiddenSpot } from '../models/Discover.js';
import { fieldErrors } from '../lib/validation.js';
import { notify } from '../lib/notify.js';
import { notifySavedSpotChanged, notifySavedSpotClosed } from '../lib/savedNotify.js';
import { HttpError } from '../lib/groups.js';
import {
  LIMITS, LOCATION_KEYS, OUTSIDE, inArea, newSpotSchema, editSpotSchema, suggestionSchema,
  normalizeHours, resolvePhotos, nameSimilarity, metersBetween,
} from '../lib/spotForm.js';
import { FEATURE_KEYS, findConflict } from '../../../shared/taxonomy.js';

const DAY = 24 * 60 * 60 * 1000;
const isId = (id) => mongoose.isValidObjectId(id);
const GONE = 'That spot doesn’t exist.';
const firstName = (u) => (u.displayName ? u.displayName.split(/\s+/)[0] : u.firstName || u.username);
const isAdmin = (u) => u?.role === 'admin';
const badFields = (res, error) => res.status(400).json({ error: 'Check the highlighted fields.', fields: fieldErrors(error) });

/** Discussion hooks (lib/discussSpots.js); loaded lazily so spots keep working if that module changes. */
async function discussHooks() {
  try {
    return await import('../lib/discussSpots.js');
  } catch (err) {
    console.error('[spots] discussion hooks unavailable:', err.message);
    return {};
  }
}

/** A spot the viewer may change: exists, not removed; hidden only for its poster and admins. */
async function loadSpot(id, viewer) {
  if (!isId(id)) throw new HttpError(404, GONE);
  const spot = await Spot.findById(id);
  if (!spot || spot.inactive || spot.status === 'removed') throw new HttpError(404, GONE);
  if (spot.status === 'hidden' && !(viewer && (spot.createdBy?.equals(viewer._id) || isAdmin(viewer)))) throw new HttpError(404, GONE);
  return spot;
}

/** Fields only the app can set (docs/map-plan.md 1.3): dropped from any client body, never an error. */
const PRIVILEGED = ['source', 'isOfficial', 'promotedAt', 'promotedBy'];
const withoutPrivileged = (body) => Object.fromEntries(Object.entries(body && typeof body === 'object' ? body : {}).filter(([k]) => !PRIVILEGED.includes(k)));

export function spotWriteRoutes(router) {
  /** Possible duplicates of a spot about to be posted. */
  router.get('/nearby', requireAuth, async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return res.status(400).json({ error: 'Send lat and lng.' });
    const name = String(req.query.name || '').trim().slice(0, 80);
    const near = await Spot.find({
      ...ACTIVE,
      location: { $nearSphere: { $geometry: { type: 'Point', coordinates: [lng, lat] }, $maxDistance: LIMITS.similarNameMeters } },
    }).limit(100);
    const matches = near
      .map((s) => {
        const [sLng, sLat] = s.location.coordinates;
        const distanceM = Math.round(metersBetween({ lat, lng }, { lat: sLat, lng: sLng }));
        const similarity = name ? nameSimilarity(name, s.name) : 0;
        return { s, distanceM, similarity };
      })
      .filter((m) => m.distanceM <= LIMITS.duplicateMeters || m.similarity >= LIMITS.similarName)
      .sort((a, b) => b.similarity - a.similarity || a.distanceM - b.distanceM)
      .slice(0, 5);
    res.json({ matches: matches.map((m) => ({ spot: m.s.toPublic(), distanceM: m.distanceM, nameSimilarity: m.similarity })) });
  });

  /** The full "Post a spot" form. */
  router.post('/', requireAuth, async (req, res) => {
    const parsed = newSpotSchema.safeParse(withoutPrivileged(req.body));
    if (!parsed.success) return badFields(res, parsed.error);
    const v = parsed.data;

    const today = await Spot.countDocuments({ createdBy: req.user._id, createdAt: { $gte: new Date(Date.now() - DAY) } });
    if (today >= LIMITS.spotsPerDay) return res.status(429).json({ error: `You can post ${LIMITS.spotsPerDay} spots a day. Try again tomorrow.` });

    // The same place posted twice: same name within about 75 m.
    const nameRe = new RegExp(`^${v.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
    const dupe = await Spot.findOne({
      ...ACTIVE,
      name: nameRe,
      location: { $nearSphere: { $geometry: { type: 'Point', coordinates: [v.lng, v.lat] }, $maxDistance: LIMITS.exactNameMeters } },
    });
    if (dupe) return res.status(409).json({ error: `${dupe.name} is already on the map.`, spotId: dupe._id.toString() });

    const photos = await resolvePhotos(v.photos, { user: req.user });
    const { hours, hoursText } = normalizeHours(v.hours);
    const spotData = {
      name: v.name,
      category: v.category,
      categoryOther: v.category === 'other' ? v.categoryOther : '',
      features: [...new Set(v.features)],
      location: { type: 'Point', coordinates: [v.lng, v.lat] },
      address: v.address,
      building: v.building,
      floorOrRoom: v.floorOrRoom,
      description: v.description ?? v.note ?? '',
      hours,
      hoursText: hoursText || '',
      accessNotes: v.accessNotes,
      hoursCheckedAt: hours ? new Date() : null,
      photos,
      accessible: v.accessible,
      status: 'active',
    };

    const { createSpotWithPost } = await discussHooks();
    let spot;
    let postId = null;
    let skippedTables = [];
    if (typeof createSpotWithPost === 'function') {
      const made = await createSpotWithPost(spotData, { user: req.user, review: v.review, alsoShareTo: v.alsoShareTo });
      spot = await Spot.findById(made.spot._id);
      postId = made.post?._id ? String(made.post._id) : null;
      skippedTables = made.skippedTables || [];
    } else {
      // CALL SITE (Discussion): createSpotWithPost from lib/discussSpots.js makes the spot and its "New spot" post in
      // one transaction. Without it, the spot is created alone; ensureSpotPost() makes its post later.
      spot = await Spot.create({ ...spotData, source: 'community', createdBy: req.user._id });
      if (v.review) await Review.create({ spot: spot._id, user: req.user._id, rating: v.review.rating, text: v.review.text });
    }
    res.status(201).json({ spot: spot.toPublic(), postId, skippedTables });
  });

  /** The poster edits their spot (everything except where it is). */
  router.patch('/:id', requireAuth, async (req, res) => {
    const spot = await loadSpot(req.params.id, req.user);
    if (!spot.createdBy?.equals(req.user._id)) return res.status(403).json({ error: 'Only the student who posted this spot can edit it. Suggest a fix instead.' });
    const body = withoutPrivileged(req.body);
    if (LOCATION_KEYS.some((k) => k in body)) {
      return res.status(400).json({ error: 'The location can’t be changed here. Use Suggest a fix to move the pin.', fields: { location: 'The location can’t be changed' } });
    }
    const parsed = editSpotSchema.safeParse(body);
    if (!parsed.success) return badFields(res, parsed.error);
    const v = parsed.data;

    const set = {};
    for (const k of ['name', 'building', 'floorOrRoom', 'accessNotes', 'accessible']) if (v[k] !== undefined) set[k] = v[k];
    if (v.description !== undefined || v.note !== undefined) set.description = v.description ?? v.note;
    if (v.category !== undefined) set.category = v.category;
    const category = set.category ?? spot.category;
    if (v.categoryOther !== undefined || v.category !== undefined) {
      const other = v.categoryOther ?? spot.categoryOther;
      if (category === 'other' && !String(other || '').trim()) return res.status(400).json({ error: 'Check the highlighted fields.', fields: { categoryOther: 'Say what kind of place it is' } });
      set.categoryOther = category === 'other' ? other : '';
    }
    if (v.features !== undefined) set.features = [...new Set(v.features)];
    if (v.hours !== undefined) {
      const { hours, hoursText } = normalizeHours(v.hours);
      set.hours = hours;
      if (hoursText !== null) set.hoursText = hoursText;
      set.hoursCheckedAt = hours ? new Date() : null;
    }
    if (v.photos !== undefined) {
      if (v.photos.length > LIMITS.maxPhotos) return res.status(400).json({ error: `A spot can have up to ${LIMITS.maxPhotos} photos.` });
      set.photos = await resolvePhotos(v.photos, { user: req.user, existing: spot.photos });
    }
    const hoursBefore = JSON.stringify(spot.hours ?? null);
    spot.set(set);
    await spot.save();
    // Saved (plan 3.3): people who saved it hear about changed hours (never the editor).
    if (v.hours !== undefined && JSON.stringify(spot.hours ?? null) !== hoursBefore) await notifySavedSpotChanged(spot, { editorId: req.user._id, what: 'hours' });
    res.json({ spot: spot.toPublic() });
  });

  /** The poster deletes their spot. When other students reviewed it, it's hidden instead so their reviews stay. */
  router.delete('/:id', requireAuth, async (req, res) => {
    const spot = await loadSpot(req.params.id, req.user);
    if (!spot.createdBy?.equals(req.user._id) && !isAdmin(req.user)) return res.status(403).json({ error: 'Only the student who posted this spot can delete it.' });
    const hooks = await discussHooks();
    const othersReviewed = await Review.exists({ spot: spot._id, user: { $ne: spot.createdBy } });
    if (othersReviewed) {
      spot.status = 'hidden';
      await spot.save();
      if (typeof hooks.onSpotHidden === 'function') await hooks.onSpotHidden(spot._id, { hidden: true });
      await notifySavedSpotClosed(spot, { editorId: req.user._id });
      return res.json({ hidden: true, deleted: false });
    }
    await Promise.all([
      Spot.deleteOne({ _id: spot._id }),
      Review.deleteMany({ spot: spot._id }),
      HiddenSpot.deleteMany({ spot: spot._id }),
      SpotEdit.deleteMany({ spot: spot._id }),
    ]);
    if (typeof hooks.onSpotDeleted === 'function') await hooks.onSpotDeleted(spot._id);
    await notifySavedSpotClosed(spot, { editorId: req.user._id });
    res.json({ deleted: true, hidden: false });
  });

  /** Suggest a fix / update a spot. */
  router.post('/:id/edits', requireAuth, async (req, res) => {
    const spot = await loadSpot(req.params.id, req.user);
    if (spot.status !== 'active') throw new HttpError(404, GONE);
    const parsed = suggestionSchema.safeParse(req.body ?? {});
    if (!parsed.success) return badFields(res, parsed.error);
    const { field, value } = parsed.data;
    const recent = await SpotEdit.countDocuments({ user: req.user._id, createdAt: { $gte: new Date(Date.now() - DAY) } });
    if (recent >= LIMITS.editsPerDay) return res.status(429).json({ error: 'You’ve sent a lot of updates today. Try again tomorrow.' });

    const now = new Date();
    let edit;
    let what = null; // notification wording
    if (field === 'hours') {
      const raw = value && typeof value === 'object' && 'hours' in value ? value : { hours: value };
      const { hours, hoursText } = normalizeHours(raw.hours);
      const old = { hours: spot.hours ?? null, accessNotes: spot.accessNotes || '' };
      spot.hours = hours;
      if (hoursText !== null) spot.hoursText = hoursText;
      if (raw.accessNotes !== undefined) spot.accessNotes = raw.accessNotes;
      spot.hoursCheckedAt = now;
      spot.communityEditedAt = now;
      await spot.save();
      edit = await SpotEdit.create({ spot: spot._id, user: req.user._id, field, oldValue: old, newValue: { hours, accessNotes: spot.accessNotes }, status: 'applied' });
      what = `updated the hours of ${spot.name}`;
    } else if (field === 'features') {
      const next = FEATURE_KEYS.filter((k) => value.includes(k));
      if (findConflict(next)) return res.status(400).json({ error: 'Check the highlighted fields.', fields: { features: 'Pick Silent or Talking allowed, not both' } });
      const old = [...spot.features];
      spot.features = next;
      spot.communityEditedAt = now;
      await spot.save();
      edit = await SpotEdit.create({ spot: spot._id, user: req.user._id, field, oldValue: old, newValue: next, status: 'applied' });
      what = `updated the features of ${spot.name}`;
    } else if (field === 'photos') {
      if (spot.photos.length + value.length > LIMITS.maxPhotos) return res.status(400).json({ error: `This spot already has ${spot.photos.length} photos. A spot can have up to ${LIMITS.maxPhotos}.` });
      const added = await resolvePhotos(value, { user: req.user, requireCover: false });
      added.forEach((p) => { p.isCover = false; });
      spot.photos.push(...added);
      await spot.save();
      edit = await SpotEdit.create({ spot: spot._id, user: req.user._id, field, oldValue: null, newValue: added.map((p) => p.url), status: 'applied' });
      what = `added ${added.length === 1 ? 'a photo' : 'photos'} to ${spot.name}`;
    } else if (field === 'location') {
      if (!inArea(value.lat, value.lng)) return res.status(400).json({ error: 'Check the highlighted fields.', fields: { location: OUTSIDE } });
      const [lng, lat] = spot.location.coordinates;
      edit = await SpotEdit.create({ spot: spot._id, user: req.user._id, field, oldValue: { lat, lng }, newValue: value, status: 'pending' });
    } else {
      edit = await SpotEdit.create({ spot: spot._id, user: req.user._id, field, oldValue: null, newValue: value === true ? { note: '' } : value, status: 'pending' });
    }

    if (what && spot.createdBy && !spot.createdBy.equals(req.user._id)) {
      await notify(spot.createdBy, 'spot_edit', { title: `${firstName(req.user)} ${what}`, body: '', link: `/spots/${spot._id}` });
    }
    if (edit.status === 'applied' && (field === 'hours' || field === 'features')) await notifySavedSpotChanged(spot, { editorId: req.user._id, what: field === 'hours' ? 'hours' : 'details' });
    res.status(201).json({ edit: { id: String(edit._id), field, status: edit.status }, spot: spot.toPublic() });
  });
}

/** "Updated by @maya 2 days ago": the latest applied SpotEdit of a spot, or null. */
export async function lastUpdate(spotId, viewer, personOf) {
  const edit = await SpotEdit.findOne({ spot: spotId, status: 'applied' }).sort({ createdAt: -1 }).populate('user', 'username firstName lastName displayName avatar blocked deactivatedAt');
  if (!edit) return null;
  const u = edit.user;
  const blocked = u && viewer && (viewer.blocked?.some((b) => b.equals(u._id)) || u.blocked?.some((b) => b.equals(viewer._id)));
  return { field: edit.field, at: edit.createdAt, by: u && !blocked && !u.deactivatedAt ? personOf(u) : null };
}

