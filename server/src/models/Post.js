import mongoose from 'mongoose';
import { Table, GENERAL_HANDLE } from './Table.js';
import { childPath, pathSegment, wilsonLowerBound, controversy } from '../discuss/contract.js';

/*
 * Posting: discussion threads, comments (on threads and on spots), votes, reports, saved threads,
 * spot edits (used from Phase B) and the photos uploaded for posts.
 *
 * Every thread and comment stores its real author, even when it is shown as "Anonymous student".
 * The author never leaves the server for anonymous content: see lib/posts.js (threadViews / commentTree).
 *
 * Discussion (docs/discussion-plan.md 1.3, 1.4): a thread is a Post. The model keeps its name 'Thread' and
 * collection `threads` (so every ref stays valid); `Post` is exported as the same model. Comments on posts keep
 * parentType 'thread' in storage and always carry `post`; `path` orders the tree (see discuss/contract.js).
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
/** Post status adds 'deleted' (author deleted it; shown as "[deleted]" while it has comments). */
export const POST_STATUSES = [...CONTENT_STATUSES, 'deleted'];
export const POST_TYPES = ['thread', 'new_spot', 'crosspost'];
export const COMMENT_STATUSES = ['active', 'deleted', 'hidden', 'removed'];
// Discussion (plan 2.4/2.6): 'table' and 'user' reports go to the site admin page (routes/reports.js, routes/admin.js).
export const REPORT_TARGETS = ['spot', 'thread', 'comment', 'message', 'group', 'table', 'user'];
export const REPORT_REASONS = ['spam', 'harassment', 'hate', 'sexual', 'violence', 'self_harm', 'misinformation', 'privacy', 'off_topic', 'other'];
// table_icon / table_banner: Table pictures (POST /api/uploads?kind=table_icon, then POST /api/tables/:handle/icon).
export const MEDIA_KINDS = ['spot', 'thread', 'comment', 'table_icon', 'table_banner'];

export const LIMITS = {
  title: 120,
  body: 2000,
  classTag: 24,
  spots: 3,
  photos: 4,
  locationLabel: 80,
  comment: 1000,
  reportNote: 500,
  maxDepth: 2, // posting feature's tree: levels 0–2 shown; its route stores depth capped at 2. Discussion uses
  // the path (depthOfPath) and shows 8 levels (contract MAX_VISIBLE_DEPTH); depth itself has no maximum now.
  pinsPerTable: 2,
  autoHideReports: 3,
};

const photoSchema = new Schema({ url: { type: String, required: true }, width: Number, height: Number }, { _id: false });
const removedSchema = new Schema(
  { by: { type: ObjectId, ref: 'User', default: null }, reason: { type: String, default: '', maxlength: 500 }, at: { type: Date, default: Date.now } },
  { _id: false }
);

const threadSchema = new Schema(
  {
    title: { type: String, required: true, maxlength: LIMITS.title },
    body: { type: String, default: '', maxlength: LIMITS.body },
    type: { type: String, enum: POST_TYPES, default: 'thread' },
    tables: { type: [{ type: ObjectId, ref: 'Table' }], default: [] }, // ≥ 1 (t/general when none); first = home Table
    label: { type: String, default: '' }, // the Table's label key; replaces topic (mirrored below)
    topic: { type: String, enum: TOPICS, default: 'general', required: true }, // legacy mirror of label for old clients
    spot: { type: ObjectId, ref: 'Spot', default: null }, // new_spot posts: the spot (one post per spot)
    crosspostOf: { type: ObjectId, ref: 'Thread', default: null },
    pinnedIn: { type: [{ type: ObjectId, ref: 'Table' }], default: [] }, // ≤ 2 pinned posts per Table (enforced by the route)
    lockedAt: { type: Date, default: null },
    lockedBy: { type: ObjectId, ref: 'User', default: null },
    bestAnswer: { type: ObjectId, ref: 'Comment', default: null }, // labels questions / looking only
    classTag: { type: String, default: '', maxlength: LIMITS.classTag }, // as shown: "ECON 101A"
    classTagKey: { type: String, default: '', index: true }, // for matching: "econ101a"
    spots: { type: [{ type: ObjectId, ref: 'Spot' }], default: [] },
    photos: { type: [photoSchema], default: [] },
    location: { type: new Schema({ lat: Number, lng: Number, label: { type: String, default: '' } }, { _id: false }), default: null },
    // null only for new_spot posts of seed spots (posted by CalSpots itself).
    author: { type: ObjectId, ref: 'User', default: null, required: function authorNeeded() { return this.type !== 'new_spot'; } },
    isAnonymous: { type: Boolean, default: false },
    score: { type: Number, default: 0 },
    upvotes: { type: Number, default: 0 },
    downvotes: { type: Number, default: 0 },
    hotScore: { type: Number, default: 0 }, // contract hotScore(up, down, createdAt), recomputed on every vote (was `hot`)
    risingScore: { type: Number, default: 0 }, // cache, see contract risingScore
    commentCount: { type: Number, default: 0 },
    shareCount: { type: Number, default: 0 },
    crosspostCount: { type: Number, default: 0 },
    lastActivityAt: { type: Date, default: null }, // createdAt, then the latest comment
    status: { type: String, enum: POST_STATUSES, default: 'active' },
    removed: { type: removedSchema, default: null }, // moderator removal; the author still sees it marked Removed
    reportCount: { type: Number, default: 0 },
    editedAt: { type: Date, default: null },
    editHistory: { type: [new Schema({ title: String, body: String, editedAt: Date }, { _id: false })], default: [] }, // never served publicly
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true }
);
/** The _id of t/general, or null before the migration has made it. */
async function generalTableId() {
  const t = await Table.findOne({ handleLower: GENERAL_HANDLE }, { _id: 1 }).lean();
  return t?._id || null;
}

