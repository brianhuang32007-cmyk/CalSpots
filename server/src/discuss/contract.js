/*
 * Discussion: the locked API shapes (JSDoc typedefs) and small pure helpers every Discussion module shares.
 * docs/discussion-plan.md sections 1–3 are the source; this file is the code form of them. No database access here.
 *
 * Naming follows the posting feature's ThreadView / comment tree (lib/posts.js) so the client pieces keep working:
 * isMine, isAnonymous, isOP, myVote, edited, placeholder.
 */

// ------------------------------------------------------------------ shared refs

/**
 * PersonCard = the return value of personCard() in lib/friends.js (the one serializer for people in lists):
 * @typedef {Object} PersonCard
 * @property {string} id
 * @property {string} username
 * @property {string} name                 display name, or username when the real name is hidden
 * @property {{url: string|null, color: string, initials: string}} avatar
 * @property {string|null} major
 * @property {number|null} gradYear
 * @property {number} mutualCount
 * @property {{status: 'self'|'none'|'friends'|'request_sent'|'request_received'|'blocked', requestId: string|null}} relationship
 */

/**
 * Who wrote a post or comment, as served. Never contains the real author for anonymous content unless the
 * viewer is the author (then it is still the anonymous form; `isMine` tells them it's theirs).
 * system: new_spot posts of seed spots have no poster (stored author null) and show as CalSpots.
 * @typedef {PersonCard | {anonymous: true, name: 'Anonymous student'} | {anonymous: false, deleted: true, name: 'Deleted user'}
 *   | {anonymous: false, system: true, name: 'CalSpots'}} AuthorView
 */
export const SYSTEM_AUTHOR = Object.freeze({ anonymous: false, system: true, name: 'CalSpots' });

/**
 * @typedef {Object} TableRef  small Table chip (post cards, search suggestions, profile lists)
 * @property {string} id
 * @property {string} handle               as typed at creation ("Econ101A"); URLs use it case-insensitively
 * @property {string} displayName
 * @property {{url: string|null, color: string, initials: string}} icon
 * @property {'public'|'restricted'|'private'} type
 */

/**
 * @typedef {Object} SpotRef  a linked spot (same shape as the posting feature's spot card)
 * @property {string} id
 * @property {string} name
 * @property {string} category
 * @property {{url: string, width: number|null, height: number|null}|null} photo
 */

/**
 * @typedef {SpotRef & {
 *   features: string[], lat: number, lng: number, address: string, hours: string,
 *   available: boolean
 * }} SpotCardRef  the live spot on a new_spot post. available=false: "This spot is no longer available".
 */

/** @typedef {{url: string, width: number|null, height: number|null}} PhotoView */

// ------------------------------------------------------------------ Tables

/**
 * @typedef {Object} Membership  the viewer's row in a Table (null when none)
 * @property {'owner'|'moderator'|'member'} role
 * @property {'active'|'pending'|'invited'|'banned'} status
 * @property {'all'|'popular'|'none'} notifyLevel
 * @property {boolean} canPost             restricted Tables: approved poster (owner/mods: always true)
 * @property {string|null} banUntil        ISO date; null with status banned = permanent
 * @property {string|null} inviteId        status invited: the TableMember id to accept/decline
 */

/**
 * @typedef {TableRef & {
 *   description: string,
 *   category: 'class'|'study_spot'|'major'|'housing'|'club'|'hobby'|'campus_life'|'other',
 *   memberCount: number,
 *   onlineCount: number,
 *   membership: Membership|null,
 *   reason?: string
 * }} TableCard  lists, Browse, suggestions ("reason": why it was suggested, e.g. "3 friends are members")
 */

/**
 * @typedef {TableCard & {
 *   about: string,                                    safe Markdown
 *   banner: {url: string|null, color: string},
 *   rules: {title: string, description: string}[],
 *   labels: {key: string, name: string}[],
 *   homeSpot: SpotRef|null,
 *   homeBuilding: string,
 *   owner: PersonCard|null,                           null for t/general (system)
 *   moderators: PersonCard[],                         owner first
 *   postCount: number,
 *   weeklyGrowth: number,
 *   isSystem: boolean,
 *   createdAt: string,
 *   permissions: {canPost: boolean, canComment: boolean, canModerate: boolean, canEdit: boolean, isOwner: boolean}
 * }} TableDetail  GET /api/tables/:handle
 */

// ------------------------------------------------------------------ posts

