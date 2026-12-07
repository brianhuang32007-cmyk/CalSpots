import mongoose from 'mongoose';
import { User, foldText, nameSearchFor } from '../models/User.js';
import { Friendship } from '../models/Discover.js';
import { Group, GroupMember } from '../models/Group.js';
import { resolveSettings } from './settings.js';
import { friendIdsOf, relationshipsFor, mutualCounts, blockedEitherWay, canFind, personCard, displayNameOf } from './friends.js';

/*
 * People search and suggestions.
 *
 * Ranks (lower is better):
 *   1 exact username   2 username prefix   3 full name exact (either order, or the display name)
 *   4 every word is a prefix of a first / last / display name word (either order)
 *   5 name or username contains the text   6 close spelling ("jonh" → John)
 * Case- and accent-insensitive. A leading "@" searches usernames only.
 * Ties: more mutual friends, then more shared study groups, then name.
 * Never matches or returns email or birthday.
 */

const { ObjectId } = mongoose.Types;
export const PAGE_SIZE = 20;
const MAX_QUERY = 60;
const PREFIX_CAP = 200; // candidates from the anchored (index range) query
const CONTAINS_CAP = 400; // candidates from the contains query
const TYPO_CAP = 400; // candidates scanned for close spellings
const RESULT_CAP = 200; // ranked results kept for paging (10 pages)

// Only what search and cards need. Never email, birthday, password or tokens.
export const CARD_FIELDS = {
  username: 1, usernameLower: 1, firstName: 1, lastName: 1, displayName: 1, nameSearch: 1,
  avatar: 1, major: 1, gradYear: 1, settings: 1, deactivatedAt: 1,
};

const idStr = (v) => String(v?._id ?? v);
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ------------------------------------------------------------------ Pure ranking (no database)

/** Parses the raw box text. tooShort: nothing worth searching yet (1 char after "@", else 2). */
export function parseQuery(raw) {
  let q = String(raw ?? '').trim().slice(0, MAX_QUERY);
  const usernameOnly = q.startsWith('@');
  if (usernameOnly) q = q.replace(/^@+/, '');
  const text = foldText(q).replace(/[^\p{L}\p{N}_.\s'-]/gu, ' ').replace(/\s+/g, ' ').trim();
  const handle = text.replace(/[^a-z0-9_.]/g, ''); // usernames are letters, digits, _ and .
  const tokens = text.split(' ').filter(Boolean);
  const tooShort = usernameOnly ? handle.length < 1 : text.replace(/\s/g, '').length < 2;
  return { usernameOnly, text, handle, tokens, tooShort };
}

/**
 * Optimal string alignment distance (Levenshtein plus swapping two neighbours counts as one edit),
 * giving up early once it's above `max`.
 */
export function editDistance(a, b, max = Infinity) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const rows = [];
  for (let i = 0; i <= a.length; i += 1) {
    rows.push(new Array(b.length + 1).fill(0));
    rows[i][0] = i;
  }
  for (let j = 0; j <= b.length; j += 1) rows[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    let rowMin = Infinity;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, rows[i - 2][j - 2] + 1);
      rows[i][j] = v;
      rowMin = Math.min(rowMin, v);
    }
    if (rowMin > max) return max + 1;
  }
  return rows[a.length][b.length];
}

/** Close spelling: ≤ 1 edit for short words, ≤ 2 from 6 letters. Also forgives a typo in a word still being typed. */
export function closeSpelling(token, word) {
  if (token.length < 3 || !word) return false;
  const max = token.length >= 6 ? 2 : 1;
  if (editDistance(token, word, max) <= max) return true;
  return token.length >= 4 && word.length > token.length && editDistance(token, word.slice(0, token.length), max) <= max;
}

/** True when each token can be paired with a different word so that test(token, word) holds. */
function assignTokens(tokens, words, test) {
  if (!tokens.length || tokens.length > words.length) return false;
  const used = new Array(words.length).fill(false);
  const go = (i) => {
    if (i === tokens.length) return true;
    for (let w = 0; w < words.length; w += 1) {
      if (!used[w] && test(tokens[i], words[w])) {
        used[w] = true;
        if (go(i + 1)) return true;
        used[w] = false;
      }
    }
    return false;
  };
  return go(0);
}

/** The searchable name pieces of a user. Someone hiding their real name can only be found by display name / username. */
export function nameParts(u) {
  const realName = resolveSettings(u.settings).privacy.showRealName;
  const first = realName ? foldText(u.firstName) : '';
  const last = realName ? foldText(u.lastName) : '';
  const display = foldText(u.displayName);
  const words = [...new Set(`${first} ${last} ${display}`.split(' ').filter(Boolean))];
  return { first, last, display, words, full: [first, last].filter(Boolean).join(' ') };
}

