/**
 * What Discover looked like when the student left (cards, scroll, filters), kept in memory for the
 * tab only, so opening a spot and coming back puts them where they were instead of at a new feed.
 */
const MEMORY_MS = 10 * 60 * 1000;
let memory = null;

export function rememberFeed(entry) { memory = { ...entry, at: Date.now() }; }
export function recallFeed(key) {
  return memory && memory.key === key && Date.now() - memory.at < MEMORY_MS ? memory : null;
}
/** The Discover URL to go back to, with the filters and search that were on. */
export const discoverHref = () => (memory?.search ? `/discover${memory.search}` : '/discover');
export const lastCollection = () => memory?.fromCollection || '';

/** Keeps the remembered feed in step with a change made elsewhere (saving on the spot's page). */
export function patchRememberedSpot(spotId, patch) {
  if (!memory) return;
  const cards = memory.feed.cards.map((c) => (c.type === 'spot' && c.spot.id === spotId ? { ...c, spot: { ...c.spot, ...patch } } : c));
  memory = { ...memory, feed: { ...memory.feed, cards } };
}
