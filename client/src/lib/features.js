/**
 * One switch per section of the app. A section set to false is inactive: it has no nav item, no buttons or
 * links leading to it, and its routes redirect to /discover. Nothing is deleted; set a value back to true
 * to bring that section (nav item, routes, Save buttons, share-to-chat, etc.) back exactly as it was.
 */
export const FEATURES = {
  tables: false, // Tables (t/general etc.): table pages, Browse/Create Table, t/ chips and names, and the /t/:handle/posts/:id post addresses. Off = no Table is shown anywhere, posts live at /posts/:id (lib/postUrl.js), and /t/… and /discuss/tables… redirect to /discuss
  discover: true,
  map: true,
  post: true,
  discussion: true,
  clustering: false, // grouping nearby map pins into numbered bubbles (components/map/ClusterLayer.jsx); off = every pin shown on its own
  filters: false, // search filters: quick chips, Filters popover, Featured/Community control, sort menu (Map) and the filter chips (Discover). The plain search box stays; stored filters are ignored while off
  mapSearchExtras: false, // Map search extras: place suggestions dropdown, Near chip, walk filter + circle, "Search this area" (off = plain name search; all spots load without a bounding box)
  mapKindFilter: true, // the Library / Cafe chips under the Map search box
  panelHide: false, // hiding the Map list: Hide list button, collapsed strip, closing by dragging past the minimum, the [ shortcut, the floating Show list. Off = the list stays open; it can still be resized by dragging
  pinFeaturedMark: false, // the small gold check mark on map pins of featured/official spots (the list's Featured tag stays)
  search: false,
  friends: false,
  groups: false, // group chats, study sessions, session pins, live location sharing
  saved: false, // Save buttons, Saved page, collections
  notifications: false, // the bell
  signupProfileStep: false, // sign-up step 2, "A bit about you" (graduation year and major, two-step flow). Off = sign-up is one page: account fields, name, birthday and terms; gradYear/major are sent empty
  accountMenu: false, // the account row (name + menu); off = a plain Sign out button (only used while settings is off)
  threadLabels: false, // the Label choice on the thread form (off = posts get the Table's General label)
  threadClassTag: false, // the "Class (optional)" field on the thread form
  threadAnonymous: false, // the "Post anonymously" toggle on the thread form
  editorPreview: false, // the Preview / Edit switch in the text editor (off = edit only)
  chooseTable: false, // choosing a Table: the thread form's "Post to" picker and "Crosspost to a Table" (off = new threads go to t/general)
  nameSuggestion: false, // the spot form's suggested name (placeholder + 'Use “…”' button) from the chosen place
  navDividers: false, // the divider lines between nav groups (e.g. between Map and Discussion)
  leaveConfirm: false, // the spot form's 'Leave this spot?' / 'Leave without saving?' prompt and the browser's leave warning
  pageTransitions: false, // the cross-fade between pages (View Transitions); off = pages switch instantly
  photoCredits: false, // visible photo credits (overlays on photos, the carousel's credit line); off = the credit is only the photo's hover tooltip, as the CC licenses still require a credit
  discussSearch: false, // the Discussion search bar and /discuss/search (redirects to /discuss while off)
  discoverPicker: false, // Discover's 'Pick a few kinds of places you like' prompt for new users
  hidePosts: false, // 'Hide' / 'Unhide' in a Discussion post's … menu
  hideSpots: false, // the hide (eye) button on Discover spot cards
  discussSort: false, // the Hot/New/Top sort on the Discussion feed and Table pages (off = always Hot)
  postDates: false, // the 'Yesterday' / '3 days ago' date on Discussion posts (cards and post pages)
  followPosts: false, // 'Follow post' / 'Unfollow post' (incl. on New spot posts, i.e. following a study spot)
  reports: false, // every 'Report' action: posts, comments, Tables, profiles
  sorting: false, // every remaining sort control: comments 'Sort by', profile activity, Browse Tables (Map sort is under filters, Discussion feed under discussSort). Off = fixed order
  editPosts: false, // 'Edit' on Discussion posts (the … menu); /post/thread?edit= is only reachable by typing the URL
  modActions: false, // moderator/admin actions on other people's posts (e.g. Delete as admin). Off = only the author can delete their own post
  postVotes: false, // up/down vote control and score on Discussion posts and comments (components/posts/VoteControl.jsx usages)
  spotPostRating: true, // star rating (average + count) and a 'Rate' half-star control on posts about a study spot (New spot posts, post page); signed-out viewers see the stars only
  postByline: false, // the byline row on posts: Table chip (t/general), author avatar/name, 'Posted by CalSpots'; also the original's Table/author on a crosspost card
  commentDates: false, // the relative time ('2h') on comments (posts have postDates)
  postLabels: false, // the label pills on posts: 'New spot', Spot review, class tag, Pinned, etc.
  share: false, // Share on Discussion posts and comments
  profileLinks: false, // clicking a person (names, avatars, @mentions) to open their profile; /u/:username redirects to /discuss while off
  avatars: false, // profile pictures / initials circles everywhere (Avatar, AnonAvatar); off = names only
  updateHours: false, // 'Add hours' / 'Update hours' on spot details (community hours edits)
  viewPostsName: true, // call the Discussion section 'View posts' (nav, heading, tab title); false = 'Discussion'
  moreMenus: false, // the … menus on posts and comments (Copy link etc.); own comments get a plain Delete button instead
  spotDiscussions: false, // the 'Discussions' section on spot pages (threads that mention the spot + Start a thread)
  spotComments: false, // comments on study spots (spot page comments; comments on New spot posts). Off = spots have reviews only; threads keep comments
  duplicateCheck: false, // the spot form's 'Is this the same place?' check for spots already near the location (off = no check, never blocks posting)
  hoursShortcuts: false, // the hours editor's shortcuts (Same every day, Weekdays / weekends, Copy Monday to all weekdays)
  feedPostBox: false, // the 'Post a thread' box at the top of View posts (posting stays in the sidebar Post button)
  landingHeaderAuth: false, // the Sign in / Sign up buttons in the landing page header (the hero keeps its own)
  signInWelcome: false, // the 'Welcome back, …' message after signing in
  spotDrafts: false, // the Post a spot draft: autosave ('Draft saved on this device') and 'Picked up your draft from …' (off = nothing is saved until you post)
  forgotPassword: false, // 'Forgot password?' link and the /forgot-password + /reset-password pages (redirect to /signin while off)
  discussFeedTabs: false, // Discussion feed switcher (Home / Popular / All links; the For You sort). Off = /discuss always shows the All feed and any ?feed= is ignored
  discussSideColumns: false, // Discussion left column (feeds, Your Tables, Browse/Create Table, phone menu button) and right rail (trending, rules, Table About). Off = one centered feed column on every Discussion page
  discussCompactView: false, // Card / Compact view toggle on the Discussion feed. Off = posts always render as cards and a stored compact choice is ignored
  discoverCollections: false, // curated collection cards on Discover, including "Open late" (components/discover/FeedCards.jsx CollectionCard). Off = spot cards only
  spotLabels: false, // every label/pill on a location: Featured badge, feature tags (Wi-Fi, Outlets, Silent...), computed hour chips (Open late, Closes soon). Category text, open/closed line and the hours table stay
  featuredDistinction: false, // visible difference between featured and community spots (the "Posted by @user" line on spot details). Off = both look identical
  discoverReasons: false, // the reason line on Discover cards ("Close to you", "Based on spots you've used", "New on CalSpots", ...)
  directions: false, // Directions buttons, route drawing/panel on the map, Apple/Google Maps links, directions links in chat
  distances: false, // distance-from-location text ("0.1 mi", "3 min walk") on cards, rows, preview card, details, PlaceCard; no geolocation request just for distances
  suggestFix: false, // the "Suggest a fix" action and dialog on spot details
  showOnMap: false, // "Show on map" / "View on map" links and buttons
  spotFormSteps: false, // the step-by-step Post/Edit spot wizard (step bar, Next/Back, review, preview). Off = the whole form is ONE scrolling page with a single Post spot button; no review step, no Also share to, no feature picker while spotLabels is off
  dropPin: false, // every "drop a pin" interaction: thread form Drop a pin/pin map, Map tap/right-click/long-press place card + temporary pin + Near pin, spot form tap-to-place and dragging the pin. Off = location comes only from Use my current location or the address search; maps show the point as a static marker
  placeSuggestions: false, // as-you-type results dropdown in the spot form's address search (components/spots/AddressSearch.jsx). Off = type an address and press Enter or Search; the best match sets the location
  settings: false, // /settings/*; the account row then offers Sign out only
};

export const isOn = (key) => FEATURES[key] === true;
