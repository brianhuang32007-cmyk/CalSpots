import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FileText } from 'lucide-react';
import { ErrorState } from '../../States.jsx';
import { useAuth } from '../../../auth/AuthContext.jsx';
import { formatDate, formatTime } from '../../../lib/format.js';
import { CATEGORY_LABELS } from '../../../lib/spots.js';
import { Segmented } from '../../settings/ui.jsx';
import { ago, groupsApi } from '../groupsApi.js';
import { SpotName } from '../../spots/SpotBadge.jsx';

const TABS = [
  { value: 'spots', label: 'Spots' },
  { value: 'sessions', label: 'Sessions' },
  { value: 'photos', label: 'Photos' },
  { value: 'files', label: 'Files' },
  { value: 'links', label: 'Links' },
];
const EMPTY = {
  spots: 'Spots shared in the chat collect here.',
  sessions: 'Study sessions planned in the chat collect here.',
  photos: 'Photos sent in the chat collect here.',
  files: 'Files sent in the chat collect here.',
  links: 'Links sent in the chat collect here.',
};

/** "Shared by Maya · 2 days ago" from a shared item ({ senderName, at }). */
const by = (item) => {
  const who = (item.senderName || '').split(' ')[0];
  return [who ? `Shared by ${who}` : null, item.at ? ago(item.at) : null].filter(Boolean).join(' · ');
};
const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const host = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } };

/** Spots, sessions, photos, files and links from the chat, one tab each. */
export default function SharedContent({ group: g }) {
  const { user } = useAuth();
  const ap = user?.settings?.appearance;
  const [tab, setTab] = useState('spots');
  const [state, setState] = useState({ status: 'loading', items: [], nextCursor: null });
  const [attempt, setAttempt] = useState(0);
  const [more, setMore] = useState(false);

  useEffect(() => {
    const ctrl = new AbortController();
    setState((s) => ({ ...s, status: s.items.length ? 'switching' : 'loading' }));
    groupsApi.shared(g.id, tab, null, { signal: ctrl.signal })
      .then((d) => setState({ status: 'ready', items: d.items || [], nextCursor: d.nextCursor || null, tab }))
      .catch((err) => { if (err.name !== 'AbortError') setState({ status: 'error', items: [], nextCursor: null, error: err.message }); });
    return () => ctrl.abort();
  }, [g.id, tab, attempt]);

  const loadMore = async () => {
    setMore(true);
    try {
      const d = await groupsApi.shared(g.id, tab, state.nextCursor);
      setState((s) => ({ ...s, items: [...s.items, ...(d.items || [])], nextCursor: d.nextCursor || null }));
    } catch { /* keep the button */ }
    setMore(false);
  };

  // The server sends one item per photo or file (a message can carry several), keyed by its message.
  const keyOf = (item, i) => `${item.messageId || item.id || 'x'}-${i}`;
  // While the next tab loads, the old tab's items stay dimmed, but only drawn in their own tab's layout.
  const shownTab = state.tab || tab;
  const empty = state.status === 'ready' && !state.items.length;

  return (
    <section className="gr-info__section" aria-labelledby="gr-shared">
      <h3 className="gr-info__title" id="gr-shared">Shared in the chat</h3>
      <div className="gr-fill-seg">
        <Segmented name={`gr-shared-${g.id}`} value={tab} options={TABS} onChange={setTab} labelledBy="gr-shared" />
      </div>
      <div className={`gr-shared ${state.status === 'switching' ? 'is-switching' : ''}`} aria-busy={state.status === 'loading' || state.status === 'switching'}>
        {state.status === 'loading' && <p className="gr-hint" role="status">Loading…</p>}
        {state.status === 'error' && <ErrorState title="That didn’t load" onRetry={() => setAttempt((n) => n + 1)}>{state.error}</ErrorState>}
        {empty && <p className="gr-hint">{EMPTY[shownTab]}</p>}

        {shownTab === 'spots' && state.items.length > 0 && (
          <ul className="gr-shared__list">
            {state.items.map((m, i) => (
              <li key={keyOf(m, i)}>
                <SpotName isOfficial={m.spot.isOfficial} wrap><Link to={`/spots/${m.spot.id}`} className="gr-shared__name">{m.spot.name}</Link></SpotName>
                <span className="gr-shared__meta">{[CATEGORY_LABELS[m.spot.category], by(m)].filter(Boolean).join(' · ')}</span>
              </li>
            ))}
          </ul>
        )}
        {shownTab === 'sessions' && state.items.length > 0 && (
          <ul className="gr-shared__list">
            {state.items.map((s, i) => {
              return (
                <li key={keyOf(s, i)}>
                  <span className="gr-shared__name">{s.spot?.name || 'Study session'}</span>
                  <span className="gr-shared__meta">
                    {[`${formatDate(s.startsAt, ap)}, ${formatTime(s.startsAt, ap)}`, s.cancelled ? 'Canceled' : s.counts ? `${s.counts.going} going` : null].filter(Boolean).join(' · ')}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {shownTab === 'photos' && state.items.length > 0 && (
          <ul className="gr-photos">
            {state.items.map((p, i) => (
              <li key={keyOf(p, i)}>
                <a href={p.url} target="_blank" rel="noreferrer" className="gr-photos__item">
                  <img src={p.url} alt={p.name || 'Shared photo'} loading="lazy" />
                </a>
              </li>
            ))}
          </ul>
        )}
        {shownTab === 'files' && state.items.length > 0 && (
          <ul className="gr-shared__list">
            {state.items.map((f, i) => (
              <li key={keyOf(f, i)} className="gr-shared__file">
                <FileText aria-hidden="true" />
                <span className="gr-shared__file-text">
                  <a href={f.url} target="_blank" rel="noreferrer" className="gr-shared__name">{f.name || 'File'}</a>
                  <span className="gr-shared__meta">{[f.size ? kb(f.size) : null, by(f)].filter(Boolean).join(' · ')}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
        {shownTab === 'links' && state.items.length > 0 && (
          <ul className="gr-shared__list">
            {state.items.map((m, i) => {
              const l = m.link || {};
              return (
                <li key={keyOf(m, i)}>
                  <a href={l.url} target="_blank" rel="noreferrer noopener" className="gr-shared__name">{l.title || host(l.url)}</a>
                  <span className="gr-shared__meta">{[l.siteName || host(l.url), by(m)].filter(Boolean).join(' · ')}</span>
                </li>
              );
            })}
          </ul>
        )}
        {state.nextCursor && (
          <button type="button" className="link-button gr-info__more" onClick={loadMore} disabled={more}>{more ? 'Loading…' : 'Show more'}</button>
        )}
      </div>
    </section>
  );
}
