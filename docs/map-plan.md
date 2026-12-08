# Map page revamp: plan

Status: APPROVED 2026-12-07. Decisions: tiles = MapTiler (Dataviz light + a dark style; user creates the key, restricts it to the site's domain, adds VITE_MAP_TILE_KEY in Vercel; OSM tiles until then); directions = OpenRouteService (user creates the key and adds ORS_API_KEY in Vercel; straight-line estimate + Apple/Google links until then); admins promote from a button on Spot details; non-seed spots with createdBy null count as community; remove the two crowd-adjacent copy lines (discussContent.js ~80 and ~84) and rewrite the 'mostly empty' demo post as a non-crowd update; walk circles use 80 m/min; the Near origin resets each visit; default source = All. Coordination: the Saved feature is being built in parallel — Map Agent 4 places the shared SaveButton (from Saved Agent 2) in the new map preview card; Saved agents don't edit Home.jsx/SpotMap.jsx. Owner: lead. Once approved, sections 1 to 3 are LOCKED first and this file is the contract the build agents work from.

Four changes: (1) the Map's left panel resizes, collapses and closes; (2) the map is better for browsing (area loading, clustering, tap a spot or a place, nearby search, directions, tiles); (3) spots are Official (built in) or Community (posted by students) with an "Official" tag everywhere; (4) every crowd, busyness and check-in feature is removed. Keeps Leaflet + OpenStreetMap data, Express + MongoDB, `client/src/styles/calspots.css` tokens and DESIGN.md. Saves are being refactored by another agent: this plan only reads `lib/saves.js`, `lib/savedList.js`, `routes/saves.js`, `SaveButton` and never changes the save model.

## 0. What exists and is reused

| Existing | Where | What happens to it |
|---|---|---|
| Map page: list panel (title, "Distances from", search, Nearby/Open late toggle, 11 chips, kind select, list) + `SpotMap` | `client/src/pages/Home.jsx` (280 lines), `components/SpotMap.jsx` (216) | Home is split: state moves to `lib/useMapQuery.js`, panel to `components/map/*`. SpotMap keeps pinch zoom, FlyTo, live dot, theme classes |
| `.explore` grid (408px list + map), `.map-controls` (top right), `.live-share` (bottom center), `--z-map-overlay: 10` | `styles/calspots.css` 527, 1211, 1499-1566; `styles/live-location.css` 35 | Grid replaced by a flex layout driven by `--panel-w`; new `styles/map.css` holds panel, pill, sheet, place card |
| Client-side filtering of all spots (`GET /api/spots`, limit 500, no params) | `Home.jsx` 98-119, `routes/spots.js` 27 | Server does bbox + filters; client keeps `matchesFilters` for already-loaded sets (Saved, Discover) |
| `matchesFilters`, `spotOpenState`, `milesBetween`, `FEATURES`, `CATEGORIES`, `migrateFilter` | `client/src/lib/spots.js`, `shared/taxonomy.js` | Reused unchanged; `lib/hours.js` `openStatus` does the same on the server |
| `settings.map.sources: 'all'\|'seed'\|'student'`, `mapStyle`, `defaultFilters`, `hideClosed`, `sortBy`, `units`, `zoom`, `center` | `server/src/lib/settings.js` 96, 184; `pages/settings/MapSection.jsx` 58 | `sources` values renamed; becomes the remembered source choice and default |
| Nominatim reverse + search, 1 req/s queue, cache, User-Agent | `server/src/lib/geocode.js` (`reverseGeocode`, `searchPlaces`), routes `GET /spots/address`, `/spots/geocode` | Reused by `/api/places/*`; the new place routes get their own rate limit |
| `AddressSearch`, `PinMap`, `useNearby`, post form with pin | `components/spots/AddressSearch.jsx`, `PinMap.jsx`, `useNearby.js`, `PostSpot.jsx`, `LocationPicker.jsx` | AddressSearch is reused by the "Near:" chip; "Add a spot here" opens `/post?lat=&lng=&place=` (PostSpot reads the params) |
| Spot fields `building`, `floorOrRoom`, `address`, 2dsphere index | `models/Spot.js` | "Spots inside" is `building` name match + 60 m radius; no new data model |
| Group session pins with always-visible time label | `components/chat/study/mapSessions.jsx`, `.pin--session` in `styles/chat-study.css` 428-451 | Label hidden by default (calendar icon only) |
| Live location share (bottom center) | `lib/liveLocation.js`, `.live-share` | Kept (not a busyness feature). Moves to bottom right so it never sits under the bottom sheet or preview card |
| Spot shape builders: `Spot.toPublic`, `messages.spotLite`, `savedList.spotCard`, `discussPosts.spotCardRef`/`spotRef`, `recommend/selector.js` + `recommend/index.js` card, `profileActivity` spots | server | Each adds `isOfficial` (section 2.2) |
| Spot name rendering | `SpotRow.jsx`, `discover/SpotCard.jsx` 117, `chat/study/{SpotPicker.jsx 124, SpotMessageCard.jsx 68}`, `discuss/PostBits.jsx` `NewSpotCard`, `spots/SpotDetailsView.jsx` 72, `posts/bits.jsx` 55/66, `posts/{Comments,CommentTree}.jsx`, `groups/info/SharedContent.jsx` 82 | Each renders `<SpotBadge>` (section 4) |
| Admin role (`User.role === 'admin'`), `npm run make-admin`, `routes/admin.js` | server | Admin promote endpoint lives here |
| Migrations runner `lib/migrations.js`, `server/src/migrations/`, `npm run migrate` | server | New `2026-12-source.js` and `2026-12-crowd-removal.js` |

## 1. Data model (LOCKED first, Agent 1)

### 1.1 `Spot.source`
`enum: ['official', 'community']`, default `'community'`. Also add `Spot.promotedAt: Date|null` and `promotedBy: User|null`.
- Transition aliases: a setter and a `normalizeSource(v)` helper in `shared/spotSource.js` map `seed -> official` and `student -> community`; `null/undefined` counts as community, except inside seed.js, whose sync filter (`seed.js` 134, `{ $in: ['seed', null] }`) treats null as a seed spot. Every reader uses `isOfficialSource(s.source)` (true for `official` and `seed`) and every query uses `SOURCE_OFFICIAL = { $in: ['official','seed'] }` / `SOURCE_COMMUNITY = { $in: ['community','student', null] }` until the migration has run everywhere. The Mongoose enum accepts all four values during the transition (`ALIASES` listed in `shared/spotSource.js`); `toPublic()` always emits the new names. A cleanup commit (after one deploy) drops the aliases and narrows the enum.
- Index `{ source: 1, status: 1 }` for the Official/Community counts; keep `location` 2dsphere.

### 1.2 Migration `server/src/migrations/2026-12-source.js` (idempotent)
`updateMany({ source: { $in: ['seed', null] }, createdBy: null }, { $set: { source: 'official' } })`; `updateMany({ source: { $in: ['student', null] } }, { $set: { source: 'community' } })`; a seed-named spot that has a `createdBy` stays community. `seed.js` then writes `official` and its sync filter becomes `source: SOURCE_OFFICIAL`. The boot-state check (`lib/bootState.js`, test `boot-state.test.js` 39) is updated to match.

### 1.3 Who can set it
- `POST /api/spots` (`routes/spotWrites.js` 134) hardcodes `source: 'community'`; `spotData` is stripped of `source`, `isOfficial`, `promotedAt` (zod `.strip()` plus a test that `{ source: 'official' }` in the body is ignored). `lib/discussSpots.js` 118 defaults to `community`; only `seed.js` and the demo generators pass `official`.
- `PATCH /api/spots/:id` and `POST /api/spots/:id/edits` never touch `source`.
- Admin: `POST /api/admin/spots/:id/promote` and `POST /api/admin/spots/:id/demote` (`routes/admin.js`, `requireAdmin`) set `source`, `promotedAt`, `promotedBy` and return `{ spot: SpotCardLite }`. A promoted spot keeps `createdBy` ("Posted by" is not shown once official). A small "Make official" / "Make community" button shows on Spot details for admins only (`SpotDetails.jsx`). Seed sync never overwrites a spot with `communityEditedAt` (existing rule) or one promoted by hand (`promotedAt` set): seed only manages spots whose names it ships.

### 1.4 Crowd removal data
`2026-12-crowd-removal.js`: `$unset` `settings.privacy.showCheckIns` and `settings.notifications.crowd_alerts` on every user (zod schemas are `.strict()` so a stored unknown key would fail validation), delete `Notification` docs of type `crowd_alerts`, re-label Post docs whose Table label key is `crowd` to `spot_update` (Table `labels` arrays and `Thread.label`). Defaults in `lib/settings.js` stop producing them.

## 2. API contract (LOCKED first, Agent 1)

### 2.1 Spot shape (every endpoint that returns a spot)
Adds `isOfficial: boolean` next to `source` (`'official'|'community'`). Where `source` is already emitted (`Spot.toPublic`, `recommend/selector.js` 30, `recommend/index.js` 124) the card gains `isOfficial` and drops the confusing name collision with the recommender's own `source` field (that one is the *reason* source: friends, popular...; leave it, it is not `Spot.source`). Builders to change: `models/Spot.js` toPublic (line ~120), `lib/messages.js` `spotLite` (66), `lib/savedList.js` `spotCard` (106), `lib/discussPosts.js` `spotCardRef` (206) and `spotRef`, `lib/profileActivity.js` `ownSpotsSource`/`savedSpotsSource` (193, 248), `recommend/selector.js` + `recommend/index.js`, `lib/discussSearch.js` spot results, `routes/discover.js`. Test: a contract test iterates every spot-returning route and asserts `typeof isOfficial === 'boolean'`.
Notifications that mention a spot (`notify.js` callers: `discussWrites.js` 403, `spotWrites.js` 251, saved-plan `saved_spot_*`) store `spot: { id, name, isOfficial }` on the Notification; `NotificationBell.jsx` shows `SpotBadge` after the title when set.

### 2.2 `GET /api/spots` (replaces the 500 cap)
Query: `bbox=west,south,east,north` (optional; omitted = campus box `AREA`), `source=all|official|community` (default `all`), `category=` (comma), `features=` (comma, same keys as `shared/taxonomy.js`), `open=now|late` (omitted = any), `q=`, `lat`, `lng` (origin for distance), `radius=` (meters, circle around lat/lng; used by the walk-time filter), `sort=closest|rating|reviews|newest|name` (default closest when lat/lng else newest), `limit` (default 300, max 500).
Response: `{ spots: SpotMapItem[], counts: { all, official, community }, truncated: bool, origin: {lat,lng}|null }`.
`SpotMapItem = { id, name, category, categoryOther, features, lat, lng, address, building, floorOrRoom, photo, avgRating, ratingCount, isOfficial, source, distanceMi, walkMin, open: { status, label, closesSoon, openLate, open24h, closesAt }, isNew, createdAt, isSaved }`.
`counts` ignore the `source` param (so the control can show "All 64 · Official 38 · Community 26") but respect bbox, category, features, open, q. Uses `$geoWithin $box` and `$geoNear` when `radius` is set, then `openStatus()` per spot (hours are computed in JS today, so `open=` filters after the query; fine at <= 500). Hidden/removed spots excluded via `ACTIVE`. Old callers (no params) still get all active spots plus `counts`.

### 2.3 Places
- `GET /api/places/reverse?lat=&lng=` (auth) -> `{ place: { name, kind: 'building'|'amenity'|'street'|'area'|'none', address, osmType, osmId, lat, lng, inArea } }`. Server-side Nominatim via `lib/geocode.js` (new `reversePlace()` returning the structured name, not just the address string), cached 24 h keyed at 4 decimals, User-Agent already set, 30 per minute per user, 1 req/s global queue kept. 400 on bad coordinates; `kind: 'none'` instead of an error when nothing is found. Outside the Berkeley box it still answers but `inArea: false`.
- `GET /api/places/spots?lat=&lng=&radius=&building=&osmId=&limit=` (auth optional) -> `{ inside: SpotMapItem[], near: SpotMapItem[], place: { name } }`. `inside`: active spots whose `building` equals `building` (case-insensitive, aliases from a small `lib/buildingAliases.js` such as "Doe" = "Doe Library", "Moffitt" = "Moffitt Library") and sorted by `floorOrRoom`; `near`: `$geoNear` within `radius` (default 400 m, max 2000) excluding `inside`, closest first, with `distanceMi` and `walkMin`. Doe Library -> Main Stacks, North Reading Room, Morrison with their floors comes from seed `building`/`floorOrRoom`; Agent 1 checks the seed data actually has those fields set for those spots and fills gaps in `seed.js`.
- `GET /api/places/search?q=` (auth) -> `{ results: [{ name, address, lat, lng, kind: 'spot'|'place' }] }`: spots by name first (same text match as the Map search), then `searchPlaces()` (existing Berkeley-box Nominatim search, 60 per minute). The spot-form route `/spots/geocode` stays.

### 2.4 `GET /api/directions?fromLat=&fromLng=&toSpotId=` (auth; or `toLat/toLng` for a dropped pin)
Response: `{ mode: 'walking', source: 'route'|'estimate', distanceM, durationS, geometry: [[lat,lng],...] , from, to, appleUrl, googleUrl, attribution }`.
`source: 'estimate'` = straight line, distance x 1.3 at 4.8 km/h, geometry is the two points, when `ORS_API_KEY` is missing, ORS errors, times out (5 s) or the points are > 25 km apart. Never a 5xx for routing failures. Cached 10 minutes by rounding both ends to 5 decimals (in-memory LRU of 500). Rate limit 20 per minute per user. `appleUrl = https://maps.apple.com/?daddr=lat,lng&dirflg=w`, `googleUrl = https://www.google.com/maps/dir/?api=1&destination=lat,lng&travelmode=walking`; the client builds the same links itself when the request fails entirely.

### 2.5 Source filter on the other endpoints
`source=all|official|community` added to: Discover (`routes/discover.js` + the `recommend` query: candidate filter before scoring; `recommend/sources.js` 179 `includeSeed` check uses `isOfficialSource`), Discussion search spot results (`lib/discussSearch.js`), and `GET /api/saves?type=spot&source=` (read-only: filter added in `lib/savedList.js` `spotFilters`; coordinate with the saves agent, do not touch `Save` itself). The Map search is `GET /api/spots?q=`.
`Persistence: the last source choice is `settings.map.sources` (values `all|official|community`), saved with the existing settings PATCH; zod enum updated (`settings.js` 96, 184, with preprocess `seed->official`, `student->community, both->all` so old clients and stored values still parse).

## 3. Panel layout rules (LOCKED first, Agent 3)

Component names and files: `components/map/ResizablePanel.jsx` (handle, keyboard, animation, a11y), `lib/usePanelState.js` (state + localStorage), `components/map/MapPanel.jsx` (header, source segmented, search, FiltersPopover trigger, quick chips, active chips, list), `FloatingSearchPill.jsx`, `FiltersPopover.jsx`, `MapBottomSheet.jsx`, `PlaceCard.jsx`, `SpotPreviewCard.jsx`, `DirectionsLayer.jsx`, `ClusterLayer.jsx`, `NearChip.jsx`, `WalkRadius.jsx`, `SourceFilter.jsx`, `styles/map.css`.

### 3.1 State
`usePanelState()` -> `{ mode: 'open'|'collapsed'|'closed', width, setWidth, open(), collapse(), close(), toggle(), reset() }`. Persisted in `localStorage['calspots.map.panel']` = `{ mode, width }` inside try/catch (private mode safe); default `{ open, 380 }`. "Per user" = key suffixed with the user id (`calspots.map.panel.<id>`). `lastOpenWidth` is kept so "Show list" restores it. The mobile sheet height (`peek|half|full`) is separate, not persisted.
Constants: `MIN=300`, `DEFAULT=380`, `MAX=min(window.innerWidth*0.5, 720)` recomputed on window resize (a stored width above the new max is clamped, not lost), `COLLAPSED=56`, `STEP=16` (Shift = 48), `CLOSE_THRESHOLD=MIN-60` (dragging left past 240 px closes). Pressing the collapse button when already collapsed closes it.

### 3.2 Layout (desktop >= 768 px)
`.explore` becomes `display:flex`; panel `flex: 0 0 var(--panel-w)`; map `flex:1; min-width:0`. `--panel-w` is set on `.explore` (380px / 56px / 0px) and animates with `transition: flex-basis 180ms ease-out` (off for `data-reduce-motion` and `prefers-reduced-motion`, and off while dragging). During a drag, width is written to the CSS variable directly in `requestAnimationFrame`, and committed to state on pointerup. A `ResizeObserver` on the map container calls `map.invalidateSize({ pan: false })` and then re-centers on the stored center with `map.setView(center, zoom, { animate: false })` so the same point stays in the middle; also called at `transitionend`.
Handle: sits on the panel's right edge, `role="separator" aria-orientation="vertical" aria-valuemin=300 aria-valuemax aria-valuenow aria-label="Resize list" tabindex=0`; visible bar 8 px wide (4 px line, `--color-border`, hover/focus `--color-accent-text`-tinted) with a 3-dot grip in the middle; an invisible 24 px hit area centered on the edge (`::before`, inset -8 px). `cursor: col-resize`. Pointer events with `setPointerCapture` (works for mouse, pen, touch on tablets); double-click -> 380; ArrowLeft/Right = +-16, Home/End = min/max; Escape cancels a drag. Dragging below `CLOSE_THRESHOLD` shows the panel snapping shut on release. The handle never overlaps content: it lives in the panel's own 8 px right gutter (panel padding-right accounts for it).
Panel header: title "Study spots" (display-20, not 28), collapse button (`ChevronLeft`, visible label "Hide list" on >= 1024 px, aria-label always, tooltip "Hide list ([)"). The "Distances from" line is replaced by the Near chip.
Collapsed strip (56 px): vertical stack of 44 px icon buttons (Search, Filters with count dot, List), a `ChevronRight` "Show list" at top. Clicking Search/Filters/List expands to the last width and focuses the target. Closed (0 px): the pill appears.
Shortcut `[` toggles the panel: open -> closed, closed -> open at the last width (collapse is button-only). It is ignored while an input, textarea, select or contenteditable has focus or a modifier key is down. Registered in `KeyboardShortcuts.jsx`, listed in its help dialog.

### 3.3 Map overlays: which corner each control lives in (nothing overlaps)
All overlay containers are children of `.explore__map` (not of the Leaflet container, so they are not clipped by its `isolation: isolate`); coordinates are relative to the map area, which already excludes the panel, so the panel can never cover them.
| Corner | Control | z-index token |
|---|---|---|
| Top left | `FloatingSearchPill` (only when closed; 360 px max, `calc(100% - 96px - controls)` min) | `--z-map-ui: 20` |
| Top right | Zoom + Locate (`.map-controls`), 44 px buttons; "Search this area" is centered at the top, `left:50%`, offset 16 px, hidden while the pill is wider than 50% of the map (it moves under the pill on narrow maps) | `--z-map-ui: 20` |
| Bottom left | Leaflet attribution (kept, OSM + tile provider) and the scale; also the "Near" distance circle legend | Leaflet default (800) lowered to 15 |
| Bottom right | Live location share button (moved from bottom center) | `--z-map-ui` |
| Bottom center | nothing | |
| Selected spot / place | `SpotPreviewCard` and `PlaceCard`: anchored beside the pin using a Leaflet `Popup` today (`SpotMap.jsx` Popup, `cs-popup`); moved to a fixed overlay at the bottom left of the map (16 px inset, 360 px wide, above the attribution by 24 px) when the panel is closed or the map is narrower than 720 px so it never covers the pill, controls or the pin | `--z-map-card: 30` |
| Mobile | `MapBottomSheet` (bottom), Search + Filters float at top, controls top right under them, live-share above the sheet's peek line | sheet `--z-map-sheet: 40` |
Layer order (low to high), extending DESIGN.md's rule: tiles < route + radius circle < pins < clusters < session pins < `--z-map-ui` 20 < preview/place card 30 < bottom sheet 40 < page sticky header 100 < Filters popover 200 (rendered in a portal at `document.body` so `overflow:hidden` on the map never clips it) < modal 300 < toast 400. Leaflet's own panes stay inside the map's isolated stacking context. `Controls` gets `L.DomEvent.disableClickPropagation` (already) and a `useMapOverlayInsets()` hook returns the safe insets used for `map.panInside`/`fitBounds` padding (`paddingTopLeft` = card width when the card is open) so a selected pin is never hidden behind a card.

### 3.4 Mobile (< 768 px)
No handle. `MapBottomSheet` with snap heights: peek 96 px (shows "38 spots" count + handle), half 50dvh, full `100dvh - topbar`. Drag the top handle (pointer events, velocity snap, `touch-action: none` on the handle only); the list scrolls inside only at `full` or `half`. Swiping down to peek gives the full map. A tapped spot opens the sheet at half with the preview; "Search" + Filters (the `FloatingSearchPill` in its mobile variant, always visible) float at top. 44 px targets; `env(safe-area-inset-bottom)` padding; sheet respects the on-screen keyboard through `visualViewport`.

### 3.5 Panel content
Order: header; `SourceFilter` segmented control (uses `.segmented.slide-ind`, counts "All 64 · Official 38 · Community 26", counts in `label-12`); search box; `NearChip` ("Near: Doe Library", click opens a menu: My location, search an address/building, Drop a pin); one scrollable row of quick chips (Open now, Silent, Outlets, Wi-Fi, Open late); `Filters` button with count opening `FiltersPopover` (desktop popover; bottom sheet on mobile) with Category (select), Features (the 11 chips), Hours (Open now, Open late), Walk time (Any, 5, 10, 15, 20 min), Source, Sort (Closest, Highest rated, Most reviewed, Newest, Name A-Z) and Apply/Clear; removable active-filter chips with "Clear all"; sticky list header (count + sort label, `position: sticky; top: 0`) above a scroll area (`overflow-y: auto; min-height: 0`); `SpotRow` list. Silent/Talking allowed exclusion kept via `pickFeatures`. "Open late" leaves the `SORTS` toggle (`Home.jsx` 18-21) and becomes a filter key; `settings.map.defaultFilters` already supports `open_late`. Hover a row -> `hoverId` highlights the pin (`.pin.is-hover`); click a pin -> `scrollIntoView({ block: 'nearest' })` on the row + `.is-selected` flash (150 ms, skipped under reduced motion).
Empty/loading/error: "No spots here yet. Add one?" (action: `/post?lat&lng`), skeleton rows, "Couldn't load spots" with Retry; the list always follows the visible area plus filters.

## 4. SpotBadge and every Official placement

`client/src/components/SpotBadge.jsx`: `<SpotBadge isOfficial size="sm|md" />` (props: `isOfficial: boolean` required, `size`, `showTip` default true, `className`). Renders nothing when false. A pill, `--color-blue` fill with white text, 11/12 px Inter Medium, text "Official", `flex: none; white-space: nowrap` so it never wraps; the name next to it uses `.truncate` so only the name shortens. Tooltip + tap: a button-like `<span role="button" tabindex=0>` opening a small popover "Official spot: added and checked by the CalSpots team." (portal, flips at edges, closes on Escape/outside tap; `aria-describedby` for the tooltip text). `SpotNameLine` helper (`<SpotName name isOfficial />`) gives the common `name + badge` row so each placement is a one-line change. Map pin variant is not this component: `categoryIcons`/`pinIcon` in `SpotMap.jsx` adds a 8 px gold-ringed dot at the top right of the pin (`.pin__official`), with `aria-label` "Official" in the marker title. Community: nothing, except Spot details shows "Posted by @username" in its place.
Placements (file -> change):
1. Map pins: `components/SpotMap.jsx` `pinIcon()` and `.pin--official` in `styles/map.css`
2. Map list: `components/SpotRow.jsx` (line 11)
3. Map preview card + panel preview: `components/map/SpotPreviewCard.jsx` (replaces `Home.jsx` `preview`)
4. Place card "Spots near here / inside": rows reuse `SpotRow`
5. Discover cards: `components/discover/SpotCard.jsx` (117), `FeedCards.jsx` if it prints names
6. Search results + suggestions: Map search dropdown in `components/map/SearchSuggest.jsx`; `components/discuss/search/*` spot results (`DiscussSearch.jsx`)
7. Spot details header: `components/spots/SpotDetailsView.jsx` (72); admin Make official button in `pages/SpotDetails.jsx`; also `SpotShareDialog.jsx` title
8. Saved page cards and collections: `pages/Saved.jsx` and its card components (saves agent owns the file; request one line `<SpotBadge isOfficial={spot.isOfficial} />` after merge)
9. Discussion: `discuss/PostBits.jsx` `NewSpotCard` (spot from `spotCardRef`); `posts/bits.jsx` 55/66 (spot link chip); `posts/Comments.jsx` 392 and `CommentTree.jsx` 550 (attached spot); `posts/SpotLinkDialog.jsx` results; `discuss/PostCard.jsx` if it renders spot names; `spots/SpotTalk.jsx`
10. Group chat: `chat/study/SpotMessageCard.jsx` (68), `chat/study/SpotPicker.jsx` (124), `groups/info/SharedContent.jsx` (82), `groups/HomeSpotPicker.jsx`, `chat/study/mapSessions.jsx` popup spot line
11. Profiles: spots tab and saved tab (`pages/PublicProfile.jsx`, `ProfileTabs.jsx`, `discuss/profile/ProfileActivity.jsx`)
12. Notifications mentioning a spot: `components/NotificationBell.jsx` (needs `n.spot` from 2.1)
13. Settings: `pages/settings/MapSection.jsx` copy "Official spots are ... Community spots are posted by students." with values renamed
14. Post form success and preview cards: `spots/PostSuccess.jsx`, `PreviewStep.jsx` (always community, no tag)
Test: `client/src/components/SpotBadge` unit test, plus a server contract test (2.1); Agent 7 greps for `spot.name` renderings not next to a badge.

## 5. Map features (Agent 4: browsing, Agent 5: nearby, directions, tiles)

### 5.1 Browsing (Agent 4)
- `lib/useMapQuery.js`: holds filters, source, sort, near origin, `bbox`; fetches `GET /api/spots` debounced 300 ms after `moveend`, with `AbortController`; keeps the previous list dimmed. First load uses campus bounds (or user location if allowed and `settings.map.center === 'location'`). "Search this area" shows after a user move > 25% of the viewport or zoom change; clicking it sets `bbox` (auto-loads on first render and on filter changes; the button avoids the list jumping while panning).
- Pin states: `pinIcon(category, { selected, hover, closed, official })`: closed = `opacity: .55`, selected = larger (scale 1.25) + gold fill (existing selected style), official = mark. Closed state from `open.status === 'closed'`.
- Session pins: calendar-icon-only at zoom < 16; label shown at zoom >= 17, on hover/focus, or when tapped (popup keeps the full text). Offset 18 px up/right of the spot pin so it never covers it; `zIndexOffset` below spot pins.
- Clustering: `ClusterLayer.jsx` wraps `leaflet.markercluster` (see 5.5); numbered bubbles in Berkeley Blue (navy fill, white number; gold ring for clusters that contain the selected spot), `maxClusterRadius: 50`, `disableClusteringAtZoom: 17`, `spiderfyOnMaxZoom`, `chunkedLoading`, animations off under reduced motion. Selected pin is rendered outside the cluster group so it never hides.
- Tap spot: desktop -> `SpotPreviewCard` (anchored via popup; fixed card in the rules of 3.3), content: cover photo, name + SpotBadge, category, rating + count, distance + walk time, open/closed + closing time, feature tags, buttons Directions, Save (`SaveButton` from the saves agent), Share (`SpotShareDialog`), View details (primary, coral). Mobile -> sheet at half.
- Tap empty map (or a building) -> `PlaceCard`: place name from `/api/places/reverse` (skeleton while loading, "Dropped pin" on none), "Spots near here" (3 closest + "See all N in the list"), "Spots inside" when `/places/spots` returns `inside` (grouped by floor), "Add a spot here" -> `/post?lat=&lng=&place=`. Long-press (touch, 500 ms, `contextmenu` suppressed on touch) and right-click (`contextmenu` event) do the same and show a temporary drop pin. A dropped pin can become the Near origin.
- Locate: centers + blue dot (`youIcon`/`liveIcon` exist), the "Near" origin switches to My location.

### 5.2 Near chip, distance, search (Agent 5)
`NearChip` state `{ kind: 'default'|'me'|'place'|'pin', label, lat, lng }`, default Doe Library (`DOE_LIBRARY` in `lib/spots.js`); replaces `Home.jsx` `origin`/`distanceNote`. Search box (`SearchSuggest.jsx`) debounced 250 ms, calls `/api/places/search`; picking a spot selects it, picking a place sets Near, `flyTo`s there and lists spots near it. Walk-time filter 5/10/15/20 min (radius = min x 80 m/min = 400/800/1200/1600 m) draws a `Circle` (`WalkRadius.jsx`, navy 2px stroke, 6% fill) and passes `radius` to `/api/spots`; "Any" removes it. Sorting by distance uses the Near origin; `walkMin = ceil(distanceM / 80)`.

### 5.3 Directions (Agent 5)
`DirectionsLayer.jsx`: `Polyline` (navy 5 px, white casing), fit bounds with panel/card insets, summary in the preview card ("12 min walk · 0.6 mi"), "Open in Apple Maps" and "Open in Google Maps" buttons (plain `<a target=_blank rel=noopener>`), a "Straight-line estimate" note when `source: 'estimate'`. From = Near origin if `me`, else user position, else Doe Library with a prompt "Choose where you're starting". Server module `server/src/lib/directions.js` (ORS `foot-walking` `POST https://api.openrouteservice.org/v2/directions/foot-walking/geojson`, `Authorization: ORS_API_KEY`, 5 s timeout, LRU cache 10 min), route in `routes/places.js` (new file for `/places/*` and `/directions`), mounted in `app.js`. ORS free tier limits (about 2000 requests per day, 40 per minute) are why we cache and rate-limit.

### 5.4 Tiles (Agent 5)
`client/src/lib/mapTiles.js` reads `VITE_MAP_TILE_URL` (template with `{z}/{x}/{y}` and optional `{key}`), `VITE_MAP_TILE_KEY`, `VITE_MAP_TILE_URL_DARK`, `VITE_MAP_TILE_ATTRIBUTION`; with nothing set it uses `https://tile.openstreetmap.org/{z}/{x}/{y}.png` (development only: OSM's usage policy forbids heavy production use and requires a valid Referer). Production: MapTiler (`https://api.maptiler.com/maps/dataviz/{z}/{x}/{y}.png?key={key}`, "Dataviz" is the muted one; dark: `dataviz-dark`) or Stadia Maps (`alidade_smooth` / `alidade_smooth_dark`, key as `?api_key=`). Both are free-tier with OSM data; attribution always includes "(c) OpenStreetMap contributors" plus the provider's link (required by both). Dark appearance uses the dark URL when set, else today's CSS filter (`spot-map--dark`). The key is public by nature (shipped to the browser): restrict it by allowed domain in the provider dashboard. Keys must be created by the user (section 8). `.env.example` files updated: `server/.env.example` gets `ORS_API_KEY=`; new `client/.env.example` gets the four `VITE_MAP_TILE_*` vars.

### 5.5 Clustering library choice
**leaflet.markercluster** (used through our own 40-line `ClusterLayer` using `useMap`, not `react-leaflet-cluster`). Why: our pins are `L.divIcon` markers with React popups and a selected/hover state; markercluster handles divIcon markers, spiderfy for stacked spots in one building (Doe has several), animated split on zoom and chunked loading with no custom rendering code. `react-leaflet-cluster` is a thin wrapper that lags react-leaflet majors (we are on v5), so a small own wrapper avoids a peer-dependency fight. `supercluster` is faster for 100k points but gives only data (we would write marker rendering, spiderfy and animation ourselves); we load at most 500 spots per area, so speed is not the constraint. Cost: about 35 kB and its CSS (restyled in `map.css`).

## 6. Remove crowd, busyness and check-ins (Agent 6)

Verified by the grep for `crowd|busy|check-in|checkIn|StudyingNow|showCheckIns`. Remove or change:
| File:line | Change |
|---|---|
| `server/src/lib/settings.js:7` | drop `'crowd_alerts'` from the notification types list |
| `server/src/lib/settings.js:29` | drop `showCheckIns: false` default |
| `server/src/lib/settings.js:54` | drop `crowd_alerts: channel(false, false)` |
| `server/src/lib/settings.js:136` | drop `showCheckIns: bool` from the privacy schema (strict, so the migration in 1.4 must run first; also add a `preprocess` that deletes the two keys from stored objects so old docs still load) |
| `server/tests/settings.test.js:128` | remove the `crowd_alerts` delivery assertion; add: settings with old keys parse and are cleaned |
| `client/src/pages/settings/NotificationsSection.jsx:27` | remove the "Crowd alerts for my saved spots" row |
| `client/src/pages/settings/PrivacySection.jsx:184` | remove the `pa-checkin` ToggleRow |
| `client/src/pages/PublicProfile.jsx:215` | remove `<StudyingNow profile={profile} />` |
| `client/src/pages/PublicProfile.jsx:322-329` | delete the `StudyingNow` component and its comment |
| `server/src/demo/discussContent.js:17` | remove `{ key: 'crowd', name: 'Crowd report' }` from `UPDATE_LABELS`; add `{ key: 'spot_update', name: 'Spot update' }` if not present |
| `server/src/demo/discussContent.js:555` | `label: 'crowd'` -> `label: 'spot_update'`; the post "MLK Union 2nd floor tables mostly empty right now" is itself a how-busy report, so reword to a hours/closure-type update (for example "MLK Union 2nd floor reopened after the repair") and drop "About 15 free tables as of 2:40pm" |
| `server/src/demo/discussContent.js:110` | SpotUpdates description -> "Hours changes, closures and other updates from approved posters. Anyone can read." |
| `server/src/demo/discussContent.js:111-115` | rule text already neutral ("Only post what you saw yourself"); check the seeded label list for the table uses `UPDATE_LABELS` |
| `DESIGN.md:100` | remove "check-ins" and "crowd alerts" from the not-built list |
| `DESIGN.md` + `docs/*.md` | grep for check-in mentions in plans; update `docs/saved-plan.md`/`discussion-plan.md` only if they list them as planned |
Not touched (opinions, not features): `server/src/demo/people.js:47,51,52,58` and `demo/posts.js:200` review text mentioning crowds or being busy; `realtime.test.js:288` ("checking in" = socket heartbeat); `lib/friends.js:129`, `tables.js:81`, `TableNew.jsx`, `SignUp.jsx`, `ProfileSection.jsx:109`, `SuggestFix.jsx:71`, `SpotDetails.jsx:186`, `linkPreview.js:123` ("checking" as a verb); `ImageCropper busy` props. Open question about two copy lines in section 8. Final check (Agent 6, repeated by Agent 7): `grep -rniE "crowd|busy|busyness|check-?in|checkIn|StudyingNow|showCheckIns" server/src client/src shared DESIGN.md docs`, with the allow-list above written into the test report; add a server test that no `crowd` label key exists in demo Tables and that `/api/me/settings` never returns the removed keys.

## 7. Agents and build order

Phase 0 (lead, now): this plan approved. Phase 1 is serial and LOCKS the contract; Phases 2-3 run in parallel.
1. **Agent 1: source migration, `isOfficial`, source filter, new routes (data + API).** `shared/spotSource.js`, Spot model, `2026-12-source.js`, `seed.js`, `spotWrites.js`, `discussSpots.js`, demo generators (`demo/generate.js` 267, `demo/posts.js` 345, `demo/discuss.js` 429), `recommend/sources.js` 179, `settings.js` enum + migration, every spot builder in 2.1, `GET /api/spots` rewrite, `routes/places.js` (reverse, spots, search), admin promote/demote, rate limits, tests (`taxonomy.test.js`, `messages.test.js`, `posts.test.js`, etc. use `source: 'student'`: keep working through aliases; new tests for migration and "users cannot set official"). Hands over: section 2 of this file updated with what was built.
2. **Agent 3: panel and layout** (can start with 1; touches no API): `ResizablePanel`, `usePanelState`, `MapPanel`, `FloatingSearchPill`, `FiltersPopover`, `MapBottomSheet`, `SourceFilter`, `map.css`, the overlay corner rules in 3.3, `KeyboardShortcuts`. Works against a mock `useMapQuery` until Agent 1 lands.
3. **Agent 6: crowd removal** (independent; only server settings, demo content, client settings and profile, DESIGN.md). Must merge the settings migration in 1.4 before Agent 1's `settings.js` source-enum edit lands, or share one PR on `settings.js` (same file: Agent 6 does the whole file, Agent 1 gives it the enum change).
4. **Agent 2: SpotBadge everywhere** (after Agent 1 ships `isOfficial`): `SpotBadge.jsx`, `SpotName`, every placement in section 4. Starts as soon as the component contract is locked (props above).
5. **Agent 4: map browsing** (after Agent 3's layout and Agent 1's `/api/spots`): `useMapQuery`, SpotMap changes, `ClusterLayer`, `SpotPreviewCard`, `PlaceCard`, session pin labels, hover/click sync, Search this area.
6. **Agent 5: nearby, Near chip, walk filter, directions, tiles** (after Agent 1's places routes; `directions.js` and tiles can start early).
7. **Agent 7: tests + E2E** (continuous, final pass last): server tests for each route and migration, client unit tests for `usePanelState`, `SpotBadge`, `NearChip`; the 8 E2E journeys from the spec with the demo users, run at 320/375/768/1024/1440; a DESIGN.md self-review table (overlap, template look, emoji, spacing) with issues and fixes written into this file; run `npm test` in server and client builds.
Conflict hot spots to review together after phase 2: `Home.jsx` (Agents 3, 4, 5 all edit it, so Agent 3 first extracts `MapPage` pieces and the others work in their own files and add one line each), `SpotMap.jsx` (Agents 2, 4, 5), `calspots.css` `.explore`/`.map-controls` rules (Agent 3 owns, moved into `map.css`), `settings.js` (Agents 1 and 6), `NotificationsSection.jsx`/`PrivacySection.jsx` (Agent 6 only), `Saved.jsx` (saves agent; Agent 2 adds the badge afterwards).

## 8. Risks and open questions

Risks
- Doe Library "Spots inside" depends on `building`/`floorOrRoom` being filled in on seed spots; unfilled ones silently fall into "near". Agent 1 audits the seed.
- Source rename touches many tests and readers; the alias window (accept `seed`/`student`) prevents a flag day but must be removed in a later cleanup commit.
- Panel resize + Leaflet: `invalidateSize` on every frame is expensive; we resize on rAF and re-center only on drag end, with a CSS-only live resize meanwhile (tiles stretch briefly).
- OSM's own tile server forbids production use; Nominatim limits 1 req/s (server queue already enforces) and forbids autocomplete-style heavy traffic, so `/places/search` is debounced and cached.
- ORS free tier is limited; cache + fallback keep the feature working, but Directions quality without a key is only an estimate.
- Map keys shipped to the browser (tiles) are public; domain restriction is the control.
- `[` shortcut can collide with browser or screen-reader commands: ignored with modifiers and in inputs, and disableable via the existing shortcuts help.
- Moving live-share to the bottom right changes a familiar spot; if the user prefers bottom center it must hide while the preview card is open.

Open questions (only the user can decide)
1. Tile provider for production: MapTiler or Stadia Maps (both free tier)? The user has to create the account and the key; we add `VITE_MAP_TILE_URL` and `VITE_MAP_TILE_KEY`, then restrict the key to the site's domain. Until then development uses plain OSM tiles.
2. Create an OpenRouteService account and API key (free) for `ORS_API_KEY` in `server/.env` and the host's env settings? Without it, directions show a straight-line estimate.
3. Should admins promote through the Spot details button only, or also a list in `/admin`? (Plan: button only; the existing `make-admin` script still decides who is admin.)
4. Existing community spots that are really CalSpots-added (poster `createdBy` null but name not in the seed)? Plan treats `createdBy: null` + not in seed as community; confirm.
5. Two lines mention crowds as copy, not features: the Table rule "Crowds change a lot by time of day" (`discussContent.js:80`) and a table description "checking in on each other" (`:84`). Plan keeps both (opinion / friendly check-in). Remove them anyway?
6. The demo post "MLK Union 2nd floor tables mostly empty right now" is a crowd report in content: plan rewrites it to a non-crowd update. OK?
7. Walk-time circles assume 80 m per minute; fine, or use the walking speed users set (none exists today)?
8. Should the Map remember the Near origin (Doe Library, me, place) across visits, or reset to the default each time? (Plan: reset; only the source choice and filters defaults persist.)
9. Does "Official only" also apply as a default for new users, or "All spots"? (Plan: All, per the spec.)
