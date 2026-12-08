import mongoose from 'mongoose';
import { isOfficialSource } from '../../../shared/spotSource.js';
import { User } from '../models/User.js';
import { Spot } from '../models/Spot.js';
import { Vote, LIMITS } from '../models/Post.js';
import { savedIdSet } from './saves.js';
import { blockedEitherWay, personCard, personCards, displayNameOf } from './friends.js';
import { resolveSettings } from './settings.js';
import { notify } from './notify.js';
import { HttpError } from './groups.js';
import { hotScore as contractHotScore } from '../discuss/contract.js';

/*
 * Shared helpers for threads and comments: cleaning text, the views sent to clients (ThreadView,
 * CommentView tree), mentions, notifications and the per-user daily caps.
 *
 * Anonymity rule: for anonymous content the author's id, username and name never appear in any view or
 * notification. The author is only ever compared on the server (isMine, isOP).
 */

const { ObjectId } = mongoose.Types;
export const idStr = (v) => String(v?._id ?? v);
export const isId = (v) => typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v);
export const isAdmin = (user) => user?.role === 'admin';

export const ANONYMOUS = Object.freeze({ anonymous: true, name: 'Anonymous student' });
const DELETED_USER = Object.freeze({ anonymous: false, deleted: true, name: 'Deleted user' });
export const PLACEHOLDERS = {
  deleted: 'Comment deleted',
  blocked: 'Comment from a blocked user',
  removed: 'Comment removed',
};

export const bad = (message, extra = {}) => new HttpError(400, message, extra);
export const notFound = (message) => new HttpError(404, message, { code: 'not_found' });
export const forbidden = (message) => new HttpError(403, message, { code: 'forbidden' });
export const unauthorized = () => new HttpError(401, 'Sign in to continue.');

// ------------------------------------------------------------------ cleaning text

