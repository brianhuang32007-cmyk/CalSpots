import { z } from 'zod';
import { FEATURE_KEYS, migrateFilter } from '../../../shared/taxonomy.js';

/** Every notification a student can control. Keys are stable; labels live in the client. */
export const NOTIFICATION_TYPES = [
  'review_reply', 'spot_reviewed', 'review_helpful', 'mentioned',
  'new_spots_near', 'saved_spot_changed', 'saved_spot_closed', 'finals_reminders',
  'weekly_digest', 'product_updates', 'getting_started',
  'friend_request', 'friend_accepted', 'new_message',
  'group_session', 'group_invite', // study group session reminders; invites to a group
  'thread_comment', 'comment_reply', 'spot_comment', 'spot_edit', // discussion threads, comments, spot updates
  // Discussion (docs/discussion-plan.md 2.10)
  'post_reply', 'best_answer', 'followed_post_comment', 'new_follower', 'post_removed', 'table_request_approved', 'table_mod_invite',
];

const channel = (email, inApp) => ({ email, inApp });

export const DEFAULT_SETTINGS = {
  privacy: {
    profileVisibility: 'everyone', // 'everyone' | 'only_me'
    showRealName: true,
    showMajorYear: true,
    showResidence: false,
    showStats: true,
    showStudyStyle: true,
    showReviews: true,
    showSaved: false,
    anonymousReviews: false,
    showOnline: false,
    preciseLocation: false,
    sortByDistance: true,
    rememberMapPosition: true,
    replies: 'everyone', // 'everyone' | 'no_one'
    mentions: 'everyone',
    friendRequests: 'everyone', // 'everyone' | 'friends_of_friends' | 'no_one'
    searchable: 'everyone', // who can find me in search: 'everyone' | 'friends_of_friends' | 'no_one'
    showFriends: 'friends', // who sees my friends list on my profile: 'friends' | 'only_me'
    messages: 'friends', // who can start a direct message with me: 'friends' | 'everyone'
    mutedWords: [],
    analytics: true,
    whoCanFollow: 'everyone', // Discussion follows: 'everyone' | 'friends' | 'no_one'
    showTables: true, // the Tables tab on my profile (private Tables are never shown to non-members)
    showUpvoted: false, // the Upvoted tab on my profile
  },
  notifications: {
    types: {
      review_reply: channel(true, true),
      spot_reviewed: channel(true, true),
      review_helpful: channel(false, true),
      mentioned: channel(true, true),
      new_spots_near: channel(false, true),
      saved_spot_changed: channel(false, true),
      saved_spot_closed: channel(false, true),
      finals_reminders: channel(false, true),
      weekly_digest: channel(true, false),
      product_updates: channel(false, false),
      getting_started: channel(true, true),
      friend_request: channel(true, true),
      friend_accepted: channel(false, true),
      new_message: channel(false, true),
      group_session: channel(false, true),
      group_invite: channel(true, true),
      thread_comment: channel(false, true),
      comment_reply: channel(false, true),
      spot_comment: channel(false, true),
      spot_edit: channel(false, true),
      post_reply: channel(false, true),
      best_answer: channel(false, true),
      followed_post_comment: channel(false, true),
      new_follower: channel(false, true),
      post_removed: channel(true, true),
      table_request_approved: channel(false, true),
      table_mod_invite: channel(false, true),
    },
    pausedUntil: null, // ISO date string, 'forever' or null
    quietHours: { enabled: false, start: '22:00', end: '08:00' },
    timeZone: 'America/Los_Angeles', // set from the browser so quiet hours use local time
  },
  appearance: {
    theme: 'light', // 'light' | 'berkeley' (navy + gold). Old values: 'dark' reads as 'berkeley', 'system' as 'light'
    textSize: 'default', // 'small' | 'default' | 'large'
    compact: false,
    mapStyle: 'standard', // 'standard' | 'minimal' | 'dark'
    showPhotos: true,
    dateFormat: 'short', // 'short' (Dec 6, 2026) | 'numeric' (12/06/2026)
    timeFormat: '12h', // '12h' | '24h'
  },
  map: {
    center: 'campus', // 'campus' | 'location' | 'last'
    zoom: 17,
    units: 'mi', // 'mi' | 'km'
    defaultFilters: [], // features to turn on when the map opens
    hideClosed: false,
    sortBy: 'distance', // 'distance' | 'rating' | 'reviews' | 'newest'
    sources: 'all', // 'all' | 'official' | 'community' (old 'seed' / 'student' / 'both' read as the new values)
    minRating: 0,
  },
  discuss: {
    view: 'card', // feed layout: 'card' | 'compact'
  },
  accessibility: {
    reduceMotion: false,
    highContrast: false,
    underlineLinks: false,
    accessibleOnly: false,
    shortcuts: true,
  },
};

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 22:00');
const bool = z.boolean();
// Map filters a student can turn on by default: the shared features plus the computed Open now / Open late.
const MAP_FILTERS = [...FEATURE_KEYS, 'open_now', 'open_late'];
const mapFilters = z.preprocess((v) => (Array.isArray(v) ? [...new Set(v.map(migrateFilter))] : v), z.array(z.enum(MAP_FILTERS)).max(MAP_FILTERS.length));

const channelSchema = z.object({ email: bool, inApp: bool }).strict();

