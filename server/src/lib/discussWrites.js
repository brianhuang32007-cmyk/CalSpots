import mongoose from 'mongoose';
import { Thread, Comment, Vote, SavedThread, Report, PostMedia, LIMITS } from '../models/Post.js';
import { Table, ANSWERABLE_LABELS } from '../models/Table.js';
import { PostHide, PostFollow, PostView } from '../models/Social.js';
import { Spot } from '../models/Spot.js';
import { hotScore, depthOfPath } from '../discuss/contract.js';
import { ensureGeneralTable } from './migrations.js';
import { tableByHandle, membershipsOf, canView, canPost, isSiteAdmin, notFoundTable } from './tables.js';
import {
  bad, forbidden, normalizeClassTag, assertUnderCap, resolveMentions, actorName, snippet, notifyPerson, isId,
} from './posts.js';
import {
  idStr, accessContext, assertCanWrite, userCanSeePost, logPostEvent, commentUrl, postNotFound, commentNotFound,
  visibleTablesOf, canSeePost, visibleToEveryone,
} from './discussPosts.js';
import { HttpError } from './groups.js';
import { postUrl } from '../discuss/contract.js';

/*
 * Discussion writes shared by /api/posts and the posting feature's aliases (/api/threads, /api/comments):
 * creating, editing and deleting posts and comments, crossposts, and the counters and notifications that go
 * with them. Routes validate the request body; these functions check permissions and do the work.
 */

const { ObjectId } = mongoose.Types;
const oid = (v) => (v instanceof ObjectId ? v : new ObjectId(idStr(v)));
const DAY = 24 * 60 * 60 * 1000;

export const CAPS = { postsPerDay: 20, commentsPerDay: 100 };
export const MAX_TABLES_PER_POST = 3;

const mediaIdFromUrl = (url) => {
  const m = /^\/api\/media\/([a-f0-9]{24})$/i.exec(String(url || ''));
  return m ? m[1] : null;
};

// ------------------------------------------------------------------ inputs

/** Spot ids → ObjectIds of spots that exist; 400 when any is unknown. */
export async function checkSpots(ids = [], field = 'spotIds') {
  const uniq = [...new Set(ids.map((s) => String(s).toLowerCase()))];
  if (!uniq.length) return [];
  const found = await Spot.find({ _id: { $in: uniq } }, { _id: 1 }).lean();
  if (found.length !== uniq.length) throw bad('One of those spots couldn’t be found. Pick it again.', { fields: { [field]: 'One of those spots couldn’t be found' } });
  return uniq.map((id) => found.find((s) => idStr(s) === id)._id);
}

/** Uploaded photos → [{ url, width, height }]; each must be the poster's own upload of `kind`. `keep`: photos already on the post. */
export async function checkPhotos(refs = [], owner, { keep = [], kind = 'thread' } = {}) {
  const keepByUrl = new Map(keep.map((p) => [p.url, p]));
  const out = [];
  for (const ref of refs) {
    const url = typeof ref === 'string' ? ref : ref.url || (ref.id ? `/api/media/${ref.id}` : '');
    if (keepByUrl.has(url)) { out.push(keepByUrl.get(url)); continue; }
    const id = mediaIdFromUrl(url) || (typeof ref === 'object' && isId(ref.id) ? ref.id : null);
    const media = id ? await PostMedia.findOne({ _id: id, owner: owner._id, kind }, { width: 1, height: 1 }).lean() : null;
    if (!media) throw bad('One of those photos couldn’t be found. Add it again.', { fields: { photos: 'One of those photos couldn’t be found' } });
    out.push({ url: `/api/media/${idStr(media)}`, width: media.width, height: media.height });
  }
  return out;
}

