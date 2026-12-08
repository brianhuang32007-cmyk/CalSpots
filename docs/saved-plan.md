# Saved: plan

Status: APPROVED 2026-12-07 (go-ahead given). Decisions: Save + "Saved by me" go on the Map's spot search/list and Discussion search (no separate /search page in this work); recommendCount is skipped until a Recommend action exists; Saved stays in the main nav (drawer on phones); closed-spot notifications fire when an admin confirms closed or the poster deletes/hides the spot. This file is also the contract the build agents work from.

## 0. What exists today (merged, not duplicated)

| Existing | Where | What happens to it |
|---|---|---|
| `SavedSpot { user, spot, isDemo, timestamps }` | `server/src/models/Activity.js` | Migrated into the new `Save` collection; model removed after every caller switches |
| `SavedThread { user, thread, isDemo, timestamps }` (Discussion post saves) | `server/src/models/Post.js` | Migrated into `Save` (targetType `post`); model removed after callers switch |
| Comment saves | — | New (targetType `comment`) |
| `PUT/DELETE /api/me/saved/:spotId`, `GET /api/me/saved` | `routes/me.js` | Kept as thin aliases over the new API so old clients keep working |
| `POST/DELETE /api/posts/:id/save`, `/api/threads/:id/save` | `routes/posts.js`, `routes/threads.js` | Kept as aliases |
| `saved` flags in Discover cards, PostCards, profile tabs, chat spot cards | `recommend/*`, `lib/discussPosts.js`, `lib/profileActivity.js`, `lib/messages.js` | Renamed in responses to `isSaved` (old `saved` kept as an alias field during the transition); computed with one batch query per page via `lib/saves.js` |
| Save buttons | Discover `SpotCard`, Discuss `PostCard`/`PostBits`, Spot details, chat `SpotMessageCard` (`SaveButton`), Map preview popup | Replaced by one shared `<SaveButton>` |
| `privacy.showSaved` (default off) | `lib/settings.js` | Governs the "Maya and 2 friends saved this" line |
| Notification type `saved_spot_changed` | `lib/settings.js` (defined, unused) | Wired to hours/closed changes; new type `saved_spot_closed` |
| Recommendation pipelines | `recommend/` (Discover spots), `recommend/posts/` (Discussion) | Read saves through `lib/saves.js` |
| Saved page | `client/src/pages/Saved.jsx` (simple list) | Replaced by the new Saved page |

Gaps in the app the spec refers to (open questions, section 7): the standalone `/search` page doesn't exist yet (spot search lives on the Map; Discussion has its own search), and there is no "Recommended by" / recommend action anywhere.

## 1. Data model — LOCKED 2026-12-07 (as built by Agent 1; notes in 1.5)

### 1.1 Save (new collection `saves`, `server/src/models/Save.js`)
```
user: UserId, targetType: 'spot'|'post'|'comment', target: ObjectId,
note: String ≤ 200 (spots only; '' otherwise), collections: [CollectionId] (spots only),
createdAt, updatedAt, isDemo
indexes: { user, targetType, target } unique; { user, targetType, createdAt: -1 }; { targetType, target } (counts, friends line)
```
Saves are kept when the target is deleted/hidden/removed (the page shows a placeholder until the user removes it).

### 1.2 Collection (new, `server/src/models/Collection.js`)
```
user, name ≤ 40, description ≤ 300, coverSpot: SpotId|null, isPublic: false,
spots: [SpotId] (ordered; every spot here is also saved by the owner), spotCount (cached),
copiedFrom: CollectionId|null, createdAt, updatedAt, isDemo
indexes: { user, updatedAt: -1 }; { isPublic, updatedAt: -1 }
```
Collection membership is stored on both sides (`Save.collections` and `Collection.spots`) and written together so the Saved page filters and the collection order are both one query; `lib/saves.js` owns the writes.

