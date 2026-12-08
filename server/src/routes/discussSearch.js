import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { requireAuth } from '../middleware/requireAuth.js';
import { isTest } from '../config.js';
import { TIME_WINDOWS } from '../discuss/contract.js';
import {
  searchDiscuss, suggestDiscuss, recentSearches, recordSearch, clearRecentSearches, parseSearch, SEARCH_TYPES, SEARCH_SORTS,
} from '../lib/discussSearch.js';

/*
 * Discussion search (docs/discussion-plan.md 2.7). Mounted at /api/discuss. Sign-in required.
 *
 *   GET    /api/discuss/search?q=&type=tables|posts|comments|people&table=&sort=relevance|new|top&time=&saved=1&source=all|official|community&cursor=
 *          → { q, type, table: TableRef|null, items, nextCursor }   ("t/…" forces tables, "@…" people)
 *          The first page of a search is added to the student's recent searches.
 *   GET    /api/discuss/search/suggest?q=&table=  → { q, table, tables[≤3], posts[≤3], people[≤3], recent[] } (recent when q
 *          is empty; table = handle of the Table the bar is in: posts only from it)
 *   GET    /api/discuss/search/recent      → { recent: { q, at }[] }
 *   DELETE /api/discuss/search/recent[?q=] → 204 (all, or the one search)
 */
export const discussSearchRouter = Router();

const key = (req) => String(req.user._id); // requireAuth runs first
const searchLimit = rateLimit({ windowMs: 60 * 1000, limit: 40, keyGenerator: key, standardHeaders: 'draft-8', legacyHeaders: false, skip: () => isTest, message: { error: 'You’re searching very fast. Wait a moment and try again.' } });
const suggestLimit = rateLimit({ windowMs: 60 * 1000, limit: 150, keyGenerator: key, standardHeaders: 'draft-8', legacyHeaders: false, skip: () => isTest, message: { error: 'You’re searching very fast. Wait a moment and try again.' } });

discussSearchRouter.get('/search', requireAuth, searchLimit, async (req, res) => {
  const q = String(req.query.q ?? '');
  const type = SEARCH_TYPES.includes(req.query.type) ? req.query.type : undefined;
  const sort = SEARCH_SORTS.includes(req.query.sort) ? req.query.sort : 'relevance';
  const time = TIME_WINDOWS.includes(req.query.time) ? req.query.time : 'all';
  const body = await searchDiscuss({
    viewer: req.user, q, type, table: req.query.table ? String(req.query.table) : null, sort, time,
    cursor: req.query.cursor ? String(req.query.cursor).slice(0, 500) : null, now: new Date(), saved: req.query.saved === '1' || req.query.saved === 'true',
    source: String(req.query.source || 'all'),
  });
  if (!req.query.cursor && !parseSearch(q).tooShort) await recordSearch(req.user._id, q);
  res.json(body);
});

discussSearchRouter.get('/search/suggest', requireAuth, suggestLimit, async (req, res) => {
  res.json(await suggestDiscuss({ viewer: req.user, q: String(req.query.q ?? ''), table: req.query.table ? String(req.query.table) : null }));
});

discussSearchRouter.get('/search/recent', requireAuth, async (req, res) => {
  res.json({ recent: await recentSearches(req.user) });
});

discussSearchRouter.delete('/search/recent', requireAuth, async (req, res) => {
  await clearRecentSearches(req.user._id, req.query.q != null ? String(req.query.q) : null);
  res.status(204).end();
});
