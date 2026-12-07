import { config } from './config.js';
import { connectDb, disconnectDb } from './db.js';
import { createApp } from './app.js';
import { seedSpotsIfEmpty } from './seed.js';
import { mailMode } from './lib/mailer.js';

await connectDb();
const seeded = await seedSpotsIfEmpty();
if (seeded) console.log(`[db] Added ${seeded} starter study spots.`);

const server = createApp().listen(config.port, () => {
  console.log(`[server] API on http://localhost:${config.port}`);
  if (mailMode() === 'dev') {
    console.log(`[mail] No SMTP settings, so reset emails print here and show at ${config.clientOrigin}/dev/inbox`);
  }
});

const shutdown = async () => {
  server.close();
  await disconnectDb();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