### 1.3 Spot counters
`Spot.saveCount` (stored, updated on save/unsave/migration). The spec's `recommendCount` has no action behind it today — see open questions.

### 1.4 Migration (idempotent, `server/src/migrations/2026-12-saves.js`, run like the others)
Copy every SavedSpot → Save{spot}, every SavedThread → Save{post} (keep createdAt, isDemo), backfill `Spot.saveCount`; leave the old collections in place (read by nothing afterwards); a later cleanup can drop them.

### 1.5 As built (Agent 1)
- Files: `models/Save.js` (`SAVE_TYPES`, `NOTE_MAX` = 200), `models/Collection.js` (`COLLECTION_LIMITS`: name 40, description 300, 100 collections per user, 500 spots per collection), `Spot.saveCount` (min 0). Indexes exactly as 1.1 / 1.2.
- `lib/saves.js` is the only writer: `saveTarget`, `unsaveTarget`, `patchSave`, `isSavedMap`, `savedIdSet`, `savesForList`, `friendsSavedMap`, `counts`, `spotSaveRows` (read helper for the recommenders), `createCollection`, `updateCollection`, `deleteCollection`, `setCollectionSpots`, `copyCollection`, `loadCollection`, `ownCollection`, `collectionCards`, `insertSaves` / `insertCollections` / `deleteSavesWhere` (demo seeding and cleanup), `deleteSavesOf` (account deletion), `recount` (repairs saveCount and two-sided membership). `lib/savedList.js` reads: `listSaves`, `collectionItems`, `spotItems`.
- Saving needs access now: spots active and not hidden; posts visible and active; comments active, on a visible post, not by someone blocked. Unsave and PATCH work on placeholders too.
- Saving an item fires the same events as before: `save` / `unsave` for spots, and `post_save` (value 1 / 0) for posts.
- Deleting a spot or post no longer deletes other people's saves of it (`routes/spotWrites.js`, `lib/discussWrites.js`), so the Saved page can show a placeholder.
- Account deletion (`routes/me.js` deleteAccount) calls `deleteSavesOf`: every save and collection of the user goes, and saveCount drops. The data export now lists saved spots (with note and collection names), saved posts, saved comments and collections.
- Migration: on each server start (`lib/migrations.js`, which runs it once per process and once per migration-code hash) and from `npm run migrate`. Old rows are stamped `migratedAt` once copied, so a later run never brings back something the user unsaved. The old `savedspots` / `savedthreads` collections are otherwise untouched. The `SavedSpot` / `SavedThread` models are removed.

## 2. API (all signed in; owner-only; 404 for other people's private things) — LOCKED 2026-12-07 (as built; notes in 2.1)
- `POST /api/saves { targetType, targetId, collectionIds?, note? }` → 201 `{ save: SaveView }` (already saved → 200, same body; collections/note merged)
- `DELETE /api/saves/:targetType/:targetId` → `{ removed: true, collectionsRemovedFrom: n }` (response lets the client offer Undo with the same collections + note)
- `PATCH /api/saves/:targetType/:targetId { note?, collectionIds? }` → `{ save }`
- `GET /api/saves?type=spot|post|comment|posts_all&q=&category=&features=&open=now|late&maxMi=&table=&collection=&sort=&lat=&lng=&cursor=` → `{ items: SavedItem[], nextCursor }`
  - spot sorts: recent (default), closest, rating, name, open_first; post sorts: recent (default), newest, top
