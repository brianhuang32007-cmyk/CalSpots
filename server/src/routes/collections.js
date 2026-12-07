import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { requireAuth } from '../middleware/requireAuth.js';
import { isTest } from '../config.js';
import { User } from '../models/User.js';
import { Collection } from '../models/Collection.js';
import { HttpError } from '../lib/groups.js';
import { resolveSettings } from '../lib/settings.js';
import { blockedEitherWay } from '../lib/friends.js';
import {
  createCollection, updateCollection, deleteCollection, setCollectionSpots, copyCollection, loadCollection, collectionCards, idStr,
} from '../lib/saves.js';
import { collectionItems } from '../lib/savedList.js';

/*
 * Collections of saved spots (docs/saved-plan.md 2). Signed in. Private collections answer 404 to everyone but
 * their owner; public ones open for anyone signed in (blocked either way → 404).
 *   GET    /api/collections                         → { collections: CollectionCard[] } (mine, newest change first)
 *   POST   /api/collections { name, description?, isPublic?, spotIds? } → 201 { collection: CollectionCard }
 *   GET    /api/collections/:id?q=&category=&features=&open=&maxMi=&sort=custom|recent|closest|rating|name|open_first
 *          &lat=&lng=&cursor=&limit=            → { collection: CollectionCard, items: SavedItem[], nextCursor }
 *   PATCH  /api/collections/:id { name?, description?, coverSpotId?, isPublic? } → { collection }
 *   DELETE /api/collections/:id                     → { deleted: true, spotCount } (spots stay saved)
 *   PUT    /api/collections/:id/spots { add?, remove?, order? } → { collection } (adding saves the spot)
 *   POST   /api/collections/:id/copy                → 201 { collection } (a private copy; saves the spots)
 *   GET    /api/users/:username/collections         → { collections: CollectionCard[] } (public only; userCollectionsRouter)
 */
export const collectionsRouter = Router();
collectionsRouter.use(requireAuth);

const writeLimit = rateLimit({
  windowMs: 10 * 60 * 1000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false,
  keyGenerator: (req) => `collection:${req.user._id}`, skip: () => isTest,
  message: { error: 'You’re changing collections very fast. Wait a few minutes and try again.' },
});

const body = (req) => (req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {});
const cardOf = async (viewer, col) => (await collectionCards(viewer, [col]))[0];

collectionsRouter.get('/', async (req, res) => {
  const cols = await Collection.find({ user: req.user._id }).sort({ updatedAt: -1, _id: -1 }).lean();
  res.json({ collections: await collectionCards(req.user, cols) });
});

collectionsRouter.post('/', writeLimit, async (req, res) => {
  const b = body(req);
  const col = await createCollection(req.user, { name: b.name, description: b.description, isPublic: b.isPublic, spotIds: b.spotIds });
  res.status(201).json({ collection: await cardOf(req.user, col) });
});

collectionsRouter.get('/:id', async (req, res) => {
  const col = await loadCollection(req.user, req.params.id);
  const { items, nextCursor } = await collectionItems(req.user, col, req.query);
  res.json({ collection: await cardOf(req.user, col), items, nextCursor });
});

collectionsRouter.patch('/:id', writeLimit, async (req, res) => {
  const b = body(req);
  const col = await updateCollection(req.user, req.params.id, { name: b.name, description: b.description, coverSpotId: b.coverSpotId, isPublic: b.isPublic });
  res.json({ collection: await cardOf(req.user, col) });
});

collectionsRouter.delete('/:id', writeLimit, async (req, res) => {
  res.json(await deleteCollection(req.user, req.params.id));
});

collectionsRouter.put('/:id/spots', writeLimit, async (req, res) => {
  const b = body(req);
  const col = await setCollectionSpots(req.user, req.params.id, { add: b.add, remove: b.remove, order: b.order });
  res.json({ collection: await cardOf(req.user, col) });
});

collectionsRouter.post('/:id/copy', writeLimit, async (req, res) => {
  const col = await copyCollection(req.user, req.params.id);
  res.status(201).json({ collection: await cardOf(req.user, col) });
});

/**
 * GET /api/users/:username/collections: the person's public collections. Mounted at /api/users before
 * usersRouter (whose /:username/:tab would answer 404 otherwise).
 */
export const userCollectionsRouter = Router();
userCollectionsRouter.get('/:username/collections', requireAuth, async (req, res) => {
  const name = String(req.params.username || '').trim().toLowerCase().replace(/^@/, '');
  const owner = await User.findOne({ usernameLower: name, deactivatedAt: null }, { username: 1, blocked: 1, settings: 1 }).lean();
  if (!owner) throw new HttpError(404, 'That profile doesn’t exist.');
  const isSelf = idStr(owner) === idStr(req.user._id);
  if (!isSelf) {
    const blocked = await blockedEitherWay(req.user);
    if (blocked.has(idStr(owner))) throw new HttpError(404, 'That profile doesn’t exist.');
    if (resolveSettings(owner.settings || {}).privacy.profileVisibility === 'only_me') {
      throw new HttpError(403, 'This profile is private.', { private: true });
    }
  }
  const cols = await Collection.find({ user: owner._id, isPublic: true }).sort({ updatedAt: -1, _id: -1 }).limit(100).lean();
  res.json({ collections: await collectionCards(req.user, cols) });
});
