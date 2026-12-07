import { Link } from 'react-router-dom';
import JoinButton from './JoinButton.jsx';
import { TableCounts, TableHandle, TableIcon } from './ui.jsx';

/**
 * One Table in a list (Browse, search results, profile Tables): icon, t/handle, display name, short description,
 * member count, Join. The whole row opens the Table; the Join button sits above that link.
 * extra: a line under the description (why it's suggested, the person's role on a profile).
 */
export default function TableRow({ table, onChange, extra, join = true, rank }) {
  return (
    <div className="tb-row">
      {rank != null && <span className="tb-row__rank tabular" aria-hidden="true">{rank}</span>}
      <TableIcon table={table} size={40} className="tb-row__icon" />
      <div className="tb-row__text">
        <Link to={`/t/${table.handle}`} className="tb-row__link">
          <TableHandle table={table} className="tb-row__handle" />
          {table.displayName && table.displayName.toLowerCase() !== table.handle.toLowerCase() && <span className="tb-row__name">{table.displayName}</span>}
        </Link>
        {table.description && <span className="tb-row__desc clamp-2">{table.description}</span>}
        <span className="tb-row__meta label-12 secondary">
          <TableCounts table={table} online={false} />
          {extra && <span className="tb-row__extra">{extra}</span>}
        </span>
      </div>
      {join && <div className="tb-row__trail"><JoinButton table={table} onChange={onChange} size="sm" /></div>}
    </div>
  );
}
