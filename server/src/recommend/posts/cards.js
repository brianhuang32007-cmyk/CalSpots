/**
 * The one place feeds, For You and search turn stored posts into PostCards: lib/discussPosts.js postCards (the one
 * post serializer; it runs every post through contract postView and drops any post the viewer may not see, so the
 * result can be shorter than the input — match cards to posts by id, not by index). Order is kept.
 */
import { postCards } from '../../lib/discussPosts.js';

/** PostCard[] for lean posts, in order. viewer: the signed-in user doc (or null). opts: postCards options. */
export async function cardsForPosts(viewer, posts, opts = {}) {
  if (!posts.length) return [];
  return postCards(posts, viewer, opts);
}
