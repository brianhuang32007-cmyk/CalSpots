import { useId, useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { CATEGORY_LABELS, useSpots } from '../../lib/spots.js';
import { CategoryIcon } from '../../lib/categoryIcons.jsx';
import { ErrorState } from '../States.jsx';
import { SpotName } from '../spots/SpotBadge.jsx';

const fold = (s) => (s || '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

/** Pick one spot from the library as the group's home base. value: { id, name } | null. */
export default function HomeSpotPicker({ value, onChange, labelledBy }) {
  const { status, spots, error, retry } = useSpots();
  const [q, setQ] = useState('');
  const searchId = useId();
  const results = useMemo(() => {
    const t = fold(q.trim());
    const list = t ? spots.filter((s) => fold(`${s.name} ${CATEGORY_LABELS[s.category] || ''}`).includes(t)) : [...spots].sort((a, b) => (b.ratingCount || 0) - (a.ratingCount || 0));
    return list.slice(0, 6);
  }, [spots, q]);

  if (value) {
    const full = spots.find((s) => s.id === value.id);
    return (
      <div className="gr-spot-picked" aria-labelledby={labelledBy}>
        <span className="gr-spot-picked__icon" aria-hidden="true"><CategoryIcon category={full?.category || 'library'} /></span>
        <span className="gr-spot-picked__text">
          <span className="gr-spot-picked__name">{value.name}</span>
          {full && <span className="gr-spot-picked__meta">{CATEGORY_LABELS[full.category]}{full.address ? ` · ${full.address}` : ''}</span>}
        </span>
        <button type="button" className="btn btn--secondary btn--sm" onClick={() => onChange(null)}>Change</button>
      </div>
    );
  }

  return (
    <div className="gr-spot-search">
      <div className="search">
        <label htmlFor={searchId} className="visually-hidden">Search spots</label>
        <Search aria-hidden="true" />
        <input id={searchId} className="input" type="search" placeholder="Search spots, like Moffitt or Caffe Strada" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
      </div>
      {status === 'loading' && <p className="gr-hint" role="status">Loading spots…</p>}
      {status === 'error' && <ErrorState title="Spots didn’t load" onRetry={retry}>{error}</ErrorState>}
      {status === 'ready' && !results.length && <p className="gr-hint">No spots match “{q.trim()}”. You can post it as a new spot later.</p>}
      {results.length > 0 && (
        <ul className="gr-spot-list" aria-label={q.trim() ? 'Matching spots' : 'Popular spots'}>
          {results.map((s) => (
            <li key={s.id}>
              <button type="button" className="gr-spot-option" onClick={() => onChange({ id: s.id, name: s.name })}>
                <span className="gr-spot-picked__icon" aria-hidden="true"><CategoryIcon category={s.category} /></span>
                <span className="gr-spot-picked__text">
                  <span className="gr-spot-picked__name"><SpotName name={s.name} isOfficial={s.isOfficial} showTip={false} /></span>
                  <span className="gr-spot-picked__meta">{CATEGORY_LABELS[s.category]}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