/** One comment photo (null clears). */
export async function checkCommentPhoto(ref, owner) {
  if (ref == null) return null;
  const url = typeof ref === 'string' ? ref : ref.url || (ref.id ? `/api/media/${ref.id}` : '');
  const id = mediaIdFromUrl(url);
  const media = id ? await PostMedia.findOne({ _id: id, owner: owner._id, kind: 'comment' }, { width: 1, height: 1 }).lean() : null;
  if (!media) throw bad('That photo couldn’t be found. Add it again.', { fields: { photo: 'That photo couldn’t be found' } });
  return { url: `/api/media/${idStr(media)}`, width: media.width, height: media.height };
}

export async function checkCommentSpot(spotId) {
  if (!spotId) return null;
  const spot = await Spot.findById(spotId, { _id: 1 }).lean();
  if (!spot) throw bad('That spot couldn’t be found. Pick it again.', { fields: { spot: 'That spot couldn’t be found' } });
  return spot._id;
}

/**
 * The Tables a post goes to, from ids or handles ("econ101a", "t/econ101a"). None → t/general. Each must be one
 * the user can view (else the Table 404) and post in (else 403: banned / approved posters only). A private Table
 * can't be combined with other Tables (its posts never show outside it). Returns lean Tables, home first.
 */
export async function resolvePostTables(user, refs = []) {
  const list = [...new Set((refs || []).map((r) => String(r).trim()).filter(Boolean))];
  if (list.length > MAX_TABLES_PER_POST) throw bad(`Post to up to ${MAX_TABLES_PER_POST} Tables.`, { fields: { tables: `Up to ${MAX_TABLES_PER_POST} Tables` } });
  let tables;
  if (!list.length) tables = [(await ensureGeneralTable()).toObject()];
  else {
    tables = [];
    for (const ref of list) {
      const t = isId(ref) ? await Table.findById(ref).lean() : await tableByHandle(ref);
      if (!t) throw notFoundTable();
      if (!tables.some((x) => idStr(x) === idStr(t))) tables.push(t);
    }
  }
  const members = await membershipsOf(user._id, tables.map((t) => t._id));
  for (const t of tables) {
    const m = members.get(idStr(t)) || null;
    if (!canView(t, user, m)) throw notFoundTable();
    if (!canPost(t, user, m)) {
      if (m?.status === 'banned') throw new HttpError(403, `You’re banned from t/${t.handle}, so you can’t post there.`, { code: 'banned' });
      if (t.status !== 'active') throw new HttpError(403, `t/${t.handle} isn’t taking new posts right now.`, { code: 'forbidden' });
      throw new HttpError(403, `Only approved members can post in t/${t.handle}.`, { code: 'forbidden' });
    }
  }
  if (tables.length > 1 && tables.some((t) => t.type === 'private')) {
    throw bad('A post in a private Table can’t go to other Tables too.', { fields: { tables: 'Private Tables can’t be combined' } });
  }
  return tables;
}

/** A label key of the home Table (label, else the legacy topic, else general / the Table's first label). */
export function resolveLabel(home, label, topic) {
  const keys = (home.labels || []).map((l) => l.key);
  const wanted = label || topic;
  if (wanted) {
    if (!keys.length || keys.includes(wanted)) return wanted;
    throw bad(`Pick one of t/${home.handle}’s labels.`, { fields: { label: 'Pick a label from the list' } });
  }
  return keys.includes('general') || !keys.length ? 'general' : keys[0];
}

// ------------------------------------------------------------------ counters

async function bumpTables(tableIds, by, at = new Date()) {
  if (!tableIds?.length) return;
  const update = by > 0 ? { $inc: { postCount: by }, $set: { lastPostAt: at } } : { $inc: { postCount: by } };
  await Table.updateMany({ _id: { $in: tableIds.map(oid) }, ...(by < 0 ? { postCount: { $gt: 0 } } : {}) }, update);
}

