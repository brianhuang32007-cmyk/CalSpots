import mongoose from 'mongoose';
import {
  CATEGORY_KEYS, FEATURE_KEYS, CATEGORY_OTHER_MAX, ACCESS_NOTES_MAX, migrateCategory, migrateFeatures, validateHours, findConflict, isNewSpot,
} from '../../../shared/taxonomy.js';
import { SOURCE_VALUES, normalizeSource, isOfficialSource } from '../../../shared/spotSource.js';
import { hoursFromText } from '../lib/hours.js';

/** The shared lists (shared/taxonomy.js). Kept as exports here for older imports. */
export const CATEGORIES = CATEGORY_KEYS;
export const FEATURES = FEATURE_KEYS;
export const SPOT_STATUSES = ['active', 'hidden', 'removed'];

/**
 * A spot photo. width/height let the Discover grid reserve the right space before the image loads.
 * Demo photos (links in src/demo/photos.js) have isDemo: true; student uploads come from POST /api/uploads?kind=spot
 * (url '/api/media/<id>'). isCover marks the card photo (the first photo when none is marked).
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
    isCover: { type: Boolean, default: false },
    addedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, // student uploads (poster or a "suggest a fix" photo)
    isDemo: { type: Boolean, default: false },
  },
  { _id: false }
);

const spotSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    // Old keys (tea, student_center, coworking; quiet, group, late) are mapped on the way in.
    category: { type: String, enum: CATEGORY_KEYS, required: true, set: migrateCategory },
    categoryOther: { type: String, default: '', trim: true, maxlength: CATEGORY_OTHER_MAX }, // "What kind of place is it?" (category other)
    features: {
      type: [{ type: String, enum: FEATURE_KEYS }],
      set: (v) => migrateFeatures(Array.isArray(v) ? v : []),
      validate: { validator: (v) => !findConflict(v), message: 'A spot can’t be both Silent and Talking allowed.' },
    },
    location: {
      type: { type: String, enum: ['Point'], default: 'Point' },
      coordinates: { type: [Number], required: true }, // [lng, lat]
    },
    address: { type: String, default: '', maxlength: 160 }, // street address looked up from the pin, when found
    building: { type: String, default: '', trim: true, maxlength: 80 },
    floorOrRoom: { type: String, default: '', trim: true, maxlength: 80 },
    description: { type: String, default: '', maxlength: 500 }, // the old `note` migrated here
    // Structured hours { mon..sun: { mode: 'hours'|'all_day'|'closed'|'unknown', ranges: [{ open, close }] } } or null.
    // A string (old callers) is turned into structured hours with the text kept in hoursText (pre-validate).
    hours: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
      validate: { validator: (v) => v == null || typeof v === 'string' || validateHours(v).ok, message: 'Those hours don’t look right.' },
    },
    hoursText: { type: String, default: '' }, // legacy free-text hours (OpenStreetMap), read-only
    accessNotes: { type: String, default: '', trim: true, maxlength: ACCESS_NOTES_MAX }, // "Swipe in after 6pm"
    hoursCheckedAt: { type: Date, default: null },
    website: { type: String, default: '', trim: true, maxlength: 300 }, // official site (featured spots: researched)
    photos: { type: [photoSchema], default: [] },
    // 'official' (built in / promoted by an admin) or 'community'. Old 'seed' / 'student' values still load during the
    // transition (shared/spotSource.js); users can never set it through the API.
    source: { type: String, enum: SOURCE_VALUES, default: 'community' },
    promotedAt: { type: Date, default: null },
    promotedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    hiddenAt: { type: Date, default: null }, // set by lib/discussSpots.js#onSpotHidden
    communityEditedAt: { type: Date, default: null }, // last applied SpotEdit (seed sync then leaves the details alone)
    status: { type: String, enum: SPOT_STATUSES, default: 'active', index: true }, // hidden: poster deleted it after others reviewed it, or reported
    accessible: { type: Boolean, default: null }, // wheelchair access; null = not known yet
    avgRating: { type: Number, default: 0 },
    ratingCount: { type: Number, default: 0 },
    // Saved (docs/saved-plan.md 1.3): how many students saved this spot. Kept by lib/saves.js (save, unsave,
    // migration, recount); never written anywhere else.
    saveCount: { type: Number, default: 0, min: 0 },
    // Showcase mode (lib/showcase.js): featured spots outside the showcase are switched off, not deleted. Set only by the seed sync.
    inactive: { type: Boolean, default: false, index: true },
    // Demo community spots (src/demo/communitySpots.js); `npm run clear:demo` deletes them. Never set on official spots.
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true }
);

spotSchema.index({ location: '2dsphere' });
spotSchema.index({ source: 1, status: 1 });
spotSchema.index({ isDemo: 1 }, { partialFilterExpression: { isDemo: true } });

spotSchema.pre('validate', function hoursFromString() {
  if (typeof this.hours !== 'string') return;
  const text = this.hours;
  if (!this.hoursText) this.hoursText = text;
  this.hours = hoursFromText(text);
});

/** Active spots (also older documents saved before status existed); not hidden by moderation (hiddenAt). */
export const ACTIVE = { status: { $nin: ['hidden', 'removed'] }, hiddenAt: null, inactive: { $ne: true } };

/** The card photo: the one marked isCover, else the first. */
export const coverPhoto = (photos = []) => photos.find((p) => p.isCover) || photos[0] || null;
const photoView = (p) => ({ url: p.url, width: p.width, height: p.height, credit: p.credit || '', sourceUrl: p.sourceUrl || '', license: p.license || '', isPlaceholder: !!p.isPlaceholder, isCover: !!p.isCover });
/** Photos with the cover first. */
export const orderedPhotos = (photos = []) => {
  const cover = coverPhoto(photos);
  return cover ? [cover, ...photos.filter((p) => p !== cover)] : [];
};

spotSchema.methods.toPublic = function toPublic() {
  const [lng, lat] = this.location.coordinates;
  const hours = this.hours && typeof this.hours === 'object' ? this.hours : null;
  return {
    id: this._id.toString(),
    name: this.name,
    category: this.category,
    categoryOther: this.categoryOther || '',
    features: this.features,
    lat,
    lng,
    address: this.address,
    building: this.building || '',
    floorOrRoom: this.floorOrRoom || '',
    description: this.description || '',
    note: this.description || '', // older pages read `note`
    hours,
    hoursText: this.hoursText || '',
    accessNotes: this.accessNotes || '',
    website: this.website || '',
    hoursCheckedAt: this.hoursCheckedAt || null,
    photos: orderedPhotos(this.photos || []).map(photoView),
    source: normalizeSource(this.source),
    isOfficial: isOfficialSource(this.source),
    status: this.status || 'active',
    accessible: this.accessible,
    isNew: isNewSpot(this.createdAt),
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

export const Spot = mongoose.models.Spot || mongoose.model('Spot', spotSchema);
