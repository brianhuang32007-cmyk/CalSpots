import dns from 'node:dns';
import mongoose from 'mongoose';
import { config, isProd, isTest } from './config.js';

let memoryServer = null;

// Atlas strings often have no database name in them; without this Mongoose would use "test".
const DB_NAME = process.env.MONGODB_DB || 'calspots';

export async function connectDb(uri = config.mongoUri) {
  let target = uri;
  if (!target) {
    if (isProd) throw new Error('MONGODB_URI must be set in production.');
    const { MongoMemoryServer } = await import('mongodb-memory-server');
    memoryServer = await MongoMemoryServer.create();
    target = memoryServer.getUri();
    console.warn('[db] MONGODB_URI is not set. Using a temporary in-memory database; data resets when the server restarts.');
  }
  const options = {
    dbName: DB_NAME,
    serverSelectionTimeoutMS: 8000, // fail fast instead of hanging a request
    maxPoolSize: 10, // pages run several queries side by side; 5 made them queue behind each other
    // Production (Vercel cold starts): don't send a createIndex / createCollection per model on every start, which
    // kept the first request waiting seconds. ensureIndexesIfChanged (lib/bootState.js) builds them once per change.
    autoIndex: !isProd,
    autoCreate: !isProd,
  };
  try {
    try {
      await mongoose.connect(target, options);
    } catch (err) {
      // mongodb+srv:// needs a DNS SRV lookup. Some networks (phone hotspots, some routers) hand out
      // DNS servers that Node's resolver can't use even though the browser works fine.
      // Retry once through public DNS before giving up.
      if (!/querySrv/i.test(err.message)) throw err;
      console.warn(`[db] DNS lookup for the cluster failed (${err.message.split(' ')[1]}). Retrying with public DNS.`);
      dns.setServers(['1.1.1.1', '8.8.8.8', ...dns.getServers()]);
      await mongoose.connect(target, options);
    }
  } catch (err) {
    const hint = /auth/i.test(err.message)
      ? 'Check the username and password in MONGODB_URI.'
      : /ENOTFOUND|querySrv/i.test(err.message)
        ? 'Check the cluster address in MONGODB_URI.'
        : 'In Atlas, check Network Access allows this computer (or 0.0.0.0/0 for Vercel).';
    throw new Error(`Could not connect to MongoDB. ${hint} (${err.message})`);
  }
  if (!memoryServer && !isTest) {
    const { host } = mongoose.connection;
    console.log(`[db] Connected to MongoDB at ${host}, database "${DB_NAME}".`);
  }
  return target;
}

export async function disconnectDb() {
  await mongoose.disconnect();
  if (memoryServer) {
    await memoryServer.stop();
    memoryServer = null;
  }
}