/** commentCount (active comments) and lastActivityAt of a post. */
export async function recountComments(postId, { touch = false } = {}) {
  const n = await Comment.countDocuments({ post: oid(postId), status: 'active' });
  await Thread.updateOne({ _id: oid(postId) }, { $set: { commentCount: n, ...(touch ? { lastActivityAt: new Date() } : {}) } });
  return n;
}

// ------------------------------------------------------------------ posts

async function notifyPostMentions(post, author, users) {
  const handle = (await Table.findById(post.tables?.[0], { handle: 1 }).lean())?.handle || 'general';
  const who = actorName(author, post.isAnonymous);
  const open = users.length ? await visibleToEveryone(post) : true;
  for (const u of users) {
    if (!open && !(await userCanSeePost(u, post))) continue; // never tell anyone about a post they can't open (private Tables)
    await notifyPerson(u, author, 'mentioned', { title: `${who} mentioned you in a post`, body: `“${snippet(post.title, 80)}”`, link: postUrl(handle, post._id) }, { anonymous: !!post.isAnonymous });
  }
}

/**
 * Creates a thread post. d: { tables (ids/handles), label, topic, title, body, classTag, spotIds, photos, location,
 * anonymous } (validated and cleaned by the route). Checks Tables, label, spots, photos and the daily cap; bumps
 * the Tables' post counts; the author follows their own post; notifies @mentions. Returns the lean post.
 */
export async function createPost(user, d) {
  const tables = await resolvePostTables(user, d.tables);
  const label = resolveLabel(tables[0], d.label, d.topic);
  await assertUnderCap(Thread, { author: user._id }, CAPS.postsPerDay, DAY, 'You’ve posted a lot today. Try again tomorrow.');
  const [spots, photos] = await Promise.all([checkSpots(d.spotIds || []), checkPhotos(d.photos || [], user)]);
  const now = new Date();
  const post = await Thread.create({
    type: 'thread',
    title: d.title,
    body: d.body || '',
    tables: tables.map((t) => t._id),
    label,
    ...normalizeClassTag(d.classTag || ''),
    spots,
    photos,
    location: d.location || null,
    author: user._id,
    isAnonymous: !!d.anonymous,
    hotScore: hotScore(0, 0, now),
    createdAt: now,
    lastActivityAt: now,
  });
  await Promise.all([
    bumpTables(post.tables, 1, now),
    PostFollow.updateOne({ user: user._id, post: post._id }, { $setOnInsert: { user: user._id, post: post._id } }, { upsert: true }),
  ]);
  const lean = post.toObject();
  await notifyPostMentions(lean, user, await resolveMentions(user, `${d.title}\n${d.body || ''}`, { anonymous: lean.isAnonymous }));
  return lean;
}

/**
 * Edits a post (author only). d: any of { title, body, label, topic, classTag, spotIds, photos, location }.
 * new_spot posts: body only (the card follows the spot). Crossposts: title only. Previous title/body go to
 * editHistory (never served publicly). Returns the lean post.
 */
