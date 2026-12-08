import { useEffect, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown } from 'lucide-react';
import Markdown from '../../posts/Markdown.jsx';
import Avatar from '../../Avatar.jsx';
import { SpotLinkCard } from '../../posts/bits.jsx';
import { cached } from '../../../lib/api.js';
import { CATEGORY_LABEL, createdOn, tablesApi } from './tablesApi.js';
import { TableHandle, TableIcon, TableCounts } from './ui.jsx';
import { isOn } from '../../../lib/features.js';

/**
 * Everything about a Table besides its posts: the long description, created date and category, rules, home study
 * spot, moderators and related Tables. `rail`: the narrow sidebar version (desktop), else the About tab.
 */
export default function TableAbout({ table, rail = false }) {
  return (
    <div className={`tb-about ${rail ? 'tb-about--rail' : ''}`}>
      <section className="tb-about__sec" aria-labelledby={`about-${table.id}`}>
        <h2 className="tb-about__title" id={`about-${table.id}`}>{rail ? `About t/${table.handle}` : 'About'}</h2>
        {table.about ? (
          <Markdown text={table.about} className={`body-14 tb-about__md ${rail ? 'tb-about__md--clamp' : ''}`} />
        ) : (
          <p className="body-14 secondary">{table.description || 'The moderators haven’t written an About section yet.'}</p>
        )}
        <dl className="tb-about__facts label-13">
          <div><dt className="secondary">Created</dt><dd>{createdOn(table.createdAt)}</dd></div>
          <div><dt className="secondary">Category</dt><dd>{CATEGORY_LABEL[table.category] || 'Other'}</dd></div>
          {!rail && <div><dt className="secondary">Posts</dt><dd className="tabular">{(table.postCount || 0).toLocaleString('en-US')}</dd></div>}
        </dl>
        {rail && table.about && <Link to={`/t/${table.handle}/about`} className="label-13 tb-about__more">Read more</Link>}
      </section>

      {table.homeSpot && (
        <section className="tb-about__sec" aria-labelledby={`spot-${table.id}`}>
          <h2 className="tb-about__title" id={`spot-${table.id}`}>Home study spot</h2>
          <SpotLinkCard spot={table.homeSpot} />
        </section>
      )}

      <Rules rules={table.rules || []} handle={table.handle} />

      {table.moderators?.length > 0 && (
        <section className="tb-about__sec" aria-labelledby={`mods-${table.id}`}>
          <h2 className="tb-about__title" id={`mods-${table.id}`}>Moderators</h2>
          <ul className="tb-mods">
            {table.moderators.slice(0, rail ? 5 : 50).map((m) => (
              <li key={m.id}>
                <Link to={isOn('profileLinks') ? `/u/${encodeURIComponent(m.username)}` : '#'} onClick={isOn('profileLinks') ? undefined : (e) => e.preventDefault()} className="tb-mods__link" tabIndex={isOn('profileLinks') ? undefined : -1}>
                  <Avatar person={m} size={24} />
                  <span className="truncate">{m.name || m.username}</span>
                  {m.id === table.owner?.id && <span className="label-12 secondary tb-mods__role">Owner</span>}
                </Link>
              </li>
            ))}
          </ul>
          {rail && table.moderators.length > 5 && <Link to={`/t/${table.handle}/about`} className="label-13">See all {table.moderators.length}</Link>}
        </section>
      )}

      <Related table={table} rail={rail} />
    </div>
  );
}

/** Rules, numbered. Each one opens to show its description. */
function Rules({ rules, handle }) {
  const id = useId();
  if (!rules.length) return null;
  return (
    <section className="tb-about__sec" aria-labelledby={id}>
      <h2 className="tb-about__title" id={id}>Rules of t/{handle}</h2>
      <ol className="tb-rules">
        {rules.map((r, i) => <Rule key={`${i}-${r.title}`} rule={r} n={i + 1} />)}
      </ol>
    </section>
  );
}

function Rule({ rule, n }) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  if (!rule.description) {
    return <li className="tb-rule"><span className="tb-rule__head"><span className="tb-rule__n tabular">{n}</span><span className="tb-rule__title">{rule.title}</span></span></li>;
  }
  return (
    <li className="tb-rule">
      <button type="button" className="tb-rule__head tb-rule__btn" aria-expanded={open} aria-controls={panel} onClick={() => setOpen((o) => !o)}>
        <span className="tb-rule__n tabular">{n}</span>
        <span className="tb-rule__title">{rule.title}</span>
        <ChevronDown className="tb-rule__chev" aria-hidden="true" />
      </button>
      <p id={panel} className="tb-rule__desc body-14 secondary" hidden={!open}>{rule.description}</p>
    </li>
  );
}

/** Popular Tables in the same category (there's no "related" endpoint; same category is the closest signal). */
function Related({ table, rail }) {
  const path = tablesApi.listPath({ category: table.category, sort: 'popular' });
  const [list, setList] = useState(() => cached(path)?.tables || null);
  const id = useId();
  useEffect(() => {
    const ctrl = new AbortController();
    tablesApi.list({ category: table.category, sort: 'popular' }, { signal: ctrl.signal })
      .then((d) => setList(d.tables || []))
      .catch(() => setList((l) => l || []));
    return () => ctrl.abort();
  }, [table.category]);
  const others = (list || []).filter((t) => t.id !== table.id).slice(0, rail ? 4 : 6);
  if (!others.length) return null;
  return (
    <section className="tb-about__sec" aria-labelledby={id}>
      <h2 className="tb-about__title" id={id}>Related Tables</h2>
      <ul className="tb-related">
        {others.map((t) => (
          <li key={t.id}>
            <Link to={`/t/${t.handle}`} className="tb-related__link">
              <TableIcon table={t} size={32} />
              <span className="tb-related__text">
                <TableHandle table={t} className="truncate" />
                <span className="label-12 secondary"><TableCounts table={t} online={false} /></span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