/** 'berkeley' replaced the old 'dark' theme. Older clients may still send 'dark'; store it as 'berkeley'. */
const legacyTheme = (t) => (t === 'dark' ? 'berkeley' : t === 'system' ? 'light' : t); // old names still accepted
const themeSchema = z.preprocess(legacyTheme, z.enum(['light', 'berkeley']));

/** Partial update schemas, one per section. Unknown keys are rejected so typos never get stored. */
export const SETTINGS_SCHEMAS = {
  privacy: z
    .object({
      profileVisibility: z.enum(['everyone', 'only_me']),
      showRealName: bool,
      showMajorYear: bool,
      showResidence: bool,
      showStats: bool,
      showStudyStyle: bool,
      showReviews: bool,
      showSaved: bool,
      anonymousReviews: bool,
      showOnline: bool,
      preciseLocation: bool,
      sortByDistance: bool,
      rememberMapPosition: bool,
      replies: z.enum(['everyone', 'no_one']),
      mentions: z.enum(['everyone', 'no_one']),
      friendRequests: z.enum(['everyone', 'friends_of_friends', 'no_one']),
      searchable: z.enum(['everyone', 'friends_of_friends', 'no_one']),
      showFriends: z.enum(['friends', 'only_me']),
      messages: z.enum(['friends', 'everyone']),
      mutedWords: z.array(z.string().trim().min(1).max(40)).max(50),
      analytics: bool,
      whoCanFollow: z.enum(['everyone', 'friends', 'no_one']),
      showTables: bool,
      showUpvoted: bool,
    })
    .partial()
    .strict(),
  notifications: z
    .object({
      types: z.partialRecord(z.enum(NOTIFICATION_TYPES), channelSchema.partial()),
      pausedUntil: z.union([z.null(), z.literal('forever'), z.iso.datetime()]),
      quietHours: z.object({ enabled: bool, start: time, end: time }).partial().strict(),
      timeZone: z.string().min(1).max(60).refine((tz) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } }, 'Unknown time zone'),
    })
    .partial()
    .strict(),
  appearance: z
    .object({
      theme: themeSchema,
      textSize: z.enum(['small', 'default', 'large']),
      compact: bool,
      mapStyle: z.enum(['standard', 'minimal', 'dark']),
      showPhotos: bool,
      dateFormat: z.enum(['short', 'numeric']),
      timeFormat: z.enum(['12h', '24h']),
    })
    .partial()
    .strict(),
  map: z
    .object({
      center: z.enum(['campus', 'location', 'last']),
      zoom: z.number().min(14).max(19),
      units: z.enum(['mi', 'km']),
      defaultFilters: mapFilters,
      hideClosed: bool,
      sortBy: z.enum(['distance', 'rating', 'reviews', 'newest']),
      sources: z.preprocess((v) => ({ seed: 'official', student: 'community', both: 'all' }[v] ?? v), z.enum(['all', 'official', 'community'])),
      minRating: z.number().min(0).max(4.5).multipleOf(0.5),
    })
    .partial()
    .strict(),
  discuss: z
    .object({
      view: z.enum(['card', 'compact']),
    })
    .partial()
    .strict(),
  accessibility: z
    .object({
      reduceMotion: bool,
      highContrast: bool,
      underlineLinks: bool,
      accessibleOnly: bool,
      shortcuts: bool,
    })
    .partial()
    .strict(),
};

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

/** Deep merge for plain objects; arrays and scalars from `patch` replace what's in `base`. */
export function deepMerge(base, patch) {
  if (!isObj(base) || !isObj(patch)) return patch === undefined ? base : patch;
  const out = { ...base };
  for (const [k, v] of Object.entries(patch)) out[k] = isObj(v) && isObj(base[k]) ? deepMerge(base[k], v) : v;
  return out;
}

/** A user's stored settings filled in with defaults for anything new or missing. A stored 'dark' theme reads back as 'berkeley'. */
export function resolveSettings(stored = {}) {
  const out = deepMerge(DEFAULT_SETTINGS, stored || {});
  // Settings for removed features (check-ins, crowd alerts) never come back, even before the migration cleans them.
  if (out.privacy && 'showCheckIns' in out.privacy) { out.privacy = { ...out.privacy }; delete out.privacy.showCheckIns; }
  if (out.notifications?.types && 'crowd_alerts' in out.notifications.types) { out.notifications = { ...out.notifications, types: { ...out.notifications.types } }; delete out.notifications.types.crowd_alerts; }
  if (out.map && ['seed', 'student', 'both'].includes(out.map.sources)) out.map = { ...out.map, sources: { seed: 'official', student: 'community', both: 'all' }[out.map.sources] };
  if (out.appearance?.theme === 'dark') out.appearance = { ...out.appearance, theme: 'berkeley' };
  if (out.appearance?.theme === 'system') out.appearance = { ...out.appearance, theme: 'light' };
  // Old map filter names (quiet, group, late) read as their new keys until the migration rewrites them.
  if (Array.isArray(out.map?.defaultFilters) && out.map.defaultFilters.some((f) => migrateFilter(f) !== f)) {
    out.map = { ...out.map, defaultFilters: [...new Set(out.map.defaultFilters.map(migrateFilter))] };
  }
  return out;
}
