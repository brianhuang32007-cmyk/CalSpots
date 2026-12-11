import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUp } from 'lucide-react';
import Avatar from '../Avatar.jsx';
import { useAuth } from '../../auth/AuthContext.jsx';
import JoinButton from './tables/JoinButton.jsx';
import { TableIcon } from './tables/ui.jsx';
import PostCard from './PostCard.jsx';
import { compactCount } from './discussApi.js';
import { isOn } from '../../lib/features.js';

/**
 * "Start a discussion": looks like a text box, opens the thread form. Inside a Table it pre-fills "Post to"
 * (table: TableRef).
 */
export function StartDiscussionBox({ table = null }) {
  const { user } = useAuth();
  const to = `/post/thread${table ? `?table=${encodeURIComponent(table.handle)}` : ''}`;
  return (
    <div className="dc-start">
      {user && <Avatar person={user} size={32} />}
      <Link to={to} className="dc-start__box">
        {table ? `Start a discussion in t/${table.handle}` : 'Start a discussion'}
      </Link>
    </div>
  );
}

/** "New posts" pill: floats under the header when the feed has newer posts; click to load them at the top. */
export function NewPostsPill({ count, onClick }) {
  if (!count) return null;
  return (
    <div className="dc-pill-wrap">
      <button type="button" className="dc-pill" onClick={onClick}>
        <ArrowUp aria-hidden="true" />
        {count >= 99 ? '99+ new posts' : `${count} new ${count === 1 ? 'post' : 'posts'}`}
      </button>
    </div>
  );
}

/** A For You blend card: "Tables you might like" or a trending post. */
export function BlendCard({ item, view }) {
  const [tables, setTables] = useState(item.tables || []);
  if (item.kind === 'trending_post' && item.post) {
    return (
      <div className="dc-blend">
        <p className="dc-blend__title">{item.title || 'Trending on CalSpots'}</p>
        <PostCard post={item.post} view={view} />
      </div>
    );
  }
  if (!isOn('tables') || item.kind !== 'tables_suggestion' || !tables.length) return null;
  return (
    <section className="dc-blend" aria-label={item.title || 'Tables you might like'}>
      <p className="dc-blend__title">{item.title || 'Tables you might like'}</p>
      <ul className="dc-blend__tables">
        {tables.map((t) => (
          <li key={t.id} className="dc-blend__table">
            <Link to={`/t/${t.handle}`} className="dc-blend__link">
              <TableIcon table={t} size={40} />
              <span className="dc-rail__text">
                <span className="dc-rail__handle">t/{t.handle}</span>
                <span className="label-12 secondary truncate">{t.reason || t.description || `${compactCount(t.memberCount)} members`}</span>
              </span>
            </Link>
            <JoinButton table={t} size="sm" onChange={(next) => setTables((list) => list.map((x) => (x.id === t.id ? next : x)))} />
          </li>
        ))}
      </ul>
    </section>
  );
}
