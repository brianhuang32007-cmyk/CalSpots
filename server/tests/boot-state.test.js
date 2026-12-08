import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { Spot } from '../src/models/Spot.js';
import { Table } from '../src/models/Table.js';
import { syncSeedSpotsIfChanged } from '../src/seed.js';
import { runMigrationsOnce, resetMigrations } from '../src/lib/migrations.js';
import { bootJobDone, markBootJob, clearBootJob, ensureIndexesIfChanged, hashOf } from '../src/lib/bootState.js';

/*
 * Cold-start work is done once per change, not once per server process (lib/bootState.js): the starter-spot sync,
 * the migrations and (production) index builds.
 */
let mongo;
const meta = () => mongoose.connection.collection('meta');

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('calspots-boot-test'));
});
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });

describe('boot jobs', () => {
  it('marks, checks and clears a job by hash', async () => {
    expect(await bootJobDone('x', 'h1')).toBe(false);
    await markBootJob('x', 'h1');
    expect(await bootJobDone('x', 'h1')).toBe(true);
    expect(await bootJobDone('x', 'h2')).toBe(false);
    await clearBootJob('x');
    expect(await bootJobDone('x', 'h1')).toBe(false);
    expect(hashOf({ a: 1 })).toBe(hashOf({ a: 1 }));
  });

  it('syncs the starter spots once, then skips until the list changes; a sync re-arms the migrations', async () => {
    const added = await syncSeedSpotsIfChanged();
    expect(added).toBeGreaterThan(40);
    const n = await Spot.countDocuments();
    await markBootJob('migrations', 'anything');
    await Spot.deleteOne({ source: 'official' }); // a skipped sync doesn't notice: nothing changed in the list
    expect(await syncSeedSpotsIfChanged()).toBe(0);
    expect(await Spot.countDocuments()).toBe(n - 1);
    expect(await meta().findOne({ _id: 'migrations' })).not.toBeNull();
    await meta().updateOne({ _id: 'seedSpots' }, { $set: { hash: 'old list' } }); // the list changed
    expect(await syncSeedSpotsIfChanged()).toBe(1);
    expect(await meta().findOne({ _id: 'migrations' })).toBeNull();
  });

  it('runs the migrations once per migration code: a new process skips them', async () => {
    resetMigrations();
    const first = await runMigrationsOnce();
    expect(first.alreadyRan).toBeUndefined();
    expect(await Table.exists({ handleLower: 'general' })).toBeTruthy();
    resetMigrations(); // a new process
    expect(await runMigrationsOnce()).toEqual({ alreadyRan: true });
  });

  it('builds indexes only when their definitions changed', async () => {
    expect(await ensureIndexesIfChanged()).toBe(true);
    expect(await ensureIndexesIfChanged()).toBe(false);
    expect((await Spot.collection.indexes()).some((i) => i.key.location === '2dsphere')).toBe(true);
  });
});