export async function editPost(user, postId, d) {
  const post = await Thread.findById(postId);
  if (!post) throw postNotFound();
  if (!post.author || !post.author.equals(user._id)) throw forbidden('Only the person who posted this can edit it.');
  if (post.status === 'removed') throw forbidden('This post was removed by a moderator.');
  if (post.status === 'deleted') throw postNotFound();
  const allowed = post.type === 'new_spot' ? ['body'] : post.type === 'crosspost' ? ['title', 'label', 'topic'] : null;
  if (allowed) {
    const extra = Object.keys(d).filter((k) => d[k] !== undefined && !allowed.includes(k));
    if (extra.length) throw bad(post.type === 'new_spot' ? 'Only the text of a New spot post can be edited. Edit the spot to change the rest.' : 'Only the title of a crosspost can be edited.', { fields: Object.fromEntries(extra.map((k) => [k, 'Can’t be edited here'])) });
  }
  const before = { title: post.title, body: post.body, text: `${post.title}\n${post.body}` };
  if (d.title !== undefined) post.title = d.title;
  if (d.body !== undefined) post.body = d.body;
  if (d.label !== undefined || d.topic !== undefined) {
    const home = await Table.findById(post.tables[0]).lean();
    post.label = resolveLabel(home || { labels: [] }, d.label, d.topic);
    if (!ANSWERABLE_LABELS.includes(post.label)) post.bestAnswer = null;
  }
  if (d.classTag !== undefined) Object.assign(post, normalizeClassTag(d.classTag));
  if (d.spotIds !== undefined) post.spots = await checkSpots(d.spotIds);
  if (d.photos !== undefined) post.photos = await checkPhotos(d.photos, user, { keep: post.photos.map((p) => p.toObject?.() ?? p) });
  if (d.location !== undefined) post.location = d.location;
  const changedText = post.title !== before.title || post.body !== before.body;
  if (changedText) post.editHistory.push({ title: before.title, body: before.body, editedAt: new Date() });
  if (Object.values(d).some((v) => v !== undefined)) post.editedAt = new Date();
  await post.save();
  const lean = post.toObject();
  if (changedText) {
    const anonymous = { anonymous: !!lean.isAnonymous };
    const already = new Set((await resolveMentions(user, before.text, anonymous)).map(idStr));
    await notifyPostMentions(lean, user, (await resolveMentions(user, `${post.title}\n${post.body}`, anonymous)).filter((u) => !already.has(idStr(u))));
  }
  return lean;
}

/** Removes a post with everything attached (comments, votes, saves, hides, follows, views, its photos). Reports resolve. */
export async function deleteThreadCascade(thread, by) {
  const comments = await Comment.find({ $or: [{ post: thread._id }, { parentType: 'thread', parentId: thread._id }] }, { _id: 1, photo: 1 }).lean();
  const commentIds = comments.map((c) => c._id);
  const mediaIds = [...(thread.photos || []), ...comments.map((c) => c.photo).filter(Boolean)].map((p) => mediaIdFromUrl(p.url)).filter(Boolean);
  await Promise.all([
    Comment.deleteMany({ _id: { $in: commentIds } }),
    Vote.deleteMany({ $or: [{ targetType: 'thread', targetId: thread._id }, { targetType: 'comment', targetId: { $in: commentIds } }] }),
    SavedThread.deleteMany({ thread: thread._id }),
    PostHide.deleteMany({ post: thread._id }),
    PostFollow.deleteMany({ post: thread._id }),
    PostView.deleteMany({ post: thread._id }),
    Report.updateMany(
      { status: 'open', $or: [{ targetType: 'thread', targetId: thread._id }, { targetType: 'comment', targetId: { $in: commentIds } }] },
      { $set: { status: 'resolved', action: 'remove', resolvedBy: by?._id || null, resolvedAt: new Date() } }
    ),
    mediaIds.length ? PostMedia.deleteMany({ _id: { $in: mediaIds } }) : null,
  ]);
  await Thread.deleteOne({ _id: thread._id });
}

/**
 * Deletes a post (author or site admin). With comments by others it stays as "[deleted]" (text, photos, links
 * wiped; the old title/body kept in editHistory for moderation) so the conversation survives; otherwise — or with
 * hard: true (the posting feature's route) — it is removed with everything attached. new_spot posts go with
 * their spot, not on their own. Returns 'soft' | 'removed'.
 */
