import mongoose from 'mongoose';

/*
 * Small Discussion relations: follows between students, posts a student has seen, hidden and followed posts.
 * Contract: docs/discussion-plan.md sections 1.5, 1.7 and 1.8. Every demo record carries isDemo: true.
 */
const { Schema } = mongoose;
const { ObjectId } = Schema.Types;
const model = (name, schema) => mongoose.models[name] || mongoose.model(name, schema);

/** follower follows following (one direction; friends are separate, see Friendship). Counts live on User. */
const followSchema = new Schema(
  {
    follower: { type: ObjectId, ref: 'User', required: true },
    following: { type: ObjectId, ref: 'User', required: true },
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
followSchema.index({ follower: 1, following: 1 }, { unique: true });
followSchema.index({ following: 1, createdAt: -1 }); // followers list
followSchema.index({ follower: 1, createdAt: -1 }); // following list
export const Follow = model('Follow', followSchema);

/** How long a "seen" mark lasts; the For You "already seen" filter only looks this far back. */
export const POST_VIEW_TTL_DAYS = 30;

/** A post the student has seen (impression or open). Upsert on { user, post } and bump seenAt; expires after 30 days. */
const postViewSchema = new Schema({
  user: { type: ObjectId, ref: 'User', required: true },
  post: { type: ObjectId, ref: 'Thread', required: true },
  seenAt: { type: Date, default: Date.now },
  opened: { type: Boolean, default: false }, // opened the post page, not only scrolled past it
  isDemo: { type: Boolean, default: false },
});
postViewSchema.index({ user: 1, post: 1 }, { unique: true });
postViewSchema.index({ seenAt: 1 }, { expireAfterSeconds: POST_VIEW_TTL_DAYS * 24 * 60 * 60 });
export const PostView = model('PostView', postViewSchema);

const userPostSchema = () => {
  const s = new Schema(
    {
      user: { type: ObjectId, ref: 'User', required: true },
      post: { type: ObjectId, ref: 'Thread', required: true },
      isDemo: { type: Boolean, default: false },
    },
    { timestamps: { createdAt: true, updatedAt: false } }
  );
  s.index({ user: 1, post: 1 }, { unique: true });
  s.index({ user: 1, createdAt: -1 });
  return s;
};

/** "Hide": the post never shows in this student's feeds again (until undone). */
export const PostHide = model('PostHide', userPostSchema());

/** "Follow post": notified about new comments (followed_post_comment). Authors follow their own posts on create. */
const postFollowSchema = userPostSchema();
postFollowSchema.index({ post: 1 });
export const PostFollow = model('PostFollow', postFollowSchema);
