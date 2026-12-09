import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import AppShell from '../components/AppShell.jsx';
import { ConfirmDialog } from '../components/Modal.jsx';
import { EmptyState, ErrorState } from '../components/States.jsx';
import { useToast } from '../components/Toast.jsx';
import { Segmented } from '../components/settings/ui.jsx';
import { REPORT_REASONS, ago } from '../components/posts/postsApi.js';
import { useAuth } from '../auth/AuthContext.jsx';
import { api } from '../lib/api.js';
import '../styles/posts.css';
import { postHref } from '../lib/postUrl.js';

const REASON = Object.fromEntries(REPORT_REASONS.map((r) => [r.value, r.label]));
const KIND = { thread: 'Post', comment: 'Comment', spot: 'Spot', message: 'Message', group: 'Group', table: 'Table', user: 'Person' };
// Which reports each list shows: everything posted, reported Tables, reported people (GET /api/admin/reports?targetType=).
const LISTS = [{ value: 'content', label: 'Posts and more' }, { value: 'table', label: 'Tables' }, { value: 'user', label: 'People' }];
const TYPE_LABEL = { public: 'Public', restricted: 'Restricted', private: 'Private' };
const FILTERS = [{ value: 'open', label: 'Open' }, { value: 'resolved', label: 'Resolved' }];

const preview = (r) => r.target?.title || r.target?.text || '';

/**
 * Moderation queue (admins only): reported and auto-hidden content, newest first, with Restore
 * (back to normal, reports closed) or Remove (taken down).
 */
