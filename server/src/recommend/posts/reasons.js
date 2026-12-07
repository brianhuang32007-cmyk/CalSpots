/**
 * Why a For You post is shown (PostCard.reason), from its strongest source. Privacy: friends are named only for
 * their own named comments (upvotes and saves are private; anonymous content is never tied to anyone), and
 * people the viewer follows only for their named posts.
 */
import { strongestSource } from './sources.js';
import { shortName, idOf } from '../util.js';

/**
 * names: Map userId → first name; spots: Map spotId → name; tables: query.tables. Returns a string or null
 * (posts from the viewer's own Tables need no reason).
 */
export function reasonForPost(query, c, { names = new Map(), spots = new Map() } = {}) {
  const s = strongestSource(c);
  const home = query.tables.get(c.hyd?.homeTable);
  const handle = home ? `t/${home.handle}` : null;
  switch (s?.name) {
    case 'friend_activity': {
      const named = (c.hyd?.friendCommenters || []).map((id) => names.get(id)).filter(Boolean);
      if (named.length === 1) return `${named[0]} commented`;
      if (named.length === 2) return `${named[0]} and ${named[1]} commented`;
      if (named.length > 2) return `${named[0]} and ${named.length - 1} other friends commented`;
      return (c.hyd?.friendEngaged || 0) >= 2 ? 'Popular with your friends' : null;
    }
    case 'follows': {
      const n = names.get(idOf(c.post.author));
      return n ? `You follow ${n}` : null;
    }
    case 'friends':
      return 'From a friend';
    case 'spots': {
      const name = spots.get(String(s.via));
      return name ? `About ${shortName(name)}, one of your spots` : 'About one of your spots';
    }
    case 'class_tags':
      return c.post.classTag ? `For ${c.post.classTag}` : null;
    case 'similar_tables':
      return handle ? `Popular with people in your Tables` : null;
    case 'popular':
      return handle ? `Popular in ${handle}` : 'Popular on CalSpots';
    case 'fresh':
      return handle ? `New in ${handle}` : 'New on CalSpots';
    default:
      return null;
  }
}
