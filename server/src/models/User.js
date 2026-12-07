import mongoose from 'mongoose';
import { resolveSettings } from '../lib/settings.js';
import { CATEGORY_KEYS, FEATURE_KEYS, migrateCategory, migrateFeatures } from '../../../shared/taxonomy.js';

const { Schema } = mongoose;

export const AVATAR_COLORS = ['blue', 'gold', 'coral', 'teal', 'green', 'purple', 'slate', 'rose'];
export const BANNER_COLORS = ['blue', 'gold', 'coral', 'teal', 'green', 'purple', 'slate', 'sand'];
export const RESIDENCES = [
  '', 'Unit 1', 'Unit 2', 'Unit 3', 'Clark Kerr', 'Foothill', 'Stern Hall', 'Blackwell Hall', 'Martinez Commons',
  'Northside', 'Southside', 'Downtown', 'Elmwood', 'North Berkeley', 'Oakland', 'Commuter', 'Other',
];
// Study style uses the shared spot lists (shared/taxonomy.js): kinds of place, and features to look for.
export const SPOT_TYPES = CATEGORY_KEYS;
export const LOOK_FOR = FEATURE_KEYS;
export const STUDY_TIMES = ['morning', 'afternoon', 'evening', 'late_night'];

const userSchema = new Schema(
  {
    isDemo: { type: Boolean, default: false, index: true }, // demo students (npm run seed:demo); can't sign in
    role: { type: String, enum: ['user', 'admin'], default: 'user' }, // admin: moderation (npm run make-admin -- <username>)
    firstName: { type: String, required: true, trim: true, maxlength: 50 },
    lastName: { type: String, required: true, trim: true, maxlength: 50 },
    displayName: { type: String, default: '', trim: true, maxlength: 50 },
    // "first last display", lowercase and accent-free, for people search. Kept in sync below.
    nameSearch: { type: String, default: '', index: true },
    username: { type: String, required: true, trim: true, maxlength: 20 },
    usernameLower: { type: String, required: true, unique: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    backupEmail: { type: String, default: '', lowercase: true, trim: true, index: true },
    emailVerifiedAt: { type: Date, default: null }, // set once they prove they can read their Berkeley inbox
    passwordHash: { type: String, required: true },
    birthday: { type: Date, required: true },
    gradYear: { type: Number, default: null },
    major: { type: String, default: '', trim: true, maxlength: 80 },
    secondMajor: { type: String, default: '', trim: true, maxlength: 80 },
    pronouns: { type: String, default: '', trim: true, maxlength: 30 },
    bio: { type: String, default: '', trim: true, maxlength: 160 },
    residence: { type: String, default: '', enum: RESIDENCES },
    language: { type: String, default: 'en', enum: ['en'] },
    avatar: {
      imageId: { type: Schema.Types.ObjectId, ref: 'Image', default: null },
      color: { type: String, default: 'blue', enum: AVATAR_COLORS },
    },
    banner: {
      imageId: { type: Schema.Types.ObjectId, ref: 'Image', default: null },
      color: { type: String, default: 'blue', enum: BANNER_COLORS },
    },
    study: {
      spotTypes: { type: [{ type: String, enum: SPOT_TYPES }], set: (v) => [...new Set((Array.isArray(v) ? v : []).map(migrateCategory))] },
      lookFor: { type: [{ type: String, enum: LOOK_FOR }], set: (v) => migrateFeatures(Array.isArray(v) ? v : []) },
      times: [{ type: String, enum: STUDY_TIMES }],
      mode: { type: String, default: '', enum: ['', 'solo', 'group', 'both'] },
      noise: { type: String, default: '', enum: ['', 'silent', 'low', 'background'] },
      favoriteSpot: { type: Schema.Types.ObjectId, ref: 'Spot', default: null },
    },
    settings: { type: Schema.Types.Mixed, default: () => ({}) },
    lastMapPosition: { lat: Number, lng: Number, zoom: Number },
    searchHistory: [{ q: String, at: Date, _id: false }],
    recentSpots: [{ spot: { type: Schema.Types.ObjectId, ref: 'Spot' }, at: Date, _id: false }],
    blocked: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    // Discussion (docs/discussion-plan.md 1.10): follow counts are stored and updated on write; recent searches, newest first, max 10.
    followerCount: { type: Number, default: 0 },
    followingCount: { type: Number, default: 0 },
    discussSearches: [{ q: String, at: Date, _id: false }],
    twoFactor: {
      enabled: { type: Boolean, default: false },
      // A pending email code: for signing in, or for turning two-step verification on.
      codeHash: { type: String, default: null },
      challengeId: { type: String, default: null, index: true },
      purpose: { type: String, default: null, enum: [null, 'signin', 'enable', 'verify'] },
      expiresAt: { type: Date, default: null },
      attempts: { type: Number, default: 0 },
    },
    deactivatedAt: { type: Date, default: null },
    acceptedTermsAt: { type: Date, required: true },
    tokenVersion: { type: Number, default: 0 },
    passwordReset: {
      tokenHash: { type: String, default: null, index: true },
      expiresAt: { type: Date, default: null },
      sentTo: { type: String, default: null },
    },
  },
  { timestamps: true }
);

/** Lowercase, accent-free text for matching names: "José" → "jose". */
export function foldText(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

export const nameSearchFor = (u) => foldText([u.firstName, u.lastName, u.displayName].filter(Boolean).join(' '));

// pre('validate') runs for save() and for each doc in insertMany (demo seeding), so new and edited users stay in sync.
userSchema.pre('validate', function syncNameSearch() {
  const next = nameSearchFor(this);
  if (this.nameSearch !== next) this.nameSearch = next;
});

// Suggestions look up classmates by major and class year.
userSchema.index({ major: 1 });
userSchema.index({ gradYear: 1 });
// "Who blocked me?" runs on every search, suggestion list and people list.
userSchema.index({ blocked: 1 });

userSchema.methods.resolvedSettings = function resolvedSettings() {
  return resolveSettings(this.settings);
};

const imageUrl = (id) => (id ? `/api/images/${id}` : null);

/** Everything the signed-in student may see about themselves. */
userSchema.methods.toPublic = function toPublic() {
  return {
    id: this._id.toString(),
    firstName: this.firstName,
    lastName: this.lastName,
    displayName: this.displayName,
    username: this.username,
    email: this.email,
    backupEmail: this.backupEmail,
    emailVerified: !!this.emailVerifiedAt,
    birthday: this.birthday.toISOString().slice(0, 10),
    gradYear: this.gradYear,
    major: this.major,
    secondMajor: this.secondMajor,
    pronouns: this.pronouns,
    bio: this.bio,
    residence: this.residence,
    language: this.language,
    avatar: { url: imageUrl(this.avatar?.imageId), color: this.avatar?.color || 'blue' },
    banner: { url: imageUrl(this.banner?.imageId), color: this.banner?.color || 'blue' },
    study: {
      spotTypes: this.study?.spotTypes || [],
      lookFor: this.study?.lookFor || [],
      times: this.study?.times || [],
      mode: this.study?.mode || '',
      noise: this.study?.noise || '',
      favoriteSpot: this.study?.favoriteSpot ? this.study.favoriteSpot.toString() : null,
    },
    twoFactorEnabled: !!this.twoFactor?.enabled,
    settings: this.resolvedSettings(),
    lastMapPosition: this.lastMapPosition?.lat != null ? this.lastMapPosition : null,
    role: this.role || 'user',
    followerCount: this.followerCount || 0,
    followingCount: this.followingCount || 0,
    createdAt: this.createdAt,
  };
};

export const User = mongoose.models.User || mongoose.model('User', userSchema);