export async function deletePost(user, postId, { hard = false } = {}) {
  const post = await Thread.findById(postId);
  if (!post || post.status === 'deleted') throw postNotFound();
  const mine = !!post.author && post.author.equals(user._id);
  if (!mine && !isSiteAdmin(user)) throw forbidden('Only the person who posted this can delete it.');
  if (post.type === 'new_spot') throw bad('This post belongs to a spot. Delete the spot to remove it.', { code: 'spot_post' });
  const others = await Comment.exists({ post: post._id, author: { $ne: post.author }, status: { $ne: 'deleted' } });
  if (post.crosspostOf && (await crosspostCounts(post.tables))) await Thread.updateOne({ _id: post.crosspostOf, crosspostCount: { $gt: 0 } }, { $inc: { crosspostCount: -1 } });
  if (post.status === 'active') await bumpTables(post.tables, -1);
  if (hard || !others) {
    await deleteThreadCascade(post.toObject(), user);
    return 'removed';
  }
  const mediaIds = post.photos.map((p) => mediaIdFromUrl(p.url)).filter(Boolean);
  post.editHistory.push({ title: post.title, body: post.body, editedAt: new Date() });
  post.set({ status: 'deleted', title: '[deleted]', body: '', photos: [], spots: [], location: null, classTag: '', classTagKey: '', pinnedIn: [] });
  await post.save();
  await Promise.all([
    mediaIds.length ? PostMedia.deleteMany({ _id: { $in: mediaIds } }) : null,
    SavedThread.deleteMany({ thread: post._id }),
    PostFollow.deleteMany({ post: post._id }),
  ]);
  return 'soft';
}

/** Does a crosspost in these Tables count toward the original's crosspostCount? Not when it's in a private Table. */
export async function crosspostCounts(tableIds) {
  return !(await Table.exists({ _id: { $in: tableIds || [] }, type: 'private' }));
}

/**
 * Crossposts `postId` into one Table: a new post (type crosspost) that shows the original as a card. A crosspost of
 * a crosspost points at the original. Posts in a private Table can't be crossposted. d: { table, title }.
 */
export async function createCrosspost(user, postId, d) {
  let original = await Thread.findById(postId).lean();
  if (original?.type === 'crosspost' && original.crosspostOf) original = await Thread.findById(original.crosspostOf).lean();
  if (!original) throw postNotFound();
  const ctx = await accessContext(user, [original]);
  if (!canSeePost(original, ctx)) throw postNotFound();
  if (original.status !== 'active') throw bad('This post can’t be crossposted right now.', { code: 'closed' });
  const origTables = (original.tables || []).map((t) => ctx.tables.get(idStr(t))).filter(Boolean);
  if (origTables.some((t) => t.type === 'private')) {
    throw forbidden('Posts from private Tables can’t be crossposted.');
  }
  const [target] = await resolvePostTables(user, [d.table]);
  if (!target) throw bad('Pick a Table to crosspost to.', { fields: { table: 'Pick a Table' } });
  if (origTables.some((t) => idStr(t) === idStr(target))) throw bad(`This post is already in t/${target.handle}.`, { fields: { table: 'Already there' } });
  await assertUnderCap(Thread, { author: user._id }, CAPS.postsPerDay, DAY, 'You’ve posted a lot today. Try again tomorrow.');
  const keys = (target.labels || []).map((l) => l.key);
  const label = keys.includes(original.label) ? original.label : resolveLabel(target, null, null);
  const now = new Date();
  const post = await Thread.create({
    type: 'crosspost',
    crosspostOf: original._id,
    title: (d.title || original.title || '').slice(0, LIMITS.title) || 'Crosspost',
    body: '',
    tables: [target._id],
    label,
    author: user._id,
    isAnonymous: false,
    hotScore: hotScore(0, 0, now),
    createdAt: now,
    lastActivityAt: now,
  });
  await Promise.all([
    // E2E fix (flow 5): a crosspost into a private Table isn't counted on the original, or every outsider would see
    // the public post's crosspostCount go up for a copy they can never open (private content in counts).
    target.type !== 'private' ? Thread.updateOne({ _id: original._id }, { $inc: { crosspostCount: 1 } }) : null,
    bumpTables([target._id], 1, now),
    PostFollow.updateOne({ user: user._id, post: post._id }, { $setOnInsert: { user: user._id, post: post._id } }, { upsert: true }),
  ]);
  return post.toObject();
}

