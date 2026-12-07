import { ErrorState } from '../../States.jsx';

/** "Load more" under a usePaged list; it also loads by itself when scrolled into view. */
export default function PagedFooter({ paged, label = 'Load more' }) {
  if (paged.status !== 'ready' || !paged.next) return null;
  return (
    <div className="tb-posts__more" ref={paged.sentinelRef}>
      {paged.more.error ? (
        <ErrorState title="More didn’t load" onRetry={paged.loadMore}>{paged.more.error}</ErrorState>
      ) : (
        <button type="button" className="btn btn--secondary" onClick={paged.loadMore} disabled={paged.more.busy} aria-busy={paged.more.busy || undefined}>
          {paged.more.busy ? 'Loading…' : label}
        </button>
      )}
    </div>
  );
}
