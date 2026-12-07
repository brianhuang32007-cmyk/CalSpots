import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import '../../../styles/chat-study.css';
import { formatTime } from '../../../lib/format.js';
import { studyApi } from './studyApi.js';

const sameDay = (a, b) => a.toDateString() === b.toDateString();

/** "7:00 PM" today, otherwise "Thu 7:00 PM". */
function shortWhen(iso, appearance) {
  const d = new Date(iso);
  const time = formatTime(d, appearance);
  return sameDay(d, new Date()) ? time : `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${time}`;
}

const groupOf = (s) => ({ id: s.group?.id || s.groupId, name: s.group?.name || s.groupName || 'Study group' });

/**
 * Upcoming study sessions of public groups, for the Map page (GET /api/sessions/upcoming?scope=public-map).
 * Returns pins for SpotMap's `sessionPins` prop: one per spot, listing every session there.
 * Fails quietly: the map works the same without them.
 */
export function usePublicSessionPins(appearance) {
  const [sessions, setSessions] = useState([]);
  useEffect(() => {
    const ctrl = new AbortController();
    studyApi.upcomingPublic({ signal: ctrl.signal })
      .then((d) => setSessions(Array.isArray(d?.sessions) ? d.sessions : []))
      .catch(() => {});
    return () => ctrl.abort();
  }, []);

  return useMemo(() => {
    const now = Date.now();
    const bySpot = new Map();
    sessions
      .filter((s) => s.spot?.lat != null && s.spot?.lng != null && !s.cancelled && new Date(s.endsAt || s.startsAt).getTime() > now)
      .sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt))
      .forEach((s) => {
        const key = s.spot.id || `${s.spot.lat},${s.spot.lng}`;
        if (!bySpot.has(key)) bySpot.set(key, []);
        bySpot.get(key).push(s);
      });
    return [...bySpot.entries()].map(([key, list]) => {
      const first = list[0];
      const label = list.length > 1 ? `${list.length} sessions` : shortWhen(first.startsAt, appearance);
      return {
        id: `session:${key}`,
        lat: first.spot.lat,
        lng: first.spot.lng,
        label,
        title: `${list.length === 1 ? 'Study session' : `${list.length} study sessions`} at ${first.spot.name || 'this spot'}`,
        popup: (
          <div className="study-map-popup">
            <span className="label-12 secondary">{first.spot.name ? `Study ${list.length === 1 ? 'session' : 'sessions'} at ${first.spot.name}` : 'Study session'}</span>
            {list.slice(0, 3).map((s) => {
              const g = groupOf(s);
              return (
                <div key={s.id} className="stack-1">
                  <p className="label-14-strong">{g.name}</p>
                  <p className="body-14 secondary">{shortWhen(s.startsAt, appearance)}{s.endsAt ? ` – ${formatTime(s.endsAt, appearance)}` : ''}{(s.goingCount ?? s.counts?.going) ? ` · ${s.goingCount ?? s.counts.going} going` : ''}</p>
                  {g.id && <Link to={`/groups/${g.id}`} className="btn btn--secondary btn--sm">Open group</Link>}
                </div>
              );
            })}
            {list.length > 3 && <p className="label-12 secondary">and {list.length - 3} more</p>}
          </div>
        ),
      };
    });
  }, [sessions, appearance]);
}
