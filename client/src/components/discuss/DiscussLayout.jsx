import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useSearchParams } from 'react-router-dom';
import { Compass, Flame, Globe, House, PanelLeft, Plus, X } from 'lucide-react';
import AppShell from '../AppShell.jsx';
import { cached } from '../../lib/api.js';
import { isOn } from '../../lib/features.js';
import { useSlidingIndicator } from '../../lib/useSlidingIndicator.js';
import SearchBar from './search/SearchBar.jsx';
import { tablesApi } from './tables/tablesApi.js';
import { useMyTablesVersion } from './tables/myTables.js';
import { TableIcon } from './tables/ui.jsx';
import JoinButton from './tables/JoinButton.jsx';
import { compactCount } from './discussApi.js';
import '../../styles/discuss.css';
import '../../styles/discuss-tables.css';

const FEED_LINKS = [
  { feed: 'home', label: 'Home', icon: House },
  { feed: 'popular', label: 'Popular', icon: Flame },
  { feed: 'all', label: 'All', icon: Globe },
];
const SHOWN_TABLES = 8;

/** GET once per mount (and again when `version` changes), showing the last answer straight away. */
function useCachedGet(path, load, version = 0) {
  const [data, setData] = useState(() => cached(path) || null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const ctrl = new AbortController();
    load({ signal: ctrl.signal }).then((d) => { setData(d); setError(false); }).catch((e) => { if (e.name !== 'AbortError') setError(true); });
    return () => ctrl.abort();
  }, [path, version]); // eslint-disable-line react-hooks/exhaustive-deps
  return { data, error };
}

/** Left column: the three feeds, your Tables, Browse and Create. Also the phone drawer's content. */
export function DiscussNav({ onNavigate }) {
  const location = useLocation();
  const [params] = useSearchParams();
  const ref = useRef(null);
  const [all, setAll] = useState(false);
  const myTablesVersion = useMyTablesVersion(); // bumps right after a join, leave, invite accept, create or delete
  const mine = useCachedGet('/tables/mine', tablesApi.mine, myTablesVersion);
  const tables = (mine.data?.tables || []).filter((t) => t.membership?.status === 'active');
  const onFeed = location.pathname === '/discuss';
  const feed = onFeed ? (['home', 'popular', 'all'].includes(params.get('feed')) ? params.get('feed') : 'home') : null;
  const tableMatch = location.pathname.match(/^\/t\/([^/]+)/);
  const current = tableMatch ? decodeURIComponent(tableMatch[1]).toLowerCase() : null;
  useSlidingIndicator(ref, '[aria-current="page"]', [location.pathname, location.search, tables.length, all], 'discuss-nav');

  const shown = all ? tables : tables.slice(0, SHOWN_TABLES);
  return (
    <nav className="dc-nav__inner slide-ind slide-ind--nav" ref={ref} aria-label="Discussion">
      <ul className="dc-nav__list">
        {(isOn('discussFeedTabs') ? FEED_LINKS : []).map(({ feed: f, label, icon: Icon }) => (
          <li key={f}>
            <Link to={f === 'home' ? '/discuss' : `/discuss?feed=${f}`} className="nav-item dc-nav__item" aria-current={feed === f ? 'page' : undefined} onClick={onNavigate}>
              <Icon aria-hidden="true" />{label}
            </Link>
          </li>
        ))}
      </ul>

      <p className="dc-nav__heading" id="dc-your-tables">Your Tables</p>
      {mine.data == null && !mine.error ? (
        <div className="dc-nav__skel" aria-busy="true" role="status" aria-label="Loading your Tables">
          {[0, 1, 2].map((i) => <span key={i} className="skeleton" />)}
        </div>
      ) : tables.length ? (
        <ul className="dc-nav__list" aria-labelledby="dc-your-tables">
          {shown.map((t) => (
            <li key={t.id}>
              <Link to={`/t/${t.handle}`} className="nav-item dc-nav__item dc-nav__table" aria-current={current === t.handle.toLowerCase() ? 'page' : undefined} onClick={onNavigate} title={t.displayName}>
                <TableIcon table={t} size={24} />
                <span className="truncate">t/{t.handle}</span>
              </Link>
            </li>
          ))}
          {tables.length > SHOWN_TABLES && (
            <li>
              <button type="button" className="dc-nav__more" onClick={() => setAll((a) => !a)} aria-expanded={all}>
                {all ? 'Show fewer' : `Show all ${tables.length}`}
              </button>
            </li>
          )}
        </ul>
      ) : (
        <p className="dc-nav__empty label-12 secondary">{mine.error ? 'Your Tables didn’t load.' : 'Tables you join show up here.'}</p>
      )}

      <ul className="dc-nav__list dc-nav__list--end">
        <li>
          <NavLink to="/discuss/tables" end className="nav-item dc-nav__item" onClick={onNavigate}>
            <Compass aria-hidden="true" />Browse Tables
          </NavLink>
        </li>
      </ul>
      <Link to="/discuss/tables/new" className="btn btn--secondary btn--sm dc-nav__create" onClick={onNavigate}>
        <Plus aria-hidden="true" />Create a Table
      </Link>
    </nav>
  );
}

