// Vercel serverless entry: every /api/* request is rewritten here (see vercel.json)
// and handled by the same Express app the local server uses.
import { createApp } from '../server/src/app.js';
import { connectDb } from '../server/src/db.js';
import { seedSpotsIfEmpty } from '../server/src/seed.js';

const app = createApp();

// Reused across warm invocations so each request doesn't open a new database connection.
let ready = globalThis.__calcornersReady;

export default async function handler(req, res) {
  if (!ready) {
    ready = globalThis.__calcornersReady = connectDb().then(seedSpotsIfEmpty);
    ready.catch(() => { ready = globalThis.__calcornersReady = null; });
  }
  try {
    await ready;
  } catch (err) {
    console.error('[db] Could not connect:', err.message);
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'CalCorners can’t reach its database right now. Try again in a minute.' }));
    return;
  }
  return app(req, res);
}
