import { Link, useSearchParams } from 'react-router-dom';
import SaveButton from '../../saves/SaveButton.jsx';
import { EyeOff, Star } from 'lucide-react';
import Stars from '../../Stars.jsx';
import { EmptyState, ErrorState } from '../../States.jsx';
import { Segmented } from '../../settings/ui.jsx';
import SpotPhoto from '../../discover/SpotPhoto.jsx';
import { CATEGORY_LABELS } from '../../../lib/spots.js';
import { ago, fullDate } from '../../posts/postsApi.js';
import PostCard, { PostCardSkeleton } from '../PostCard.jsx';
import TableRow from '../tables/TableRow.jsx';
import { LineTabs, TableRowSkeleton } from '../tables/ui.jsx';
import CommentResult from '../search/CommentResult.jsx';
import PagedFooter from '../search/PagedFooter.jsx';
import usePaged from '../search/usePaged.js';
import { isOn } from '../../../lib/features.js';
import ProfileCollections from '../../collections/ProfileCollections.jsx';
import { SpotName } from '../../spots/SpotBadge.jsx';
import SpotBadge from '../../spots/SpotBadge.jsx';

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'posts', label: 'Posts' },
  { id: 'comments', label: 'Comments' },
  { id: 'spots', label: 'Spots' },
  { id: 'reviews', label: 'Reviews' },
  { id: 'tables', label: 'Tables' },
  { id: 'saved', label: 'Saved' },
  { id: 'collections', label: 'Collections' },
  { id: 'upvoted', label: 'Upvoted' },
  { id: 'anonymous', label: 'Posted anonymously' },
];
const SORTS = {
  posts: [{ value: 'new', label: 'New' }, { value: 'top', label: 'Top' }, { value: 'hot', label: 'Hot' }],
  comments: [{ value: 'new', label: 'New' }, { value: 'top', label: 'Top' }],
};
const EMPTY = {
  overview: ['No activity yet.', 'Posts, comments and spots show up here.'],
  posts: ['No posts yet.'],
  comments: ['No comments yet.'],
  spots: ['No spots posted yet.'],
  reviews: ['No reviews yet.'],
  tables: ['Not in any public Tables yet.'],
  saved: ['Nothing saved yet.', 'Save posts and spots to find them here later. Only you see this tab.'],
  upvoted: ['No upvotes yet.'],
  anonymous: ['Nothing posted anonymously.', 'Posts and comments you make as “Anonymous student” collect here. Only you see this tab.'],
};

/**
 * A profile's Discussion activity (spec Part 11): Overview, Posts (New / Top / Hot), Comments, Spots, Reviews,
 * Tables, Saved (yours only), Upvoted (yours, or public when they allow it), and for the owner "Posted anonymously".
 * Which tabs show comes from profile.activityTabs; the tab and sort live in ?tab= and ?sort=.
 */
export default function ProfileActivity({ profile }) {
  const [params, setParams] = useSearchParams();
  const allowed = profile.activityTabs || { overview: true, posts: true, comments: true, spots: true };
  const tabs = TABS.filter((t) => (t.id === 'saved' || t.id === 'collections') && !isOn('saved') ? false : (t.id === 'collections' ? allowed.collections !== false : allowed[t.id]));
  const tab = tabs.some((t) => t.id === params.get('tab')) ? params.get('tab') : 'overview';
  const sorts = isOn('sorting') ? SORTS[tab] : null; // simpler mode: newest first, no sort control
  const sort = sorts?.some((s) => s.value === params.get('sort')) ? params.get('sort') : 'new';
  const path = `/users/${encodeURIComponent(profile.username)}/activity?type=${tab}${sorts && sort !== 'new' ? `&sort=${sort}` : ''}`;
  const paged = usePaged(tab === 'collections' ? null : path);

  const set = (patch) => {
    const next = new URLSearchParams(params);
    Object.entries(patch).forEach(([k, v]) => { if (v) next.set(k, v); else next.delete(k); });
    if (next.get('tab') === 'overview') next.delete('tab');
    if (next.get('sort') === 'new') next.delete('sort');
    setParams(next, { replace: true, preventScrollReset: true });
  };
  const switching = paged.status === 'switching';
  const ready = paged.status === 'ready' || switching;
  const [title, body] = EMPTY[tab] || EMPTY.overview;
  const listKind = tab === 'spots' ? 'spots' : tab === 'tables' ? 'tables' : 'mixed';

  return (
    <section className="pa" aria-label="Activity">
      <LineTabs tabs={tabs} value={tab} onChange={(id) => set({ tab: id, sort: '' })} label="Activity" idPrefix="pa" />
      {(sorts || tab === 'anonymous' || tab === 'saved') && (
        <div className="pa__controls">
          {sorts && (
            <>
              <span id="pa-sort" className="visually-hidden">Sort</span>
              <Segmented name="pa-sort" labelledBy="pa-sort" value={sort} options={sorts} onChange={(v) => set({ sort: v })} />
            </>
          )}
          {(tab === 'anonymous' || tab === 'saved') && <p className="label-13 secondary pa__private"><EyeOff aria-hidden="true" />Only you can see this.</p>}
        </div>
      )}
      <div id={`pa-panel-${tab}`} role="tabpanel" aria-labelledby={`pa-tab-${tab}`} aria-busy={paged.status === 'loading' || switching} className="pa__panel">
        {tab === 'collections' && <ProfileCollections username={profile.username} isSelf={!!profile.isSelf} />}
        {tab !== 'collections' && paged.status === 'loading' && (tab === 'tables' ? <TableRowSkeleton count={3} /> : tab === 'spots' ? <SpotSkeleton /> : <PostCardSkeleton count={2} />)}
        {paged.status === 'error' && (paged.code === 403
          ? <EmptyState title="This tab is hidden.">{paged.error}</EmptyState>
          : <ErrorState title="That didn’t load" onRetry={paged.retry}>{paged.error}</ErrorState>)}
        {tab !== 'collections' && ready && !paged.items.length && <EmptyState title={title}>{body}</EmptyState>}
        {paged.items.length > 0 && (
          <ul className={`pa__list pa__list--${listKind} ${switching ? 'is-switching' : ''}`}>
            {paged.items.map((it) => (
              <li key={`${it.kind}-${it.id}`} className={`pa__item pa__item--${it.kind}`}>
                <Item item={it} tab={tab} onTable={(t) => paged.setItems((list) => list.map((x) => (x.kind === 'table' && x.id === it.id ? { ...x, table: t } : x)))} />
              </li>
            ))}
          </ul>
        )}
        {tab !== 'collections' && <PagedFooter paged={paged} label="Show more" />}
      </div>
    </section>
  );
}