const RULES = [
  { title: 'Be kind', text: 'Disagree with ideas, not people. No harassment or personal attacks.' },
  { title: 'Keep it about Berkeley', text: 'Studying, spots, classes and campus life.' },
  { title: 'No one’s private info', text: 'Don’t post names, schedules or photos of people who didn’t agree to it.' },
  { title: 'Anonymous isn’t a loophole', text: 'Anonymous posts hide your name from everyone, including moderators. Site admins can look up the author only for safety reports. The same rules apply.' },
  { title: 'Report, don’t pile on', text: 'Use Report on posts and comments that break these rules.' },
];

/** Right column: trending Tables, Tables you might like, community rules. */
export function DiscussRail() {
  const trending = useCachedGet('/tables/trending?limit=5', (o) => tablesApi.trending(5, o));
  const suggested = useCachedGet('/tables/suggested?limit=4', (o) => tablesApi.suggested(4, o));
  const [joined, setJoined] = useState({});
  const sugg = (suggested.data?.tables || []).map((t) => joined[t.id] || t);

  return (
    <div className="dc-rail__inner">
      <section className="dc-rail__section" aria-labelledby="dc-trending">
        <h2 className="dc-rail__heading" id="dc-trending">Trending Tables</h2>
        {trending.data == null && !trending.error ? <RailSkeleton /> : trending.data?.tables?.length ? (
          <ol className="dc-rail__list">
            {trending.data.tables.map((t, i) => (
              <li key={t.id}>
                <Link to={`/t/${t.handle}`} className="dc-rail__row">
                  <span className="dc-rail__rank tabular" aria-hidden="true">{i + 1}</span>
                  <TableIcon table={t} size={32} />
                  <span className="dc-rail__text">
                    <span className="dc-rail__handle">t/{t.handle}</span>
                    <span className="label-12 secondary">{compactCount(t.memberCount)} {t.memberCount === 1 ? 'member' : 'members'}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        ) : <p className="label-12 secondary">{trending.error ? 'Trending Tables didn’t load.' : 'Nothing trending this week yet.'}</p>}
      </section>

      <section className="dc-rail__section" aria-labelledby="dc-suggested">
        <h2 className="dc-rail__heading" id="dc-suggested">Tables you might like</h2>
        {suggested.data == null && !suggested.error ? <RailSkeleton /> : sugg.length ? (
          <ul className="dc-rail__list">
            {sugg.map((t) => (
              <li key={t.id} className="dc-rail__sugg">
                <Link to={`/t/${t.handle}`} className="dc-rail__row dc-rail__row--sugg">
                  <TableIcon table={t} size={32} />
                  <span className="dc-rail__text">
                    <span className="dc-rail__handle">t/{t.handle}</span>
                    <span className="label-12 secondary truncate">{t.reason || `${compactCount(t.memberCount)} members`}</span>
                  </span>
                </Link>
                <JoinButton table={t} size="sm" onChange={(next) => setJoined((j) => ({ ...j, [t.id]: next }))} />
              </li>
            ))}
          </ul>
        ) : <p className="label-12 secondary">{suggested.error ? 'Suggestions didn’t load.' : 'You’re in every Table we’d suggest.'}</p>}
        <Link to="/discuss/tables" className="dc-rail__all label-13">Browse all Tables</Link>
      </section>

      <section className="dc-rail__section" aria-labelledby="dc-rules">
        <h2 className="dc-rail__heading" id="dc-rules">Community rules</h2>
        <ol className="dc-rules">
          {RULES.map((r) => (
            <li key={r.title}>
              <span className="dc-rules__title">{r.title}</span>
              <span className="label-12 secondary">{r.text}</span>
            </li>
          ))}
        </ol>
        <Link to="/guidelines" className="dc-rail__all label-13">Full community guidelines</Link>
      </section>
    </div>
  );
}

function RailSkeleton() {
  return (
    <div className="dc-rail__skel" aria-busy="true" role="status" aria-label="Loading">
      {[0, 1, 2].map((i) => <span key={i} className="skeleton" />)}
    </div>
  );
}

/** The phone / tablet slide-out with the same nav. Escape, the backdrop and the close button close it. */
function NavDrawer({ onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    const opener = document.activeElement;
    document.body.classList.add('modal-open');
    ref.current?.querySelector('a, button')?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
      if (e.key !== 'Tab') return;
      const f = [...ref.current.querySelectorAll('a[href], button:not(:disabled)')];
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); document.body.classList.remove('modal-open'); opener?.focus?.(); };
  }, [onClose]);
  return (
    <div className="dc-drawer" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="dc-drawer__panel" role="dialog" aria-modal="true" aria-label="Discussion menu" ref={ref}>
        <div className="dc-drawer__head">
          <span className="display-20">Discussion</span>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close menu"><X aria-hidden="true" /></button>
        </div>
        <DiscussNav onNavigate={onClose} />
      </div>
    </div>
  );
}