/**
 * Keeps label and topic in step (old clients send topic, new ones label), fills lastActivityAt, and puts a post
 * with no Table in t/general (posts made through the posting feature's /api/threads route).
 */
threadSchema.pre('validate', async function syncPostFields() {
  if (this.isNew) {
    if (!this.label) this.label = this.topic || 'general';
    else this.topic = TOPICS.includes(this.label) ? this.label : 'general'; // label wins
  } else if (this.isModified('label')) {
    this.topic = TOPICS.includes(this.label) ? this.label : 'general';
  } else if (this.isModified('topic')) {
    this.label = this.topic;
  }
  if (!this.lastActivityAt) this.lastActivityAt = this.createdAt || new Date();
  if (!this.tables?.length) {
    const general = await generalTableId();
    if (general) this.tables = [general];
  }
});

threadSchema.index({ status: 1, createdAt: -1 });
threadSchema.index({ status: 1, hotScore: -1 });
threadSchema.index({ status: 1, score: -1 });
threadSchema.index({ spots: 1 });
threadSchema.index({ tables: 1, createdAt: -1 });
threadSchema.index({ tables: 1, hotScore: -1 });
threadSchema.index({ tables: 1, score: -1 });
threadSchema.index({ author: 1, createdAt: -1 });
threadSchema.index({ spot: 1 }, { unique: true, partialFilterExpression: { type: 'new_spot' } }); // one Discussion post per spot
threadSchema.index({ crosspostOf: 1 }, { partialFilterExpression: { crosspostOf: { $type: 'objectId' } } });
threadSchema.index({ title: 'text', body: 'text' }, { name: 'post_text', weights: { title: 5, body: 1 } });
export const Thread = model('Thread', threadSchema);
/** Discussion name for the same model (collection `threads`). */
export const Post = Thread;

const commentSchema = new Schema(
  {
    parentType: { type: String, enum: ['thread', 'spot'], required: true },
    parentId: { type: ObjectId, required: true },
    replyTo: { type: ObjectId, ref: 'Comment', default: null }, // the comment this answers, at any depth
    post: { type: ObjectId, ref: 'Thread', default: null }, // always set for comments on posts (= parentId)
    parent: { type: ObjectId, ref: 'Comment', default: null }, // direct parent (= replyTo)
    path: { type: String, default: '' }, // "a1.b7.c3": base36 ids root → this comment (contract pathSegment)
    depth: { type: Number, min: 0, default: 0 }, // posting route stores ≤ 2; use depthOfPath(path) for the real depth
    author: { type: ObjectId, ref: 'User', required: true, index: true },
    isAnonymous: { type: Boolean, default: false }, // only the OP of an anonymous thread
    text: { type: String, default: '', maxlength: LIMITS.comment },
    photo: { type: photoSchema, default: null },
    spot: { type: ObjectId, ref: 'Spot', default: null },
    mentions: { type: [{ type: ObjectId, ref: 'User' }], default: [] },
    upvotes: { type: Number, default: 0 },
    downvotes: { type: Number, default: 0 },
    score: { type: Number, default: 0 },
    bestScore: { type: Number, default: 0 }, // contract wilsonLowerBound(up, down), recomputed on vote
    controversy: { type: Number, default: 0 }, // contract controversy(up, down), cache
    status: { type: String, enum: COMMENT_STATUSES, default: 'active' },
    removed: { type: removedSchema, default: null },
    reportCount: { type: Number, default: 0 },
    editedAt: { type: Date, default: null },
    editHistory: { type: [new Schema({ text: String, editedAt: Date }, { _id: false })], default: [] }, // never served publicly
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true }
);

/**
 * Fills post, parent, path and the vote caches for a new comment. Bulk inserts that set `path` themselves
 * (demo data, migrations) skip the parent lookup. A parent without a path leaves `path` empty for the
 * migration to backfill.
 */
commentSchema.pre('validate', async function syncTreeFields() {
  if (this.parentType === 'thread' && !this.post) this.post = this.parentId;
  if (!this.parent && this.replyTo) this.parent = this.replyTo;
  if (!this.path) {
    if (!this.parent) this.path = pathSegment(this._id);
    else {
      const parent = await this.constructor.findById(this.parent, { path: 1 }).lean();
      if (parent?.path) this.path = childPath(parent.path, this._id);
    }
  }
  if (this.isNew || this.isModified('upvotes') || this.isModified('downvotes')) {
    this.bestScore = wilsonLowerBound(this.upvotes, this.downvotes);
    this.controversy = controversy(this.upvotes, this.downvotes);
  }
});

commentSchema.index({ parentType: 1, parentId: 1, createdAt: 1 });
commentSchema.index({ replyTo: 1 });
commentSchema.index({ post: 1, path: 1 });
commentSchema.index({ post: 1, parent: 1, bestScore: -1 });
commentSchema.index({ author: 1, createdAt: -1 });
commentSchema.index({ text: 'text' }, { name: 'comment_text' });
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