// ------------------------------------------------------------------ comments

/**
 * Adds a comment to a post the user can see. d: { parent (comment id|null), text, photo (ref|null), spot (id|null),
 * anonymous }. Checks: signed in, not banned in the post's Tables, post active and not locked, the parent is live,
 * anonymity (only the OP of an anonymous post), text or photo, daily cap. Then counters, event, notifications
 * (comment_reply, post_reply / spot_comment, mentioned, followed_post_comment — only people who can open the post).
 * Returns the lean comment.
 */
export async function createComment(user, post, d, { ctx: given } = {}) {
  const ctx = given || (await accessContext(user, [post]));
  assertCanWrite(post, ctx, { action: 'comment' });
  await assertUnderCap(Comment, { author: user._id }, CAPS.commentsPerDay, DAY, 'You’ve commented a lot today. Try again tomorrow.');

  let parent = null;
  if (d.parent) {
    parent = isId(String(d.parent)) ? await Comment.findOne({ _id: d.parent, post: post._id }).lean() : null;
    if (!parent) throw commentNotFound();
    if (!parent.isAnonymous && ctx.blocked.has(idStr(parent.author)) && idStr(parent.author) !== ctx.vid) throw commentNotFound();
    if (parent.status !== 'active') throw bad('That comment was deleted, so it can’t get new replies.', { code: 'parent_gone' });
  }
  const isOP = !!post.author && idStr(post.author) === idStr(user);
  const anonAllowed = isOP && !!post.isAnonymous;
  const anonymous = d.anonymous ?? anonAllowed;
  if (anonymous && !anonAllowed) {
    throw bad('Only the person who posted an anonymous post can comment anonymously.', { fields: { anonymous: 'Not available here' } });
  }
  const [photo, spot] = await Promise.all([checkCommentPhoto(d.photo, user), checkCommentSpot(d.spot)]);
  const text = typeof d.text === 'string' ? d.text : '';
  if (!text.trim() && !photo) throw bad('Write a comment or add a photo.', { fields: { text: 'Write a comment' } });

  const mentioned = await resolveMentions(user, text, { anonymous: !!anonymous });
  const comment = await Comment.create({
    parentType: 'thread',
    parentId: post._id,
    post: post._id,
    parent: parent?._id || null,
    replyTo: parent?._id || null,
    depth: parent ? (parent.path ? depthOfPath(parent.path) : parent.depth || 0) + 1 : 0,
    author: user._id,
    isAnonymous: !!anonymous,
    text,
    photo,
    spot,
    mentions: mentioned.map((u) => u._id),
  });
  await recountComments(post._id, { touch: true });
  await logPostEvent(user._id, post, 'post_comment', { surface: 'post' });
  await notifyComment({ user, post, ctx, comment: comment.toObject(), parent, mentioned, anonymous: !!anonymous });
  return comment.toObject();
}

async function notifyComment({ user, post, ctx, comment, parent, mentioned, anonymous }) {
  const home = visibleTablesOf(post, ctx)[0] || ctx.tables.get(idStr(post.tables?.[0]));
  const handle = home?.handle || 'general';
  const who = actorName(user, anonymous);
  const link = commentUrl(handle, post._id, comment._id);
  const body = snippet(comment.text) || 'Sent a photo.';
  const told = new Set([idStr(user)]);
  const open = await visibleToEveryone(post);
  const tell = async (recipient, type, payload) => {
    const rid = idStr(recipient);
    if (!rid || told.has(rid)) return;
    told.add(rid);
    if (!open && !(await userCanSeePost(recipient, post))) return; // private Tables: members only
    await notifyPerson(recipient, user, type, payload, { anonymous }); // anonymous comments: blocks don't apply
  };
  if (parent) await tell(parent.author, 'comment_reply', { title: `${who} replied to your comment`, body, link });
  if (post.author) {
    if (post.type === 'new_spot') {
      const spot = post.spot ? await Spot.findById(post.spot, { name: 1 }).lean() : null;
      await tell(post.author, 'spot_comment', { title: `${who} commented on ${spot?.name || post.title}`, body, link });
    } else {
      await tell(post.author, 'post_reply', { title: `${who} commented on your post`, body: `“${snippet(post.title, 80)}”: ${body}`, link });
    }
  }
  for (const u of mentioned) await tell(u, 'mentioned', { title: `${who} mentioned you in a comment`, body, link });
  const followers = await PostFollow.find({ post: post._id }, { user: 1 }).limit(500).lean();
  for (const f of followers) {
    await tell(f.user, 'followed_post_comment', { title: `${who} commented on a post you follow`, body: `“${snippet(post.title, 80)}”: ${body}`, link });
  }
}