/**
 * @typedef {Object} PostCard  one item in a feed (kind 'post'), a Table page, search results, profile lists
 * @property {'post'} kind
 * @property {string} id
 * @property {'thread'|'new_spot'|'crosspost'} type
 * @property {string} url                  "/t/<home handle>/posts/<id>"
 * @property {TableRef} table              the home Table (tables[0], or the Table being viewed when it is one of them)
 * @property {TableRef[]} tables           every Table the post is in that the viewer may see
 * @property {{key: string, name: string}|null} label
 * @property {string} topic                legacy mirror of label for old clients ('general' when the label isn't a topic)
 * @property {string} title
 * @property {string} bodyPreview          plain text, ≤ 300 characters
 * @property {boolean} hasMoreBody
 * @property {string} classTag
 * @property {PhotoView[]} photos
 * @property {SpotRef[]} spots             spots linked in the post
 * @property {SpotCardRef|null} spot       new_spot posts: the spot, hydrated live
 * @property {{lat: number, lng: number, label: string}|null} location
 * @property {CrosspostRef|null} crosspostOf
 * @property {AuthorView} author
 * @property {boolean} isAnonymous
 * @property {boolean} isMine
 * @property {number} score
 * @property {number} commentCount
 * @property {number} shareCount
 * @property {number} crosspostCount
 * @property {1|-1|0} myVote
 * @property {boolean} saved
 * @property {boolean} hidden
 * @property {boolean} following           follows the post (comment notifications)
 * @property {boolean} pinned              pinned in the Table being viewed (feeds: false)
 * @property {boolean} locked
 * @property {boolean} answered            has a best answer
 * @property {string|null} bestAnswerId
 * @property {'active'|'hidden'|'removed'|'deleted'} status   removed/hidden only ever reach the author and moderators
 * @property {boolean} edited
 * @property {string} createdAt
 * @property {string} lastActivityAt
 * @property {string} [reason]             For You: why it's shown ("Popular in t/econ101a", "Alex commented")
 */

/**
 * @typedef {Object} CrosspostRef  the original of a crosspost
 * @property {string} id
 * @property {string} url
 * @property {string} title
 * @property {TableRef} table
 * @property {AuthorView} author
 * @property {number} score
 * @property {number} commentCount
 * @property {string} createdAt
 * @property {boolean} available           false when the original was deleted/removed or is in a Table the viewer can't see
 */

/**
 * @typedef {PostCard & {
 *   body: string,                         full Markdown body
 *   upvoteRatio: number,                  0..1, (up / (up + down)), 1 when no votes
 *   lockedAt: string|null,
 *   removed: {reason: string, at: string}|null,   only for the author and moderators
 *   permissions: {canEdit: boolean, canDelete: boolean, canComment: boolean, canModerate: boolean, canPickBestAnswer: boolean},
 *   linkedDiscussions?: PostCard[]        new_spot posts: threads that link this spot (Spot details "Discussions")
 * }} PostDetail  GET /api/posts/:id
 */

// ------------------------------------------------------------------ comments

/**
 * @typedef {Object} CommentNode  GET /api/posts/:id/comments → { comments: CommentNode[], nextCursor, count }
 * @property {string} id
 * @property {string} postId
 * @property {string|null} parentId
 * @property {string} path                 "a1.b7.c3" (see pathSegment)
 * @property {number} depth                stored depth (0 = top level); the UI shows 8 levels
 * @property {AuthorView|null} author      null for placeholders
 * @property {boolean} isAnonymous
 * @property {boolean} isOP
 * @property {boolean} isMine
 * @property {boolean} isModerator         written by a moderator of the post's home Table, shown as "Mod"
 * @property {string} text                 '' for placeholders
 * @property {PhotoView|null} photo
 * @property {SpotRef|null} spot
 * @property {{username: string}[]} mentions
 * @property {number} score
 * @property {1|-1|0} myVote
 * @property {boolean} isBestAnswer
 * @property {boolean} edited
 * @property {'active'|'deleted'|'removed'|'hidden'|'blocked'} status
 * @property {string|null} placeholder     "[deleted]" | "[removed by moderator]" | "Comment from a blocked user" | null
 * @property {string} createdAt
 * @property {CommentNode[]} replies       best replies first (or the requested sort), down to MAX_VISIBLE_DEPTH
 * @property {number} moreReplies          direct children not included in `replies` ("3 more replies")
 * @property {string|null} continueAt      set at the depth limit when the node has children: open
 *                                         /t/:handle/posts/:postId/comment/:continueAt ("Continue this thread")
 */

