import mongoose from 'mongoose';
import { AVATAR_COLORS, foldText } from './User.js';

/*
 * Groups and chat. One file so every route shares the same models.
 * A direct message (DM) is a Group with isDirect: true and exactly two members (directKey = sorted ids "a_b").
 * Every demo record carries isDemo: true so `npm run clear:demo` can remove it all.
 */
const { Schema } = mongoose;
const { ObjectId } = Schema.Types;
const model = (name, schema) => mongoose.models[name] || mongoose.model(name, schema);

export const GROUP_PRIVACY = ['public', 'invite_only', 'private'];
export const GROUP_ROLES = ['owner', 'admin', 'member'];
export const PERMISSION_KEYS = ['send', 'addMembers', 'editInfo', 'pin', 'createSessions'];
export const SLOW_MODES = [0, 10, 30, 60];
export const GROUP_COLORS = AVATAR_COLORS;
export const DEFAULT_PERMISSIONS = { send: 'everyone', addMembers: 'everyone', editInfo: 'admins', pin: 'admins', createSessions: 'everyone' };
export const REACTION_EMOJI = ['thumbs_up', 'heart', 'laugh', 'wow', 'sad', 'check'];
export const MESSAGE_TYPES = ['text', 'photo', 'file', 'link', 'spot', 'location', 'live_location', 'session', 'poll', 'system'];
export const SYSTEM_KINDS = ['joined', 'left', 'added', 'removed', 'renamed', 'photo', 'privacy', 'session', 'poll', 'pinned', 'role', 'created'];
/** "Muted forever" is stored as this far-future date. */
export const MUTED_FOREVER = new Date('9999-12-31T00:00:00.000Z');

/** Lowercase, no spaces: "ECON 101A" → "econ101a". Used to filter groups by course/topic. */
export const topicKeyOf = (topic) => foldText(topic).replace(/[^a-z0-9]/g, '');
/** Text matched by group search: folded name + topic. */
export const groupNameSearchOf = (g) => foldText([g.name, g.topic].filter(Boolean).join(' '));

const permissionValue = { type: String, enum: ['everyone', 'admins'] };

const groupSchema = new Schema(
  {
    name: { type: String, default: '', trim: true, maxlength: 60 }, // '' for DMs
    nameSearch: { type: String, default: '', index: true },
    photo: {
      imageId: { type: ObjectId, ref: 'Image', default: null },
      url: { type: String, default: null },
      color: { type: String, default: 'blue', enum: GROUP_COLORS },
      initials: { type: String, default: '' },
    },
    description: { type: String, default: '', trim: true, maxlength: 300 },
    topic: { type: String, default: '', trim: true, maxlength: 40 }, // "ECON 101A"
    topicKey: { type: String, default: '' },
    homeSpot: { type: ObjectId, ref: 'Spot', default: null },
    privacy: { type: String, enum: GROUP_PRIVACY, default: 'public' },
    permissions: {
      send: { ...permissionValue, default: DEFAULT_PERMISSIONS.send },
      addMembers: { ...permissionValue, default: DEFAULT_PERMISSIONS.addMembers },
      editInfo: { ...permissionValue, default: DEFAULT_PERMISSIONS.editInfo },
      pin: { ...permissionValue, default: DEFAULT_PERMISSIONS.pin },
      createSessions: { ...permissionValue, default: DEFAULT_PERMISSIONS.createSessions },
    },
    allowInviteLinks: { type: Boolean, default: true },
    slowModeSec: { type: Number, enum: SLOW_MODES, default: 0 },
    maxSize: { type: Number, min: 2, max: 500, default: 200 },
    // Weekly meetings (day 0 = Sunday, time "HH:MM" Pacific). Carried over from the old study groups.
    meets: [{ day: { type: Number, min: 0, max: 6 }, time: String, minutes: { type: Number, default: 120 }, _id: false }],
    createdBy: { type: ObjectId, ref: 'User', default: null },
    isDirect: { type: Boolean, default: false },
    directKey: { type: String, default: undefined }, // sorted member ids "a_b"; only set on DMs
    memberCount: { type: Number, default: 0 },
    lastMessageAt: { type: Date, default: null },
    lastMessage: {
      type: new Schema(
        {
          id: { type: ObjectId, ref: 'Message' },
          senderId: { type: ObjectId, ref: 'User', default: null },
          type: { type: String },
          preview: { type: String, maxlength: 120, default: '' },
        },
        { _id: false }
      ),
      default: null,
    },
    legacyStudyGroup: { type: ObjectId, default: undefined }, // set by migrateStudyGroups (idempotency)
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true }
);
groupSchema.pre('validate', function syncDerived() {
  const ns = groupNameSearchOf(this);
  if (this.nameSearch !== ns) this.nameSearch = ns;
  const tk = topicKeyOf(this.topic);
  if (this.topicKey !== tk) this.topicKey = tk;
});
groupSchema.index({ privacy: 1, lastMessageAt: -1 });
groupSchema.index({ topicKey: 1 });
groupSchema.index({ homeSpot: 1 });
groupSchema.index({ directKey: 1 }, { unique: true, sparse: true });
groupSchema.index({ legacyStudyGroup: 1 }, { unique: true, sparse: true });
export const Group = model('Group', groupSchema);

