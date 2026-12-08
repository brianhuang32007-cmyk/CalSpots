import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus } from 'lucide-react';
import CollectionCard, { CollectionCardSkeleton } from '../collections/CollectionCard.jsx';
import CollectionDialog from '../collections/CollectionForm.jsx';

/** "All saved", one photo tile per collection (each opens its page), and New collection. */
export default function CollectionsStrip({ collections, status, activeId, onAll }) {
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  if (status === 'loading') return <CollectionCardSkeleton count={4} />;
  return (
    <section className="sav-strip-wrap" aria-label="Collections">
      <ul className="sav-strip">
        <li>
          <button type="button" className={`sav-coll sav-coll--all ${!activeId ? 'is-active' : ''}`} onClick={onAll} aria-pressed={!activeId}>All saved</button>
        </li>
        {collections.map((c) => <li key={c.id} className="sav-strip__tile"><CollectionCard collection={c} /></li>)}
        <li>
          <button type="button" className="sav-coll sav-coll--new" onClick={() => setCreating(true)}><Plus aria-hidden="true" />New collection</button>
        </li>
      </ul>
      {creating && <CollectionDialog onClose={() => setCreating(false)} onSaved={(card) => navigate(`/saved/collections/${card.id}`)} />}
    </section>
  );
}
