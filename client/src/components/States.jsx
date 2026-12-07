export function EmptyState({ title, children, action }) {
  return (
    <div className="state">
      <p className="state__title">{title}</p>
      {children && <p className="state__body">{children}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ title = 'That didn’t load', children, onRetry }) {
  return (
    <div className="state state--error" role="alert">
      <p className="state__title">{title}</p>
      {children && <p className="state__body">{children}</p>}
      {onRetry && (
        <button type="button" className="btn btn--secondary" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function SkeletonRows({ count = 4 }) {
  return (
    <div className="spot-list" aria-busy="true" aria-label="Loading spots">
      {Array.from({ length: count }, (_, i) => (
        <div className="spot-row" key={i}>
          <div className="stack-2">
            <span className="skeleton skeleton--title" />
            <span className="skeleton skeleton--line" />
            <span className="skeleton skeleton--short" />
          </div>
          <span className="skeleton" style={{ width: 36 }} />
        </div>
      ))}
    </div>
  );
}
