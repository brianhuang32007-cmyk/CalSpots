# Discussion: plan

Status: approved; sections 1 and 2 LOCKED (as built by Agent 1). Owner: lead. This file is also the contract the build agents work from.

Discussion (`/discuss`) is a Reddit/Quora/X-style section: one feed of posts from everywhere, communities called
**Tables** (`t/handle`), threaded comments, votes, crossposts and shares, follows, and profile activity. Everything
posted in CalSpots (study spots and threads) appears in it.

## 0. What already exists and is reused (no second versions)

| Existing | Where | How Discussion uses it |
|---|---|---|
| Thread, Comment, Vote, Report, SavedThread, SpotEdit, PostMedia models | `server/src/models/Post.js` (posting feature, being finished now) | **Extended**: Thread becomes the Post model (same collection `threads`), Comment gets tree paths, Vote/Report/Saved reused as-is |
| Threads / comments / votes / reports / admin / uploads routes | `server/src/routes/{threads,comments,votes,reports,admin,uploads}.js` | Votes, reports, uploads, admin reused. `/api/threads` and `/api/comments` stay as thin aliases of the new `/api/posts` routes so the posting form keeps working |
| Recommendation pipeline runner + stages | `server/src/recommend/` (Discover, modeled on xai-org/x-algorithm, Apache-2.0) | Runner (`pipeline.js`), `util.js`, NOTICE reused; a second pipeline `recommend/posts/` with its own stages and `params` |
| Event collection | `server/src/models/Discover.js` | Extended to log post/table/user events (see 1.9) |
| Friends (Friendship, relationships, blocks, PersonCard) | `server/src/lib/friends.js` | Relationship buttons, blocks everywhere, friend activity signal |
| People search (ranked name/username, typos, privacy) | `server/src/lib/userSearch.js` | The People tab and `@` search call it directly |
| Groups chat (send a card to a group or friend) | `server/src/routes/messages.js`, `client/src/components/chat/**` | "Send to a group chat or friend" posts a `link` message with the post URL; no new post |
| Spot picker | `client/src/components/chat/study/SpotPicker` (being finished) | Linking spots in posts/comments, Table home spot |
| Posting UI: Post button + chooser, thread form, PhotoUploader, Markdown renderer/editor, MentionTextarea, VoteControl, ReportDialog, ShareDialog, TagInput, Comments | `client/src/components/posts/**`, `client/src/pages/PostThread.jsx` (being finished) | Thread form gains "Post to"; Comments gets path-based trees (8 levels); VoteControl/Report/Share reused |
| Profile page, ProfileCard, ProfileTabs, FriendButton, Avatar | `client/src/pages/PublicProfile.jsx`, `components/{ProfileCard,ProfileTabs,Avatar}.jsx`, `components/friends/**` | Profile gets the activity tabs, Follow, follower counts |
| Moderation admin page | `/admin/reports` (posting feature) | Extended with reported Tables and users |
| Notifications | `server/src/lib/notify.js`, Settings › Notifications | New types (see 2.10) |
| Upload storage (private Blob + Mongo fallback) | `server/src/lib/storage.js` | Post/comment photos, Table icons/banners via `/api/uploads` + `/api/media/:id` |

