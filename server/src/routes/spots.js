import { Router } from 'express';
import { Spot } from '../models/Spot.js';

export const spotsRouter = Router();

spotsRouter.get('/', async (req, res) => {
  const spots = await Spot.find().sort({ createdAt: -1 }).limit(500);
  res.json({ spots: spots.map((s) => s.toPublic()) });
});
