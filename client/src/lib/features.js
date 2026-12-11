/**
 * One switch per section of the app. A section set to false is inactive: it has no nav item, no buttons or
 * links leading to it, and its routes redirect to /discover. Nothing is deleted; set a value back to true
 * to bring that section (nav item, routes, Save buttons, share-to-chat, etc.) back exactly as it was.
 *
 * The full app is active, as it was before the simpler version: every switch is true except the six that only
 * exist for the simpler version (mapKindFilter, spotPostRating, viewPostsName, halfStars, postDeleteButton,
 * footerNames), which stand in for things the full app does its own way.
 * The simpler version is kept on the `simple` branch and the tag backup/simple-final-2026-12-10.
 */
export const FEATURES = {
  tables: true, // Tables (t/general etc.): table pages, Browse/Create Table, t/ chips and names, and the /t/:handle/posts/:id post addresses. Off = no Table is shown anywhere, posts live at /posts/:id (lib/postUrl.js), and /t/… and /discuss/tables… redirect to /discuss
  discover: true,
  map: true,
  post: true,
  discussion: true,
  clustering: true, // grouping nearby map pins into numbered bubbles (components/map/ClusterLayer.jsx); off = every pin shown on its own
  filters: true, // search filters: quick chips, Filters popover, Featured/Community control, sort menu (Map) and the filter chips (Discover). The plain search box stays; stored filters are ignored while off
  mapSearchExtras: true, // Map search extras: place suggestions dropdown, Near chip, walk filter + circle, "Search this area" (off = plain name search; all spots load without a bounding box)
  mapKindFilter: false, // the Library / Cafe chips under the Map search box
  panelHide: true, // hiding the Map list: Hide list button, collapsed strip, closing by dragging past the minimum, the [ shortcut, the floating Show list. Off = the list stays open; it can still be resized by dragging
  pinFeaturedMark: true, // the small gold check mark on map pins of featured/official spots (the list's Featured tag stays)
  search: true,
  friends: true,
  groups: true, // group chats, study sessions, session pins, live location sharing
  saved: true, // Save buttons, Saved page, collections
  notifications: true, // the bell
  signupProfileStep: true, // sign-up step 2, "A bit about you" (graduation year and major, two-step flow). Off = sign-up is one page: account fields, name, birthday and terms; gradYear/major are sent empty
  accountMenu: true, // the account row (name + menu); off = a plain Sign out button (only used while settings is off)
  threadLabels: true, // the Label choice on the thread form (off = posts get the Table's General label)
  threadClassTag: true, // the "Class (optional)" field on the thread form
  threadAnonymous: true, // the "Post anonymously" toggle on the thread form
  editorPreview: true, // the Preview / Edit switch in the text editor (off = edit only)
  chooseTable: true, // choosing a Table: the thread form's "Post to" picker and "Crosspost to a Table" (off = new threads go to t/general)
  nameSuggestion: true, // the spot form's suggested name (placeholder + 'Use “…”' button) from the chosen place
  navDividers: true, // the divider lines between nav groups (e.g. between Map and Discussion)
  leaveConfirm: true, // the spot form's 'Leave this spot?' / 'Leave without saving?' prompt and the browser's leave warning
  pageTransitions: true, // the cross-fade between pages (View Transitions); off = pages switch instantly
  photoCredits: true, // visible photo credits (overlays on photos, the carousel's credit line); off = the credit is only the photo's hover tooltip, as the CC licenses still require a credit
  discussSearch: true, // the Discussion search bar and /discuss/search (redirects to /discuss while off)
  discoverPicker: true, // Discover's 'Pick a few kinds of places you like' prompt for new users
  hidePosts: true, // 'Hide' / 'Unhide' in a Discussion post's … menu
  hideSpots: true, // the hide (eye) button on Discover spot cards
  discussSort: true, // the Hot/New/Top sort on the Discussion feed and Table pages (off = always Hot)
  postDates: true, // the 'Yesterday' / '3 days ago' date on Discussion posts (cards and post pages)
  followPosts: true, // 'Follow post' / 'Unfollow post' (incl. on New spot posts, i.e. following a study spot)
  reports: true, // every 'Report' action: posts, comments, Tables, profiles
  sorting: true, // every remaining sort control: comments 'Sort by', profile activity, Browse Tables (Map sort is under filters, Discussion feed under discussSort). Off = fixed order
  editPosts: true, // 'Edit' on Discussion posts (the … menu); /post/thread?edit= is only reachable by typing the URL
  modActions: true, // moderator/admin actions on other people's posts (e.g. Delete as admin). Off = only the author can delete their own post
  postVotes: true, // up/down vote control and score on Discussion posts and comments (components/posts/VoteControl.jsx usages)
  spotPostRating: false, // star rating (average + count) and a 'Rate' half-star control on posts about a study spot (New spot posts, post page); signed-out viewers see the stars only
  postByline: true, // the byline row on posts: Table chip (t/general), author avatar/name, 'Posted by CalSpots'; also the original's Table/author on a crosspost card
  commentDates: true, // the relative time ('2h') on comments (posts have postDates)
  postLabels: true, // the label pills on posts: 'New spot', Spot review, class tag, Pinned, etc.
  share: true, // Share on Discussion posts and comments
  profileLinks: true, // clicking a person (names, avatars, @mentions) to open their profile; /u/:username redirects to /discuss while off
  avatars: true, // profile pictures / initials circles everywhere (Avatar, AnonAvatar); off = names only
  updateHours: true, // 'Add hours' / 'Update hours' on spot details (community hours edits)
  viewPostsName: false, // call the Discussion section 'View posts' (nav, heading, tab title); false = 'Discussion'
  moreMenus: true, // the … menus on posts and comments (Copy link etc.); own comments get a plain Delete button instead
  spotDiscussions: true, // the 'Discussions' section on spot pages (threads that mention the spot + Start a thread)
  spotComments: true, // comments on study spots (spot page comments; comments on New spot posts). Off = spots have reviews only; threads keep comments
  duplicateCheck: true, // the spot form's 'Is this the same place?' check for spots already near the location (off = no check, never blocks posting)
  hoursShortcuts: true, // the hours editor's shortcuts (Same every day, Weekdays / weekends, Copy Monday to all weekdays)
  feedPostBox: true, // the 'Post a thread' box at the top of View posts (posting stays in the sidebar Post button)
  landingHeaderAuth: true, // the Sign in / Sign up buttons in the landing page header (the hero keeps its own)
  signInWelcome: true, // the 'Welcome back, …' message after signing in
  spotDrafts: true, // the Post a spot draft: autosave ('Draft saved on this device') and 'Picked up your draft from …' (off = nothing is saved until you post)
  forgotPassword: true, // 'Forgot password?' link and the /forgot-password + /reset-password pages (redirect to /signin while off)
  discussFeedTabs: true, // Discussion feed switcher (Home / Popular / All links; the For You sort). Off = /discuss always shows the All feed and any ?feed= is ignored
  discussSideColumns: true, // Discussion left column (feeds, Your Tables, Browse/Create Table, phone menu button) and right rail (trending, rules, Table About). Off = one centered feed column on every Discussion page
  discussCompactView: true, // Card / Compact view toggle on the Discussion feed. Off = posts always render as cards and a stored compact choice is ignored
  discoverCollections: true, // curated collection cards on Discover, including "Open late" (components/discover/FeedCards.jsx CollectionCard). Off = spot cards only
  spotLabels: true, // every label/pill on a location: Featured badge, feature tags (Wi-Fi, Outlets, Silent...), computed hour chips (Open late, Closes soon). Category text, open/closed line and the hours table stay
  featuredDistinction: true, // visible difference between featured and community spots (the "Posted by @user" line on spot details). Off = both look identical
  discoverReasons: true, // the reason line on Discover cards ("Close to you", "Based on spots you've used", "New on CalSpots", ...)
  directions: true, // Directions buttons, route drawing/panel on the map, Apple/Google Maps links, directions links in chat
  distances: true, // distance-from-location text ("0.1 mi", "3 min walk") on cards, rows, preview card, details, PlaceCard; no geolocation request just for distances
  suggestFix: true, // the "Suggest a fix" action and dialog on spot details
  showOnMap: true, // "Show on map" / "View on map" links and buttons
  spotFormSteps: true, // the step-by-step Post/Edit spot wizard (step bar, Next/Back, review, preview). Off = the whole form is ONE scrolling page with a single Post spot button; no review step, no Also share to, no feature picker while spotLabels is off
  dropPin: true, // every "drop a pin" interaction: thread form Drop a pin/pin map, Map tap/right-click/long-press place card + temporary pin + Near pin, spot form tap-to-place and dragging the pin. Off = location comes only from Use my current location or the address search; maps show the point as a static marker
  placeSuggestions: true, // as-you-type results dropdown in the spot form's address search (components/spots/AddressSearch.jsx). Off = type an address and press Enter or Search; the best match sets the location
  settings: true, // /settings/*; the account row then offers Sign out only
  landingMap: true, // the landing page with the live campus map, category legend, photo credits, Recently added and the bottom sign-up banner (pages/Landing.jsx). Off = the simpler landing: Moffitt photo with an example review (pages/LandingSimple.jsx)
  halfStars: false, // half-star steps in the rating picker and half stars on profile reviews. false = whole stars (1 to 5), as in the full app; a rating already saved with a half still shows its half star on spot pages
  postDeleteButton: false, // a visible Delete button on your own Discussion posts. false = Delete is in the post's … menu, as in the full app
  footerNames: false, // the sign-in pages' footer lists the four makers by name. false = 'Made by Berkeley students. Not affiliated with UC Berkeley.'
};

export const isOn = (key) => FEATURES[key] === true;
