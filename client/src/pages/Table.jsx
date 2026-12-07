import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.jsx';
import { useToast } from '../components/Toast.jsx';
import { ErrorState } from '../components/States.jsx';
import DiscussLayout from '../components/discuss/DiscussLayout.jsx';
import TableHeader from '../components/discuss/tables/TableHeader.jsx';
import TableAbout from '../components/discuss/tables/TableAbout.jsx';
import TablePosts from '../components/discuss/tables/TablePosts.jsx';
import useTable from '../components/discuss/tables/useTable.js';
import { TableUnavailable } from '../components/discuss/tables/ui.jsx';
import { tablesApi } from '../components/discuss/tables/tablesApi.js';
import '../styles/discuss-tables.css';

/**
 * /t/:handle (Posts) and /t/:handle/about (About). On wide screens the About summary replaces the Discuss layout's
 * right rail next to the posts; where the rail is hidden (under 1200 px) it's the About tab.
 */
export default function Table({ tab = 'posts' }) {
  const { handle } = useParams();
  const { status, table, error, setTable, reload } = useTable(handle);

  useEffect(() => {
    document.title = `${table ? `${table.displayName} (t/${table.handle})` : `t/${handle}`} · CalSpots`;
  }, [handle, table]);

  const rail = table && tab === 'posts' ? <TableAbout table={table} rail /> : null;
  return (
    <DiscussLayout rail={rail}>
      {status === 'loading' && <TableHeaderSkeleton />}
      {status === 'missing' && <MissingTable handle={handle} />}
      {status === 'error' && <ErrorState title="This Table didn’t load" onRetry={() => reload()}>{error}</ErrorState>}
      {table && (
        <div className="tb-layout">
          <TableHeader table={table} onChange={setTable} onSettled={() => reload(true)} tab={tab} />
          {tab === 'posts' ? <TablePosts table={table} /> : <TableAbout table={table} />}
        </div>
      )}
    </DiscussLayout>
  );
}

/** Missing or private: one message for both. Signed-in students can still ask to join, in case it's private. */
function MissingTable({ handle }) {
  const { user } = useAuth();
  const toast = useToast();
  const [asked, setAsked] = useState(false);
  const ask = async () => {
    setAsked(true);
    try {
      await tablesApi.join(handle);
      toast(`If t/${handle} is a private Table, its moderators will see your request.`);
    } catch (err) {
      setAsked(false);
      toast(err.message);
    }
  };
  return (
    <div className="stack-4">
      <TableUnavailable handle={handle} />
      {user && /^[A-Za-z0-9_]{3,21}$/.test(handle) && (
        <p className="body-14 secondary tb-unavailable__ask">
          Were you told about a private Table here?{' '}
          <button type="button" className="link-button" onClick={ask} disabled={asked}>{asked ? 'Request sent' : 'Ask to join'}</button>
        </p>
      )}
    </div>
  );
}

export function TableHeaderSkeleton() {
  return (
    <div className="tb-head tb-head--skeleton" aria-busy="true" role="status" aria-label="Loading Table">
      <div className="tb-head__banner" />
      <div className="tb-head__body">
        <div className="tb-head__top"><span className="skeleton tb-head__skel-icon" /></div>
        <span className="skeleton skeleton--title" style={{ width: '40%' }} />
        <span className="skeleton" style={{ width: '24%' }} />
        <span className="skeleton skeleton--line" />
      </div>
    </div>
  );
}
