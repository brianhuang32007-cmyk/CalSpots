import mongoose from 'mongoose';

export const CATEGORIES = ['library', 'cafe', 'tea', 'lounge', 'outdoor', 'student_center', 'coworking', 'classroom'];
export const FEATURES = ['quiet', 'outlets', 'wifi', 'group', 'late'];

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
    note: this.note,
    source: this.source,
    accessible: this.accessible,
    createdAt: this.createdAt,
  };
};

export const Spot = mongoose.models.Spot || mongoose.model('Spot', spotSchema);
