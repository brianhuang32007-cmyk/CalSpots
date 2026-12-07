import crypto from 'node:crypto';
import { Router } from 'express';
import { runTick } from '../lib/tick.js';

/*
 * GET /api/cron/tick — run by the Vercel schedule "chat-tick" (vercel.json). Vercel sends
 * `Authorization: Bearer ${CRON_SECRET}`; anything else gets 401. With no CRON_SECRET set the endpoint is closed.
 * → { ok: true, reminded, liveEnded, pollsClosed }
 */
export const cronRouter = Router();

function authorized(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const got = Buffer.from(String(req.get('authorization') || ''));
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

cronRouter.get('/tick', async (req, res) => {
  if (!authorized(req)) return res.status(401).json({ error: 'Not authorized.' });
  const result = await runTick(new Date());
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, ...result });
});
