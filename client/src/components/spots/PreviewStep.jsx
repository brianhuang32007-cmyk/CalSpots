import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Pencil } from 'lucide-react';
import Avatar from '../Avatar.jsx';
import SpotCard from '../discover/SpotCard.jsx';
import SpotDetailsView, { ReviewList } from './SpotDetailsView.jsx';
import { EmptyState, ErrorState } from '../States.jsx';
import { api, cached } from '../../lib/api.js';
import { SHARE_MAX } from './spotDraft.js';

const noop = () => {};

/** Tables the student can post in (GET /api/tables/mine), without t/general (it always gets the spot). */
function useShareTables(enabled) {
  const pick = (d) => (d.tables || []).filter((t) => t.handle !== 'general' && t.membership?.canPost !== false);
  const hit = cached('/tables/mine');
  const [state, setState] = useState(hit ? { status: 'ready', tables: pick(hit) } : { status: 'loading', tables: [] });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return undefined;
    const ctrl = new AbortController();
    api('/tables/mine', { signal: ctrl.signal })
      .then((d) => setState({ status: 'ready', tables: pick(d) }))
      .catch((err) => { if (err.name !== 'AbortError') setState((s) => (s.status === 'ready' ? s : { status: 'error', tables: [], error: err.message })); });
    return () => ctrl.abort();
  }, [enabled, attempt]);
  return { ...state, retry: () => setAttempt((n) => n + 1) };
}

/** "Also share to…": the student's Tables as checkable rows (at most 5). */
function AlsoShareTo({ value, onChange, error }) {
  const tables = useShareTables(true);
  const toggle = (id) => onChange(value.includes(id) ? value.filter((x) => x !== id) : value.length < SHARE_MAX ? [...value, id] : value);
  return (
    <section className="sf-share" aria-labelledby="sf-share-title" data-field="alsoShareTo">
      <h3 id="sf-share-title" className="sf-section-title">Also share to… <span className="secondary sf-optional">(optional)</span></h3>
      <p className="body-14 secondary">The spot is posted to t/general automatically, and to any Table for this building. Pick up to {SHARE_MAX} more of your Tables.</p>
      {tables.status === 'loading' && (
        <div className="sf-share__list" aria-busy="true" role="status" aria-label="Loading your Tables">
          {[0, 1].map((i) => <span key={i} className="skeleton sf-share__skel" />)}
        </div>
      )}
      {tables.status === 'error' && <ErrorState title="Your Tables didn’t load" onRetry={tables.retry}>You can still post. It goes to t/general either way.</ErrorState>}
      {tables.status === 'ready' && !tables.tables.length && (
        <EmptyState title="No other Tables to share to" action={<Link to="/discuss/tables" className="btn btn--secondary btn--sm">Browse Tables</Link>}>
          Tables you join and can post in show up here.
        </EmptyState>
      )}
      {tables.status === 'ready' && tables.tables.length > 0 && (
        <ul className="sf-share__list" aria-label="Your Tables">
          {tables.tables.map((t) => {
            const on = value.includes(t.id);
            const full = !on && value.length >= SHARE_MAX;
            return (
              <li key={t.id}>
                <button type="button" className="sf-share__row" aria-pressed={on} disabled={full} onClick={() => toggle(t.id)}>
                  <Avatar person={{ avatar: t.icon, firstName: t.displayName || t.handle }} size={32} />
                  <span className="sf-share__text">
                    <span className="sf-share__handle">t/{t.handle}</span>
                    {t.displayName && <span className="label-12 secondary sf-share__name">{t.displayName}{t.type === 'private' ? ' · Private' : ''}</span>}
                  </span>
                  <span className={`sf-check ${on ? 'is-on' : ''}`} aria-hidden="true">{on && <Check />}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {error && <p className="field__hint field__hint--error" role="alert">{error}</p>}
    </section>
  );
}

/**
 * Step 6: how the spot will look as a Discover card and on its own page, an Edit button by each section (jumps back
 * to that step), and "Also share to…" for a new spot.
 */
export default function PreviewStep({ spot, goTo, edit, alsoShareTo, onShareChange, errors, units, appearance }) {
  const editSlot = (section) => {
    const step = { photos: 'photos', details: 'details', hours: 'hours', location: 'location', review: 'review' }[section];
    if (!step) return null;
    const what = { photos: 'photos', details: 'details', hours: 'hours', location: 'location', review: 'review' }[section];
    return (
      <button type="button" className={`sf-edit ${section === 'photos' ? 'sf-edit--photo' : ''}`} onClick={() => goTo(step)}>
        <Pencil aria-hidden="true" />
        Edit<span className="visually-hidden"> {what}</span>
      </button>
    );
  };
  return (
    <div className="sf-step__body sf-preview">
      <section className="sf-preview__card" aria-labelledby="sf-pv-card">
        <h3 id="sf-pv-card" className="sf-section-title">On Discover</h3>
        <div className="sf-preview__card-frame" inert>
          <SpotCard card={{ spot }} units={units} onSave={noop} onHide={noop} onUndoHide={noop} onOpen={noop} eagerPhoto />
        </div>
      </section>

      <section className="sf-preview__page" aria-labelledby="sf-pv-page">
        <h3 id="sf-pv-page" className="sf-section-title">On the spot’s page</h3>
        <div className="sf-preview__frame sd">
          <SpotDetailsView spot={spot} units={units} editSlot={editSlot} preview />
          {!edit && (
            <section className="sd__reviews">
              <div className="sd-section-head">
                <h2 className="display-20">Reviews</h2>
                {editSlot('review')}
              </div>
              <ReviewList reviews={spot.reviews} appearance={appearance} empty="No review from you. Others can add theirs once it’s posted." />
            </section>
          )}
        </div>
      </section>

      {!edit && <AlsoShareTo value={alsoShareTo} onChange={onShareChange} error={errors.alsoShareTo} />}
    </div>
  );
}
