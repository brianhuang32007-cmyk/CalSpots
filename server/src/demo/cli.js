/*
 * npm run seed:demo  → replaces any demo data with a fresh demo world (students, activity, photos)
 * npm run clear:demo → removes every demo record (isDemo: true) and the demo photos
 * Uses MONGODB_URI from server/.env, like the server.
 */
import { connectDb, disconnectDb } from '../db.js';
import { syncSeedSpots } from '../seed.js';
import { clearDemo, seedDemo } from './generate.js';

const cmd = process.argv[2];
if (!['seed', 'clear'].includes(cmd)) {
  console.error('Usage: node src/demo/cli.js seed|clear');
  process.exit(1);
}
await connectDb();
try {
  if (cmd === 'seed') {
    await syncSeedSpots();
    const out = await seedDemo();
    console.log('[demo] Loaded:', out);
  } else {
    console.log('[demo] Removed:', await clearDemo());
  }
} finally {
  await disconnectDb();
}