// ------------------------------------------------------------------ feeds, blends, activity

/**
 * @typedef {{kind: 'tables_suggestion', id: string, title: string, tables: TableCard[]}
 *   | {kind: 'trending_post', id: string, title: string, post: PostCard}} BlendCard
 * Inserted by the For You blender at intervals. id is stable per feed page so React keys don't jump.
 */
/** @typedef {PostCard | BlendCard} FeedItem   GET /api/discuss/feed → { items: FeedItem[], nextCursor, newSince } */

/**
 * @typedef {Object} ActivityItem  GET /api/users/:username/activity → { items: ActivityItem[], nextCursor }
 * @property {'post'|'comment'|'spot'|'review'} kind
 * @property {string} id                   the item's own id
 * @property {string} at                   ISO date used for ordering
 * @property {PostCard} [post]             kind post (and kind spot: its new_spot post)
 * @property {CommentNode & {post: {id: string, url: string, title: string, table: TableRef}}} [comment]  replies: []
 * @property {SpotRef} [spot]              kind spot
 * @property {{rating: number, text: string, spot: SpotRef}} [review]
 */

// ------------------------------------------------------------------ constants

export const FEEDS = ['home', 'popular', 'all'];
export const FEED_SORTS = ['for_you', 'hot', 'new', 'top', 'rising'];
export const TABLE_POST_SORTS = ['hot', 'new', 'top', 'rising'];
export const TIME_WINDOWS = ['day', 'week', 'month', 'year', 'all'];
export const COMMENT_SORTS = ['best', 'top', 'new', 'old', 'controversial'];
export const POST_TYPES = ['thread', 'new_spot', 'crosspost'];
export const POST_STATUSES = ['active', 'hidden', 'removed', 'deleted'];
export const COMMENT_STATUSES = ['active', 'deleted', 'hidden', 'removed'];
export const SHARE_CHANNELS = ['chat', 'link', 'native'];

export const FEED_PAGE_SIZE = 25;
export const COMMENT_PAGE_SIZE = 50; // top-level comments per page
export const MAX_VISIBLE_DEPTH = 8; // levels shown before "Continue this thread"
export const REPLIES_PER_NODE = 5; // replies shown under a node before "N more replies"
export const BODY_PREVIEW_CHARS = 300;
export const RISING_MAX_AGE_HOURS = 24;
export const RISING_WINDOW_HOURS = 3;
export const PLACEHOLDER_TEXT = { deleted: '[deleted]', removed: '[removed by moderator]', blocked: 'Comment from a blocked user' };

/** Hot score epoch: 2026-01-01T00:00:00Z (plan 3). */
export const HOT_EPOCH_MS = Date.UTC(2026, 0, 1);
const DAY_MS = 24 * 60 * 60 * 1000;

// ------------------------------------------------------------------ ranking

const t = (d) => (d instanceof Date ? d.getTime() : new Date(d).getTime());

/**
 * Reddit hot: sign(s)·log10(max(|s|, 1)) + (createdAt − 2026-01-01) / 45000 s, with s = up − down.
 * 45000 s = 12.5 h: a post needs 10× the score to rank level with one 12.5 hours newer. Stored as Post.hotScore.
 */
export function hotScore(up, down, createdAt) {
  const s = (up || 0) - (down || 0);
  const order = Math.log10(Math.max(Math.abs(s), 1));
  const sign = s > 0 ? 1 : s < 0 ? -1 : 0;
  const seconds = (t(createdAt) - HOT_EPOCH_MS) / 1000;
  return Math.round((sign * order + seconds / 45000) * 1e7) / 1e7;
}

/**
 * Lower bound of the 95% Wilson score interval for the share of upvotes: the "best" comment sort.
 * 10↑ 0↓ (0.722) beats 12↑ 8↓ (0.387). No votes → 0. Stored as Comment.bestScore.
 */
export function wilsonLowerBound(up, down, z = 1.959964) {
  const u = Math.max(0, up || 0);
  const n = u + Math.max(0, down || 0);
  if (n === 0) return 0;
  const p = u / n;
  const z2 = z * z;
  const value = (p + z2 / (2 * n) - z * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n)) / (1 + z2 / n);
  return Math.round(Math.max(0, value) * 1e9) / 1e9;
}