/** Loads a comment the user wrote (or, with allowAdmin, any comment for a site admin). 404 / 403 otherwise. */
export async function loadOwnComment(user, id, { allowAdmin = false } = {}) {
  if (!isId(String(id))) throw commentNotFound();
  const comment = await Comment.findById(id);
  if (!comment || comment.status === 'deleted') throw commentNotFound();
  const mine = comment.author.equals(user._id);
  if (!mine && !(allowAdmin && isSiteAdmin(user))) {
    const post = await Thread.findById(comment.post || comment.parentId).lean();
    const ctx = post ? await accessContext(user, [post]) : null;
    if (!post || !canSeePost(post, ctx) || comment.status !== 'active' || (!comment.isAnonymous && ctx.blocked.has(idStr(comment.author)))) throw commentNotFound();
    throw forbidden('Only the person who wrote this comment can change it.');
  }
  return comment;
}

/** Edits a comment (author only, while it's active). Keeps the previous text in editHistory; notifies new @mentions. */
export async function editComment(user, comment, d) {
  if (comment.status !== 'active') throw forbidden('This comment is being reviewed by moderators and can’t be edited.');
  const post = await Thread.findById(comment.post || comment.parentId).lean();
  if (!post) throw commentNotFound();
  const before = { text: comment.text, mentions: new Set(comment.mentions.map(idStr)) };
  if (d.text !== undefined) comment.text = d.text;
  if (d.photo !== undefined) {
    const url = d.photo === null ? null : typeof d.photo === 'string' ? d.photo : d.photo.url;
    comment.photo = d.photo === null ? null : comment.photo?.url && comment.photo.url === url ? comment.photo : await checkCommentPhoto(d.photo, user);
  }
  if (d.spot !== undefined) comment.spot = await checkCommentSpot(d.spot);
  if (!String(comment.text || '').trim() && !comment.photo) throw bad('Write a comment or add a photo.', { fields: { text: 'Write a comment' } });
  const mentioned = await resolveMentions(user, comment.text, { anonymous: !!comment.isAnonymous });
  comment.mentions = mentioned.map((u) => u._id);
  if (comment.text !== before.text) comment.editHistory.push({ text: before.text, editedAt: new Date() });
  if (Object.values(d).some((v) => v !== undefined)) comment.editedAt = new Date();
  await comment.save();
  const handle = (await Table.findById(post.tables?.[0], { handle: 1 }).lean())?.handle || 'general';
  const who = actorName(user, comment.isAnonymous);
  for (const u of mentioned.filter((m) => !before.mentions.has(idStr(m)))) {
    if (!(await userCanSeePost(u, post))) continue;
    await notifyPerson(u, user, 'mentioned', { title: `${who} mentioned you in a comment`, body: snippet(comment.text), link: commentUrl(handle, post._id, comment._id) }, { anonymous: !!comment.isAnonymous });
  }
  return { comment: comment.toObject(), post };
}

