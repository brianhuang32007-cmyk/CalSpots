import mongoose from 'mongoose';

/*
 * Data for Discover and its recommendations. Every demo record carries isDemo: true so
 * `npm run clear:demo` can remove it all.
 */
const { Schema } = mongoose;
const model = (name, schema) => mongoose.models[name] || mongoose.model(name, schema);

/** Interactions, logged so recommendations can learn from what students actually do. */
export const EVENT_TYPES = ['impression', 'open', 'save', 'unsave', 'rate', 'hide', 'unhide', 'dwell'];
const eventSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  spot: { type: Schema.Types.ObjectId, ref: 'Spot', required: true },
  type: { type: String, enum: EVENT_TYPES, required: true },
  ms: { type: Number, default: null }, // dwell: time spent on the spot's details page
  surface: { type: String, default: '' }, // 'discover' | 'map' | 'details' | 'saved'
  at: { type: Date, default: Date.now },
  isDemo: { type: Boolean, default: false },
});
eventSchema.index({ user: 1, at: -1 });
eventSchema.index({ spot: 1, type: 1, at: -1 });
eventSchema.index({ at: -1 });
export const Event = model('Event', eventSchema);

/** "Not interested": the spot never shows in this student's Discover again (until they undo it). */
const hiddenSpotSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    spot: { type: Schema.Types.ObjectId, ref: 'Spot', required: true },
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true }
);
hiddenSpotSchema.index({ user: 1, spot: 1 }, { unique: true });
export const HiddenSpot = model('HiddenSpot', hiddenSpotSchema);

/** The pair key for two users: their ids sorted and joined "a_b". One Friendship record per pair. */
export const pairKey = (a, b) => [String(a), String(b)].sort().join('_');

/**
 * One record per pair of students, whatever its state:
 *   pending   requester asked, recipient hasn't answered
 *   accepted  friends (both directions)
 *   declined  recipient said no; the requester still sees "Requested" until they cancel or it's 30 days old
 *   blocked   one of them blocked the other (User.blocked stays the source of truth for filtering)
 * A pending or declined request older than 30 days counts as nothing and may be replaced.
 */
export const FRIENDSHIP_STATUSES = ['pending', 'accepted', 'declined', 'blocked'];
const friendshipSchema = new Schema(
  {
    requester: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    recipient: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    pair: { type: String, required: true },
    status: { type: String, enum: FRIENDSHIP_STATUSES, default: 'pending' },
    blockedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    respondedAt: { type: Date, default: null },
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true }
);
friendshipSchema.pre('validate', function setPair() {
  if (this.requester && this.recipient) this.pair = pairKey(this.requester, this.recipient);
});
friendshipSchema.index({ pair: 1 }, { unique: true });
friendshipSchema.index({ requester: 1, status: 1 });
friendshipSchema.index({ recipient: 1, status: 1 });
export const Friendship = model('Friendship', friendshipSchema);

/** A study group that meets at a spot. meets: weekly sessions (day 0 = Sunday, time "HH:MM" Pacific). */
const studyGroupSchema = new Schema(
  {
    name: { type: String, required: true, maxlength: 80 },
    course: { type: String, default: '', maxlength: 40 }, // "ECON 101A"
    spot: { type: Schema.Types.ObjectId, ref: 'Spot', required: true },
    members: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    meets: [{ day: { type: Number, min: 0, max: 6 }, time: String, minutes: { type: Number, default: 120 }, _id: false }],
    visibility: { type: String, enum: ['public', 'private'], default: 'public' }, // private: joining needs a member's OK
    joinRequests: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true }
);
studyGroupSchema.index({ members: 1 });
export const StudyGroup = model('StudyGroup', studyGroupSchema);
