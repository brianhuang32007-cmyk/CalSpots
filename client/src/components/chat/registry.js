/**
 * Plug-in points for the chat, so feature folders (chat/study/**) can add attach-menu items and message cards
 * without editing chat files.
 *
 * registerAttachment({ id, label, icon, render, order? })
 *   id      unique string ('spot', 'location', 'session', 'poll', ...). Registering the same id again replaces it.
 *   label   menu text ("Spot", "Location", ...)
 *   icon    a React component (a lucide-react icon), rendered at 18px
 *   render  ({ groupId, group, onClose, send, me }) => ReactNode. Called when the item is picked; whatever it returns is
 *           shown (usually a <Modal>). Call onClose() when done. `send(payload)` posts a message through the chat's
 *           optimistic outbox: payload = { type: 'spot', spotId } | { type: 'location', location } | { type: 'text', text }
 *           and resolves with the saved MessageView. Add `spotPreview` (a SpotCard-lite) to a spot payload so the
 *           "sending" copy can already show the card; it isn't sent to the server. Features with their own endpoint
 *           (sessions, polls, live) can call the API directly instead; the new message arrives over realtime.
 *   order   optional number for menu position (built-ins Photo = 10, File = 20; default 100).
 *   visible optional ({ group, me }) => bool; the item is left out of the menu when it returns false.
 *
 * registerCard(type, Component)
 *   type       a MessageView.type: 'spot' | 'location' | 'live_location' | 'session' | 'poll' (any string works)
 *   Component  receives { message, groupId, group, me, mine, onUpdate } where onUpdate(partialMessage) patches the
 *              message in the local store (e.g. after an RSVP or vote). Without a registered card the chat shows a
 *              plain text summary.
 *
 * Both return an unregister function. Components re-render when the registry changes (useRegistry()).
 */
import { useSyncExternalStore } from 'react';

const attachments = new Map();
const cards = new Map();
const listeners = new Set();
let version = 0;

function changed() {
  version += 1;
  listeners.forEach((fn) => fn());
}

export function registerAttachment({ id, label, icon, render, order = 100, visible = null }) {
  if (!id || typeof render !== 'function') throw new Error('registerAttachment needs an id and a render function');
  attachments.set(id, { id, label: label || id, icon: icon || null, render, order, visible });
  changed();
  return () => {
    if (attachments.get(id)?.render === render) {
      attachments.delete(id);
      changed();
    }
  };
}

export function registerCard(type, Component) {
  if (!type || !Component) throw new Error('registerCard needs a type and a component');
  cards.set(type, Component);
  changed();
  return () => {
    if (cards.get(type) === Component) {
      cards.delete(type);
      changed();
    }
  };
}

/** Registered attach-menu items, sorted by order then label. Pass { group, me } to apply `visible`. */
export function getAttachments(ctx) {
  return [...attachments.values()].filter((a) => !ctx || !a.visible || a.visible(ctx)).sort((a, b) => a.order - b.order || String(a.label).localeCompare(String(b.label)));
}

export function getAttachment(id) {
  return attachments.get(id) || null;
}

/** The card component for a message type, or null. */
export function getCard(type) {
  return cards.get(type) || null;
}

export function subscribeRegistry(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Re-render when something registers. Returns a version number. */
export function useRegistry() {
  return useSyncExternalStore(subscribeRegistry, () => version, () => version);
}
