/**
 * One switch per section of the app. A section set to false is inactive: it has no nav item, no buttons or
 * links leading to it, and its routes redirect to /discover. Nothing is deleted; set a value back to true
 * to bring that section (nav item, routes, Save buttons, share-to-chat, etc.) back exactly as it was.
 */
export const FEATURES = {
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
  forgotPassword: false, // 'Forgot password?' link and the /forgot-password + /reset-password pages (redirect to /signin while off)
  discussFeedTabs: false, // Discussion feed switcher (Home / Popular / All links; the For You sort). Off = /discuss always shows the All feed and any ?feed= is ignored
  discussSideColumns: false, // Discussion left column (feeds, Your Tables, Browse/Create Table, phone menu button) and right rail (trending, rules, Table About). Off = one centered feed column on every Discussion page
  discussCompactView: false, // Card / Compact view toggle on the Discussion feed. Off = posts always render as cards and a stored compact choice is ignored
  settings: false, // /settings/*; the account row then offers Sign out only
};

export const isOn = (key) => FEATURES[key] === true;
