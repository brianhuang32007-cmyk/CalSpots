import mongoose from 'mongoose';

/*
 * Posting: discussion threads, comments (on threads and on spots), votes, reports, saved threads,
 * spot edits (used from Phase B) and the photos uploaded for posts.
 *
 * Every thread and comment stores its real author, even when it is shown as "Anonymous student".
 * The author never leaves the server for anonymous content: see lib/posts.js (threadViews / commentTree).
 */
const { Schema } = mongoose;
const { ObjectId } = Schema.Types;
const model = (name, schema) => mongoose.models[name] || mongoose.model(name, schema);

export const TOPICS = ['looking', 'review', 'finals', 'late_night', 'group_study', 'questions', 'lost_found', 'general'];
export const TOPIC_LABELS = {
  looking: 'Looking for a spot',
  review: 'Spot review',
  finals: 'Finals',
  late_night: 'Late night',
  group_study: 'Group study',
  questions: 'Questions',
  lost_found: 'Lost and found',
  general: 'General',
};
export const CONTENT_STATUSES = ['active', 'hidden', 'removed']; // hidden: 3+ reports, waiting for an admin
export const REPORT_TARGETS = ['spot', 'thread', 'comment', 'message', 'group'];
export const REPORT_REASONS = ['spam', 'harassment', 'hate', 'sexual', 'violence', 'self_harm', 'misinformation', 'privacy', 'off_topic', 'other'];
export const MEDIA_KINDS = ['spot', 'thread', 'comment'];

export const LIMITS = {
  title: 120,
  body: 2000,
  classTag: 24,
  spots: 3,
  photos: 4,
  locationLabel: 80,
  comment: 1000,
  reportNote: 500,
  maxDepth: 2, // comments: 0 (top level), 1, 2; deeper replies are stored at 2 ("Continue this thread")
  autoHideReports: 3,
};

const photoSchema = new Schema({ url: { type: String, required: true }, width: Number, height: Number }, { _id: false });

const threadSchema = new Schema(
  {
    title: { type: String, required: true, maxlength: LIMITS.title },
    body: { type: String, default: '', maxlength: LIMITS.body },
    topic: { type: String, enum: TOPICS, required: true },
    classTag: { type: String, default: '', maxlength: LIMITS.classTag }, // as shown: "ECON 101A"
    classTagKey: { type: String, default: '', index: true }, // for matching: "econ101a"
    spots: { type: [{ type: ObjectId, ref: 'Spot' }], default: [] },
    photos: { type: [photoSchema], default: [] },
    location: { type: new Schema({ lat: Number, lng: Number, label: { type: String, default: '' } }, { _id: false }), default: null },
    author: { type: ObjectId, ref: 'User', required: true, index: true },
    isAnonymous: { type: Boolean, default: false },
    score: { type: Number, default: 0 },
    upvotes: { type: Number, default: 0 },
    downvotes: { type: Number, default: 0 },
    hot: { type: Number, default: 0 }, // ranking for sort=hot, recomputed on every vote
    commentCount: { type: Number, default: 0 },
    status: { type: String, enum: CONTENT_STATUSES, default: 'active' },
    reportCount: { type: Number, default: 0 },
    editedAt: { type: Date, default: null },
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true }
);
threadSchema.index({ status: 1, createdAt: -1 });
threadSchema.index({ status: 1, hot: -1 });
threadSchema.index({ status: 1, score: -1 });
threadSchema.index({ spots: 1 });
export const Thread = model('Thread', threadSchema);

const commentSchema = new Schema(
  {
    parentType: { type: String, enum: ['thread', 'spot'], required: true },
    parentId: { type: ObjectId, required: true },
    replyTo: { type: ObjectId, ref: 'Comment', default: null }, // the comment this answers, at any depth
    depth: { type: Number, min: 0, max: LIMITS.maxDepth, default: 0 },
    author: { type: ObjectId, ref: 'User', required: true, index: true },
    isAnonymous: { type: Boolean, default: false }, // only the OP of an anonymous thread
    text: { type: String, default: '', maxlength: LIMITS.comment },
    photo: { type: photoSchema, default: null },
    spot: { type: ObjectId, ref: 'Spot', default: null },
    mentions: { type: [{ type: ObjectId, ref: 'User' }], default: [] },
    upvotes: { type: Number, default: 0 },
    downvotes: { type: Number, default: 0 },
    score: { type: Number, default: 0 },
    status: { type: String, enum: ['active', 'deleted', 'hidden', 'removed'], default: 'active' },
    reportCount: { type: Number, default: 0 },
    editedAt: { type: Date, default: null },
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true }
);
commentSchema.index({ parentType: 1, parentId: 1, createdAt: 1 });
commentSchema.index({ replyTo: 1 });
export const Comment = model('Comment', commentSchema);

