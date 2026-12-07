// Vercel serverless entry: every /api/* request is rewritten here (see vercel.json)
// and handled by the same Express app the local server uses.
import { createApp } from '../server/src/app.js';
import { connectDb } from '../server/src/db.js';
import { syncSeedSpots } from '../server/src/seed.js';
import { mailMode } from '../server/src/lib/mailer.js';

if (mailMode() === 'dev') console.warn('[mail] SMTP is not configured: password-reset emails will not be sent from this deployment.');

const app = createApp();

// Reused across warm invocations so each request doesn't open a new database connection.
let ready = globalThis.__calspotsReady;

export default async function handler(req, res) {
  if (!ready) {
    ready = globalThis.__calspotsReady = connectDb().then(syncSeedSpots);
    ready.catch(() => { ready = globalThis.__calspotsReady = null; });
  }
  try {
    await ready;
  } catch (err) {
    console.error('[db] Could not connect:', err.message);
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'CalSpots can’t reach its database right now. Try again in a minute.' }));
    return;
  }
  return app(req, res);
}
