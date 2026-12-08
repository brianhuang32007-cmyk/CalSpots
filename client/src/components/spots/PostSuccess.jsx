import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CategoryIcon } from '../../lib/categoryIcons.jsx';
import { isOn } from '../../lib/features.js';
import SpotShareDialog from './SpotShareDialog.jsx';
import { NEW_SPOT_DAYS } from '@shared/taxonomy.js';

/**
 * After posting: the one celebration moment (a pin drops onto the spot), then what to do next. skippedTables:
 * Tables from "Also share to…" the spot couldn't go to.
 */
export default function PostSuccess({ spot, skippedTables = [], onAnother }) {
  const [sharing, setSharing] = useState(false);
  const heading = useRef(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return (
    <section className="sf-done" aria-labelledby="sf-done-title">
      <div className="sf-done__mark" aria-hidden="true">
        <span className="sf-done__pin"><CategoryIcon category={spot.category} size={22} /></span>
        <span className="sf-done__shadow" />
      </div>
      <div className="stack-2">
        <h1 id="sf-done-title" className="display-28 break-anywhere" tabIndex={-1} ref={heading}>{spot.name} is on CalSpots</h1>
        <p className="body-16 secondary">Thanks for adding it. It’s marked New for the next {NEW_SPOT_DAYS} days, and it’s in t/general so people can talk about it.</p>
        {skippedTables.length > 0 && (
          <p className="body-14 sf-done__skipped" role="status">
            It couldn’t be shared to {skippedTables.map((t) => (String(t).length === 24 ? 'one Table' : `t/${t}`)).join(', ')}. You may not be able to post there right now.
          </p>
        )}
      </div>
      <div className="sf-done__actions">
        <Link to={`/spots/${spot.id}`} className="btn btn--primary">View spot</Link>
        {isOn('groups') && <button type="button" className="btn btn--secondary" onClick={() => setSharing(true)}>Share to a group chat</button>}
        <Link to={`/post/thread?spot=${spot.id}`} className="btn btn--secondary">Start a thread about it</Link>
        <button type="button" className="btn btn--ghost" onClick={onAnother}>Post another</button>
      </div>
      {sharing && <SpotShareDialog spot={spot} onClose={() => setSharing(false)} />}
    </section>
  );
}
