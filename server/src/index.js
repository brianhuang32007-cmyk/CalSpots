import { config } from './config.js';
import { connectDb, disconnectDb } from './db.js';
import { createApp } from './app.js';
import { syncSeedSpots } from './seed.js';
import { mailMode } from './lib/mailer.js';
import { initRealtime, closeRealtime } from './realtime/index.js';

await connectDb();
const seeded = await syncSeedSpots();
if (seeded) console.log(`[db] Added ${seeded} starter study spots.`);

const server = createApp().listen(config.port, () => {
  console.log(`[server] API on http://localhost:${config.port}`);
  if (mailMode() === 'dev') {
    console.log(`[mail] No SMTP settings, so reset emails print here and show at ${config.clientOrigin}/dev/inbox`);
  }
});

// Realtime: Socket.IO on this same server at /api/socket.io (on Vercel it's api/socket.js instead).
initRealtime(server);

// Scheduled chat work (session reminders, poll closes, live-location ends). Vercel runs it from a schedule
// (vercel.json "chat-tick"); locally it runs every 60 s. tick.js is optional until it exists.
let ticking = false;
const tickTimer = setInterval(async () => {
  if (ticking) return;
  ticking = true;
  try {
    const mod = await import('./lib/tick.js').catch((err) => {
      if (!(err.code === 'ERR_MODULE_NOT_FOUND' && String(err.message).includes('tick.js'))) throw err;
      return null;
    });
    if (typeof mod?.runTick === 'function') await mod.runTick(new Date());
  } catch (err) {
    console.error('[tick] failed:', err.message);
  } finally {
    ticking = false;
  }
}, 60_000);
tickTimer.unref();

const shutdown = async () => {
  clearInterval(tickTimer);
  await closeRealtime().catch(() => {});
  server.close();
  await disconnectDb();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
