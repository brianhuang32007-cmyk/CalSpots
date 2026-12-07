import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Search } from 'lucide-react';
import { cached } from '../../lib/api.js';
import { useSpots } from '../../lib/spots.js';
import { EmptyState, ErrorState } from '../States.jsx';
import { GroupAvatar, GroupSkeleton } from './ui.jsx';
import { groupsApi, plural, PRIVACY } from './groupsApi.js';
import { useJoinGroup } from './useJoin.js';

const SIZES = [
  { value: '', label: 'Any size' },
  { value: 'small', label: 'Up to 10 people' },
  { value: 'medium', label: '11 to 50 people' },
  { value: 'large', label: 'More than 50' },
];

/** Join / Request to join / Requested / Open, for a group card the viewer may not be in. */
export function JoinButton({ group, state, setState, size = 'sm' }) {
  const join = useJoinGroup();
  const cls = `btn ${size === 'sm' ? 'btn--sm' : ''}`;
  if (state === 'member') return <Link to={`/groups/${group.id}`} className={`${cls} btn--secondary gr-join`}>Open</Link>;
  if (state === 'requested') return <span className={`${cls} btn--secondary gr-join gr-join--done`} aria-disabled="true"><Check aria-hidden="true" />Requested</span>;
  const asking = group.privacy === 'invite_only';
  return (
    <button type="button" className={`${cls} ${size === 'sm' ? 'btn--secondary' : 'btn--primary'} gr-join`} onClick={() => join(group, { before: state, onState: setState })}>
      {asking ? 'Request to join' : 'Join'}
    </button>
  );
}

const startState = (g) => (g.role ? 'member' : g.requested ? 'requested' : 'none');

/** A group in Discover: the row opens its preview; the button joins without leaving the list. */
function DiscoverRow({ group: g, why, states, setStates, active }) {
  const state = states[g.id] ?? startState(g);
  const meta = [g.topic, plural(g.memberCount, 'member'), g.homeSpot?.name].filter(Boolean).join(' · ');
  return (
    <div className={`gr-drow ${active ? 'is-active' : ''} ${g.privacy === 'invite_only' && state === 'none' ? 'gr-drow--wide' : ''}`}>
      <GroupAvatar group={g} size={40} />
      <div className="gr-drow__text">
        <Link to={`/groups/${g.id}`} className="gr-drow__link" aria-current={active ? 'page' : undefined}>
          <span className="gr-drow__name">{g.name}</span>
        </Link>
        <span className="gr-drow__meta">{meta}</span>
        {why ? <span className="gr-drow__why">{why}</span> : g.privacy === 'invite_only' && <span className="gr-drow__why">{PRIVACY.invite_only.label}</span>}
      </div>
      <div className="gr-drow__trail">
        <JoinButton group={g} state={state} setState={(s) => setStates((m) => ({ ...m, [g.id]: s }))} />
      </div>
    </div>
  );
}