/** Rank 1–6 for how well `u` matches the parsed query, or null when it doesn't match. */
export function rankUser(u, query) {
  const { usernameOnly, text, handle, tokens } = query;
  const uname = u.usernameLower || String(u.username || '').toLowerCase();
  if (handle) {
    if (uname === handle) return 1;
    if (uname.startsWith(handle)) return 2;
  }
  if (usernameOnly) {
    if (handle && uname.includes(handle)) return 5;
    if (closeSpelling(handle, uname)) return 6;
    return null;
  }
  const n = nameParts(u);
  const exact = [n.full, [n.last, n.first].filter(Boolean).join(' '), n.display].filter(Boolean);
  if (exact.includes(text)) return 3;
  if (assignTokens(tokens, n.words, (t, w) => w.startsWith(t))) return 4;
  if ((handle.length >= 2 && uname.includes(handle)) || `${n.full} ${n.display}`.includes(text)) return 5;
  if (assignTokens(tokens, n.words, (t, w) => w.includes(t))) return 5;
  const typoWords = [...n.words, uname];
  if (tokens.some((t) => t.length >= 3) && assignTokens(tokens, typoWords, (t, w) => w.startsWith(t) || closeSpelling(t, w))) return 6;
  return null;
}

/**
 * Orders matches: rank, then mutual friends (more first), then shared groups, then name.
 * people: [{ user, rank, mutual, groups }]
 */
export function sortMatches(people) {
  const name = (p) => foldText(displayNameOf(p.user));
  return people.sort((a, b) => a.rank - b.rank || (b.mutual || 0) - (a.mutual || 0) || (b.groups || 0) - (a.groups || 0) || name(a).localeCompare(name(b)) || idStr(a.user).localeCompare(idStr(b.user)));
}

// ------------------------------------------------------------------ Cursor

const queryKey = (q) => `${q.usernameOnly ? '@' : ''}${q.text}`;
export function encodeCursor(q, offset) {
  return Buffer.from(JSON.stringify({ k: queryKey(q), o: offset })).toString('base64url');
}
export function decodeCursor(cursor, q) {
  if (!cursor) return 0;
  try {
    const c = JSON.parse(Buffer.from(String(cursor), 'base64url').toString('utf8'));
    return c.k === queryKey(q) && Number.isInteger(c.o) && c.o >= 0 && c.o < RESULT_CAP ? c.o : 0;
  } catch {
    return 0;
  }
}

// ------------------------------------------------------------------ Backfill

let backfill = null;
/** Fills nameSearch for users saved before it existed. Runs once per process; cheap when there's nothing to do. */
export function ensureNameSearch() {
  if (!backfill) {
    backfill = (async () => {
      const missing = await User.find({ nameSearch: { $in: [null, ''] } }, { firstName: 1, lastName: 1, displayName: 1 }).lean();
      if (missing.length) {
        await User.bulkWrite(missing.map((u) => ({ updateOne: { filter: { _id: u._id }, update: { $set: { nameSearch: nameSearchFor(u) } } } })), { ordered: false });
      }
      return missing.length;
    })().catch((err) => {
      backfill = null; // try again next time
      throw err;
    });
  }
  return backfill;
}
/** Tests reset the per-process flag between databases. */
export const resetNameSearchBackfill = () => { backfill = null; };

// ------------------------------------------------------------------ Shared helpers

/**
 * For each user id, how many groups they share with the viewer (direct messages don't count).
 * firstGroup: one shared group per person, shaped { name, course } for the "why" line.
 */
async function sharedGroupCounts(viewerId) {
  const counts = new Map();
  const firstGroup = new Map();
  const mine = await GroupMember.find({ user: new ObjectId(idStr(viewerId)) }, { group: 1 }).limit(500).lean();
  if (!mine.length) return { counts, firstGroup };
  const groups = await Group.find({ _id: { $in: mine.map((m) => m.group) }, isDirect: { $ne: true } }, { name: 1, topic: 1 }).sort({ createdAt: 1 }).lean();
  if (!groups.length) return { counts, firstGroup };
  const byId = new Map(groups.map((g) => [idStr(g), { name: g.name, course: g.topic || '' }]));
  const rows = await GroupMember.find({ group: { $in: groups.map((g) => g._id) }, user: { $ne: new ObjectId(idStr(viewerId)) } }, { group: 1, user: 1 }).limit(5000).lean();
  const order = new Map(groups.map((g, i) => [idStr(g), i]));
  rows.sort((a, b) => order.get(idStr(a.group)) - order.get(idStr(b.group)));
  for (const r of rows) {
    const id = idStr(r.user);
    counts.set(id, (counts.get(id) || 0) + 1);
    if (!firstGroup.has(id)) firstGroup.set(id, byId.get(idStr(r.group)));
  }
  return { counts, firstGroup };
}