/** Controversial: (up + down)^(min / max). Many votes, evenly split, ranks highest; one-sided voting (or none) → 0. */
export function controversy(up, down) {
  const u = Math.max(0, up || 0);
  const d = Math.max(0, down || 0);
  if (u <= 0 || d <= 0) return 0;
  return Math.round((u + d) ** (Math.min(u, d) / Math.max(u, d)) * 1e6) / 1e6;
}

/**
 * Rising, for posts under 24 h old: (votes + 2·comments in the last 3 h) / (age_h + 2)^1.2. Older posts → 0.
 * recentVotes / recentComments come from the Event log (post_vote with value ≠ 0, post_comment).
 */
export function risingScore({ recentVotes = 0, recentComments = 0, createdAt, now = new Date() }) {
  const ageH = (t(now) - t(createdAt)) / 3600000;
  if (!(ageH >= 0) || ageH >= RISING_MAX_AGE_HOURS) return 0;
  const activity = Math.max(0, recentVotes) + 2 * Math.max(0, recentComments);
  return Math.round((activity / (ageH + 2) ** 1.2) * 1e6) / 1e6;
}

/** upvotes / (up + down), 1 with no votes. */
export const upvoteRatio = (up, down) => {
  const n = (up || 0) + (down || 0);
  return n ? Math.round(((up || 0) / n) * 100) / 100 : 1;
};

/** Start of a Top time window, or null for 'all' (and unknown values). */
export function timeWindowStart(time, now = new Date()) {
  const days = { day: 1, week: 7, month: 30, year: 365 }[time];
  return days ? new Date(t(now) - days * DAY_MS) : null;
}

// ------------------------------------------------------------------ comment paths

/** ObjectIds are 96-bit; in base36 that is at most 19 characters. Padding keeps lexical order = id (time) order. */
export const PATH_SEGMENT_LENGTH = 19;

/** One path segment for a comment id: base36 of the ObjectId, zero-padded to 19 characters. */
export function pathSegment(id) {
  const hex = String(id?._id ?? id);
  if (!/^[a-f0-9]{24}$/i.test(hex)) throw new Error(`Not an ObjectId: ${hex}`);
  return BigInt(`0x${hex}`).toString(36).padStart(PATH_SEGMENT_LENGTH, '0');
}
/** The ObjectId hex string a path segment came from. */
export const idFromSegment = (seg) => {
  let n = 0n;
  for (const ch of seg) n = n * 36n + BigInt(parseInt(ch, 36));
  return n.toString(16).padStart(24, '0');
};
/** Path of a new comment under `parentPath` ('' or null for a top-level comment). */
export const childPath = (parentPath, id) => (parentPath ? `${parentPath}.${pathSegment(id)}` : pathSegment(id));
/** 0 for a top-level comment. */
export const depthOfPath = (path) => String(path).split('.').length - 1;
/** Path of the parent, or null at the top level. */
export const parentPathOf = (path) => {
  const i = String(path).lastIndexOf('.');
  return i < 0 ? null : path.slice(0, i);
};
/** Id strings of the ancestors, root first (not including the comment itself). */
export const ancestorIdsOf = (path) => String(path).split('.').slice(0, -1).map(idFromSegment);
/** Matches every descendant of `path` (not the comment itself). Paths only contain [0-9a-z.], so no escaping is needed. */
export const descendantsRegex = (path) => new RegExp(`^${path}\\.`);

// ------------------------------------------------------------------ cursors

