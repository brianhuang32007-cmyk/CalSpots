import mongoose from 'mongoose';

/*
 * Saved things (docs/saved-plan.md 1.1): one row per user and target. Spots, Discussion posts and comments.
 * Only lib/saves.js writes these (save, unsave, note, collection membership, Spot.saveCount).
 *
 * `note` and `collections` are for spots only ('' and [] otherwise). Collection membership is stored on both sides
 * (Save.collections here, Collection.spots in models/Collection.js) and always written together by lib/saves.js.
 * A save stays when its target is deleted, hidden or removed: the Saved page shows a placeholder until the user
 * removes it.
 */
const { Schema } = mongoose;
const { ObjectId } = Schema.Types;

export const SAVE_TYPES = ['spot', 'post', 'comment'];
export const NOTE_MAX = 200;

const saveSchema = new Schema(
  {
    user: { type: ObjectId, ref: 'User', required: true },
    targetType: { type: String, enum: SAVE_TYPES, required: true },
    target: { type: ObjectId, required: true }, // Spot, Thread (post) or Comment
    note: { type: String, default: '', trim: true, maxlength: NOTE_MAX },
    collections: { type: [{ type: ObjectId, ref: 'Collection' }], default: [] },
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true }
);
saveSchema.index({ user: 1, targetType: 1, target: 1 }, { unique: true });
saveSchema.index({ user: 1, targetType: 1, createdAt: -1 });
saveSchema.index({ targetType: 1, target: 1 }); // counts, "Maya and 2 friends saved this"

export const Save = mongoose.models.Save || mongoose.model('Save', saveSchema);