/** Drops people the viewer may not find (their privacy.searchable). Everyone-searchable people skip the lookup. */
async function findable(viewer, users, friendsOfViewer) {
  const keep = await Promise.all(users.map((u) => {
    if (idStr(u) === idStr(viewer)) return true;
    if (resolveSettings(u.settings).privacy.searchable === 'everyone') return true;
    return canFind(viewer, u, { friendsOfViewer });
  }));
  return users.filter((_, i) => keep[i]);
}

const oids = (ids) => [...ids].filter((s) => ObjectId.isValid(s)).map((s) => new ObjectId(s));

// ------------------------------------------------------------------ Search

/**
 * Searches people for `viewer` (a User doc).
 * Returns { results: PersonCard[], nextCursor: string | null }.
 */
export async function searchUsers(viewer, rawQuery, cursor) {
  const q = parseQuery(rawQuery);
  if (q.tooShort) return { results: [], nextCursor: null };
  await ensureNameSearch();

  const hidden = await blockedEitherWay(viewer);
  const base = { deactivatedAt: null, _id: { $nin: oids(hidden) } };
  const h = escapeRe(q.handle);
  const toks = q.tokens.map(escapeRe);

  // 1–2 and the first name word: anchored regexes, so Mongo walks just a slice of the index.
  const prefixOr = [];
  if (q.handle) prefixOr.push({ usernameLower: new RegExp(`^${h}`) });
  if (!q.usernameOnly && toks.length) prefixOr.push({ nameSearch: new RegExp(`^${toks[0]}`) });
  // 3–5: every word somewhere in the name (last name, display name, middle of a word), or in the username.
  const containsOr = [];
  if (q.handle) containsOr.push({ usernameLower: new RegExp(h) });
  if (!q.usernameOnly && toks.length) containsOr.push({ $and: toks.map((t) => ({ nameSearch: new RegExp(t) })) });
  // 6: a bounded scan of people whose username or a name word starts with the same letter.
  const letters = [...new Set((q.usernameOnly ? [q.handle] : q.tokens).filter((t) => t.length >= 3).map((t) => escapeRe(t[0])))];
  const typoOr = letters.flatMap((l) => (q.usernameOnly ? [{ usernameLower: new RegExp(`^${l}`) }] : [{ usernameLower: new RegExp(`^${l}`) }, { nameSearch: new RegExp(`(^| )${l}`) }]));

  const [prefix, contains, typo] = await Promise.all([
    prefixOr.length ? User.find({ ...base, $or: prefixOr }, CARD_FIELDS).limit(PREFIX_CAP).lean() : [],
    containsOr.length ? User.find({ ...base, $or: containsOr }, CARD_FIELDS).limit(CONTAINS_CAP).lean() : [],
    typoOr.length ? User.find({ ...base, $or: typoOr }, CARD_FIELDS).limit(TYPO_CAP).lean() : [],
  ]);

  const byId = new Map();
  for (const u of [...prefix, ...contains, ...typo]) if (!byId.has(idStr(u))) byId.set(idStr(u), u);
  let matches = [];
  for (const u of byId.values()) {
    const rank = rankUser(u, q);
    if (rank) matches.push({ user: u, rank });
  }
  if (!matches.length) return { results: [], nextCursor: null };

  const friends = await friendIdsOf(viewer._id);
  const allowed = new Set((await findable(viewer, matches.map((m) => m.user), friends)).map(idStr));
  matches = matches.filter((m) => allowed.has(idStr(m.user)));

  const [mutual, { counts: groups }] = await Promise.all([mutualCounts(viewer._id, matches.map((m) => idStr(m.user))), sharedGroupCounts(viewer._id)]);
  for (const m of matches) {
    const id = idStr(m.user);
    const self = id === idStr(viewer);
    m.mutual = self ? 0 : mutual.get(id) || 0;
    m.groups = self ? 0 : groups.get(id) || 0;
  }
  sortMatches(matches);
  matches = matches.slice(0, RESULT_CAP);

  const offset = decodeCursor(cursor, q);
  const page = matches.slice(offset, offset + PAGE_SIZE);
  const rels = await relationshipsFor(viewer._id, page.map((m) => idStr(m.user)));
  const results = page.map((m) => personCard(m.user, { relationship: rels.get(idStr(m.user)), mutualCount: m.mutual }));
  const next = offset + PAGE_SIZE;
  return { results, nextCursor: next < matches.length ? encodeCursor(q, next) : null };
}

