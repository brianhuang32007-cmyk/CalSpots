import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { isTest } from '../config.js';
import { FEEDS, FEED_SORTS, TIME_WINDOWS } from '../discuss/contract.js';
import { formulaFeed, newPostCount, DEFAULT_SORT } from '../lib/discussFeed.js';
import { forYouPosts } from '../recommend/posts/index.js';

/*
 * Discussion feeds (docs/discussion-plan.md 2.1). Mounted at /api/discuss.
 *
 *   GET /api/discuss/feed?feed=home|popular|all&sort=for_you|hot|new|top|rising&time=day|week|month|year|all&cursor=
 *     → { items: (PostCard | BlendCard)[], nextCursor, newSince }
 *     Home needs sign-in (401 otherwise); Popular and All also work signed out.
 *     sort defaults: home → for_you, popular / all → hot. for_you is Home only (asking for it elsewhere gives hot).
 *     time only applies to top (default all). newSince: pass it to new-count for the "New posts" pill.
 *   GET /api/discuss/feed/new-count?since=<ISO>&feed=home → { count } (0–99; own posts don't count)
 */
export const discussFeedRouter = Router();

const feedLimit = rateLimit({ windowMs: 60 * 1000, limit: 120, standardHeaders: 'draft-8', legacyHeaders: false, skip: () => isTest });

discussFeedRouter.get('/feed', feedLimit, async (req, res) => {
  const feed = FEEDS.includes(req.query.feed) ? req.query.feed : 'home';
  let sort = FEED_SORTS.includes(req.query.sort) ? req.query.sort : DEFAULT_SORT[feed];
  if (sort === 'for_you' && feed !== 'home') sort = 'hot';
  const time = TIME_WINDOWS.includes(req.query.time) ? req.query.time : 'all';
  const cursor = req.query.cursor ? String(req.query.cursor).slice(0, 4000) : null;
  if (feed === 'home' && !req.user) return res.status(401).json({ error: 'Sign in to see your Home feed.' });
  try {
    const body = sort === 'for_you'
      ? await forYouPosts({ viewer: req.user, cursor, now: new Date() })
      : await formulaFeed({ viewer: req.user, feed, sort, time, cursor, now: new Date() });
    res.json(body);
  } catch (err) {
    if (err.code === 'bad_cursor') return res.status(400).json({ error: 'That page expired. Refresh the feed.', code: 'bad_cursor' });
    throw err;
  }
});

discussFeedRouter.get('/feed/new-count', feedLimit, async (req, res) => {
  const feed = FEEDS.includes(req.query.feed) ? req.query.feed : 'home';
  if (feed === 'home' && !req.user) return res.status(401).json({ error: 'Sign in to see your Home feed.' });
  const since = new Date(String(req.query.since || ''));
  if (Number.isNaN(since.getTime())) return res.status(400).json({ error: 'Pass since as a date (the feed’s newSince).' });
  res.json({ count: await newPostCount({ viewer: req.user, feed, since }) });
});
