import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { config, isProd } from './config.js';
import { publicOrigin } from './lib/origin.js';
import { loadUser } from './middleware/requireAuth.js';
import { authRouter } from './routes/auth.js';
import { spotsRouter } from './routes/spots.js';
import { meRouter } from './routes/me.js';
import { usersRouter } from './routes/users.js';
import { imagesRouter, reviewsRouter, feedbackRouter } from './routes/extra.js';
import { devInbox, mailMode } from './lib/mailer.js';
import { discoverRouter } from './routes/discover.js';
import { groupsRouter } from './routes/groups.js';
import { dmRouter } from './routes/dm.js';
import { httpErrors } from './lib/groups.js';
import { runMigrationsOnce } from './lib/migrations.js';
import { friendsRouter } from './routes/friends.js';
import { messagesRouter } from './routes/messages.js';
import { cronRouter } from './routes/cron.js';
import { threadsRouter } from './routes/threads.js';
import { postsRouter } from './routes/posts.js';
import { commentsRouter } from './routes/comments.js';
import { votesRouter } from './routes/votes.js';
import { reportsRouter } from './routes/reports.js';
import { adminRouter } from './routes/admin.js';
import { uploadsRouter, mediaRouter } from './routes/uploads.js';
import { tablesRouter } from './routes/tables.js';
import { discussFeedRouter } from './routes/discussFeed.js';
import { discussSearchRouter } from './routes/discussSearch.js';
import { placesRouter } from './routes/places.js';
import { directionsRouter } from './routes/directions.js';
import { savesRouter } from './routes/saves.js';
import { collectionsRouter, userCollectionsRouter } from './routes/collections.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(express.json({ limit: '20kb' }));
  app.use('/api/events', express.text({ type: 'text/plain', limit: '20kb' })); // navigator.sendBeacon
  app.use(cookieParser());

  // Block cross-site writes: a browser always sends Origin on POST, and it must be our client.
  app.use((req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin = req.get('origin');
    const allowed = [config.clientOrigin, publicOrigin(req)].filter(Boolean);
    if (origin && !allowed.includes(origin)) {
      return res.status(403).json({ error: 'This request came from another site and was blocked.' });
    }
    next();
  });

  app.use(loadUser);
  // One-off data migrations (old study groups → groups) run once per process, before the first API answer.
  app.use(async (req, res, next) => {
    await runMigrationsOnce();
    next();
  });

  app.get('/api/health', (req, res) => res.json({ ok: true }));
  app.use('/api/auth', authRouter);
  app.use('/api/places', placesRouter);
  app.use('/api/directions', directionsRouter);
  app.use('/api/spots', spotsRouter);
  app.use('/api/me', meRouter);
  app.use('/api/users', userCollectionsRouter); // Saved: GET /api/users/:username/collections (before usersRouter's /:username/:tab)
  app.use('/api/users', usersRouter);
  app.use('/api/friends', friendsRouter);
  app.use('/api/images', imagesRouter);
  app.use('/api/feedback', feedbackRouter);
  app.use('/api/cron', cronRouter);
  // Posting: discussion threads, comments, votes, reports, moderation, post photos.
  app.use('/api/threads', threadsRouter);
  app.use('/api/posts', postsRouter); // Discussion posts + comments (/api/threads and /api/comments are aliases)
  app.use('/api/comments', commentsRouter);
  app.use('/api/votes', votesRouter);
  app.use('/api/reports', reportsRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/uploads', uploadsRouter);
  app.use('/api/media', mediaRouter);
  // Discussion Tables: communities, membership, moderation (routes/tables.js).
  app.use('/api/tables', tablesRouter);
  // Discussion feeds (Hot/New/Top/Rising, For You) and search: /api/discuss/feed…, /api/discuss/search….
  app.use('/api/discuss', discussFeedRouter);
  app.use('/api/discuss', discussSearchRouter);
  // Saved (docs/saved-plan.md): saves of spots, posts and comments; collections of saved spots.
  app.use('/api/saves', savesRouter);
  app.use('/api/collections', collectionsRouter);
  // Chat (messages, uploads, files, sessions, polls, live location, link previews, sync): /api/groups/:id/messages…,
  // /api/sessions, /api/polls, /api/live, /api/links, /api/chat, /api/files. Before groupsRouter so its routes win.
  app.use('/api', messagesRouter);
  app.use('/api/groups', groupsRouter);
  app.use('/api/dm', dmRouter);
  app.use('/api', reviewsRouter);
  app.use('/api', discoverRouter);

  if (!isProd) {
    app.get('/api/dev/inbox', (req, res) => res.json({ mode: mailMode(), messages: devInbox() }));
  }

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

  app.use(httpErrors); // HttpError from any route → its status and { error }

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'That request wasn’t valid JSON.' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: req.path.startsWith('/api/uploads') || req.path.includes('/uploads') ? 'That file is too large. Photos must be under 4 MB after resizing.' : 'That file is too large. Images must be under 2 MB after cropping.' });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong on our side. Try again in a minute.' });
  });

  return app;
}