const ROLE = { owner: 'Owner', moderator: 'Moderator' };

function Item({ item: it, tab, onTable }) {
  const anon = it.postedAnonymously ? <p className="pa__anon label-12 secondary"><EyeOff aria-hidden="true" />Posted anonymously. Only you see that it’s yours.</p> : null;
  if (it.kind === 'post' && it.post) return <>{anon}<PostCard post={it.post} context="profile" /></>;
  if (it.kind === 'comment' && it.comment) return <>{anon}<CommentResult comment={it.comment} showAuthor={tab === 'upvoted' || tab === 'saved'} /></>;
  if (it.kind === 'table' && it.table) return <TableRow table={it.table} onChange={onTable} extra={ROLE[it.role] || null} />;
  if (it.kind === 'review' && it.review) {
    const r = it.review;
    return (
      <article className="pa-review">
        {(anon || r.anonymous) && <p className="pa__anon label-12 secondary"><EyeOff aria-hidden="true" />Posted anonymously</p>}
        <p className="pa-review__head">
          <SpotName isOfficial={r.spot.isOfficial} wrap><Link to={`/spots/${r.spot.id}`} className="pa-review__spot medium">{r.spot.name}</Link></SpotName>
          {isOn('halfStars') || !Number.isInteger(r.rating) ? <Stars value={r.rating} /> : (
            <span className="pa-review__stars label-13" aria-label={`${r.rating} of 5 stars`}>
              {[1, 2, 3, 4, 5].map((n) => <Star key={n} className={n <= r.rating ? 'is-on' : ''} aria-hidden="true" />)}
            </span>
          )}
        </p>
        {r.text && <p className="body-14 pa-review__text clamp-3">{r.text}</p>}
        <p className="label-12 secondary">
          <time dateTime={it.at} title={fullDate(it.at)}>{ago(it.at)}</time>
          {r.helpfulVotes > 0 && <> · {r.helpfulVotes} found it helpful</>}
        </p>
      </article>
    );
  }
  if (it.kind === 'spot' && it.spot) {
    const s = it.spot;
    if (tab === 'overview' && it.post) return <PostCard post={it.post} context="profile" />;
    return (
      <div className="pa-spot-wrap">
        <Link to={`/spots/${s.id}`} className="pa-spot">
          <SpotPhoto photo={s.photo} category={s.category || 'library'} ratio={0.68} credit={false} className="pa-spot__photo" sizes="(max-width: 600px) 50vw, 240px" />
          <span className="pa-spot__name clamp-2">{s.name}<SpotBadge isOfficial={s.isOfficial} showTip={false} className="spot-badge--after" /></span>
          <span className="label-12 secondary">{[CATEGORY_LABELS[s.category], it.saved ? 'Saved' : ago(it.at)].filter(Boolean).join(' · ')}</span>
        </Link>
        <SaveButton type="spot" id={s.id} name={s.name} initialSaved={s.isSaved} size="sm" variant="icon" className="pa-spot__save" placement="profile-spots" />
      </div>
    );
  }
  return null;
}

function SpotSkeleton() {
  return (
    <div className="pa__list pa__list--spots" aria-busy="true" role="status" aria-label="Loading spots">
      {[0, 1, 2].map((i) => <div key={i} className="pa-spot" aria-hidden="true"><span className="skeleton pa-spot__skel" /><span className="skeleton skeleton--short" /></div>)}
    </div>
  );
}
