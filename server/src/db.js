import mongoose from 'mongoose';
import { config, isProd } from './config.js';

let memoryServer = null;

export async function connectDb(uri = config.mongoUri) {
  let target = uri;
  if (!target) {
    if (isProd) throw new Error('MONGODB_URI must be set in production.');
    const { MongoMemoryServer } = await import('mongodb-memory-server');
    memoryServer = await MongoMemoryServer.create();
    target = memoryServer.getUri('calcorners');
    console.warn('[db] MONGODB_URI is not set. Using a temporary in-memory database; data resets when the server restarts.');
  }
  await mongoose.connect(target);
  return target;
}

export async function disconnectDb() {
  await mongoose.disconnect();
  if (memoryServer) {
    await memoryServer.stop();
    memoryServer = null;
  }
}
