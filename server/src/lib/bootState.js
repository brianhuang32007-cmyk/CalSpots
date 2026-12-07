import crypto from 'node:crypto';
import mongoose from 'mongoose';

/*
 * Work a fresh server process would otherwise repeat on every cold start (Vercel starts many): syncing the starter
 * spots and running the one-off data migrations. Each job stores a hash of what it ran in the `meta` collection
 * ({ _id: job, hash, at }); the next process skips the job when the hash still matches, so a cold request waits for
 * one small read instead of seconds of writes. A job that fails is not marked, so the next process runs it again.
 */
const meta = () => mongoose.connection.collection('meta');

/** sha1 of a string or of any JSON-able value. */
export const hashOf = (value) => crypto.createHash('sha1').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');

/** True when `job` last finished with this hash. */
export async function bootJobDone(job, hash) {
  const doc = await meta().findOne({ _id: job }, { projection: { hash: 1 } });
  return doc?.hash === hash;
}

export async function markBootJob(job, hash) {
  await meta().updateOne({ _id: job }, { $set: { hash, at: new Date() } }, { upsert: true });
}

/** Forget a job, so the next process runs it again (e.g. new starter spots need their Discussion posts). */
export async function clearBootJob(job) {
  await meta().deleteOne({ _id: job });
}

/**
 * Creates every model's indexes, but only when their definitions changed since the last time (production runs with
 * autoIndex off: see db.js). Call after all models are imported (the app imports them). Returns true when it built.
 */
export async function ensureIndexesIfChanged() {
  const names = mongoose.modelNames().sort();
  const hash = hashOf(names.map((n) => [n, mongoose.model(n).schema.indexes()]));
  if (await bootJobDone('indexes', hash)) return false;
  await Promise.all(names.map((n) => mongoose.model(n).createIndexes()));
  await markBootJob('indexes', hash);
  return true;
}
