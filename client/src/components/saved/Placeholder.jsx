import { Trash2 } from 'lucide-react';

const COPY = {
  spot_unavailable: ['This spot is no longer available', 'It was removed or hidden by whoever added it.'],
  deleted: ['This was deleted', 'The author or a moderator took it down.'],
  removed: ['Removed by moderators', 'It no longer follows the rules of its Table.'],
  no_access: ['You can’t open this anymore', 'It’s in a Table you’ve left, or from someone you’ve blocked.'],
};
const COMMENT_COPY = { deleted: ['This comment was deleted', 'The author or a moderator took it down.'] };

/** What stands in for a saved thing you can no longer open. Never shows its content; the only action is Remove. */
export function Placeholder({ item, onRemove }) {
  const [title, body] = (item.kind === 'comment' && COMMENT_COPY[item.placeholder]) || COPY[item.placeholder] || COPY.no_access;
  const kind = item.kind === 'spot' ? 'spot' : item.kind === 'comment' ? 'comment' : 'post';
  return (
    <article className="sav-ph">
      <div className="sav-ph__text">
        <p className="sav-ph__title">{title}</p>
        <p className="body-14 secondary">{body}</p>
        {item.note && <p className="sav-note"><span className="sav-note__label">Your note</span>{item.note}</p>}
      </div>
      <button type="button" className="btn btn--secondary btn--sm sav-ph__remove" onClick={() => onRemove(item)}>
        <Trash2 aria-hidden="true" /> Remove from saved<span className="visually-hidden"> ({kind} that is no longer available)</span>
      </button>
    </article>
  );
}