Posting-feature UI that Discussion replaces: the simple `/discussion` list and `/discussion/:id` page (they redirect
to `/discuss` and the post's new URL).

## 1. Data model — LOCKED (Agent 1, 2026-12-07)

Built and tested (`server/tests/discuss-model.test.js`). Code: `models/Table.js` (Table, TableMember, ModAction,
handle rules), `models/Social.js` (Follow, PostView, PostHide, PostFollow), `models/Post.js` (Post = Thread, Comment),
`models/Discover.js` (Event), `models/User.js` + `lib/settings.js`, `lib/migrations.js`, shapes and pure helpers in
`server/src/discuss/contract.js` (read it before building any serializer). Where the build differs from the text below,
**this list wins**:

- **Post model name**: the Mongoose model stays `'Thread'` (collection `threads`) so every existing ref keeps working;
  `Post` is exported as the same model. Refs to posts use `ref: 'Thread'`.
- **Post.author** may be `null` only for `type: new_spot` posts of seed spots (posted by the system); serializers show
  `SYSTEM_AUTHOR` `{ anonymous: false, system: true, name: 'CalSpots' }`.
- **Post.status** enum = `active|hidden|removed|deleted` (`POST_STATUSES`). `label`/`topic`: label wins; topic mirrors
  it (`general` when the label isn't a posting topic); a post saved without `tables` is put in t/general by a hook.
- **Comment.parentType stays `'thread'`** in storage for post comments (not renamed to `post`); `post` is always set
  and is the field to query. Spot comments are moved under the spot's new_spot post by the migration.
- **Comment depth**: the real depth is `depthOfPath(path)`. Stored `depth` has no maximum now, but the posting
  feature's comments route still writes it capped at 2 (and `posts.test.js` expects that) until Agent 3 replaces the
  route. Comment hook fills `post`, `parent` (= replyTo), `path`, `bestScore`, `controversy`.
- **Path segment** = the comment's ObjectId in base36, zero-padded to 19 characters (`pathSegment`, `childPath`,
  `descendantsRegex`, `ancestorIdsOf` in contract.js). Lexical order = tree order, siblings by creation time.
- **Hot**: `hotScore(up, down, createdAt)` in contract.js (epoch 2026-01-01). `lib/posts.js hotScore(score, createdAt)`
  now delegates to it; `SORTS.hot` = `hotScore`; `votes.js` keeps `hotScore` and comment `bestScore`/`controversy` current.
- **Event** gains `value` (post_vote: 1, -1 or 0) besides `post`, `table`, `targetUser`; `spot` is required only for
  the spot event types, `post` for post_*, `table` for table_*, `targetUser` for user_follow. Partial indexes
  `{ post, type, at }`, `{ table, type, at }` (Rising reads the first).
- **Table** extras: `isSystem` (t/general), `status: active|hidden|removed` + `reportCount` (site-admin moderation),
  `lastPostAt`, `icon.imageId`/`banner.imageId` reference PostMedia (`/api/media/:id`). Labels default to the posting
  topics (`DEFAULT_LABELS`); `ANSWERABLE_LABELS = [questions, looking]`. `handleProblem(handle)` returns the error
  message or null. TableMember adds `invitedBy`. `MOD_ACTIONS` also has `revoke_poster, approve_member,
  decline_member, invite, add_moderator, remove_moderator, edit_table, edit_rules, edit_labels, reveal_author`;
  ModAction `table` is null for site-admin actions.
- **PostView** has `opened` (opened the post page vs only scrolled past); upsert on `{ user, post }` and bump `seenAt`.
- **User**: `followerCount`, `followingCount`, `discussSearches [{ q, at }]` (2.7). Privacy `whoCanFollow`,
  `showTables`, `showUpvoted`; section `settings.discuss.view` (PATCH `/api/me/settings/discuss`). Notification types
  from 2.10 are in `NOTIFICATION_TYPES` with their defaults (`post_removed` email on).
- **Migrations** (`runDiscussMigrations()`, run by `runMigrationsOnce`): `ensureGeneralTable`, `migrateThreadsToPosts`,
  `migrateSpotPosts` (one new_spot post per spot, `$setOnInsert` upsert, so re-runs and parallel starts are safe; also
  moves spot comments created since the last run), `backfillCommentPaths` (follows `replyTo`). All idempotent (tested).
  Until Agent 3's `GET /api/spots/:id/comments` ships, Spot details' old `?parentType=spot` list will be empty for
  migrated spots.
- The legacy `GET /api/threads` list excludes `type: new_spot` posts.
- Not changed yet (owners noted): `REPORT_TARGETS` (add `table`, `user` with route support: Agent 2), `MEDIA_KINDS`
  (add Table icon/banner kinds: Agent 2), comment downvotes still return 400 `no_downvotes` in `routes/votes.js`
  (Agent 3 lifts it per 1.4 and updates posts.test).
- **Demo data** (`server/src/demo/discuss.js`, content in `discussContent.js`): `await seedDiscuss(world, { seed, now })`
  after `seedPosts(world)` in `seedDemo`; `await clearDiscuss()` in `clearDemo` before demo users are deleted (next to
  `clearPosts()`). Makes 12 Tables (+ demo members of t/general), 52 posts written for the Tables, moves the posting
  feature's 30 demo threads into matching Tables (82 demo posts in all, plus the 53 seed-spot new_spot posts),
  comment trees up to 7 levels (depth 6), follows, and per-student events / seen / hidden posts. All isDemo.


### 1.1 Table (new, `server/src/models/Table.js`)
```
handle (3–21, [A-Za-z0-9_], immutable), handleLower (unique), displayName (≤ 60), description (≤ 160),
about (≤ 3000, safe Markdown), icon { imageId|url, color, initials }, banner { imageId|url, color },
category: class|study_spot|major|housing|club|hobby|campus_life|other,
type: public|restricted|private, homeSpot: SpotId|null, homeBuilding (string, for "same building" matching),
rules: [{ title ≤ 60, description ≤ 500 }] (≤ 10), labels: [{ key, name ≤ 30 }] (default = posting topics),
owner, memberCount, onlineCount (cache), postCount, weeklyGrowth (cache for Trending), nameSearch (folded),
createdAt, isDemo
indexes: handleLower unique; { type, memberCount: -1 }; { category, memberCount: -1 }; { homeSpot }; text index
{ handle: 10, displayName: 8, description: 3, about: 1 } (weights per spec)
```
Reserved handles: admin, calspots, general (owned by the system), mod, mods, support, help, settings, discuss, all,
popular, home, search, new, api, t, u. `t/general` is created by a migration, public, owner = system user (null).

### 1.2 TableMember (new)
```
table, user, role: owner|moderator|member, status: active|pending|invited|banned, banUntil|null, banReason,
notifyLevel: all|popular|none (default popular), canPost (restricted Tables; approved posters), joinedAt, isDemo
unique { table, user }; { user, status }; { table, role }
```
Join requests = `status: pending`; invites = `status: invited` (+ invitedBy); bans keep the row with `status: banned`.

### 1.3 Post (= extended Thread, same `threads` collection; model exported as `Post`, alias `Thread`)
Adds to the posting schema:
```
type: thread|new_spot|crosspost (default thread)
tables: [TableId] (≥ 1; t/general when none picked; first = "home" Table shown in the URL)
spot: SpotId|null (new_spot posts), crosspostOf: PostId|null
label: label key (replaces `topic`; topic kept and mirrored for old clients until removed)
pinnedIn: [TableId] (≤ 2 per Table enforced), lockedAt|null, lockedBy
bestAnswer: CommentId|null (only for label questions / looking)
shareCount, crosspostCount, hotScore (renamed from hot), risingScore (cache), lastActivityAt
editHistory: [{ title, body, editedAt }] (never served publicly)
removed: { by, reason, at } | null (moderator removal; author still sees it marked Removed)
status: active|hidden|removed|deleted
```
Indexes (spec): `{ tables: 1, createdAt: -1 }`, `{ tables: 1, hotScore: -1 }`, `{ tables: 1, score: -1 }`,
`{ author: 1, createdAt: -1 }`, `{ spot: 1 }` (unique partial for type new_spot: one Discussion post per spot),
`{ crosspostOf: 1 }`, text index `{ title: 5, body: 1 }`.
Anonymity: `author` is always stored; every serializer runs through one `postView(post, viewer)` that removes author
fields when `isAnonymous` unless `viewer` is the author (`isMine`) or a site admin calling the admin API.

### 1.4 Comment (extended)
```
parentType: post (thread renamed; spot comments migrate to the spot's new_spot post — one conversation)
post: PostId (always set), parent: CommentId|null (direct parent), path: "a1.b7.c3" (each segment = the comment's
id in base36, zero-padded, so lexical order = tree order and one indexed prefix query loads a branch),
depth (0..∞ stored; UI shows 8 levels, then "Continue this thread"), upvotes, downvotes, score,
bestScore (Wilson lower bound, recomputed on vote), controversy (cache), editHistory, removed { by, reason, at },
status: active|deleted|hidden|removed
indexes: { post: 1, path: 1 }, { post: 1, parent: 1, bestScore: -1 }, { author: 1, createdAt: -1 }, text { text: 1 }
```
Deleted with replies → "[deleted]" (text/author hidden); removed → "[removed by moderator]". Comment downvotes are
now allowed (spec Part 3 shows a vote control on comments; this supersedes the posting spec's "upvotes only").

### 1.5 Follow (new): `{ follower, following, createdAt }` unique pair; User gets `followerCount`, `followingCount`.
### 1.6 ModAction (new): `{ table, moderator, action, targetType, targetId, reason, detail, createdAt }`.
### 1.7 PostView (new): `{ user, post, seenAt }` with a TTL index of 30 days (feeds the "already seen" filter).
### 1.8 PostHide, PostFollow (new, small): `{ user, post }` unique — Hide and Follow post.
### 1.9 Event (extended, `models/Discover.js`)
`spot` becomes optional; add `post`, `table`, `targetUser`, and types `post_impression, post_open, post_dwell,
post_vote, post_comment, post_save, post_share, post_hide, post_report, table_join, table_leave, user_follow`.
Discover's pipeline only reads spot events, so it's unaffected.
### 1.10 User and settings
`followerCount`, `followingCount`; privacy: `whoCanFollow: everyone|friends|no_one` (default everyone),
`showTables: bool` (default true), `showUpvoted: bool` (default false); `settings.discuss.view: card|compact`.
### 1.11 Counts are stored and updated on write (score, comment count, member count, follower count,
share/crosspost counts); a nightly-safe `npm run recount` script fixes drift.

### 1.12 Migrations (idempotent, run once on server start like the existing ones)
- Create t/general; every existing thread gets `tables: [general]`, `label = topic`, `type: thread`, comment `path`
  and `post` backfilled.
- Every existing spot (seed + student) gets one `new_spot` post in t/general (+ Tables whose home spot/building
  matches); existing spot comments move under it.
- `hot` → `hotScore`.

## 2. API — LOCKED (Agent 1, 2026-12-07)

Response shapes are the JSDoc typedefs in `server/src/discuss/contract.js`: `PostCard` (feed items have
`kind: 'post'`), `PostDetail`, `CommentNode` (`replies`, `moreReplies`, `continueAt`), `TableRef`, `TableCard`,
`TableDetail`, `Membership`, `BlendCard` (`tables_suggestion` | `trending_post`), `ActivityItem`, `AuthorView`
(`PersonCard` from `lib/friends.js personCard`, Anonymous, Deleted user or CalSpots). Field names follow the posting
feature (`isMine`, `isAnonymous`, `isOP`, `myVote`, `edited`, `placeholder`). Every serializer runs stored posts and
comments through `postView()` / `commentView()` first (anonymity, edit history, removal details). Constants (sorts,
time windows, page sizes, `MAX_VISIBLE_DEPTH = 8`) and cursors (`encodeCursor`/`decodeCursor`) are in the same file.
Comments response: `{ comments: CommentNode[], nextCursor, count }`. Votes, saves and reports keep `targetType:
'thread'` for posts in storage; the new routes may accept `post` as an alias.


All routes: sign-in where noted; permission checks on every route; private-Table content returns the same 404 as
missing for non-members; blocked-either-way users and their named content are invisible both ways (anonymous
posts and comments are never filtered by blocks, anywhere: user decision 2026-12-07); banned members can't post, comment or
vote in that Table; votes on your own items don't change the score; text sanitized server-side; Markdown rendered
client-side with the existing whitelist renderer.

### 2.1 Feeds
`GET /api/discuss/feed?feed=home|popular|all&sort=for_you|hot|new|top|rising&time=day|week|month|year|all&cursor=`
→ `{ items: (PostCard | BlendCard)[], nextCursor, newSince }`. `for_you` only for home (pipeline); others by formula.
`GET /api/discuss/feed/new-count?since=` → `{ count }` (for the "New posts" pill).
### 2.2 Tables
`POST /api/tables` (5 per user per day), `GET /api/tables?category=&sort=trending|popular|new&cursor=`,
`GET /api/tables/check?handle=` (availability), `GET /api/tables/:handle`, `PATCH /api/tables/:handle` (mods; handle
immutable), `DELETE /api/tables/:handle { confirmHandle }` (owner or site admin; soft delete: Table status removed, posts
also in other Tables drop it, posts only there become removed with reason "Table deleted", ModAction delete_table), `POST/DELETE /api/tables/:handle/icon|banner`, `GET /api/tables/:handle/posts?sort=&time=&label=&cursor=`,
`GET /api/tables/suggested`, `GET /api/tables/trending`.
### 2.3 Membership
`POST /api/tables/:handle/membership` (public/restricted: join; private: request) · `DELETE …/membership` (leave) ·
`PATCH …/membership { notifyLevel }` · `POST …/invites { usernames }` · `POST /api/tables/invites/:id/accept|decline`
· `GET …/requests` (mods) · `POST …/requests/:userId/approve|decline` · `POST …/posters/:userId` (restricted:
approve poster) · `GET …/members?role=`.
### 2.4 Posts
`POST /api/posts { tables[], label, title, body, classTag, spots[], photos[], location, anonymous }` (= the thread
form; `/api/threads` POST stays as an alias) · `GET /api/posts/:id` (+ `?comment=` permalink support) · `PATCH` ·
`DELETE` · `POST /api/posts/:id/crosspost { table, title }` · `POST /api/posts/:id/best-answer { commentId|null }` ·
`POST/DELETE /api/posts/:id/hide` · `POST/DELETE /api/posts/:id/follow` · `POST/DELETE /api/posts/:id/save` ·
`POST /api/posts/:id/share { channel: chat|link|native }` (counts) · votes/reports via existing `/api/votes`,
`/api/reports` (targetType gains `post` = thread, `table`, `user`).
### 2.5 Comments
`GET /api/posts/:id/comments?sort=best|top|new|old|controversial&parent=&cursor=` → top-level page (~50) each with
its best replies to depth 8, `moreReplies` counts per node and `continueAt` markers · `POST /api/posts/:id/comments
{ parent, text, photo, spot, anonymous }` · `PATCH/DELETE /api/comments/:id` · Spot details uses
`GET /api/spots/:id/comments` = the comments of the spot's new_spot post.
### 2.6 Moderation
`GET /api/tables/:handle/mod/queue` · `POST /api/tables/:handle/mod/actions { action: remove|restore|pin|unpin|
lock|unlock|approve|ban|unban|approve_poster, targetType, targetId, reason, banDays }` · `GET …/mod/log` (remove rows
of posts / comments carry `undone` when restored since) ·
`PUT /api/tables/:handle/moderators { add[], remove[] }` (owner). Site admin: `/api/admin/reports` extended with
Tables and users.
### 2.7 Search
`GET /api/discuss/search?q=&type=tables|posts|comments|people&table=&sort=relevance|new|top&time=&cursor=` ·
`GET /api/discuss/search/suggest?q=&table=` → `{ table, tables[3], posts[3], people[3] }` (table: posts only from that Table) · recent searches stored per user
(`User.discussSearches`, last 10) with `DELETE /api/discuss/search/recent`.
### 2.8 Profiles and follows
`GET /api/users/:username/activity?type=overview|posts|comments|spots|reviews|tables|saved|upvoted|anonymous&sort=
&cursor=` · `POST/DELETE /api/users/:username/follow` · `GET /api/users/:username/followers|following` · profile
response gains `id` (full and basics-only, for reporting the user), `followerCount`, `followingCount`, `isFollowing`,
`canFollow`, `stats { posts, comments, spots, score }`.
### 2.9 Spot ↔ Discussion
`createSpotWithPost()` in `server/src/lib/discussSpots.js`: one MongoDB transaction creates the Spot and its
new_spot Post (t/general + matching home-spot/building Tables + "Also share to…" Tables the poster can post in).
Spot edits update the post's card (the card is hydrated live from the spot, so edits show automatically); deleting or
hiding a spot sets the post card to "This spot is no longer available".
### 2.10 Notifications (new types, defaults in-app on, email off unless noted)
`post_reply`, `comment_reply` (exists), `mentioned` (exists), `best_answer`, `followed_post_comment`,
`new_follower`, `post_removed` (email on), `table_request_approved`, `table_mod_invite`.

## 3. Ranking

- **Hot** (Reddit): `sign(s)·log10(max(|s|,1)) + (createdAt − 2026-01-01)/45000` with `s = up − down`, stored in
  `hotScore`, updated on every vote/comment.
- **Rising**: for posts < 24 h old, (votes + 2·comments) in the last 3 h ÷ (age_h + 2)^1.2, computed from the Event
  log, cached 60 s.
- **Top**: score within the time window. **New**: createdAt.
- **Best comments**: Wilson lower bound (95%) of up/(up+down) — 10↑0↓ beats 12↑8↓. **Controversial**:
  (up+down)^(min/max).
- **For You** (Home): `server/src/recommend/posts/` pipeline with the same runner:
  query hydration (joined Tables, friends, follows, groups, saved/rated spots, class tags, past votes/comments/saves/
  hides, PostView seen set) → sources in parallel (in-network: joined Tables, friends, follows; out-of-network:
  similar Tables by member overlap, posts linked to saved/rated spots, class tags, popular public, new posts needing a
  first audience) → hydration (author, Table, counts, spots, my vote/save) → filters (duplicates + crossposts of seen
  originals, > 7 days old, own posts, hidden, blocked authors, banned/hidden Tables, removed/heavily reported,
  private Tables I'm not in) → scorer (p(open, upvote, comment, save, share) − p(hide, report, downvote), weights in
  `recommend/posts/params.js`; out-of-network discount; new-author boost) → author/Table diversity decay → top-K
  selector with cursor → blender ("Tables you might like" card and a trending post card at intervals).

## 4. Search
MongoDB text indexes with the weights above (handle/name > title > body), plus prefix regexes on handleLower /
nameSearch for "starts with" and an edit-distance pass (like `userSearch.js`) for small typos; then boosts for
popularity, recent activity, membership and friends' membership. `t/` → Tables only; `@` → people only (userSearch).
Private Tables and their posts are filtered out for non-members inside the query. (Atlas Search would give better
fuzzy matching but must be created in the Atlas UI; left as a later upgrade.)

## 5. Front end

Routes: `/discuss` (Home/Popular/All via `?feed=`), `/discuss/tables`, `/discuss/tables/new`, `/discuss/search`,
`/t/:handle`, `/t/:handle/about`, `/t/:handle/mod`, `/t/:handle/posts/:id`, `/t/:handle/posts/:id/comment/:cid`
(permalink and "continue this thread"), `/u/:username` (+ `?tab=`), redirects from `/discussion*`. Sidebar nav item
"Discussion" → `/discuss`.

New components (`client/src/components/discuss/**`): DiscussLayout (left nav: Home, Popular, All, Your Tables,
Browse, Create; right rail: trending, suggested, rules; mobile slide-out), FeedControls (sort + time + card/compact),
PostCard (card + compact), NewPostsPill, StartDiscussionBox, PostPage, PhotoViewer (full-screen, swipe),
CommentTree (path-based, collapse lines, [+]/[–], 8 levels, load more, permalink highlight; replaces the posting
Comments tree logic but reuses its composer pieces), BestAnswer, LockedNote, ShareMenu (crosspost, send to chat,
copy, Web Share), TablePage, TableHeader, TableAbout, CreateTableWizard (6 steps), BrowseTables, ModTools (queue,
log, bans, rules/labels, moderators), SearchBar (suggest dropdown, t/ and @ modes, recent), SearchResults (4 tabs),
ProfileActivity tabs, FollowButton, FollowList modal.
Reused: Avatar, Modal, Toast, States, Menu, FriendButton, VoteControl, ReportDialog, Markdown, MentionTextarea,
PhotoUploader, SpotLinkDialog / chat SpotPicker, SpotPhoto, ImageCropper, useSlidingIndicator, Segmented.
The thread form gets a required "Post to" field (joined Tables first, t/general) and uses that Table's labels.

## 6. Connections
- Spot posted → transaction creates the new_spot post → shows on Map, Discover, t/general (+ home Tables), the
  poster's profile (Spots and Posts) and search; Spot details shows its comments (same comments) and a
  "Discussions" list of threads linking the spot.
- Thread posted → its Table(s), Home feeds of members/followers/friends, linked spots' details pages, profile.
- Votes, comments, saves, shares, hides, follows, joins → Event log → For You and Discover signals.

## 7. Build order and agents

Stage 0 (in flight, finish first): Groups front ends (chat, groups pages, study features), posting Phase A
(backend + reusable UI pieces), then posting Phase B (13 categories/10 features, structured hours, 6-step spot form).
Phase B's POST /api/spots will call `createSpotWithPost()` (Agent 3 writes it; Phase B wires the "Also share to…"
step).

