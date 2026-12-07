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

/** A friendship is stored once per direction (user → friend), so "my friends" is one indexed query. */
const friendshipSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    friend: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    status: { type: String, enum: ['accepted', 'pending'], default: 'accepted' },
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true }
);
friendshipSchema.index({ user: 1, friend: 1 }, { unique: true });
export const Friendship = model('Friendship', friendshipSchema);

/** A study group that meets at a spot. meets: weekly sessions (day 0 = Sunday, time "HH:MM" Pacific). */
const studyGroupSchema = new Schema(
  {
    name: { type: String, required: true, maxlength: 80 },
    course: { type: String, default: '', maxlength: 40 }, // "ECON 101A"
    spot: { type: Schema.Types.ObjectId, ref: 'Spot', required: true },
    members: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    meets: [{ day: { type: Number, min: 0, max: 6 }, time: String, minutes: { type: Number, default: 120 }, _id: false }],
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true }
);
studyGroupSchema.index({ members: 1 });
export const StudyGroup = model('StudyGroup', studyGroupSchema);