const voteSchema = new Schema(
  {
    user: { type: ObjectId, ref: 'User', required: true },
    targetType: { type: String, enum: ['thread', 'comment'], required: true },
    targetId: { type: ObjectId, required: true },
    value: { type: Number, enum: [1, -1], required: true },
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true }
);
voteSchema.index({ user: 1, targetType: 1, targetId: 1 }, { unique: true });
voteSchema.index({ targetType: 1, targetId: 1 });
voteSchema.index({ user: 1, updatedAt: -1 });
export const Vote = model('Vote', voteSchema);

const reportSchema = new Schema(
  {
    targetType: { type: String, enum: REPORT_TARGETS, required: true },
    targetId: { type: ObjectId, required: true },
    reporter: { type: ObjectId, ref: 'User', required: true },
    reason: { type: String, enum: REPORT_REASONS, required: true },
    note: { type: String, default: '', maxlength: LIMITS.reportNote },
    status: { type: String, enum: ['open', 'resolved'], default: 'open' },
    action: { type: String, enum: [null, 'restore', 'remove'], default: null },
    resolvedBy: { type: ObjectId, ref: 'User', default: null },
    resolvedAt: { type: Date, default: null },
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true }
);
reportSchema.index({ reporter: 1, targetType: 1, targetId: 1 }, { unique: true });
reportSchema.index({ status: 1, targetType: 1, targetId: 1 });
reportSchema.index({ reporter: 1, createdAt: -1 });
export const Report = model('Report', reportSchema);

const savedThreadSchema = new Schema(
  {
    user: { type: ObjectId, ref: 'User', required: true },
    thread: { type: ObjectId, ref: 'Thread', required: true },
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true }
);
savedThreadSchema.index({ user: 1, thread: 1 }, { unique: true });
savedThreadSchema.index({ user: 1, createdAt: -1 });
export const SavedThread = model('SavedThread', savedThreadSchema);

/** A change (or suggested change) to a spot by someone other than its poster. Used from Phase B. */
const spotEditSchema = new Schema(
  {
    spot: { type: ObjectId, ref: 'Spot', required: true, index: true },
    user: { type: ObjectId, ref: 'User', required: true, index: true },
    field: { type: String, enum: ['hours', 'features', 'photos', 'closed', 'location'], required: true },
    oldValue: { type: Schema.Types.Mixed, default: null },
    newValue: { type: Schema.Types.Mixed, default: null },
    status: { type: String, enum: ['applied', 'pending', 'rejected'], default: 'applied' },
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true }
);
spotEditSchema.index({ spot: 1, createdAt: -1 });
export const SpotEdit = model('SpotEdit', spotEditSchema);

/**
 * A photo uploaded for a spot, thread or comment (POST /api/uploads). Public content, served by
 * GET /api/media/:id without sign-in. A separate collection from chat files (ChatFile), so a chat
 * photo can never be read through the public route.
 */
const postMediaSchema = new Schema(
  {
    owner: { type: ObjectId, ref: 'User', required: true, index: true },
    kind: { type: String, enum: MEDIA_KINDS, required: true },
    contentType: { type: String, enum: ['image/jpeg', 'image/png', 'image/webp'], required: true },
    size: { type: Number, default: 0 },
    width: { type: Number, default: null },
    height: { type: Number, default: null },
    data: { type: Buffer, default: null }, // Mongo fallback (local dev, tests)
    blobUrl: { type: String, default: null }, // Vercel Blob when BLOB_READ_WRITE_TOKEN is set
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true }
);
postMediaSchema.index({ owner: 1, createdAt: -1 });
export const PostMedia = model('PostMedia', postMediaSchema);
