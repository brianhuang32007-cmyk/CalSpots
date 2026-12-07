import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { requireAuth } from '../middleware/requireAuth.js';
import { isTest } from '../config.js';
import { HttpError } from '../lib/groups.js';
import { saveTarget, unsaveTarget, patchSave, isSavedMap, counts, assertType, isId } from '../lib/saves.js';
import { listSaves } from '../lib/savedList.js';

/*
 * Saved (docs/saved-plan.md 2). Signed in; everything is the caller's own.
 *   POST   /api/saves { targetType, targetId, collectionIds?, note? } → 201 { save } (already saved → 200, merged)
 *   DELETE /api/saves/:targetType/:targetId → { removed, collectionsRemovedFrom, collectionIds, note, savedAt }
 *   PATCH  /api/saves/:targetType/:targetId { note?, collectionIds? } → { save }
 *   GET    /api/saves?type=spot|post|comment|posts_all&q=&category=&features=&open=now|late&maxMi=&table=
 *          &collection=&sort=&lat=&lng=&cursor=&limit= → { items: SavedItem[], nextCursor }
 *   GET    /api/saves/status?type=&ids=a,b,c → { saved: { [id]: { note, collectionIds } } } (≤ 100 ids)
 *   GET    /api/saves/counts → { spots, posts, comments }
 * SaveView = { targetType, targetId, note, collectionIds, savedAt, updatedAt }. SavedItem: lib/savedList.js.
 */
export const savesRouter = Router();
savesRouter.use(requireAuth);

const writeLimit = rateLimit({
  windowMs: 10 * 60 * 1000, limit: 120, standardHeaders: 'draft-8', legacyHeaders: false,
  keyGenerator: (req) => `save:${req.user._id}`, skip: () => isTest,
  message: { error: 'You’re saving very fast. Wait a few minutes and try again.' },
});
export { writeLimit as saveWriteLimit };

const bad = (message, extra) => new HttpError(400, message, extra);
const body = (req) => (req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {});

savesRouter.get('/', async (req, res) => {
  const { items, nextCursor } = await listSaves(req.user, req.query);
  res.json({ items, nextCursor });
});

savesRouter.get('/counts', async (req, res) => {
  res.json(await counts(req.user._id));
});

savesRouter.get('/status', async (req, res) => {
  const type = String(req.query.type || '');
  assertType(type);
  const ids = String(req.query.ids || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (ids.length > 100) throw bad('Ask about 100 items at most.', { fields: { ids: 'Up to 100 ids' } });
  const map = await isSavedMap(req.user._id, type, ids.filter(isId));
  const saved = {};
  for (const [id, v] of map) saved[id] = { note: v.note, collectionIds: v.collectionIds };
  res.json({ saved });
});

savesRouter.post('/', writeLimit, async (req, res) => {
  const b = body(req);
  const type = String(b.targetType || '');
  assertType(type);
  if (typeof b.targetId !== 'string') throw bad('Say what to save.', { fields: { targetId: 'Missing id' } });
  const { save, created } = await saveTarget(req.user, type, b.targetId, {
    collectionIds: b.collectionIds, note: b.note, surface: typeof b.surface === 'string' ? b.surface : String(req.query.surface || ''),
  });
  res.status(created ? 201 : 200).json({ save });
});

savesRouter.patch('/:targetType/:targetId', writeLimit, async (req, res) => {
  const b = body(req);
  const save = await patchSave(req.user, req.params.targetType, req.params.targetId, { note: b.note, collectionIds: b.collectionIds });
  res.json({ save });
});

savesRouter.delete('/:targetType/:targetId', writeLimit, async (req, res) => {
  const r = await unsaveTarget(req.user, req.params.targetType, req.params.targetId);
  res.json({ removed: r.removed, collectionsRemovedFrom: r.collectionsRemovedFrom, collectionIds: r.collectionIds, note: r.note, savedAt: r.savedAt });
});