Stage 1 — Agent 1 alone: models, migrations, indexes, demo data skeleton, and the locked API types
(`server/src/discuss/contract.js` with JSDoc typedefs for PostCard, CommentNode, TableCard, ActivityItem, BlendCard).
Stage 2 — in parallel after the contract is locked:
- Agent 2: Tables, membership, moderation, mod log, admin extensions (back end).
- Agent 3: posts, comments (paths, sorts, best answer, lock), votes/saves/shares/hides/follows-post, crossposts,
  spot ↔ Discussion transaction, notifications.
- Agent 4: search + the For You pipeline + Hot/Rising/Top/Best + feeds endpoint + event logging.
- Agent 5: profiles activity, follows, privacy settings, people search hookup.
- Agent 6: front end: Discuss layout, feeds, post card, post page, comment tree, share menu, thread-form "Post to".
- Agent 7: front end: Tables (page, create, browse, mod tools), search bar + results, profile activity + follows.
Stage 3 — Agent 8: unit tests across modules + the 9 end-to-end flows of Part 13 with demo users; lead reviews,
resolves conflicts, runs everything, deploys.

## 8. Risks and open questions
1. **Transactions**: Atlas supports them; the in-memory test DB must run as a replica set for the spot↔post test
   (other suites stay as they are). Local dev uses Atlas, so transactions work there too.
2. **Shared database**: local dev and the live site use the same Atlas database, so demo Tables/posts appear live.
3. **Atlas M0 limits**: ~512 MB storage and one text index per collection — fine at demo scale; events, PostViews
   (30-day TTL) and realtime logs (72 h TTL) keep growth bounded.
4. **Search quality**: text indexes don't do fuzzy matching; small typos are handled by our own edit-distance pass on
   Table handles/names and people; post-body typos won't match until Atlas Search is set up.
5. **Comment downvotes**: allowed now (spec), replacing the posting spec's upvote-only rule.
6. **Posting Phase A overlap**: the simple /discussion pages being finished now are replaced; their reusable pieces
   (form, uploader, Markdown, votes, report, comments composer) are kept.
7. **Anonymous author lookup**: only site admins via the admin API (logged in ModAction with action
   `reveal_author`).
8. **Scale of the change**: ~8 agents plus the in-flight Groups and Posting work; I'll keep strict file ownership and
   deploy in slices (backend first, then pages), verifying each in a clean checkout like the earlier deploys.
