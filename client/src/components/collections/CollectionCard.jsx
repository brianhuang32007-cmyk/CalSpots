import { Link } from 'react-router-dom';
import SpotPhoto from '../discover/SpotPhoto.jsx';
import { spotCountLabel } from './collectionsApi.js';
import '../../styles/discover.css'; // SpotPhoto styles
import '../../styles/collections.css';

/**
 * A collection as a photo tile: cover photo, name, "12 spots · Public". Plain text under the photo, no box.
 * Props: collection (CollectionCard from the API), showOwner (adds "by @name"), to (override the link).
 */
export default function CollectionCard({ collection: c, showOwner = false, to }) {
  const meta = [spotCountLabel(c.spotCount), c.isMine ? (c.isPublic ? 'Public' : 'Private') : null, showOwner && c.owner?.username && !c.isMine ? `by @${c.owner.username}` : null].filter(Boolean);
  return (
    <Link to={to || `/saved/collections/${c.id}`} className="ccard">
      <SpotPhoto photo={c.cover?.photo} category={c.cover?.category || 'other'} ratio={0.7} credit={false} className="ccard__photo" sizes="(max-width: 600px) 50vw, 240px" />
      <span className="ccard__name truncate">{c.name}</span>
      <span className="ccard__meta truncate">{meta.join(' · ')}</span>
    </Link>
  );
}

export function CollectionCardSkeleton({ count = 3 }) {
  return (
    <div className="ccards" aria-busy="true" role="status" aria-label="Loading collections">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="ccard" aria-hidden="true">
          <span className="skeleton ccard__skel" />
          <span className="skeleton skeleton--title" />
          <span className="skeleton skeleton--short" />
        </div>
      ))}
    </div>
  );
}
