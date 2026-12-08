// Walking directions: GET /api/directions. fetch is always mocked; the network is never called.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import express from 'express';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { Spot } from '../src/models/Spot.js';
import { syncSeedSpots } from '../src/seed.js';
import { createDirectionsRouter, clearDirectionsCache } from '../src/routes/directions.js';

let mongo;
let app;
let agent;
let spot;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('calspots-directions-test'));
  app = createApp();
  await Spot.createIndexes();
  await syncSeedSpots();
  spot = await Spot.findOne({ name: /Moffitt/ });
  agent = request.agent(app);
  const res = await agent.post('/api/auth/signup').send({
    email: 'walker1@berkeley.edu', username: 'walker_1', password: 'quiet-carrel-90x', firstName: 'Sam', lastName: 'Lee',
    birthday: '2005-04-02', gradYear: new Date().getUTCFullYear() + 2, major: 'Statistics', acceptTerms: true,
  });
  expect(res.status).toBe(201);
});
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });

const FROM = '/api/directions?fromLat=37.8722&fromLng=-122.2595';
const ORS_OK = {
  features: [{ geometry: { type: 'LineString', coordinates: [[-122.2595, 37.8722], [-122.2601, 37.8729], [-122.2610, 37.8733]] }, properties: { summary: { distance: 412.6, duration: 300 } } }],
};
const jsonRes = (body, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body });

let fetchMock;
beforeEach(() => {
  clearDirectionsCache();
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); delete process.env.ORS_API_KEY; });

// supertest talks to the app over a local socket with its own http client, not global fetch, so stubbing fetch only affects ORS.
describe('GET /api/directions', () => {
  it('returns the ORS route with the key set, sending the key and [lng, lat] coordinates', async () => {
    process.env.ORS_API_KEY = 'test-key';
    fetchMock.mockResolvedValue(jsonRes(ORS_OK));
    const res = await agent.get(`${FROM}&toLat=37.8726&toLng=-122.2608`).expect(200);
    expect(res.body.source).toBe('ors');
    expect(res.body.route.type).toBe('LineString');
    expect(res.body.route.coordinates).toHaveLength(3);
    expect(res.body.distanceM).toBe(413);
    expect(res.body.durationMin).toBe(6); // ceil(412.6 / 80)
    const [url, opts] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.openrouteservice.org/v2/directions/foot-walking/geojson');
    expect(opts.method).toBe('POST');
    expect(opts.headers.Authorization).toBe('test-key');
    expect(JSON.parse(opts.body).coordinates).toEqual([[-122.2595, 37.8722], [-122.2608, 37.8726]]);
  });

  it('resolves toSpotId and gives Apple and Google links', async () => {
    const res = await agent.get(`${FROM}&toSpotId=${spot.id}`).expect(200);
    const [lng, lat] = spot.location.coordinates;
    expect(res.body.appleUrl).toContain(`daddr=${lat},${lng}`);
    expect(res.body.appleUrl).toContain('dirflg=w');
    expect(res.body.googleUrl).toContain(`destination=${lat},${lng}`);
    expect(res.body.googleUrl).toContain('travelmode=walking');
    expect(res.body.googleUrl).toContain('origin=37.8722,-122.2595');
  });

  it('without a key gives a straight-line estimate and never calls out', async () => {
    const res = await agent.get(`${FROM}&toLat=37.8730&toLng=-122.2595`).expect(200);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.body.source).toBe('estimate');
    expect(res.body.route).toBeNull();
    // about 89 m apart x 1.25, at 80 m/min
    expect(res.body.distanceM).toBeGreaterThan(100);
    expect(res.body.distanceM).toBeLessThan(125);
    expect(res.body.durationMin).toBe(2);
  });

  it('falls back to the estimate when ORS errors, times out or sends junk', async () => {
    process.env.ORS_API_KEY = 'test-key';
    const q = `${FROM}&toLat=37.8760&toLng=-122.2590`;
    fetchMock.mockResolvedValueOnce(jsonRes({}, false));
    expect((await agent.get(q).expect(200)).body.source).toBe('estimate');
    fetchMock.mockRejectedValueOnce(Object.assign(new Error('timeout'), { name: 'TimeoutError' }));
    expect((await agent.get(q).expect(200)).body.source).toBe('estimate');
    fetchMock.mockResolvedValueOnce(jsonRes({ features: [] }));
    const res = await agent.get(q).expect(200);
    expect(res.body.source).toBe('estimate');
    expect(res.body.appleUrl).toBeTruthy();
  });

  it('caches an ORS answer for repeat requests (rounded coordinates)', async () => {
    process.env.ORS_API_KEY = 'test-key';
    fetchMock.mockResolvedValue(jsonRes(ORS_OK));
    await agent.get(`${FROM}&toLat=37.87261&toLng=-122.26081`).expect(200);
    const again = await agent.get(`${FROM}&toLat=37.87262&toLng=-122.26082`).expect(200);
    expect(again.body.source).toBe('ors');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not cache failures, so ORS is retried', async () => {
    process.env.ORS_API_KEY = 'test-key';
    fetchMock.mockResolvedValueOnce(jsonRes({}, false)).mockResolvedValueOnce(jsonRes(ORS_OK));
    const q = `${FROM}&toLat=37.8770&toLng=-122.2570`;
    expect((await agent.get(q)).body.source).toBe('estimate');
    expect((await agent.get(q)).body.source).toBe('ors');
  });

  it('validates input with 400 or 404', async () => {
    await agent.get('/api/directions').expect(400);
    await agent.get('/api/directions?fromLat=abc&fromLng=1&toLat=1&toLng=1').expect(400);
    await agent.get('/api/directions?fromLat=95&fromLng=1&toLat=1&toLng=1').expect(400);
    await agent.get(`${FROM}`).expect(400);
    await agent.get(`${FROM}&toLat=37.8`).expect(400);
    await agent.get(`${FROM}&toSpotId=nope`).expect(400);
    await agent.get(`${FROM}&toSpotId=${new mongoose.Types.ObjectId()}`).expect(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('needs a signed-in user', async () => {
    await request(app).get(`${FROM}&toLat=37.8730&toLng=-122.2595`).expect(401);
  });

  it('is rate limited', async () => {
    const small = express();
    small.use((req, res, next) => { req.user = { id: 'u' }; next(); });
    small.use('/d', createDirectionsRouter({ limit: 2, skip: () => false }));
    const q = '/d?fromLat=37.87&fromLng=-122.26&toLat=37.88&toLng=-122.25';
    await request(small).get(q).expect(200);
    await request(small).get(q).expect(200);
    const res = await request(small).get(q).expect(429);
    expect(res.body.error).toMatch(/Too many/);
  });
});
