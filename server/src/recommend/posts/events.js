/**
 * Discussion events the browser reports through POST /api/events (routes/discover.js): post cards shown
 * (post_impression), post pages opened (post_open) and time spent reading one (post_dwell, ms). Each is logged in the
 * Event collection with the post's home Table, and impressions / opens upsert the viewer's PostView (seenAt bumped;
 * opened stays true once set) so For You's previously-seen filter knows about them.
 * Votes, comments, saves, shares, hides and reports are logged by the server where they happen, never from here.
 */
import mongoose from 'mongoose';
import { Post } from '../../models/Post.js';
import { PostView } from '../../models/Social.js';
import { Event } from '../../models/Discover.js';

export const POST_CLIENT_EVENT_TYPES = ['post_impression', 'post_open', 'post_dwell'];
export const POST_EVENT_SURFACES = ['feed', 'table', 'post', 'search', 'profile'];

/** events: [{ type, postId, ms?, surface? }] (already validated). Unknown or deleted posts are skipped. */
export async function logPostEvents(userId, events, now = new Date()) {
  const list = events.filter((e) => POST_CLIENT_EVENT_TYPES.includes(e.type) && mongoose.isValidObjectId(e.postId));
  if (!list.length) return 0;
  const ids = [...new Set(list.map((e) => e.postId))];
  const posts = await Post.find({ _id: { $in: ids }, status: { $ne: 'deleted' } }, { tables: 1 }).lean();
  const home = new Map(posts.map((p) => [String(p._id), p.tables?.[0] || null]));
  const docs = list.filter((e) => home.has(e.postId)).map((e) => ({
    user: userId, post: e.postId, table: home.get(e.postId), type: e.type, ms: e.type === 'post_dwell' ? e.ms ?? null : null, surface: e.surface || '', at: now,
  }));
  if (!docs.length) return 0;
  await Event.insertMany(docs, { ordered: false });
  const seen = new Map();
  for (const d of docs) {
    if (d.type === 'post_dwell') continue;
    seen.set(String(d.post), (seen.get(String(d.post)) || false) || d.type === 'post_open');
  }
  if (seen.size) {
    await PostView.bulkWrite([...seen].map(([post, opened]) => ({
      updateOne: {
        filter: { user: userId, post },
        update: opened ? { $set: { seenAt: now, opened: true } } : { $set: { seenAt: now }, $setOnInsert: { opened: false } },
        upsert: true,
      },
    })), { ordered: false });
  }
  return docs.length;
}
