/*
 * Runs the data migrations now instead of waiting for the server's first request:
 *   npm run migrate            (from server/, or `npm run migrate -w server` from the repo root)
 * Uses MONGODB_URI from server/.env, like the server. Every migration is idempotent.
 */
import { connectDb, disconnectDb } from '../src/db.js';
import { config } from '../src/config.js';
import { migrateTaxonomy } from '../src/migrations/2026-12-taxonomy.js';
import { runMigrationsOnce } from '../src/lib/migrations.js';
import { migrateSaves } from '../src/migrations/2026-12-saves.js';
import { migrateNoCrowd } from '../src/migrations/2026-12-no-crowd.js';
import { migrateSource } from '../src/migrations/2026-12-source.js';

if (!config.mongoUri) {
  console.error('MONGODB_URI is not set (server/.env). Without it there is no database to change.');
  process.exit(1);
}

await connectDb();
try {
  const t = await migrateTaxonomy();
  console.log('[migrate] taxonomy:', JSON.stringify(t));
  console.log('[migrate] saves:', JSON.stringify(await migrateSaves()));
  console.log('[migrate] crowd removal:', JSON.stringify(await migrateNoCrowd()));
  console.log('[migrate] spot source:', JSON.stringify(await migrateSource()));
  await runMigrationsOnce(); // the rest (study groups, discussion); taxonomy and saves again are no-ops
  console.log('[migrate] done');
} catch (err) {
  console.error('[migrate] failed:', err.message);
  process.exitCode = 1;
} finally {
  await disconnectDb();
}
