import mongoose from 'mongoose';
import { AVATAR_COLORS, BANNER_COLORS, foldText } from './User.js';

/*
 * Discussion communities ("Tables", shown as t/handle), their members and the moderation log.
 * Contract: docs/discussion-plan.md sections 1.1, 1.2 and 1.6. Every demo record carries isDemo: true.
 */
const { Schema } = mongoose;
const { ObjectId } = Schema.Types;
const model = (name, schema) => mongoose.models[name] || mongoose.model(name, schema);

export const TABLE_CATEGORIES = ['class', 'study_spot', 'major', 'housing', 'club', 'hobby', 'campus_life', 'other'];
/** public: anyone reads and posts. restricted: anyone reads, approved posters post. private: members only (404 to others). */
export const TABLE_TYPES = ['public', 'restricted', 'private'];
export const TABLE_ROLES = ['owner', 'moderator', 'member'];
/** pending: asked to join a private Table. invited: a moderator invited them. banned: row kept with banUntil. */
export const MEMBER_STATUSES = ['active', 'pending', 'invited', 'banned'];
export const NOTIFY_LEVELS = ['all', 'popular', 'none'];

export const TABLE_LIMITS = {
  handleMin: 3,
  handleMax: 21,
  displayName: 60,
  description: 160,
  about: 3000,
  rules: 10,
  ruleTitle: 60,
  ruleDescription: 500,
  labels: 20,
  labelName: 30,
  pinsPerTable: 2,
  createPerDay: 5,
};

/** The Table every post lands in when none is picked. Created by the migration (lib/migrations.js), owner null. */
export const GENERAL_HANDLE = 'general';

/** Handles nobody can claim (compared lowercase). 'general' exists but belongs to the system. */
export const RESERVED_HANDLES = [
  'admin', 'calspots', 'general', 'mod', 'mods', 'support', 'help', 'settings', 'discuss', 'all',
  'popular', 'home', 'search', 'new', 'api', 't', 'u',
];
const RESERVED = new Set(RESERVED_HANDLES);

export const HANDLE_RE = /^[A-Za-z0-9_]{3,21}$/;

/**
 * Why a handle can't be used, or null when it can (availability in the database is checked separately).
 * Handles are 3–21 letters, numbers or underscores, case kept for display, unique ignoring case, never changed.
 */
export function handleProblem(handle) {
  const h = String(handle ?? '');
  if (h.length < TABLE_LIMITS.handleMin) return 'Use at least 3 characters.';
  if (h.length > TABLE_LIMITS.handleMax) return 'Use 21 characters or fewer.';
  if (!HANDLE_RE.test(h)) return 'Use only letters, numbers and underscores.';
  if (RESERVED.has(h.toLowerCase())) return 'That name is reserved.';
  return null;
}
export const isReservedHandle = (handle) => RESERVED.has(String(handle ?? '').toLowerCase());

/** Default labels for a new Table: the posting topics (same keys, so `topic` and `label` agree for old clients). */
export const DEFAULT_LABELS = [
  { key: 'looking', name: 'Looking for a spot' },
  { key: 'review', name: 'Spot review' },
  { key: 'finals', name: 'Finals' },
  { key: 'late_night', name: 'Late night' },
  { key: 'group_study', name: 'Group study' },
  { key: 'questions', name: 'Questions' },
  { key: 'lost_found', name: 'Lost and found' },
  { key: 'general', name: 'General' },
];
/** Labels whose posts can have a best answer. */
export const ANSWERABLE_LABELS = ['questions', 'looking'];
export const LABEL_KEY_RE = /^[a-z0-9_]{1,24}$/;

/** "Moffitt Library" + "moffitt" → "moffitt moffitt library": lowercase, accent-free, for prefix search. */
export const tableNameSearchOf = (t) => foldText([t.handle, t.displayName].filter(Boolean).join(' '));

const imageRef = {
  imageId: { type: ObjectId, ref: 'PostMedia', default: null }, // uploaded via /api/uploads, served at /api/media/:id
  url: { type: String, default: null },
};

const ruleSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: TABLE_LIMITS.ruleTitle },
    description: { type: String, default: '', trim: true, maxlength: TABLE_LIMITS.ruleDescription },
  },
  { _id: false }
);
const labelSchema = new Schema(
  {
    key: { type: String, required: true, match: LABEL_KEY_RE },
    name: { type: String, required: true, trim: true, maxlength: TABLE_LIMITS.labelName },
  },
  { _id: false }
);