- `GET /api/saves/status?type=&ids=a,b,c` → `{ saved: { [id]: { note, collectionIds } } }` (≤ 100 ids)
- `GET /api/saves/counts` → `{ spots, posts, comments }`
- `GET /api/collections` → `{ collections: CollectionCard[] }` (mine) · `POST /api/collections { name, description, isPublic, spotIds? }` ·
  `GET /api/collections/:id` (owner, or anyone when public) · `PATCH` (name, description, coverSpotId, isPublic) · `DELETE` (doesn't unsave) ·
  `PUT /api/collections/:id/spots { add?: [id], remove?: [id], order?: [id] }` (adding auto-saves the spot) · `POST /api/collections/:id/copy` (public → my copy; saves the spots)
- `GET /api/users/:username/collections` → public collections only (blocked either way → 404)
- Rate limits: saves/unsaves 120 per 10 min, collection writes 60 per 10 min.
- Aliases kept: `/api/me/saved*`, `/api/posts/:id/save`, `/api/threads/:id/save`.
SavedItem = `{ kind: 'spot'|'post'|'comment', savedAt, note, collectionIds, available: bool, placeholder: null|'spot_unavailable'|'deleted'|'removed'|'no_access', spot?: DiscoverSpotCard, post?: PostCard, comment?: CommentItem }` — when unavailable, no content is returned (only id, kind, savedAt, placeholder).
Every list endpoint that returns spots/posts/comments adds `isSaved` (and for spots `saveCount` and, when allowed, `friendsSaved: { names: [≤ 2 first names], count }`).

### 2.1 As built (Agent 1)
- SaveView = `{ targetType, targetId, note, collectionIds, savedAt, updatedAt }`. `DELETE /api/saves/:type/:id` answers `{ removed, collectionsRemovedFrom, collectionIds, note, savedAt }`. Undo = `POST /api/saves` with those `collectionIds` + `note`; the spot goes back at the end of each collection.
- `collectionIds` that aren't the caller's own collections are ignored (no error). The answer lists the real ones, so an Undo still works after a collection was deleted.
- Notes or collections on a post or comment → 400 `spots_only`. A note over 200 characters → 400 with `fields.note`.
- `GET /api/saves`: `type` defaults to `spot`. `category` and `features` are comma lists of the shared keys. `maxMi` needs `lat` + `lng`. `table` takes a handle or an id. `limit` defaults to 30 (max 60). `cursor` is an offset into one list that covers all of the user's saves of that kind (up to 2000), so every sort and filter is exact. Bad values → 400.
- Sorting with nulls: `closest` without a location falls back to `recent`; for every sort but `recent`, placeholders come last. Filtered lists (q, category, features, open, maxMi, table) leave placeholders out.
- SavedItem as in 2: kind, id, savedAt, note, collectionIds, available, placeholder, plus spot / post / comment.
  - Unavailable items carry no content of the target. They do keep the owner's own note and collectionIds.
  - `post` is the Discussion PostCard and `comment` the CommentItem (`lib/discussPosts.js` postCards / commentItems), each with `isSaved: true`.
- `spot` SpotCard is the Discover card's `spot` object (photo, photos, avgRating, ratingCount, distanceMi, open, address, categoryOther, building, isNew), plus `lat`, `lng`, `isSaved` (and `saved`), `saveCount` and `friendsSaved: { names, count } | null`.
- Placeholder rules:
  - `spot_unavailable`: the spot was deleted, hidden or removed.
  - `deleted`: the post or comment is missing or deleted, or a saved comment's post was deleted.
  - `removed`: removed by moderators, or hidden after reports to someone who isn't the author or a moderator.
  - `no_access`: a private Table the user left, content by someone blocked either way, or anything the serializers drop.
- `friendsSaved.count` counts every friend who saved the spot and allows it (names included), so "Maya and 2 friends" means count 3.
- Collections:
  - CollectionCard = `{ id, name, description, isPublic, spotCount, cover: { spotId, name, category, photo } | null, coverSpotId, owner: { username, name, avatar }, isMine, copiedFrom, createdAt, updatedAt }`. The cover is `coverSpot` if it's still available, else the first available spot.
  - `GET /api/collections/:id` → `{ collection, items: SavedItem[], nextCursor }`, with the same filters as the list and `sort=custom` (collection order) as the default.
  - Anyone but the owner gets available spots only, with empty note / collectionIds / savedAt and `isSaved` for their own saves.
  - `PUT /:id/spots` applies add, then remove, then order. Unknown spots in `add` → 404 with `spotIds`. A collection that changed during a reorder → 409 `conflict`. Copy skips spots that are no longer available.
- `GET /api/users/:username/collections` lists public collections only. Blocked either way → 404; a profile set to "only me" → 403 `{ private: true }`.
- Rate limits, skipped in tests: 120 per 10 min per user for POST / PATCH / DELETE `/api/saves`; 60 per 10 min for collection writes.
- Aliases:
  - `PUT/DELETE /api/me/saved/:spotId` answer `{ ok, saved, isSaved }`. `GET /api/me/saved` keeps `{ spots }` and adds `note` and `isSaved`.
  - `POST/DELETE /api/posts/:id/save` and `/api/threads/:id/save` answer `{ saved, isSaved }`. `GET /api/threads?saved=1` reads the new saves.
  - PostCards keep `saved` and add `isSaved`. Spot details (`GET /api/spots/:id`) add `isSaved`, `saveCount` and `mySave: { note, collectionIds, savedAt } | null` (the viewer's own).
  - The profile Saved tab (`/api/users/:u/saved`) shows spots only, never notes; others see only active spots.

## 3. Section A — the Save feature

### 3.1 Shared state and component (client)
- `client/src/lib/saves.js`: one store (like `lib/notifications.js`) keyed `type:id` → `{ saved, note, collectionIds }`; `seed(items)` from any API response's `isSaved`; `toggle(type, id, { label })` optimistic with rollback + error toast; Undo toast on unsave (5 s, restores collections + note); "Saved" toast with "Add to collection" (spots) / "View saved" (posts, comments); signed-out → sign-in prompt, then the save is replayed after sign-in (pending save in sessionStorage); subscribers re-render everywhere at once.
- `client/src/components/saves/SaveButton.jsx` (LOCKED props):
  `<SaveButton type="spot|post|comment" id name initialSaved? size="sm|md" variant="icon|label|menuItem" placement? onChange? />`
  Outline bookmark ↔ filled (accent), label "Save"/"Saved" where room, aria-label "Save Moffitt Library" / "Remove Moffitt Library from saved", aria-pressed; long-press (mobile) or the small arrow (desktop, spots only) opens `SaveToSheet` (collections checklist, New collection, note). 44 px target.
- `SaveToSheet.jsx`, `CollectionPicker.jsx`, `NoteEditor.jsx` shared with Section B.

### 3.2 Placements (replace existing buttons; one component everywhere)
Discover spot cards (hover on desktop, always on mobile) + collection cards · Map pin preview + side panel + Map list rows · Spot details header next to Share (+ "Your note") · Discussion PostCard (all feeds, Tables, search results) · post page · each comment's "…" menu (variant menuItem) · Discussion search results · profile Spots and Posts tabs · group chat spot cards and shared post cards · notifications about new spots (Save action) · public collection pages.

### 3.3 Connections (server)
- `Spot.saveCount` maintained; Discover pipeline already treats saves as positive (similar source) — switch it to `lib/saves.js`; add a small boost for saved spots in Map search ranking; Discussion pipeline counts post saves (already a signal) — switch to `lib/saves.js`.
- "Maya and 2 friends saved this": friends whose `privacy.showSaved` is on; computed in batch per page.
- Filters: Map "Show only saved" (client toggle using the store + `GET /api/saves/status`), Discover/Map "Saved by me" chip (server filter).
- Notifications: `saved_spot_changed` when hours change (SpotEdit hours applied or poster PATCH hours) to savers (throttled 1/day/spot); `saved_spot_closed` when a closed report is confirmed (admin) or the spot is hidden/deleted; "new comments on a post you saved" only if the user also follows it — already the `followed_post_comment` path, so nothing new.

## 4. Section B — the Saved page
- Route `/saved` (Study spots · Posts tabs with counts), `/saved/collections/:id`, profile tab "Collections" on `/u/:username`.
- Study spots tab: views Grid (Discover photo cards, 3/2 columns), List (compact rows), Map (pins + my location + preview card); collections row ("All saved" + cover cards + New collection); search (name, building, category); filters (13 categories, 10 features, Open now, Open late, distance); sorts (Recently saved, Closest, Highest rated, Name A–Z, Open now first); card shows photo, name, category, rating, distance, open/closing, note, collections, saved date; actions Unsave (warns when in collections), Add to collection, Edit note, Share (group chat / friend / copy link), Directions.
- Posts tab: PostCards (card/compact from the Discussion setting), saved comments as comment cards (post title + Table, link to the comment permalink); filters All / Posts / Comments / by Table; search; sorts Recently saved / Newest post / Top; actions Unsave, Share, Open.
- Notes (spots, ≤ 200): on cards and on Spot details as "Your note" (owner only), edit/delete in both places.
- Collections: create (Saved page or Save-to sheet), page with cover/name/description/count + the same views/search/filters/sorts, rename, describe, change cover, privacy, drag to reorder, remove spots, share (chat card, Discussion card), delete (confirm; doesn't unsave). Public collections: profile tab, open by others, save single spots, "Save collection" (copy), Discover collection cards (a new blend source of popular public collections).
- Placeholders (B5) and empty states (B6) exactly as specified; never show content of posts the user can no longer access; anonymous stays anonymous.

## 5. Agents and order
Stage 1 — Agent 1 alone: `Save` + `Collection` models, migration, `lib/saves.js` (save/unsave/patch, batch `isSavedMap(viewer, type, ids)`, `friendsSavedMap`, counts), all `/api/saves*` and `/api/collections*` routes, aliases, switching every server caller from SavedSpot/SavedThread to `lib/saves.js`, demo data (saves, notes, 1–3 collections per demo user, some public), `server/tests/saves.test.js`. Locks this file's sections 1–2 ("LOCKED").
Stage 2 — parallel, after the contract is locked:
- Agent 2 (A, client): `lib/saves.js` store, SaveButton, SaveToSheet, sign-in replay, all placements in 3.2.
- Agent 3 (A, server): `isSaved` + `saveCount` + `friendsSaved` on every list endpoint, ranking boosts, "Saved by me" filters, notifications.
- Agent 4 (B, client): the Saved page (tabs, views, filters, search, sorts, placeholders, empty states).
- Agent 5 (B, client + small server pieces if missing): collections pages, notes UI, profile Collections tab, collection cards for chat/Discussion/Discover.
Stage 3 — Agent 6: tests across sections + the 8 end-to-end checks (API first, then browser on the live site); lead reviews, fixes conflicts, runs everything, deploys in verified slices.

## 6. Risks
- Many files touched by the migration of saves (≈ 15 server files); Agent 1 runs alone to avoid conflicts, after the current follow-up agent finishes.
- Shared database: the migration runs on the live data at the first deploy (idempotent, tested).
- Two-sided collection membership must stay consistent — only `lib/saves.js` writes it; a recount script fixes drift.
- `isSaved` on every list adds one batch query per page (indexed; fine).

## 7. Open questions
1. "Search" page: `/search` is still a placeholder. Plan: put Save + "Saved by me" on the Map's search/list (spot search today) and on Discussion search; a full Search page is a separate feature. OK?
2. "recommendCount" / "Recommended by": there's no recommend action in the app. Plan: skip it (keep saveCount); add it when a "Recommend" action exists. OK?
3. Mobile nav: there's no bottom bar; Saved stays in the main nav (drawer on phones). OK?
4. "A spot you saved is marked closed": closed reports are stored as pending suggestions with no admin review yet. Plan: notify savers when an admin confirms closed (add a small admin action on the existing /admin/reports page) and when the poster deletes/hides the spot.
