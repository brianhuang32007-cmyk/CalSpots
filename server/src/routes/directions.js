import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import mongoose from 'mongoose';
import { requireAuth } from '../middleware/requireAuth.js';
import { isTest } from '../config.js';
import { Spot, ACTIVE } from '../models/Spot.js';
import { metersBetween } from '../lib/spotForm.js';

/*
 * Walking directions (docs/map-plan.md 5.3). Mounted at /api/directions.
 *   GET /?fromLat=&fromLng=&toSpotId=   (or toLat=&toLng=)
 *   → { route: GeoJSON LineString | null, distanceM, durationMin, source: 'ors' | 'estimate', appleUrl, googleUrl }
 * OpenRouteService foot-walking when ORS_API_KEY is set; otherwise (or when ORS fails or takes over 5 s) a
 * straight-line estimate: haversine x 1.25 at 80 m/min. Only the two coordinates ever leave the server.
 * Results are cached 10 minutes by coordinates rounded to 4 decimals (about 11 m).
 */
export const WALK_M_PER_MIN = 80;
const DETOUR = 1.25;
const ORS_URL = 'https://api.openrouteservice.org/v2/directions/foot-walking/geojson';
const ORS_TIMEOUT_MS = 5000;
const CACHE_MS = 10 * 60 * 1000;
const CACHE_MAX = 500;
const cache = new Map();

export const clearDirectionsCache = () => cache.clear();

const num = (v) => (v === undefined || v === '' ? NaN : Number(v));
const validPoint = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
const r4 = (n) => Math.round(n * 1e4) / 1e4;

function links(from, to) {
  const dest = `${to.lat},${to.lng}`;
  return {
    appleUrl: `https://maps.apple.com/?saddr=${from.lat},${from.lng}&daddr=${dest}&dirflg=w`,
    googleUrl: `https://www.google.com/maps/dir/?api=1&origin=${from.lat},${from.lng}&destination=${dest}&travelmode=walking`,
  };
}

function estimate(from, to) {
  const distanceM = Math.round(metersBetween(from, to) * DETOUR);
  return { route: null, distanceM, durationMin: Math.max(1, Math.ceil(distanceM / WALK_M_PER_MIN)), source: 'estimate' };
}

async function fromOrs(from, to) {
  const key = process.env.ORS_API_KEY;
  if (!key) return null;
  try {
    const res = await fetch(ORS_URL, {
      method: 'POST',
      headers: { Authorization: key, 'Content-Type': 'application/json', Accept: 'application/geo+json' },
      body: JSON.stringify({ coordinates: [[from.lng, from.lat], [to.lng, to.lat]] }),
      signal: AbortSignal.timeout(ORS_TIMEOUT_MS),
    });
    if (!res.ok) {
      // Log why ORS refused (status + its short error text; never the key) so a bad or inactive key is visible in the logs.
      const text = await res.text().catch(() => '');
      console.warn(`[directions] OpenRouteService ${res.status}: ${text.slice(0, 200)}`);
      return null;
    }
    const body = await res.json();
    const feature = body?.features?.[0];
    const line = feature?.geometry;
    const sum = feature?.properties?.summary;
    if (line?.type !== 'LineString' || !Array.isArray(line.coordinates) || line.coordinates.length < 2 || !Number.isFinite(sum?.distance)) return null;
    const durationMin = Math.max(1, Math.ceil(sum.distance / WALK_M_PER_MIN)); // same pace everywhere in the app
    return { route: { type: 'LineString', coordinates: line.coordinates }, distanceM: Math.round(sum.distance), durationMin, source: 'ors' };
  } catch (err) {
    console.warn(`[directions] OpenRouteService failed: ${err?.name || 'error'}`);
    return null; // timeout, network, bad JSON: fall back to the estimate
  }
}

async function resolveTarget(q) {
  if (q.toSpotId !== undefined) {
    const id = String(q.toSpotId);
    if (!mongoose.isValidObjectId(id)) return { error: 'That spot id isn’t valid.' };
    const spot = await Spot.findOne({ _id: id, ...ACTIVE });
    if (!spot) return { status: 404, error: 'That spot isn’t available.' };
    return { to: { lat: spot.location.coordinates[1], lng: spot.location.coordinates[0] } };
  }
  const lat = num(q.toLat);
  const lng = num(q.toLng);
  if (!validPoint(lat, lng)) return { error: 'Send toSpotId, or toLat and toLng.' };
  return { to: { lat, lng } };
}

export function createDirectionsRouter({ limit = 30, skip = () => isTest } = {}) {
  const router = Router();
  const limiter = rateLimit({ windowMs: 60 * 1000, limit, standardHeaders: 'draft-8', legacyHeaders: false, skip, message: { error: 'Too many route requests. Wait a minute.' } });

  router.get('/', requireAuth, limiter, async (req, res) => {
    const from = { lat: num(req.query.fromLat), lng: num(req.query.fromLng) };
    if (!validPoint(from.lat, from.lng)) return res.status(400).json({ error: 'Send fromLat and fromLng.' });
    const target = await resolveTarget(req.query);
    if (target.error) return res.status(target.status || 400).json({ error: target.error });
    const { to } = target;

    const key = [from.lat, from.lng, to.lat, to.lng].map(r4).join(',');
    const hit = cache.get(key);
    if (hit && hit.at > Date.now() - CACHE_MS) return res.json({ ...hit.body, ...links(from, to) });

    let result = await fromOrs(from, to);
    if (result) {
      if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
      cache.set(key, { at: Date.now(), body: result }); // estimates are not cached, so ORS is retried next time
    } else {
      result = estimate(from, to);
    }
    res.json({ ...result, ...links(from, to) });
  });
  return router;
}

export const directionsRouter = createDirectionsRouter();