const tableSchema = new Schema(
  {
    handle: { type: String, required: true, trim: true, match: HANDLE_RE, immutable: true },
    handleLower: { type: String, required: true, immutable: true },
    displayName: { type: String, required: true, trim: true, maxlength: TABLE_LIMITS.displayName },
    description: { type: String, default: '', trim: true, maxlength: TABLE_LIMITS.description },
    about: { type: String, default: '', maxlength: TABLE_LIMITS.about }, // safe Markdown, rendered client-side
    icon: { ...imageRef, color: { type: String, default: 'blue', enum: AVATAR_COLORS }, initials: { type: String, default: '' } },
    banner: { ...imageRef, color: { type: String, default: 'blue', enum: BANNER_COLORS } },
    category: { type: String, enum: TABLE_CATEGORIES, default: 'other' },
    type: { type: String, enum: TABLE_TYPES, default: 'public' },
    homeSpot: { type: ObjectId, ref: 'Spot', default: null },
    homeBuilding: { type: String, default: '' }, // buildingKey() from recommend/util.js, for "same building" matching
    rules: { type: [ruleSchema], default: [], validate: [(v) => v.length <= TABLE_LIMITS.rules, 'Up to 10 rules.'] },
    labels: { type: [labelSchema], default: () => DEFAULT_LABELS.map((l) => ({ ...l })), validate: [(v) => v.length <= TABLE_LIMITS.labels, 'Too many labels.'] },
    owner: { type: ObjectId, ref: 'User', default: null }, // null: the system (t/general)
    isSystem: { type: Boolean, default: false }, // t/general: can't be left empty, renamed or deleted
    memberCount: { type: Number, default: 0 },
    onlineCount: { type: Number, default: 0 }, // cache
    postCount: { type: Number, default: 0 },
    weeklyGrowth: { type: Number, default: 0 }, // cache for Trending: members joined in the last 7 days / members a week ago
    lastPostAt: { type: Date, default: null },
    nameSearch: { type: String, default: '' }, // tableNameSearchOf()
    status: { type: String, enum: ['active', 'hidden', 'removed'], default: 'active' }, // site-admin moderation
    reportCount: { type: Number, default: 0 },
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true }
);

tableSchema.pre('validate', function syncDerived() {
  if (this.handle && this.isNew) this.handleLower = this.handle.toLowerCase();
  const next = tableNameSearchOf(this);
  if (this.nameSearch !== next) this.nameSearch = next;
  if (!this.icon?.initials && this.displayName) this.icon.initials = initialsOfName(this.displayName);
});

/** "Econ 101A" → "E1"; "Late night study" → "LS". */
export function initialsOfName(name) {
  const words = String(name || '').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  return (words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[words.length - 1][0]).toUpperCase();
}

tableSchema.index({ handleLower: 1 }, { unique: true });
tableSchema.index({ type: 1, memberCount: -1 });
tableSchema.index({ category: 1, memberCount: -1 });
tableSchema.index({ homeSpot: 1 });
tableSchema.index({ homeBuilding: 1 });
tableSchema.index({ nameSearch: 1 });
tableSchema.index({ weeklyGrowth: -1 });
tableSchema.index(
  { handle: 'text', displayName: 'text', description: 'text', about: 'text' },
  { name: 'table_text', weights: { handle: 10, displayName: 8, description: 3, about: 1 }, default_language: 'english' }
);
export const Table = model('Table', tableSchema);

const tableMemberSchema = new Schema(
  {
    table: { type: ObjectId, ref: 'Table', required: true },
    user: { type: ObjectId, ref: 'User', required: true },
    role: { type: String, enum: TABLE_ROLES, default: 'member' },
    status: { type: String, enum: MEMBER_STATUSES, default: 'active' },
    invitedBy: { type: ObjectId, ref: 'User', default: null },
    banUntil: { type: Date, default: null }, // null with status banned = permanent
    banReason: { type: String, default: '', maxlength: 500 },
    notifyLevel: { type: String, enum: NOTIFY_LEVELS, default: 'popular' },
    canPost: { type: Boolean, default: false }, // restricted Tables: approved poster (mods and owner can always post)
    joinedAt: { type: Date, default: Date.now },
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true }
);
tableMemberSchema.index({ table: 1, user: 1 }, { unique: true });
tableMemberSchema.index({ user: 1, status: 1 });
tableMemberSchema.index({ table: 1, role: 1 });
tableMemberSchema.index({ table: 1, status: 1, joinedAt: -1 });
export const TableMember = model('TableMember', tableMemberSchema);

/** Everything a moderator (or a site admin) does, for the mod log. */
export const MOD_ACTIONS = [
  'remove', 'restore', 'pin', 'unpin', 'lock', 'unlock', 'approve', 'ban', 'unban', 'approve_poster', 'revoke_poster',
  'approve_member', 'decline_member', 'invite', 'add_moderator', 'remove_moderator', 'edit_table', 'edit_rules',
  'edit_labels', 'reveal_author', 'delete_table',
];
export const MOD_TARGETS = ['post', 'comment', 'user', 'table'];
const modActionSchema = new Schema(
  {
    table: { type: ObjectId, ref: 'Table', default: null }, // null: site-admin action outside any Table (reveal_author)
    moderator: { type: ObjectId, ref: 'User', required: true },
    action: { type: String, enum: MOD_ACTIONS, required: true },
    targetType: { type: String, enum: MOD_TARGETS, required: true },
    targetId: { type: ObjectId, required: true },
    reason: { type: String, default: '', maxlength: 500 },
    detail: { type: Schema.Types.Mixed, default: null }, // e.g. { banDays: 7 } or { fields: ['description'] }
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
modActionSchema.index({ table: 1, createdAt: -1 });
modActionSchema.index({ moderator: 1, createdAt: -1 });
modActionSchema.index({ targetType: 1, targetId: 1 });
export const ModAction = model('ModAction', modActionSchema);
