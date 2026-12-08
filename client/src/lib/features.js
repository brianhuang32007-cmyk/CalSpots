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
  search: false,
  friends: false,
  groups: false, // group chats, study sessions, session pins, live location sharing
  saved: false, // Save buttons, Saved page, collections
  notifications: false, // the bell
  settings: false, // /settings/*; the account row then offers Sign out only
};

export const isOn = (key) => FEATURES[key] === true;
