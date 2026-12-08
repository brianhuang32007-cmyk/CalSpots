import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, LocateFixed, Search, Star } from 'lucide-react';
import { api } from '../../../lib/api.js';
import { CATEGORY_LABELS, milesBetween } from '../../../lib/spots.js';
import { Segmented } from '../../settings/ui.jsx';
import { EmptyState, ErrorState } from '../../States.jsx';
import SpotPhoto, { creditText } from '../../discover/SpotPhoto.jsx';
import { CHIPS, learnRatings, matchesChip, matchesQuery, normalizeSpot, withRating } from './spotData.js';
import { distanceTo, getPosition, useLastFix } from './geo.js';
import { SpotName } from '../../spots/SpotBadge.jsx';

const TABS = [
  { value: 'suggested', label: 'Suggested' },
  { value: 'saved', label: 'Saved' },
  { value: 'nearby', label: 'Nearby' },
  { value: 'recent', label: 'Recent' },
  { value: 'all', label: 'All' },
];
const NEARBY_LIMIT = 40;

/** GET with one quiet retry for server hiccups (502/503 while the API restarts or a function cold-starts). */
async function getOnce(path, signal) {
  try { return await api(path, { signal }); }
  catch (err) {
    if (err.name === 'AbortError' || !(err.status === 0 || err.status >= 500)) throw err;
    await new Promise((r) => setTimeout(r, 1200));
    if (signal.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    return api(path, { signal });
  }
}

/** Loads one tab's spots. Suggested asks the server (it filters and searches); the rest filter here. */
function useTabSpots(tab, { groupId, chips, query, fix }) {
  const [state, setState] = useState({ status: 'loading', spots: [], error: '' });
  const [attempt, setAttempt] = useState(0);
  const serverQuery = tab === 'suggested' ? query : '';
  const serverChips = tab === 'suggested' ? chips.join(',') : '';
  const needsFix = tab === 'nearby' && !fix;
  const fixKey = tab === 'suggested' || tab === 'nearby' ? (fix ? `${fix.lat.toFixed(3)},${fix.lng.toFixed(3)}` : '') : '';

  useEffect(() => {
    if (needsFix) { setState({ status: 'needs-location', spots: [], error: '' }); return undefined; }
    const ctrl = new AbortController();
    setState((s) => ({ ...s, status: s.spots.length ? 'refreshing' : 'loading' }));
    const t = setTimeout(async () => {
      try {
        let list;
        if (tab === 'suggested') {
          const p = new URLSearchParams({ limit: '30' });
          if (serverChips) p.set('filters', serverChips);
          if (serverQuery.trim()) p.set('q', serverQuery.trim());
          if (fixKey) { const [lat, lng] = fixKey.split(','); p.set('lat', lat); p.set('lng', lng); }
          const d = await getOnce(`/discover?${p}`, ctrl.signal);
          list = d.cards.filter((c) => c.type === 'spot').map((c) => normalizeSpot(c.spot));
          learnRatings(list);
        } else if (tab === 'saved') {
          list = (await getOnce('/me/saved', ctrl.signal)).spots.map(normalizeSpot);
        } else if (tab === 'recent') {
          const d = await getOnce(`/groups/${groupId}/shared?tab=spots`, ctrl.signal);
          const seen = new Set();
          list = (d.items || [])
            .map((it) => normalizeSpot(it.spot && typeof it.spot === 'object' ? it.spot : it))
            .filter((s) => s?.id && !seen.has(s.id) && seen.add(s.id));
          learnRatings(list);
        } else {
          list = (await getOnce('/spots', ctrl.signal)).spots.map(normalizeSpot);
        }
        setState({ status: 'ready', spots: list.map(withRating), error: '' });
      } catch (err) {
        if (err.name === 'AbortError') return;
        setState({ status: 'error', spots: [], error: err.status === 404 && tab === 'recent' ? 'unavailable' : err.message });
      }
    }, tab === 'suggested' && serverQuery ? 300 : 0);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [tab, groupId, serverQuery, serverChips, fixKey, needsFix, attempt]);

  return { ...state, retry: () => setAttempt((n) => n + 1) };
}

function RowSkeleton() {
  return (
    <div className="study-rows" aria-busy="true" aria-label="Loading spots">
      {[0, 1, 2, 3, 4].map((i) => (
        <div className="study-row study-row--skeleton" key={i}>
          <span className="skeleton study-row__thumb" />
          <span className="stack-2">
            <span className="skeleton skeleton--title" />
            <span className="skeleton skeleton--short" />
          </span>
        </div>
      ))}
    </div>
  );
}

export function SpotLine({ spot, distance }) {
  const parts = [spot.categoryLabel || CATEGORY_LABELS[spot.category], distance].filter(Boolean);
  return (
    <span className="study-row__meta">
      {spot.ratingCount > 0 && (
        <span className="study-rating">
          <Star aria-hidden="true" />
          <span aria-hidden="true">{spot.avgRating?.toFixed(1)}</span>
          <span className="visually-hidden">Rated {spot.avgRating?.toFixed(1)} from {spot.ratingCount} {spot.ratingCount === 1 ? 'rating' : 'ratings'}</span>
        </span>
      )}
      <span className="truncate">{parts.join(' · ')}</span>
    </span>
  );
}

export function OpenLine({ open, className = '' }) {
  if (!open?.status || open.status === 'unknown') return null;
  return <span className={`study-open ${open.status === 'open' ? 'is-open' : ''} ${className}`}>{open.label}</span>;
}

function SpotChoice({ spot, distance, selected, onPick }) {
  return (
    <button type="button" className="study-row" onClick={() => onPick(spot)} aria-pressed={selected || undefined}>
      <span className="study-row__thumb" title={creditText(spot.photo) || undefined}>
        <SpotPhoto photo={spot.photo} category={spot.category} ratio={1} credit={false} sizes="56px" />
      </span>
      <span className="study-row__text">
        <span className="study-row__name"><SpotName name={spot.name} isOfficial={spot.isOfficial} showTip={false} /></span>
        <SpotLine spot={spot} distance={distance} />
        <OpenLine open={spot.open} />
      </span>
      {selected && <Check className="study-row__check" aria-label="Selected" />}
    </button>
  );
}

/**
 * Search and browse spots to share. Used inside a modal (SpotAttach) or as a step of the session and
 * poll creators. onPick(spot) gets the normalized spot.
 */
export default function SpotPicker({ groupId, me, onPick, selectedId = null, postLink = true }) {
  const units = me?.settings?.map?.units || 'mi';
  const fix = useLastFix();
  const [tab, setTab] = useState('suggested');
  const [query, setQuery] = useState('');
  const [chips, setChips] = useState([]);
  const [locating, setLocating] = useState(false);
  const [locError, setLocError] = useState('');
  const listRef = useRef(null);
  const data = useTabSpots(tab, { groupId, chips, query, fix });

  const toggleChip = (id) => setChips((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  const useMyLocation = useCallback(async () => {
    setLocating(true);
    setLocError('');
    try { await getPosition({ precise: me?.settings?.privacy?.preciseLocation !== false }); }
    catch (err) { setLocError(err.message); }
    finally { setLocating(false); }
  }, [me]);

  // Suggested is filtered by the server; every other tab is filtered here.
  const shown = useMemo(() => {
    let list = data.spots;
    if (tab !== 'suggested') {
      list = list.filter((s) => matchesQuery(s, query) && chips.every((c) => matchesChip(s, c)));
      if (tab === 'all') list = [...list].sort((a, b) => a.name.localeCompare(b.name));
      if (tab === 'nearby' && fix) list = [...list].sort((a, b) => milesBetween(fix, a) - milesBetween(fix, b)).slice(0, NEARBY_LIMIT);
    }
    return list;
  }, [data.spots, tab, query, chips, fix]);

  useEffect(() => { listRef.current?.scrollTo?.(0, 0); }, [tab]);

  const filtered = !!query.trim() || chips.length > 0;
  const clear = () => { setQuery(''); setChips([]); };
  const empty = {
    suggested: ['No spots match', 'Try fewer filters or a different word.'],
    saved: filtered ? ['No saved spots match', 'Try fewer filters, or look in All.'] : ['Nothing saved yet', 'Spots you save on the map or in Discover show up here.'],
    nearby: ['No spots match nearby', 'Try fewer filters, or look in All.'],
    recent: filtered ? ['No recent spots match', 'Try fewer filters, or look in All.'] : ['No spots shared here yet', 'Spots shared in this chat show up here, newest first.'],
    all: ['No spots match', 'Try fewer filters or a different word.'],
  }[tab];

  return (
    <div className="study-picker">
      <div className="study-picker__controls">
        <div className="search">
          <Search aria-hidden="true" />
          <label htmlFor={`spot-q-${groupId}`} className="visually-hidden">Search spots</label>
          <input
            id={`spot-q-${groupId}`}
            className="input"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Name, building or feature"
            autoComplete="off"
            enterKeyHint="search"
            data-autofocus
          />
        </div>
        <span id={`spot-tabs-${groupId}`} className="visually-hidden">Show</span>
        <Segmented name={`spot-tab-${groupId}`} value={tab} options={TABS} onChange={setTab} labelledBy={`spot-tabs-${groupId}`} />
        <div className="study-chips" role="group" aria-label="Filters">
          {CHIPS.map((c) => (
            <button key={c.id} type="button" className="pill" aria-pressed={chips.includes(c.id)} onClick={() => toggleChip(c.id)}>
              <Check className="pill__check" aria-hidden="true" />
              {c.label}
            </button>
          ))}
        </div>
      </div>

      <div className={`study-picker__list ${data.status === 'refreshing' ? 'is-refreshing' : ''}`} ref={listRef}>
        {tab === 'recent' && data.status !== 'error' && <p className="label-12 secondary study-picker__note">Shared in this chat, newest first</p>}
        {data.status === 'loading' && <RowSkeleton />}
        {data.status === 'needs-location' && (
          <div className="state">
            <p className="state__title">See spots near you</p>
            <p className="state__body">Your location is used on this device to sort spots by distance. It isn’t sent to the group.</p>
            {locError && <p className="field__hint field__hint--error" role="alert">{locError}</p>}
            <button type="button" className="btn btn--secondary" onClick={useMyLocation} disabled={locating} aria-busy={locating || undefined}>
              <LocateFixed aria-hidden="true" />
              {locating ? 'Finding you…' : 'Use my location'}
            </button>
          </div>
        )}
        {data.status === 'error' && (
          data.error === 'unavailable'
            ? <EmptyState title="Recent spots aren’t available yet">Look in Suggested or All for now.</EmptyState>
            : <ErrorState title="Spots didn’t load" onRetry={data.retry}>{data.error}</ErrorState>
        )}
        {(data.status === 'ready' || data.status === 'refreshing') && (
          shown.length ? (
            <div className="study-rows" aria-busy={data.status === 'refreshing' || undefined}>
              {shown.map((s) => (
                <SpotChoice key={s.id} spot={s} distance={distanceTo(fix, s, units)} selected={s.id === selectedId} onPick={onPick} />
              ))}
            </div>
          ) : (
            <EmptyState
              title={empty[0]}
              action={filtered ? <button type="button" className="btn btn--secondary" onClick={clear}>Clear search and filters</button> : null}
            >
              {empty[1]}
            </EmptyState>
          )
        )}
      </div>

      {postLink && groupId && (
        <p className="study-picker__post body-14">
          Can’t find it? <Link to={`/post?shareTo=${encodeURIComponent(groupId)}`}>Post a new spot</Link>
        </p>
      )}
    </div>
  );
}