// ------------------------------------------------------------------ Suggestions

export const SUGGESTION_LIMIT = 12;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** Why someone is suggested, strongest reason first. */
export function whyFor({ mutual, group, sameMajor, sameYear }, viewer) {
  if (mutual > 0) return plural(mutual, 'mutual friend', 'mutual friends');
  if (group) return group.course ? `In ${group.course} group with you` : `In ${group.name} with you`;
  if (sameMajor) return `Also ${viewer.major}`;
  if (sameYear) return `Class of ${viewer.gradYear}`;
  return '';
}

/**
 * People the viewer might know: friends of friends, study group mates, same major, same class year.
 * Returns { people: (PersonCard & { why })[] } (up to 12). Skips friends, pending requests (either way),
 * blocks (either way), people who can't be found by the viewer, deactivated accounts and the viewer.
 */
export async function suggestionsFor(viewer) {
  const vid = idStr(viewer);
  const [friends, hidden, { counts: groupCounts, firstGroup }] = await Promise.all([friendIdsOf(vid), blockedEitherWay(viewer), sharedGroupCounts(vid)]);
  const skip = new Set([vid, ...friends, ...hidden]);

  // Friends of friends: one query over the viewer's friends' accepted friendships.
  const fof = new Set();
  if (friends.length) {
    const F = oids(friends);
    const rows = await Friendship.find({ status: 'accepted', $or: [{ requester: { $in: F } }, { recipient: { $in: F } }] }, { requester: 1, recipient: 1 }).limit(2000).lean();
    for (const r of rows) for (const id of [idStr(r.requester), idStr(r.recipient)]) if (!skip.has(id)) fof.add(id);
  }
  const candidateIds = new Set([...fof, ...[...groupCounts.keys()].filter((id) => !skip.has(id))]);

  const base = { deactivatedAt: null, _id: { $nin: oids(skip) } };
  const peerOr = [];
  if (viewer.major) peerOr.push({ major: viewer.major });
  if (viewer.gradYear) peerOr.push({ gradYear: viewer.gradYear });
  const [known, peers] = await Promise.all([
    candidateIds.size ? User.find({ ...base, _id: { $in: oids(candidateIds), $nin: oids(skip) } }, CARD_FIELDS).limit(300).lean() : [],
    peerOr.length ? User.find({ ...base, $or: peerOr }, CARD_FIELDS).sort({ createdAt: -1 }).limit(150).lean() : [],
  ]);
  const byId = new Map();
  for (const u of [...known, ...peers]) if (!byId.has(idStr(u))) byId.set(idStr(u), u);
  let users = [...byId.values()];
  if (!users.length) return { people: [] };

  // Pending requests either way don't belong in suggestions (they're on the Requests tab).
  const rels = await relationshipsFor(vid, users.map(idStr));
  users = users.filter((u) => (rels.get(idStr(u))?.status || 'none') === 'none');
  users = await findable(viewer, users, friends);
  const mutual = await mutualCounts(vid, users.map(idStr));

  const scored = users.map((u) => {
    const id = idStr(u);
    const showMajor = resolveSettings(u.settings).privacy.showMajorYear; // never suggest on a hidden major / year
    const r = {
      mutual: mutual.get(id) || 0,
      groups: groupCounts.get(id) || 0,
      group: firstGroup.get(id) || null,
      sameMajor: showMajor && !!viewer.major && u.major === viewer.major,
      sameYear: showMajor && !!viewer.gradYear && u.gradYear === viewer.gradYear,
    };
    r.score = r.mutual * 4 + r.groups * 3 + (r.sameMajor ? 2 : 0) + (r.sameYear ? 1 : 0);
    return { user: u, ...r };
  }).filter((s) => s.score > 0);

  scored.sort((a, b) => b.score - a.score || b.mutual - a.mutual || foldText(displayNameOf(a.user)).localeCompare(foldText(displayNameOf(b.user))));
  const people = scored.slice(0, SUGGESTION_LIMIT).map((s) => ({
    ...personCard(s.user, { relationship: rels.get(idStr(s.user)), mutualCount: s.mutual }),
    why: whyFor(s, viewer),
  }));
  return { people };
}
