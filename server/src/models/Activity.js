import mongoose from 'mongoose';

const { Schema } = mongoose;
const model = (name, schema) => mongoose.models[name] || mongoose.model(name, schema);

/** One signed-in device. The session cookie carries its id; revoking it signs that device out. */
const sessionSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    sid: { type: String, required: true, unique: true },
    device: { type: String, default: 'Unknown device' },
    browser: { type: String, default: 'Unknown browser' },
    location: { type: String, default: '' },
    lastActiveAt: { type: Date, default: Date.now },
    revokedAt: { type: Date, default: null },
  },
  { timestamps: true }
);
export const Session = model('Session', sessionSchema);

/** Sign-in attempts for an account, newest first; only the last few are shown. */
const loginEventSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  at: { type: Date, default: Date.now },
  success: { type: Boolean, required: true },
  method: { type: String, default: 'password' }, // 'password' | 'two_step'
  device: String,
  browser: String,
  location: String,
});
export const LoginEvent = model('LoginEvent', loginEventSchema);

/** Uploaded images (profile photos, banners, screenshots), already cropped and resized in the browser. */
const imageSchema = new Schema(
  {
    owner: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    kind: { type: String, enum: ['avatar', 'banner', 'screenshot', 'group'], required: true }, // group: a group's photo
    contentType: { type: String, enum: ['image/jpeg', 'image/png', 'image/webp'], required: true },
    data: { type: Buffer, required: true },
    size: Number,
  },
  { timestamps: true }
);
export const Image = model('Image', imageSchema);

const reviewSchema = new Schema(
  {
    spot: { type: Schema.Types.ObjectId, ref: 'Spot', required: true, index: true },
    user: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true }, // null after "keep as Deleted user"
    rating: { type: Number, min: 1, max: 5, required: true },
    text: { type: String, default: '', maxlength: 1000 },
    anonymous: { type: Boolean, default: false },
    helpfulBy: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true }
);
reviewSchema.index({ spot: 1, user: 1 }, { unique: true, partialFilterExpression: { user: { $type: 'objectId' } } });
export const Review = model('Review', reviewSchema);

const savedSpotSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    spot: { type: Schema.Types.ObjectId, ref: 'Spot', required: true },
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true }
);
savedSpotSchema.index({ user: 1, spot: 1 }, { unique: true });
export const SavedSpot = model('SavedSpot', savedSpotSchema);

/** In-app notifications. Email copies are sent at the same time when the student allows it. */
const notificationSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: { type: String, required: true },
    title: { type: String, required: true },
    body: { type: String, default: '' },
    link: { type: String, default: '' },
    readAt: { type: Date, default: null },
  },
  { timestamps: true }
);
notificationSchema.index({ user: 1, readAt: 1 });
export const Notification = model('Notification', notificationSchema);

const feedbackSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    kind: { type: String, enum: ['feedback', 'problem', 'report', 'contact'], required: true },
    message: { type: String, required: true, maxlength: 2000 },
    subject: { type: String, default: '', maxlength: 120 }, // for reports: the spot or @username being reported
    screenshot: { type: Schema.Types.ObjectId, ref: 'Image', default: null },
    page: { type: String, default: '' },
    replyTo: { type: String, default: '' },
  },
  { timestamps: true }
);
export const Feedback = model('Feedback', feedbackSchema);
