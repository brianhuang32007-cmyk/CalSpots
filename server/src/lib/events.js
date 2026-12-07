import mongoose from 'mongoose';
import { Event } from '../models/Discover.js';

/**
 * Records one interaction for recommendations. Never throws: a failed log must not break the action
 * the student took. Saves, ratings and hides are logged by the server where they happen; the browser
 * only reports what the server can't see (impressions, opens, time on a spot's page).
 */
export async function logEvent(userId, spotId, type, extra = {}) {
  try {
    if (!mongoose.isValidObjectId(spotId)) return;
    await Event.create({ user: userId, spot: spotId, type, ...extra });
  } catch (err) {
    console.error('[events] not logged:', err.message);
  }
}