const groupMemberSchema = new Schema({
  group: { type: ObjectId, ref: 'Group', required: true },
  user: { type: ObjectId, ref: 'User', required: true },
  role: { type: String, enum: GROUP_ROLES, default: 'member' },
  joinedAt: { type: Date, default: Date.now },
  lastReadMessageId: { type: ObjectId, ref: 'Message', default: null },
  lastReadAt: { type: Date, default: null },
  notify: { type: String, enum: ['all', 'mentions', 'none'], default: 'all' },
  mutedUntil: { type: Date, default: null },
  pinned: { type: Boolean, default: false },
  sessionReminders: { type: Boolean, default: true },
  // Added by Backend Messaging: when this member was last sent a new_message notification for this group
  // (one per group per burst: at most one every 2 minutes; mentions skip the wait).
  lastNotifiedAt: { type: Date, default: null },
  isDemo: { type: Boolean, default: false },
});
groupMemberSchema.index({ group: 1, user: 1 }, { unique: true });
groupMemberSchema.index({ user: 1 });
groupMemberSchema.index({ group: 1, role: 1 });
export const GroupMember = model('GroupMember', groupMemberSchema);

const groupBanSchema = new Schema({
  group: { type: ObjectId, ref: 'Group', required: true },
  user: { type: ObjectId, ref: 'User', required: true },
  by: { type: ObjectId, ref: 'User', default: null },
  at: { type: Date, default: Date.now },
  isDemo: { type: Boolean, default: false },
});
groupBanSchema.index({ group: 1, user: 1 }, { unique: true });
export const GroupBan = model('GroupBan', groupBanSchema);

/**
 * Two kinds in one collection:
 *  - a user invite: invitedUser set, code null, status pending → accepted / declined / cancelled
 *  - an invite link: code set, invitedUser null; expiresAt / maxUses / uses / revokedAt
 */
const inviteSchema = new Schema(
  {
    group: { type: ObjectId, ref: 'Group', required: true, index: true },
    invitedBy: { type: ObjectId, ref: 'User', default: null },
    invitedUser: { type: ObjectId, ref: 'User', default: null },
    code: { type: String, default: undefined },
    expiresAt: { type: Date, default: null },
    maxUses: { type: Number, default: null },
    uses: { type: Number, default: 0 },
    revokedAt: { type: Date, default: null },
    status: { type: String, enum: ['pending', 'accepted', 'declined', 'cancelled'], default: 'pending' },
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true }
);
inviteSchema.index({ code: 1 }, { unique: true, sparse: true });
inviteSchema.index({ invitedUser: 1, status: 1 });
inviteSchema.index({ invitedBy: 1, createdAt: -1 });
export const Invite = model('Invite', inviteSchema);

const joinRequestSchema = new Schema({
  group: { type: ObjectId, ref: 'Group', required: true },
  user: { type: ObjectId, ref: 'User', required: true },
  status: { type: String, enum: ['pending', 'approved', 'declined', 'cancelled'], default: 'pending' },
  at: { type: Date, default: Date.now },
  decidedBy: { type: ObjectId, ref: 'User', default: null },
  decidedAt: { type: Date, default: null },
  isDemo: { type: Boolean, default: false },
});
joinRequestSchema.index({ group: 1, user: 1 }, { unique: true, partialFilterExpression: { status: 'pending' } });
joinRequestSchema.index({ group: 1, status: 1, at: -1 });
joinRequestSchema.index({ user: 1, status: 1, at: -1 });
export const JoinRequest = model('JoinRequest', joinRequestSchema);

const attachmentSchema = new Schema(
  {
    kind: { type: String, enum: ['photo', 'file'], required: true },
    url: { type: String, required: true },
    name: { type: String, default: '' },
    size: { type: Number, default: 0 },
    contentType: { type: String, default: '' },
    width: { type: Number, default: null },
    height: { type: Number, default: null },
    fileId: { type: ObjectId, ref: 'ChatFile', default: null },
  },
  { _id: false }
);