// Control characters (keeping \n and \t), zero-width space, direction marks and bidi overrides, BOM.
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F​‎‏‪-‮⁦-⁩﻿]/g;
// Anything that looks like an HTML tag or comment. Plain "<" and ">" (a < b) stay.
const HTML_TAG = /<\/?[A-Za-z!][^<>]*>/g;
// [text](url), where the url may hold balanced parentheses: javascript:alert(1), wiki/Foo_(bar).
const MD_LINK = /\[([^\]\n]*)\]\(\s*((?:[^()\s]|\([^()\s]*\))*)\s*(?:"[^"\n]*")?\s*\)/g;

/** Markdown links keep only http(s) targets; any other scheme (javascript:, data:, relative) keeps just the text. */
function safeLinks(s) {
  return s.replace(MD_LINK, (all, text, url) => (/^https?:\/\/[^\s]+$/i.test(url) ? `[${text}](${url})` : text));
}

/**
 * Multi-line text (thread body, comments): strips control characters and HTML tags, keeps only http(s)
 * links, trims and folds 3+ blank lines into one. The limited Markdown (**bold**, *italic*, - bullets,
 * [text](https://…)) is stored as typed and rendered on the client by a whitelist renderer.
 */
export function cleanText(input) {
  if (typeof input !== 'string') return input;
  let s = input.replace(/\r\n?/g, '\n').normalize('NFC').replace(CONTROL, '');
  s = s.replace(HTML_TAG, '');
  s = safeLinks(s);
  s = s.split('\n').map((l) => l.replace(/[ \t]+$/, '')).join('\n');
  return s.replace(/\n{3,}/g, '\n\n').trim();
}

/** One-line text (titles, labels, class tags): cleanText plus line breaks and runs of spaces become one space. */
export function cleanLine(input) {
  if (typeof input !== 'string') return input;
  return cleanText(input.replace(/[\r\n\t]+/g, ' ')).replace(/\s+/g, ' ').trim();
}

/** "econ 101a" → { classTag: 'ECON 101A', classTagKey: 'econ101a' }; empty when there are no letters or digits. */
export function normalizeClassTag(input) {
  const tag = cleanLine(String(input || '')).toUpperCase();
  const key = tag.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  return key ? { classTag: tag, classTagKey: key } : { classTag: '', classTagKey: '' };
}
export const classTagKeyOf = (q) => String(q || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

// ------------------------------------------------------------------ ranking and paging

/**
 * Reddit-style hot rank: the log of the score plus time, so a new thread with a few votes beats an old one.
 * Same formula as Discussion's contract hotScore(up, down, createdAt) (only up − down matters). Stored as hotScore.
 */
export const hotScore = (score, createdAt) => contractHotScore(score, 0, createdAt);

export const SORTS = { hot: 'hotScore', new: 'createdAt', top: 'score' };

export function encodeCursor(doc, field) {
  const v = field === 'createdAt' ? new Date(doc.createdAt).getTime() : doc[field];
  return Buffer.from(JSON.stringify({ v, id: idStr(doc) })).toString('base64url');
}

/** Mongo filter for "after this cursor" with sort { field: -1, _id: -1 }. null when the cursor is invalid. */
export function cursorFilter(cursor, field) {
  try {
    const { v, id } = JSON.parse(Buffer.from(String(cursor), 'base64url').toString('utf8'));
    if (typeof v !== 'number' || !isId(id)) return null;
    const value = field === 'createdAt' ? new Date(v) : v;
    const oid = new ObjectId(id);
    return { $or: [{ [field]: { $lt: value } }, { [field]: value, _id: { $lt: oid } }] };
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ caps

/** Throws 429 when `filter` already matches `max` records created in the last `windowMs`. */
export async function assertUnderCap(Model, filter, max, windowMs, message, field = 'createdAt') {
  const since = new Date(Date.now() - windowMs);
  const n = await Model.countDocuments({ ...filter, [field]: { $gt: since } });
  if (n >= max) throw new HttpError(429, message, { code: 'rate_limited' });
}

// ------------------------------------------------------------------ people

const CARD_PROJECTION = { username: 1, firstName: 1, lastName: 1, displayName: 1, avatar: 1, major: 1, gradYear: 1, settings: 1, deactivatedAt: 1 };

/** Blocked either way, as a Set of id strings (empty for signed-out viewers). */
export const blockedSetFor = async (viewer) => (viewer?._id ? blockedEitherWay(viewer) : new Set());

/*
 * Blocks apply to NAMED content only. Anonymous posts and comments show to everyone, people blocked either way
 * included, everywhere (feeds, For You, search, Table pages, post pages, comment trees, notifications): hiding them
 * would tell the blocker who wrote them.
 */

/** Mongo filter part for lists of posts or comments: named content by someone blocked either way is left out. */
export const notBlockedFilter = (blocked) => (blocked?.size
  ? { $or: [{ isAnonymous: true }, { author: { $nin: [...blocked].map((id) => new ObjectId(id)) } }] }
  : {});

/** Is this post or comment named content by someone in `blocked` (and not the viewer's own)? */
export const namedByBlocked = (doc, blocked, viewerId = null) => !!doc && !doc.isAnonymous && !!doc.author
  && idStr(doc.author) !== (viewerId == null ? null : idStr(viewerId)) && blocked.has(idStr(doc.author));

/** PersonCards by user id for the given ids (deactivated or missing users are left out). */
async function cardsById(viewer, ids) {
  const uniq = [...new Set(ids.map(idStr))];
  if (!uniq.length) return new Map();
  const users = await User.find({ _id: { $in: uniq }, deactivatedAt: null }, CARD_PROJECTION).lean();
  const cards = viewer?._id ? await personCards(viewer._id, users) : users.map((u) => personCard(u));
  return new Map(cards.map((c) => [c.id, c]));
}

const spotCard = (s) => {
  if (!s || s.inactive) return null;
  const p = s.photos?.[0];
  return { id: idStr(s), name: s.name, category: s.category, isOfficial: isOfficialSource(s.source), photo: p ? { url: p.url, width: p.width, height: p.height } : null };
};

async function spotsById(ids) {
  const uniq = [...new Set(ids.filter(Boolean).map(idStr))];
  if (!uniq.length) return new Map();
  const spots = await Spot.find({ _id: { $in: uniq } }, { name: 1, category: 1, source: 1, inactive: 1, photos: { $slice: 1 } }).lean();
  return new Map(spots.map((s) => [idStr(s), spotCard(s)]));
}

async function myVotes(viewer, targetType, ids) {
  if (!viewer?._id || !ids.length) return new Map();
  const rows = await Vote.find({ user: viewer._id, targetType, targetId: { $in: ids } }, { targetId: 1, value: 1 }).lean();
  return new Map(rows.map((v) => [idStr(v.targetId), v.value]));
}

const photoView = (p) => (p ? { url: p.url, width: p.width ?? null, height: p.height ?? null } : null);

// ------------------------------------------------------------------ ThreadView

/**
 * ThreadView[] for a viewer (null for signed-out). Callers filter out what the viewer may not see first
 * (canSeeThread / the list query).
 */
export async function threadViews(viewer, threads) {
  if (!threads.length) return [];
  const vid = viewer?._id ? idStr(viewer) : null;
  const ids = threads.map((t) => t._id);
  const [cards, spots, votes, saved] = await Promise.all([
    cardsById(viewer, threads.filter((t) => !t.isAnonymous).map((t) => t.author)),
    spotsById(threads.flatMap((t) => t.spots || [])),
    myVotes(viewer, 'thread', ids),
    vid ? savedIdSet(vid, 'post', ids) : new Set(),
  ]);
  return threads.map((t) => ({
    id: idStr(t),
    title: t.title,
    body: t.body,
    topic: t.topic,
    classTag: t.classTag || '',
    spots: (t.spots || []).map((s) => spots.get(idStr(s))).filter(Boolean),
    photos: (t.photos || []).map(photoView),
    location: t.location?.lat != null ? { lat: t.location.lat, lng: t.location.lng, label: t.location.label || '' } : null,
    author: t.isAnonymous ? { ...ANONYMOUS } : cards.get(idStr(t.author)) || { ...DELETED_USER },
    isMine: !!vid && idStr(t.author) === vid,
    isAnonymous: !!t.isAnonymous,
    score: t.score || 0,
    myVote: votes.get(idStr(t)) || 0,
    commentCount: t.commentCount || 0,
    saved: saved.has(idStr(t)),
    edited: !!t.editedAt,
    status: t.status,
    createdAt: t.createdAt,
  }));
}

/** May this viewer open the thread? Hidden threads: only the author and admins. Removed: admins only. */
export function canSeeThread(viewer, thread, blocked) {
  if (!thread) return false;
  const mine = viewer?._id && idStr(thread.author) === idStr(viewer);
  if (!mine && !thread.isAnonymous && blocked.has(idStr(thread.author))) return false; // anonymous: shown to everyone
  if (thread.status === 'active') return true;
  if (isAdmin(viewer)) return true;
  return thread.status === 'hidden' && !!mine;
}

// ------------------------------------------------------------------ CommentView tree

const SORTERS = {
  top: (a, b) => (b.score || 0) - (a.score || 0) || new Date(a.createdAt) - new Date(b.createdAt),
  new: (a, b) => new Date(b.createdAt) - new Date(a.createdAt),
  old: (a, b) => new Date(a.createdAt) - new Date(b.createdAt),
};

/**
 * Builds the CommentView tree for one parent (a thread or a spot).
 * comments: every comment of the parent (lean). parent: { type, opId, anonymousThread }.
 * Shows 3 levels (0, 1, 2). Below level 2 the replies are counted in `moreReplies` and opened with
 * ?root=<commentId> ("Continue this thread"), which renders that comment as level 0.
 * Comments by people blocked either way vanish, or show as "Comment from a blocked user" when they have
 * visible replies; deleted comments with replies show as "Comment deleted"; hidden / removed ones as
 * "Comment removed" (the author still sees a hidden comment of their own, admins see everything).
 * Returns { comments, count } (count: visible comments in the whole parent, not just this page).
 */
export async function commentTree(viewer, comments, { parent, sort = 'top', rootId = null }) {
  const vid = viewer?._id ? idStr(viewer) : null;
  const admin = isAdmin(viewer);
  const blocked = await blockedSetFor(viewer);
  const byId = new Map(comments.map((c) => [idStr(c), c]));
  const kids = new Map();
  for (const c of comments) {
    const p = c.replyTo && byId.has(idStr(c.replyTo)) ? idStr(c.replyTo) : null;
    if (!kids.has(p)) kids.set(p, []);
    kids.get(p).push(c);
  }

  /** null when shown normally, else the placeholder key. */
  const placeholderOf = (c) => {
    const mine = vid && idStr(c.author) === vid;
    if (!mine && !c.isAnonymous && blocked.has(idStr(c.author))) return 'blocked'; // anonymous: never hint who wrote it
    if (c.status === 'deleted') return 'deleted';
    if (c.status === 'hidden' && !(mine || admin)) return 'removed';
    if (c.status === 'removed' && !admin) return 'removed';
    return null;
  };
  const real = (c) => placeholderOf(c) === null;
  const visibleBelow = new Map();
  const countBelow = (c) => {
    const key = idStr(c);
    if (visibleBelow.has(key)) return visibleBelow.get(key);
    const n = (kids.get(key) || []).reduce((sum, k) => sum + (real(k) ? 1 : 0) + countBelow(k), 0);
    visibleBelow.set(key, n);
    return n;
  };
  const count = comments.filter(real).length;

  // Look up only what will be shown.
  const shown = [];
  const replySort = sort === 'top' ? SORTERS.top : SORTERS.old;
  const build = (c, level) => {
    const ph = placeholderOf(c);
    const children = (kids.get(idStr(c)) || []).slice().sort(replySort);
    let replies = [];
    let moreReplies = 0;
    if (level < LIMITS.maxDepth) replies = children.map((k) => build(k, level + 1)).filter(Boolean);
    else moreReplies = countBelow(c);
    if (ph && !replies.length && !moreReplies) return null;
    const node = { c, ph, level, replies, moreReplies };
    shown.push(node);
    return node;
  };

  let roots;
  if (rootId) {
    const root = byId.get(idStr(rootId));
    roots = root ? [root] : [];
  } else {
    roots = (kids.get(null) || []).slice().sort(SORTERS[sort] || SORTERS.top);
  }
  const tree = roots.map((c) => build(c, 0)).filter(Boolean);

  const live = shown.filter((n) => !n.ph).map((n) => n.c);
  const [cards, spots, votes, mentioned] = await Promise.all([
    cardsById(viewer, live.filter((c) => !c.isAnonymous).map((c) => c.author)),
    spotsById(live.map((c) => c.spot)),
    myVotes(viewer, 'comment', live.map((c) => c._id)),
    User.find({ _id: { $in: [...new Set(live.flatMap((c) => (c.mentions || []).map(idStr)))] }, deactivatedAt: null }, { username: 1 }).lean(),
  ]);
  const usernames = new Map(mentioned.filter((u) => !blocked.has(idStr(u))).map((u) => [idStr(u), u.username]));

  const view = (n) => {
    const { c, ph } = n;
    const isOPAuthor = parent.type === 'thread' && idStr(c.author) === idStr(parent.opId);
    const base = {
      id: idStr(c),
      parentType: c.parentType,
      parentId: idStr(c.parentId),
      replyTo: c.replyTo ? idStr(c.replyTo) : null,
      depth: n.level,
      createdAt: c.createdAt,
      replies: n.replies.map(view),
      moreReplies: n.moreReplies,
    };
    if (ph) {
      return {
        ...base, author: null, isOP: false, isMine: false, text: '', photo: null, spot: null, mentions: [], score: 0, myVote: 0,
        edited: false, deleted: ph === 'deleted', status: ph === 'blocked' ? 'blocked' : c.status, placeholder: PLACEHOLDERS[ph],
      };
    }
    return {
      ...base,
      author: c.isAnonymous ? { ...ANONYMOUS } : cards.get(idStr(c.author)) || { ...DELETED_USER },
      // In an anonymous thread the OP label only goes on the OP's anonymous comments (a named comment would unmask them).
      isOP: isOPAuthor && (!parent.anonymousThread || !!c.isAnonymous),
      isMine: !!vid && idStr(c.author) === vid,
      isAnonymous: !!c.isAnonymous,
      text: c.text,
      photo: photoView(c.photo),
      spot: c.spot ? spots.get(idStr(c.spot)) || null : null,
      mentions: (c.mentions || []).map((m) => usernames.get(idStr(m))).filter(Boolean).map((username) => ({ username })),
      score: c.score || 0,
      myVote: votes.get(idStr(c)) || 0,
      edited: !!c.editedAt,
      deleted: false,
      status: c.status,
      placeholder: null,
    };
  };
  return { comments: tree.map(view), count };
}

// ------------------------------------------------------------------ mentions and notifications

const MENTION_RE = /(^|[^A-Za-z0-9_.@])@([A-Za-z0-9_.]{3,20})/g;
export const MAX_MENTIONS = 10;

/** Usernames (lowercase) written as @name in the text. */
export function mentionNames(text) {
  const out = new Set();
  for (const m of String(text || '').matchAll(MENTION_RE)) {
    const name = m[2].replace(/\.+$/, '').toLowerCase();
    if (name.length >= 3) out.add(name);
    if (out.size >= MAX_MENTIONS) break;
  }
  return [...out];
}

/**
 * The people a text mentions who may be notified: real, active accounts, not the author, not blocked either
 * way (named text only: `anonymous` text skips the block check), and not someone who turned mentions off
 * (Settings › Privacy). Returns full User docs.
 */
export async function resolveMentions(author, text, { anonymous = false } = {}) {
  const names = mentionNames(text);
  if (!names.length) return [];
  const users = await User.find({ usernameLower: { $in: names }, deactivatedAt: null });
  const blocked = anonymous ? new Set() : await blockedSetFor(author); // anonymous text: blocks don't apply
  return users.filter((u) => !u._id.equals(author._id) && !blocked.has(idStr(u)) && resolveSettings(u.settings).privacy.mentions !== 'no_one');
}

/** The name a notification uses for the person who acted. */
export const actorName = (actor, anonymous) => (anonymous ? 'Anonymous student' : displayNameOf(actor));

export const snippet = (s, n = 140) => {
  const one = String(s || '').replace(/\s+/g, ' ').trim();
  return one.length > n ? `${one.slice(0, n - 1).trimEnd()}…` : one;
};

/**
 * Notifies `recipient` (id or doc) unless it's the actor or they're blocked either way. Never throws.
 * `anonymous`: the actor acted anonymously, so blocks don't apply (a missing notification would hint who it was).
 */
export async function notifyPerson(recipient, actor, type, payload, { anonymous = false } = {}) {
  try {
    if (!recipient || idStr(recipient) === idStr(actor)) return;
    const user = recipient instanceof User ? recipient : await User.findById(idStr(recipient));
    if (!user || user.deactivatedAt) return;
    const blocks = (a, b) => (a.blocked || []).some((x) => idStr(x) === idStr(b));
    if (!anonymous && (blocks(user, actor) || blocks(actor, user))) return;
    await notify(user, type, payload);
  } catch (err) {
    console.error('[posts] notification failed:', err.message);
  }
}
