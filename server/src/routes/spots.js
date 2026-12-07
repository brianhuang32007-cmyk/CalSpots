import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { Spot, CATEGORIES, FEATURES } from '../models/Spot.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { isTest } from '../config.js';
import { fieldErrors } from '../lib/validation.js';
import { reverseGeocode } from '../lib/geocode.js';

export const spotsRouter = Router();

/** Spots have to be around Berkeley: campus, Southside, Northside, downtown, Elmwood, the Marina. */
export const AREA = { south: 37.835, north: 37.905, west: -122.32, east: -122.225 };
const inArea = (lat, lng) => lat >= AREA.south && lat <= AREA.north && lng >= AREA.west && lng <= AREA.east;
const OUTSIDE = 'That pin is outside Berkeley. Move it to where the spot is.';

const coord = (min, max) => z.coerce.number({ error: 'Set the spot’s location' }).finite().min(min).max(max);
const optionalText = (max, label) => z.string().trim().max(max, `Keep ${label} under ${max} characters`).optional().default('');

export const newSpotSchema = z
  .object({
    name: z.string({ error: 'Name the spot' }).trim().min(2, 'Name the spot (at least 2 characters)').max(80, 'Keep the name under 80 characters'),
    category: z.enum(CATEGORIES, { error: 'Pick what kind of place it is' }),
    features: z.array(z.enum(FEATURES)).max(FEATURES.length).optional().default([]),
    lat: coord(-90, 90),
    lng: coord(-180, 180),
    address: optionalText(160, 'the address'),
    hours: optionalText(80, 'the hours'),
    note: optionalText(280, 'the note'),
    accessible: z.union([z.boolean(), z.null()]).optional().default(null),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (!inArea(v.lat, v.lng)) ctx.addIssue({ code: 'custom', path: ['location'], message: OUTSIDE });
  });

const postLimit = rateLimit({ windowMs: 60 * 60 * 1000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false, skip: () => isTest, message: { error: 'You’ve posted a lot of spots this hour. Try again later.' } });
const lookupLimit = rateLimit({ windowMs: 60 * 1000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false, skip: () => isTest, message: { error: 'Too many lookups. Wait a minute.' } });

spotsRouter.get('/', async (req, res) => {
  const spots = await Spot.find().sort({ createdAt: -1 }).limit(500);
  res.json({ spots: spots.map((s) => s.toPublic()) });
});

/** Street address for a pin, so students don't have to type one. Empty when none is found. */
spotsRouter.get('/address', requireAuth, lookupLimit, async (req, res) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return res.status(400).json({ error: 'Send lat and lng.' });
  if (!inArea(lat, lng)) return res.json({ address: '', inArea: false });
  res.json({ address: await reverseGeocode(lat, lng), inArea: true });
});

spotsRouter.post('/', requireAuth, postLimit, async (req, res) => {
  const parsed = newSpotSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Check the highlighted fields.', fields: fieldErrors(parsed.error) });
  const v = parsed.data;

  // The same place posted twice: same name within about 75 m.
  const nameRe = new RegExp(`^${v.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
  const dupe = await Spot.findOne({
    name: nameRe,
    location: { $nearSphere: { $geometry: { type: 'Point', coordinates: [v.lng, v.lat] }, $maxDistance: 75 } },
  });
  if (dupe) return res.status(409).json({ error: `${dupe.name} is already on the map.`, spotId: dupe._id.toString() });

  const spot = await Spot.create({
    name: v.name,
    category: v.category,
    features: [...new Set(v.features)],
    location: { type: 'Point', coordinates: [v.lng, v.lat] },
    address: v.address,
    hours: v.hours,
    note: v.note,
    accessible: v.accessible,
    source: 'student',
    createdBy: req.user._id,
  });
  res.status(201).json({ spot: spot.toPublic() });
});