/** Opaque cursor: base64url JSON. */
export const encodeCursor = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
/** The object, or null for a missing / malformed cursor. */
export function decodeCursor(cursor) {
  if (!cursor || typeof cursor !== 'string') return null;
  try {
    const v = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ small serializers

const idStr = (v) => (v == null ? null : String(v._id ?? v));

/** URL of a post: "/t/<handle>/posts/<id>". */
export const postUrl = (handle, postId) => `/t/${handle}/posts/${idStr(postId)}`;

/** TableRef from a (lean) Table. */
export function tableRef(table) {
  if (!table) return null;
  return {
    id: idStr(table),
    handle: table.handle,
    displayName: table.displayName,
    icon: {
      url: table.icon?.url || (table.icon?.imageId ? `/api/media/${table.icon.imageId}` : null),
      color: table.icon?.color || 'blue',
      initials: table.icon?.initials || '',
    },
    type: table.type || 'public',
  };
}

/** Markdown → plain preview text (links keep their label, images and code fences dropped). */
export function bodyPreview(body, max = BODY_PREVIEW_CHARS) {
  const plain = String(body || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_~`>#]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length <= max) return { text: plain, more: false };
  return { text: `${plain.slice(0, max - 1).trimEnd()}…`, more: true };
}

// ------------------------------------------------------------------ anonymity and private fields (plan 1.3)

/**
 * The one gate every post serializer runs a stored post through before building a PostCard / PostDetail.
 * Pure: give it a lean post (author may be an id or a populated user), the viewer (user doc or null) and
 * ctx = { isAdminApi?: boolean, moderatorOf?: Set<string> (Table ids the viewer moderates) }.
 *
 * It must:
 *   1. never return `editHistory`, `reportCount`, `isDemo` or `__v` (edit history is never served publicly; the
 *      admin API reads it from the database directly).
 *   2. anonymous posts: drop `author` (set to null) unless the viewer is the author (isMine) or ctx.isAdminApi.
 *      The caller then shows ANONYMOUS ({ anonymous: true, name: 'Anonymous student' }). isMine is computed
 *      here, from the stored author, so no caller compares authors itself.
 *   3. `removed` ({ by, reason, at }): only the author and moderators of one of the post's Tables (or the admin
 *      API) see it; `removed.by` only moderators/admin. Others get removed: null (and the caller 404s the post).
 *   4. status 'deleted': title '[deleted]', body '', photos [], author null for everyone but admin; comments stay.
 * Returns { post, isMine, canSeeAuthor, isModerator } where post is a shallow copy safe to serialize.
 *
 * Agent 3 (posts) builds PostCard/PostDetail on top of this; Agent 5 (profiles) uses it for activity lists
 * (the Anonymous tab is owner-only and still goes through here).
 */
export function postView(post, viewer, ctx = {}) {
  const vid = viewer?._id ? idStr(viewer) : null;
  const authorId = idStr(post.author);
  const isMine = !!vid && authorId === vid;
  const tables = (post.tables || []).map(idStr);
  const isModerator = !!ctx.isAdminApi || (!!ctx.moderatorOf && tables.some((id) => ctx.moderatorOf.has(id)));
  const canSeeAuthor = !post.isAnonymous || isMine || !!ctx.isAdminApi;
  const {
    editHistory, reportCount, isDemo, __v, ...rest // eslint-disable-line no-unused-vars
  } = post;
  const out = { ...rest };
  if (!canSeeAuthor) out.author = null;
  if (post.removed) {
    if (isModerator) out.removed = { ...post.removed };
    else if (isMine) out.removed = { reason: post.removed.reason || '', at: post.removed.at || null };
    else out.removed = null;
  }
  if (post.status === 'deleted' && !ctx.isAdminApi) {
    Object.assign(out, { title: PLACEHOLDER_TEXT.deleted, body: '', photos: [], author: null });
  }
  return { post: out, isMine, canSeeAuthor: canSeeAuthor && !(post.status === 'deleted' && !ctx.isAdminApi), isModerator };
}

/**
 * Same rules for a comment, plus placeholders: deleted → "[deleted]" (text and author hidden, kept only when it has
 * replies; the caller drops childless deleted comments), removed → "[removed by moderator]" (the author still sees
 * their text marked removed; moderators see the text). Returns { comment, isMine, placeholder }.
 */
export function commentView(comment, viewer, ctx = {}) {
  const vid = viewer?._id ? idStr(viewer) : null;
  const isMine = !!vid && idStr(comment.author) === vid;
  const isModerator = !!ctx.isAdminApi || !!ctx.isModerator;
  const {
    editHistory, reportCount, isDemo, __v, ...rest // eslint-disable-line no-unused-vars
  } = comment;
  const out = { ...rest };
  if (comment.isAnonymous && !isMine && !ctx.isAdminApi) out.author = null;
  let placeholder = null;
  if (comment.status === 'deleted') placeholder = PLACEHOLDER_TEXT.deleted;
  else if (comment.status === 'removed' && !isMine && !isModerator) placeholder = PLACEHOLDER_TEXT.removed;
  if (placeholder) Object.assign(out, { text: '', photo: null, spot: null, mentions: [], author: null });
  if (comment.removed && !isModerator) out.removed = isMine ? { reason: comment.removed.reason || '', at: comment.removed.at || null } : null;
  return { comment: out, isMine, placeholder };
}