export default function AdminReports() {
  const { user } = useAuth();
  const toast = useToast();
  const [role, setRole] = useState(user?.role || null);
  const [filter, setFilter] = useState('open');
  const [list, setList] = useState('content');
  const [state, setState] = useState({ status: 'loading', reports: [] });
  const [attempt, setAttempt] = useState(0);
  const [confirm, setConfirm] = useState(null);
  const [busyId, setBusyId] = useState(null);

  useEffect(() => { document.title = 'Reports · CalSpots'; }, []);
  // The signed-in user object may predate roles; ask /api/me once.
  useEffect(() => {
    if (role) return;
    api('/me').then((d) => setRole((d.user || d).role || 'user')).catch(() => setRole('user'));
  }, [role]);

  useEffect(() => {
    if (role !== 'admin') return undefined;
    const ctrl = new AbortController();
    setState((s) => ({ ...s, status: s.reports.length ? 'refreshing' : 'loading' }));
    api(`/admin/reports?status=${filter}${list === 'content' ? '' : `&targetType=${list}`}`, { signal: ctrl.signal })
      .then((d) => {
        const all = d.reports || d.items || [];
        setState({ status: 'ready', reports: list === 'content' ? all.filter((r) => r.targetType !== 'table' && r.targetType !== 'user') : all });
      })
      .catch((err) => { if (err.name !== 'AbortError') setState({ status: 'error', reports: [], error: err.message }); });
    return () => ctrl.abort();
  }, [role, filter, list, attempt]);

  const resolve = async (r, action) => {
    setBusyId(r.id);
    try {
      await api(`/admin/reports/${r.id}/resolve`, { method: 'POST', body: { action } });
      setState((s) => ({ ...s, reports: s.reports.filter((x) => x.id !== r.id) }));
      toast(r.targetType === 'user' ? 'Reports closed' : action === 'remove' ? (r.targetType === 'table' ? `Removed ${r.target?.title || 'the Table'}` : 'Removed') : 'Restored');
    } catch (err) {
      toast(err.message);
    } finally {
      setBusyId(null);
      setConfirm(null);
    }
  };

  return (
    <AppShell>
      <div className="container container--narrow admin-reports">
        <header className="stack-2">
          <h1 className="display-28">Reports</h1>
          {role === 'admin' && <p className="body-14 secondary">Anything reported by 3 or more people is hidden until it’s reviewed here.</p>}
        </header>

        {!role && <div className="stack-2" aria-busy="true" role="status" aria-label="Checking access"><span className="skeleton skeleton--title" /></div>}
        {role && role !== 'admin' && (
          <EmptyState title="This page is for moderators" action={<Link to="/discussion" className="btn btn--secondary">Go to Discussion</Link>}>
            You don’t have access to the moderation queue.
          </EmptyState>
        )}
        {role === 'admin' && (
          <>
            <div className="row wrap admin-reports__filters">
              <span id="ar-list" className="visually-hidden">What was reported</span>
              <Segmented name="ar-list" value={list} options={LISTS} onChange={setList} labelledBy="ar-list" />
              <span id="ar-filter" className="visually-hidden">Show</span>
              <Segmented name="ar-filter" value={filter} options={FILTERS} onChange={setFilter} labelledBy="ar-filter" />
            </div>
            {state.status === 'loading' && <div className="stack-4" aria-busy="true" role="status" aria-label="Loading reports">{[0, 1, 2].map((i) => <span key={i} className="skeleton" style={{ height: 64 }} />)}</div>}
            {state.status === 'error' && <ErrorState title="Reports didn’t load" onRetry={() => setAttempt((n) => n + 1)}>{state.error}</ErrorState>}
            {(state.status === 'ready' || state.status === 'refreshing') && !state.reports.length && (
              <EmptyState title={filter === 'open' ? 'Nothing to review' : 'No reports yet'}>{list === 'table' ? 'Reported Tables show up here.' : list === 'user' ? 'Reported people show up here.' : filter === 'open' ? 'New reports show up here.' : 'Reports from students show up here.'}</EmptyState>
            )}
            {(state.status === 'ready' || state.status === 'refreshing') && state.reports.length > 0 && (
              <ul className={`report-list ${state.status === 'refreshing' ? 'is-refreshing' : ''}`}>
                {state.reports.map((r) => {
                  const href = r.target?.link ? (/\/posts\//.test(r.target.link) ? postHref(r.target.link) : r.target.link) : null;
                  const reasons = Object.entries(r.reasons || {}).sort((a, b) => b[1] - a[1]);
                  const status = r.target ? r.target.status : 'deleted';
                  const author = r.target?.author;
                  return (
                    <li key={r.id} className="report-row">
                      <div className="report-row__main">
                        <p className="report-row__meta label-12 secondary">
                          <span className="medium report-row__kind">{KIND[r.targetType] || r.targetType}</span>
                          {status === 'hidden' && <span className="tcard__hidden">Hidden</span>}
                          {(status === 'removed' || status === 'deleted') && <span className="tcard__hidden">{status === 'removed' ? 'Removed' : 'Deleted by author'}</span>}
                          {r.action && <span>{r.action === 'remove' ? 'You removed it' : 'Restored'}</span>}
                          <span>{r.reportCount === 1 ? '1 report' : `${r.reportCount} reports`}</span>
                          <span>{ago(r.resolvedAt || r.lastReportedAt)}</span>
                          {r.targetType === 'table' && r.target && <span>{[TYPE_LABEL[r.target.type], `${(r.target.memberCount || 0).toLocaleString('en-US')} members`].filter(Boolean).join(' · ')}</span>}
                          {r.targetType === 'user' && r.target?.username && <span className="truncate">@{r.target.username}{r.target.status === 'deactivated' ? ' · Deactivated' : ''}</span>}
                          {author && r.targetType !== 'user' && <span className="truncate">{r.targetType === 'table' ? 'owner' : 'by'} {author.anonymous ? 'Anonymous student' : author.system ? 'CalSpots' : author.name || author.username}</span>}
                        </p>
                        <p className="report-row__text clamp-2">{preview(r) || <span className="secondary">No text</span>}</p>
                        <p className="label-12 secondary">{reasons.map(([x, n]) => `${REASON[x] || x}${n > 1 ? ` (${n})` : ''}`).join(', ')}</p>
                        {r.notes?.length > 0 && (
                          <ul className="report-row__notes">
                            {r.notes.slice(0, 3).map((n, i) => <li key={i} className="label-12">“{n.note}”</li>)}
                          </ul>
                        )}
                        {href && <Link to={href} className="label-13 report-row__link">View {(KIND[r.targetType] || 'item').toLowerCase()}</Link>}
                      </div>
                      {filter === 'open' && (
                        <div className="report-row__actions">
                          {r.targetType === 'user' ? (
                            <button type="button" className="btn btn--secondary btn--sm" onClick={() => resolve(r, 'restore')} disabled={busyId === r.id}>Close reports</button>
                          ) : (
                            <>
                              <button type="button" className="btn btn--secondary btn--sm" onClick={() => resolve(r, 'restore')} disabled={busyId === r.id}>{r.targetType === 'table' ? 'Keep' : 'Restore'}</button>
                              <button type="button" className="btn btn--danger-outline btn--sm" onClick={() => setConfirm(r)} disabled={busyId === r.id}>Remove</button>
                            </>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
        {confirm && (
          <ConfirmDialog title={`Remove this ${(KIND[confirm.targetType] || 'item').toLowerCase()}?`} danger confirmLabel="Remove" busy={busyId === confirm.id}
            onConfirm={() => resolve(confirm, 'remove')} onCancel={() => setConfirm(null)}>
            {confirm.targetType === 'table'
              ? `${confirm.target?.title || 'The Table'} disappears for everyone, members included, and its posts stop showing in feeds.`
              : 'It’s taken down for everyone and the reports are closed.'}
          </ConfirmDialog>
        )}
      </div>
    </AppShell>
  );
}
