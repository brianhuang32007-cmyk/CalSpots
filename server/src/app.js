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
import { friendsRouter } from './routes/friends.js';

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

  app.get('/api/health', (req, res) => res.json({ ok: true }));
  app.use('/api/auth', authRouter);
  app.use('/api/spots', spotsRouter);
  app.use('/api/me', meRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/friends', friendsRouter);
  app.use('/api/images', imagesRouter);
  app.use('/api/feedback', feedbackRouter);
  app.use('/api/groups', groupsRouter);
  app.use('/api', reviewsRouter);
  app.use('/api', discoverRouter);

  if (!isProd) {
    app.get('/api/dev/inbox', (req, res) => res.json({ mode: mailMode(), messages: devInbox() }));
  }

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'That request wasn’t valid JSON.' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'That file is too large. Images must be under 2 MB after cropping.' });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong on our side. Try again in a minute.' });
  });

  return app;
}