/** Hard-deletes a comment that has no replies, then any deleted ancestors left with no replies. */
async function removeLeaf(comment, by) {
  let current = comment;
  while (current) {
    const mediaId = mediaIdFromUrl(current.photo?.url);
    await Promise.all([
      Comment.deleteOne({ _id: current._id }),
      Vote.deleteMany({ targetType: 'comment', targetId: current._id }),
      Report.updateMany({ status: 'open', targetType: 'comment', targetId: current._id }, { $set: { status: 'resolved', action: 'remove', resolvedBy: by?._id || null, resolvedAt: new Date() } }),
      mediaId ? PostMedia.deleteOne({ _id: mediaId }) : null,
    ]);
    const parentId = current.parent || current.replyTo;
    if (!parentId) break;
    const up = await Comment.findById(parentId).lean();
    current = up && up.status === 'deleted' && !(await Comment.exists({ $or: [{ parent: up._id }, { replyTo: up._id }] })) ? up : null;
  }
}

/**
 * Deletes a comment (author or site admin). With replies it stays as "[deleted]" (text, photo, author hidden);
 * without, it's removed (and deleted parents left childless go too). Clears a best answer. → 'soft' | 'removed'.
 */
export async function deleteComment(user, comment) {
  const hasReplies = await Comment.exists({ $or: [{ parent: comment._id }, { replyTo: comment._id }] });
  if (hasReplies) {
    const mediaId = mediaIdFromUrl(comment.photo?.url);
    comment.set({ status: 'deleted', text: '', photo: null, spot: null, mentions: [] });
    await comment.save();
    await Promise.all([
      Vote.deleteMany({ targetType: 'comment', targetId: comment._id }),
      mediaId ? PostMedia.deleteOne({ _id: mediaId }) : null,
    ]);
  } else {
    await removeLeaf(comment.toObject(), user);
  }
  const postId = comment.post || (comment.parentType === 'thread' ? comment.parentId : null);
  if (postId) {
    await Thread.updateOne({ _id: postId, bestAnswer: comment._id }, { $set: { bestAnswer: null } });
    await recountComments(postId);
  }
  return hasReplies ? 'soft' : 'removed';
}

/**
 * For account deletion: blanks every comment by the user ("[deleted]" where others replied), then removes the
 * ones nothing hangs under, and fixes post comment counts.
 */
export async function deleteCommentsOf(userId) {
  const mine = await Comment.find({ author: userId }, { parentType: 1, parentId: 1, post: 1, photo: 1 }).lean();
  if (!mine.length) return;
  const mediaIds = mine.map((c) => mediaIdFromUrl(c.photo?.url)).filter(Boolean);
  await Comment.updateMany({ author: userId }, { $set: { status: 'deleted', text: '', photo: null, spot: null, mentions: [], isAnonymous: false } });
  await Vote.deleteMany({ targetType: 'comment', targetId: { $in: mine.map((c) => c._id) } });
  if (mediaIds.length) await PostMedia.deleteMany({ _id: { $in: mediaIds } });
  const postIds = [...new Set(mine.map((c) => idStr(c.post || c.parentId)))];
  for (let pass = 0; pass < 10; pass += 1) {
    const deleted = await Comment.find({ status: 'deleted', parentId: { $in: postIds.map(oid) } }, { _id: 1 }).lean();
    const ids = deleted.map((c) => c._id);
    const withReplies = new Set([
      ...(await Comment.distinct('replyTo', { replyTo: { $in: ids } })),
      ...(await Comment.distinct('parent', { parent: { $in: ids } })),
    ].map(idStr));
    const leaves = deleted.filter((c) => !withReplies.has(idStr(c)));
    if (!leaves.length) break;
    await Comment.deleteMany({ _id: { $in: leaves.map((c) => c._id) } });
  }
  await Thread.updateMany({ bestAnswer: { $in: mine.map((c) => c._id) } }, { $set: { bestAnswer: null } });
  for (const postId of postIds) await recountComments(postId);
}
