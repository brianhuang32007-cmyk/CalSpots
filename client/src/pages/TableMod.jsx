import { useEffect } from 'react';
import { Link, useParams } from 'react-router-dom';
import { EmptyState, ErrorState } from '../components/States.jsx';
import DiscussLayout from '../components/discuss/DiscussLayout.jsx';
import TableHeader from '../components/discuss/tables/TableHeader.jsx';
import useTable from '../components/discuss/tables/useTable.js';
import { TableUnavailable } from '../components/discuss/tables/ui.jsx';
import ModTools from '../components/discuss/mod/ModTools.jsx';
import { TableHeaderSkeleton } from './Table.jsx';
import '../styles/friends.css';
import '../styles/groups.css';
import '../styles/discuss-tables.css';

/** /t/:handle/mod — Mod tools (moderators and the owner only; everyone else gets a plain "not for you"). */
export default function TableMod() {
  const { handle } = useParams();
  const { status, table, error, setTable, reload } = useTable(handle);
  useEffect(() => { document.title = `Mod tools · t/${table?.handle || handle} · CalSpots`; }, [handle, table]);

  return (
    <DiscussLayout rail={false}>
      {status === 'loading' && <TableHeaderSkeleton />}
      {status === 'missing' && <TableUnavailable handle={handle} />}
      {status === 'error' && <ErrorState title="This Table didn’t load" onRetry={() => reload()}>{error}</ErrorState>}
      {table && (
        <div className="tb-layout">
          <TableHeader table={table} onChange={setTable} onSettled={() => reload(true)} tab="mod" />
          {table.permissions?.canModerate ? (
            <ModTools table={table} onTable={(t) => setTable(t)} />
          ) : (
            <EmptyState title="Mod tools are for moderators" action={<Link to={`/t/${table.handle}`} className="btn btn--secondary">Back to t/{table.handle}</Link>}>
              Only the moderators of t/{table.handle} can open this page.
            </EmptyState>
          )}
        </div>
      )}
    </DiscussLayout>
  );
}
