import { useEffect, useState } from 'react';

/*
 * "Your Tables" changes (join, leave, accept an invite, create or delete a Table) as a window event, so the
 * Discussion left nav refetches /tables/mine right away instead of on its next mount. tablesApi fires it after
 * each of those calls succeeds; anything else that changes memberships can call myTablesChanged() too.
 */
const EVENT = 'calspots:my-tables-changed';

export function myTablesChanged() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(EVENT));
}

/** A number that goes up each time the viewer's Tables change; use it as an effect dependency to refetch. */
export function useMyTablesVersion() {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const bump = () => setVersion((v) => v + 1);
    window.addEventListener(EVENT, bump);
    return () => window.removeEventListener(EVENT, bump);
  }, []);
  return version;
}
