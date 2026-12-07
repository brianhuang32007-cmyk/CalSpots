import mongoose from 'mongoose';

/*
 * A student's collection of saved spots (docs/saved-plan.md 1.2). `spots` is ordered (the owner can reorder it)
 * and every spot in it is also saved by the owner (Save.collections lists this collection). Only lib/saves.js
 * writes collections, so both sides stay in step; lib/saves.js recount() repairs drift.
 *
 * Private by default. Public collections show on the owner's profile and can be copied by others.
 */
const { Schema } = mongoose;
const { ObjectId } = Schema.Types;

export const COLLECTION_LIMITS = {
  name: 40,
  description: 300,
  perUser: 100, // collections one student can have
  spots: 500, // spots in one collection
};

const collectionSchema = new Schema(
  {
    user: { type: ObjectId, ref: 'User', required: true },
    name: { type: String, required: true, trim: true, maxlength: COLLECTION_LIMITS.name },
    description: { type: String, default: '', trim: true, maxlength: COLLECTION_LIMITS.description },
    coverSpot: { type: ObjectId, ref: 'Spot', default: null }, // null: the first available spot is the cover
    isPublic: { type: Boolean, default: false },
    spots: { type: [{ type: ObjectId, ref: 'Spot' }], default: [] },
    spotCount: { type: Number, default: 0 }, // cached spots.length
    copiedFrom: { type: ObjectId, ref: 'Collection', default: null },
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true }
);
collectionSchema.index({ user: 1, updatedAt: -1 });
collectionSchema.index({ isPublic: 1, updatedAt: -1 });

// Model name 'Collection' (collection `collections`), exported as SpotCollection too so it never shadows other
// things called Collection in importing files.
export const Collection = mongoose.models.Collection || mongoose.model('Collection', collectionSchema);
export const SpotCollection = Collection;