export default function Discover({ activeId }) {
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [topic, setTopic] = useState('');
  const [spot, setSpot] = useState('');
  const [size, setSize] = useState('');
  const [states, setStates] = useState({}); // id → 'member' | 'requested' | 'none' after an action here
  const searchId = useId();
  const spotId = useId();
  const sizeId = useId();
  const { spots } = useSpots();
  const spotOptions = useMemo(() => [...spots].sort((a, b) => a.name.localeCompare(b.name)), [spots]);

  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);

  const [topics, setTopics] = useState(() => cached('/groups/topics')?.topics || []);
  useEffect(() => { groupsApi.topics().then((d) => setTopics(d.topics || [])).catch(() => {}); }, []);

  const [suggested, setSuggested] = useState(() => ({ status: cached('/groups/suggested') ? 'ready' : 'loading', groups: cached('/groups/suggested')?.groups || [] }));
  useEffect(() => {
    groupsApi.suggested().then((d) => setSuggested({ status: 'ready', groups: d.groups || [] })).catch(() => setSuggested({ status: 'error', groups: [] }));
  }, []);

  const params = { topic, spot, size, q: query };
  const key = JSON.stringify(params);
  const [results, setResults] = useState({ status: 'loading', groups: [], nextCursor: null, key: '' });
  const [attempt, setAttempt] = useState(0);
  const [more, setMore] = useState(false);
  const latest = useRef(key);
  latest.current = key;
  useEffect(() => {
    const ctrl = new AbortController();
    setResults((r) => ({ ...r, status: r.groups.length ? 'switching' : 'loading' }));
    groupsApi.discover(params, { signal: ctrl.signal })
      .then((d) => setResults({ status: 'ready', groups: d.groups || [], nextCursor: d.nextCursor || null, key }))
      .catch((err) => { if (err.name !== 'AbortError') setResults({ status: 'error', groups: [], nextCursor: null, error: err.message, key }); });
    return () => ctrl.abort();
  }, [key, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadMore = async () => {
    setMore(true);
    try {
      const d = await groupsApi.discover({ ...params, cursor: results.nextCursor });
      if (latest.current === key) setResults((r) => ({ ...r, groups: [...r.groups, ...(d.groups || []).filter((g) => !r.groups.some((x) => x.id === g.id))], nextCursor: d.nextCursor || null }));
    } catch { /* the button stays; try again */ }
    setMore(false);
  };

  const filtered = !!(topic || spot || size || query);
  const showSuggested = !filtered && suggested.status === 'ready' && suggested.groups.length > 0;
  const suggestedIds = new Set(showSuggested ? suggested.groups.map((g) => g.id) : []);
  const rest = results.groups.filter((g) => !suggestedIds.has(g.id));
  const clear = () => { setQ(''); setQuery(''); setTopic(''); setSpot(''); setSize(''); };

  return (
    <div className="gr-discover">
      <div className="search">
        <label htmlFor={searchId} className="visually-hidden">Search groups</label>
        <Search aria-hidden="true" />
        <input id={searchId} className="input" type="search" placeholder="Search by name or class" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
      </div>

      {topics.length > 0 && (
        <div className="gr-chips" role="group" aria-label="Topic">
          <button type="button" className="pill" aria-pressed={!topic} onClick={() => setTopic('')}>
            <Check className="pill__check" aria-hidden="true" />All topics
          </button>
          {topics.map((t) => (
            <button key={t.key} type="button" className="pill" aria-pressed={topic === t.key} onClick={() => setTopic(topic === t.key ? '' : t.key)}>
              <Check className="pill__check" aria-hidden="true" />{t.label}
            </button>
          ))}
        </div>
      )}

      <div className="gr-filters">
        <div className="gr-filters__item">
          <label htmlFor={spotId} className="visually-hidden">Home spot</label>
          <select id={spotId} className="select" value={spot} onChange={(e) => setSpot(e.target.value)}>
            <option value="">Any spot</option>
            {spotOptions.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
        <div className="gr-filters__item gr-filters__item--size">
          <label htmlFor={sizeId} className="visually-hidden">Group size</label>
          <select id={sizeId} className="select" value={size} onChange={(e) => setSize(e.target.value)}>
            {SIZES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        </div>
      </div>

      {showSuggested && (
        <section className="gr-section" aria-labelledby="gr-suggested">
          <h2 className="gr-section__title" id="gr-suggested">Suggested for you</h2>
          <ul className="gr-rows">
            {suggested.groups.map((g) => (
              <li key={g.id}><DiscoverRow group={g} why={g.why} states={states} setStates={setStates} active={g.id === activeId} /></li>
            ))}
          </ul>
        </section>
      )}

      <section className={`gr-section ${results.status === 'switching' ? 'is-switching' : ''}`} aria-labelledby="gr-all" aria-busy={results.status !== 'ready' && results.status !== 'error'}>
        <h2 className="gr-section__title" id="gr-all">{filtered ? 'Results' : showSuggested ? 'More groups' : 'Groups'}</h2>
        {results.status === 'loading' && <GroupSkeleton count={4} label="Loading groups" />}
        {results.status === 'error' && <ErrorState title="Groups didn’t load" onRetry={() => setAttempt((n) => n + 1)}>{results.error}</ErrorState>}
        {(results.status === 'ready' || results.status === 'switching') && !rest.length && (
          filtered ? (
            <EmptyState title="No groups match" action={<button type="button" className="btn btn--secondary" onClick={clear}>Clear filters</button>}>
              Try another topic or spot, or start the group yourself.
            </EmptyState>
          ) : (
            <EmptyState title="Nothing to browse yet" action={<Link to="/groups/new" className="btn btn--secondary">New group</Link>}>
              {showSuggested ? 'That’s every open group for now.' : 'No public or invite-only groups yet. Start the first one.'}
            </EmptyState>
          )
        )}
        {rest.length > 0 && (
          <ul className="gr-rows">
            {rest.map((g) => <li key={g.id}><DiscoverRow group={g} states={states} setStates={setStates} active={g.id === activeId} /></li>)}
          </ul>
        )}
        {results.nextCursor && results.status === 'ready' && (
          <button type="button" className="btn btn--secondary gr-more" onClick={loadMore} disabled={more} aria-busy={more || undefined}>
            {more ? 'Loading…' : 'Show more groups'}
          </button>
        )}
      </section>
    </div>
  );
}