/**
 * The Discussion frame (spec Part 2): left nav (Home, Popular, All, Your Tables, Browse, Create), the page in the
 * middle under the search bar, and a right rail (trending Tables, Tables you might like, rules). Below 1200 px
 * the rail is dropped; below 1024 px the nav moves into a slide-out opened from the header.
 * rail: replaces the default right rail (a Table page passes its About sidebar); rail={false} hides it.
 * Agent 7's pages (Tables, search, profiles) render inside it too.
 */
export default function DiscussLayout({ children, rail, wide = false }) {
  const [drawer, setDrawer] = useState(false);
  const location = useLocation();
  useEffect(() => setDrawer(false), [location.pathname, location.search]);
  const columns = isOn('discussSideColumns'); // off = one centered column: no left nav, no right rail, no menu button
  const railContent = !columns || rail === false ? null : rail ?? <DiscussRail />;

  return (
    <AppShell flush>
      <div className={`dc ${railContent ? '' : 'dc--no-rail'} ${wide ? 'dc--wide' : ''} ${columns ? '' : 'dc--single'}`}>
        {columns && (
          <aside className="dc-nav" aria-label="Discussion navigation">
            <DiscussNav />
          </aside>
        )}
        <div className="dc-center">
          {(columns || isOn('discussSearch')) && <div className="dc-head">
            {columns && <button type="button" className="icon-btn dc-head__menu" onClick={() => setDrawer(true)} aria-label="Discussion menu" aria-haspopup="dialog" aria-expanded={drawer}>
              <PanelLeft aria-hidden="true" />
            </button>}
            {isOn('discussSearch') && <SearchBar className="dc-head__search" />}
          </div>}
          <div className="dc-body">{children}</div>
        </div>
        {railContent && <aside className="dc-rail" aria-label="More in Discussion">{railContent}</aside>}
      </div>
      {columns && drawer && <NavDrawer onClose={() => setDrawer(false)} />}
    </AppShell>
  );
}