const messageSchema = new Schema({
  group: { type: ObjectId, ref: 'Group', required: true },
  sender: { type: ObjectId, ref: 'User', default: null }, // null for system messages
  type: { type: String, enum: MESSAGE_TYPES, default: 'text' },
  text: { type: String, default: '', maxlength: 4000 },
  attachments: { type: [attachmentSchema], default: [] },
  link: {
    type: new Schema({ url: String, title: String, description: String, image: String, siteName: String }, { _id: false }),
    default: null,
  },
  spot: { type: ObjectId, ref: 'Spot', default: null },
  location: {
    type: new Schema(
      {
        lat: Number,
        lng: Number,
        accuracy: { type: Number, default: null },
        label: { type: String, default: '' },
        nearestSpot: { type: new Schema({ id: { type: ObjectId, ref: 'Spot' }, name: String }, { _id: false }), default: null },
      },
      { _id: false }
    ),
    default: null,
  },
  live: {
    type: new Schema({ expiresAt: Date, endedAt: { type: Date, default: null }, updatedAt: Date }, { _id: false }),
    default: null,
  },
  session: { type: ObjectId, ref: 'StudySession', default: null },
  poll: { type: ObjectId, ref: 'Poll', default: null },
  system: {
    type: new Schema(
      {
        kind: { type: String, enum: SYSTEM_KINDS },
        actor: { type: ObjectId, ref: 'User', default: null },
        target: { type: ObjectId, ref: 'User', default: null },
        detail: { type: String, default: '' },
      },
      { _id: false }
    ),
    default: null,
  },
  replyTo: { type: ObjectId, ref: 'Message', default: null },
  mentions: [{ type: ObjectId, ref: 'User' }],
  mentionsEveryone: { type: Boolean, default: false },
  reactions: [{ emoji: { type: String, enum: REACTION_EMOJI }, users: [{ type: ObjectId, ref: 'User' }], _id: false }],
  pinnedAt: { type: Date, default: null },
  pinnedBy: { type: ObjectId, ref: 'User', default: null },
  editedAt: { type: Date, default: null },
  deletedAt: { type: Date, default: null },
  deletedBy: { type: ObjectId, ref: 'User', default: null },
  clientId: { type: String, default: undefined }, // de-dupe / retry; unique per sender
  forwarded: { type: Boolean, default: false }, // added by Backend Messaging: a copy sent with "Forward"
  createdAt: { type: Date, default: Date.now },
  isDemo: { type: Boolean, default: false },
});
messageSchema.index({ group: 1, createdAt: -1 });
messageSchema.index({ group: 1, type: 1, createdAt: -1 });
messageSchema.index({ group: 1, pinnedAt: -1 });
messageSchema.index({ sender: 1, clientId: 1 }, { unique: true, partialFilterExpression: { clientId: { $type: 'string' } } });
export const Message = model('Message', messageSchema);

const studySessionSchema = new Schema({
  group: { type: ObjectId, ref: 'Group', required: true },
  spot: { type: ObjectId, ref: 'Spot', required: true },
  startsAt: { type: Date, required: true },
  endsAt: { type: Date, required: true },
  note: { type: String, default: '', maxlength: 280 },
  createdBy: { type: ObjectId, ref: 'User', default: null },
  message: { type: ObjectId, ref: 'Message', default: null },
  rsvps: [{ user: { type: ObjectId, ref: 'User' }, status: { type: String, enum: ['going', 'maybe', 'no'] }, at: { type: Date, default: Date.now }, _id: false }],
  cancelledAt: { type: Date, default: null },
  remindedAt: { type: Date, default: null },
  isDemo: { type: Boolean, default: false },
});
studySessionSchema.index({ group: 1, startsAt: 1 });
studySessionSchema.index({ startsAt: 1 });
export const StudySession = model('StudySession', studySessionSchema);

const pollSchema = new Schema({
  group: { type: ObjectId, ref: 'Group', required: true, index: true },
  question: { type: String, required: true, maxlength: 200 },
  options: [
    {
      id: { type: String, required: true },
      text: { type: String, default: '', maxlength: 80 },
      spot: { type: ObjectId, ref: 'Spot', default: null },
      votes: [{ type: ObjectId, ref: 'User' }],
      _id: false,
    },
  ],
  multiple: { type: Boolean, default: false },
  closesAt: { type: Date, default: null },
  closedAt: { type: Date, default: null },
  createdBy: { type: ObjectId, ref: 'User', default: null },
  message: { type: ObjectId, ref: 'Message', default: null },
  createdAt: { type: Date, default: Date.now },
  isDemo: { type: Boolean, default: false },
});
pollSchema.path('options').validate((v) => Array.isArray(v) && v.length >= 2 && v.length <= 6, 'A poll needs 2 to 6 options.');
export const Poll = model('Poll', pollSchema);

/** Mongo fallback storage for chat uploads (local dev and tests; production uses Vercel Blob). */
const chatFileSchema = new Schema(
  {
    owner: { type: ObjectId, ref: 'User', index: true },
    group: { type: ObjectId, ref: 'Group', index: true },
    kind: { type: String, enum: ['photo', 'file'], required: true },
    contentType: { type: String, required: true },
    name: { type: String, default: '' },
    size: { type: Number, default: 0 },
    data: { type: Buffer, default: null },
    blobUrl: { type: String, default: null }, // Vercel Blob pathname/url when stored there
    width: { type: Number, default: null },
    height: { type: Number, default: null },
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true }
);
export const ChatFile = model('ChatFile', chatFileSchema);
