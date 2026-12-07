import mongoose from 'mongoose';

export const CATEGORIES = ['library', 'cafe', 'tea', 'lounge', 'outdoor', 'student_center', 'coworking', 'classroom'];
export const FEATURES = ['quiet', 'outlets', 'wifi', 'group', 'late'];

/**
 * A spot photo. width/height let the Discover grid reserve the right space before the image loads.
 * Demo photos (links in src/demo/photos.js) have isDemo: true; student uploads will live in Vercel Blob.
 */
const photoSchema = new mongoose.Schema(
  {
    url: { type: String, required: true },
    width: { type: Number, required: true },
    height: { type: Number, required: true },
    credit: { type: String, default: '' }, // "Photo: Jane Doe"
    sourceUrl: { type: String, default: '' }, // the page the photo came from (Commons file page etc.)
    license: { type: String, default: '' }, // "CC BY-SA 4.0"
    isPlaceholder: { type: Boolean, default: false }, // not this exact place: its building, or a generic photo of the kind of place
    isDemo: { type: Boolean, default: false },
  },
  { _id: false }
);

const spotSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    category: { type: String, enum: CATEGORIES, required: true },
    features: [{ type: String, enum: FEATURES }],
    location: {
      type: { type: String, enum: ['Point'], default: 'Point' },
      coordinates: { type: [Number], required: true }, // [lng, lat]
    },
    address: { type: String, default: '', maxlength: 160 }, // street address looked up from the pin, when found
    hours: { type: String, default: '' },
    photos: { type: [photoSchema], default: [] },
    note: { type: String, default: '' },
    source: { type: String, enum: ['seed', 'student'], default: 'student' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    accessible: { type: Boolean, default: null }, // wheelchair access; null = not known yet
    avgRating: { type: Number, default: 0 },
    ratingCount: { type: Number, default: 0 },
  },
  { timestamps: true }
);

spotSchema.index({ location: '2dsphere' });

spotSchema.methods.toPublic = function toPublic() {
  const [lng, lat] = this.location.coordinates;
  return {
    id: this._id.toString(),
    name: this.name,
    category: this.category,
    features: this.features,
    lat,
    lng,
    address: this.address,
    hours: this.hours,
    photos: (this.photos || []).map((p) => ({ url: p.url, width: p.width, height: p.height, credit: p.credit, sourceUrl: p.sourceUrl, license: p.license, isPlaceholder: p.isPlaceholder })),
    note: this.note,
    source: this.source,
    accessible: this.accessible,
    createdAt: this.createdAt,
  };
};

export const Spot = mongoose.models.Spot || mongoose.model('Spot', spotSchema);
