import { useEffect, useState } from 'react';
import { isOn } from '../../../lib/features.js';
import { Link } from 'react-router-dom';
import { ExternalLink, Route } from 'lucide-react';
import { useToast } from '../../Toast.jsx';
import { formatTime } from '../../../lib/format.js';
import { StillMap } from './MiniMap.jsx';
import { directionsUrl, mapsUrl } from './geo.js';
import { resumeLiveShare, stopLiveShare, useLiveShare } from './liveShare.js';

export const firstName = (p) => p?.firstName || (p?.name || p?.displayName || '').trim().split(/\s+/)[0] || p?.username || 'Someone';

function Near({ location }) {
  const near = location?.nearestSpot;
  if (!near?.name) return null;
  return (
    <p className="study-card__sub">
      near {near.id ? <Link to={`/spots/${near.id}`}>{near.name}</Link> : near.name}
    </p>
  );
}

function MapLinks({ lat, lng }) {
  if (!isOn('directions')) return null;
  return (
    <div className="study-card__actions">
      <a className="btn btn--secondary btn--sm" href={mapsUrl(lat, lng)} target="_blank" rel="noreferrer noopener">
        <ExternalLink aria-hidden="true" />
        Open in Maps
      </a>
      <a className="btn btn--secondary btn--sm" href={directionsUrl(lat, lng)} target="_blank" rel="noreferrer noopener">
        <Route aria-hidden="true" />
        Directions
        <span className="visually-hidden"> (opens Google Maps)</span>
      </a>
    </div>
  );
}

/** Message card for type 'location' (sent once, or a dropped pin). */
export function LocationCard({ message, mine }) {
  const loc = message.location;
  if (!loc || loc.lat == null) return <div className="study-card study-card--gone"><p className="body-14 secondary">Location not available.</p></div>;
  const who = firstName(message.sender);
  const pinned = loc.label === 'Dropped pin';
  const title = pinned ? (mine ? 'You dropped a pin' : `${who} dropped a pin`) : mine ? 'Your location' : `${who} is here`;
  return (
    <article className="study-card study-card--map" aria-label={title}>
      <StillMap lat={loc.lat} lng={loc.lng} label={`Map: ${title}${loc.nearestSpot?.name ? `, near ${loc.nearestSpot.name}` : ''}`} />
      <div className="study-card__body">
        <h3 className="study-card__title">{title}</h3>
        <Near location={loc} />
        {!pinned && loc.accuracy > 100 && <p className="label-12 secondary">Accurate to about {loc.accuracy} m</p>}
        <MapLinks lat={loc.lat} lng={loc.lng} />
      </div>
    </article>
  );
}

/** True while a live share is running: not stopped, not past its end time. Re-renders at the end time. */
function useLiveActive(live) {
  const expires = new Date(live?.expiresAt || 0).getTime();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!expires || expires <= Date.now()) return undefined;
    const t = setTimeout(() => setNow(Date.now()), Math.min(expires - Date.now() + 250, 2 ** 31 - 1));
    return () => clearTimeout(t);
  }, [expires]);
  return !!live && live.active !== false && !live.endedAt && expires > now;
}

/** Message card for type 'live_location'. The chat store patches `message` on message:update events. */
export function LiveLocationCard({ message, mine, me, group, onUpdate }) {
  const toast = useToast();
  const store = useLiveShare();
  const appearance = me?.settings?.appearance;
  const loc = message.location;
  const active = useLiveActive(message.live);
  const [busy, setBusy] = useState(false);
  const who = firstName(message.sender);
  const sharingHere = store.share?.messageId === message.id;

  const stop = async () => {
    setBusy(true);
    try {
      await stopLiveShare({ messageId: message.id });
      onUpdate?.({ live: { ...message.live, active: false, endedAt: new Date().toISOString() } });
    } catch (err) {
      toast(err.message);
    } finally {
      setBusy(false);
    }
  };
  const resume = async () => {
    setBusy(true);
    try { await resumeLiveShare(message, { groupName: group?.name, precise: me?.settings?.privacy?.preciseLocation !== false }); }
    catch (err) { toast(err.message); }
    finally { setBusy(false); }
  };

  if (!loc || loc.lat == null) return <div className="study-card study-card--gone"><p className="body-14 secondary">Live location not available.</p></div>;
  const title = mine ? 'Your live location' : `${who}’s live location`;
  const status = active ? `Live · until ${formatTime(message.live.expiresAt, appearance)}` : 'Live location ended';

  return (
    <article className={`study-card study-card--map ${active ? 'is-live' : 'is-ended'}`} aria-label={title}>
      <StillMap lat={loc.lat} lng={loc.lng} accuracy={loc.accuracy} kind={active ? 'live' : 'ended'} label={`Map: ${title}${active ? '' : ', last position'}`} />
      <div className="study-card__body">
        <p className={`study-live-status ${active ? 'is-live' : ''}`}>
          {active && <span className="study-live-dot" aria-hidden="true" />}
          {status}
        </p>
        <h3 className="study-card__title">{title}</h3>
        <Near location={loc} />
        {active && mine && (
          <div className="study-card__actions">
            {!sharingHere && <button type="button" className="btn btn--secondary btn--sm" onClick={resume} disabled={busy}>Resume sharing</button>}
            <button type="button" className="btn btn--danger-outline btn--sm" onClick={stop} disabled={busy}>Stop sharing</button>
          </div>
        )}
        {active && mine && !sharingHere && <p className="label-12 secondary">This page was reloaded, so your position isn’t updating. Resume, or stop it now.</p>}
        {!mine && <MapLinks lat={loc.lat} lng={loc.lng} />}
      </div>
    </article>
  );
}

/**
 * "Sharing live location · ends 3:45 PM · Stop". Shows while a share is running, wherever it's
 * mounted (the chat puts it above the messages). Renders nothing otherwise.
 */
export function LiveShareBanner({ me }) {
  const { share } = useLiveShare();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!share) return null;
  const ends = formatTime(share.expiresAt, me?.settings?.appearance);
  const stop = async () => {
    setBusy(true);
    try { await stopLiveShare(); toast('Stopped sharing your live location'); }
    catch (err) { toast(err.message); }
    finally { setBusy(false); }
  };
  return (
    <div className="study-live-banner" role="status">
      <span className="study-live-dot" aria-hidden="true" />
      <p className="study-live-banner__text">
        <span>Sharing live location{share.groupName ? <> in <span className="study-live-banner__group">{share.groupName}</span></> : null}</span>
        <span className="secondary"> · ends {ends}</span>
      </p>
      <button type="button" className="btn btn--secondary btn--sm" onClick={stop} disabled={busy}>Stop</button>
    </div>
  );
}
