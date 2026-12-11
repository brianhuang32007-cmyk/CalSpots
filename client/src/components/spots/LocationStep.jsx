import { useEffect, useRef, useState } from 'react';
import { Check, LoaderCircle, LocateFixed, MapPin, TriangleAlert } from 'lucide-react';
import LocationPicker from '../LocationPicker.jsx';
import SpotPhoto from '../discover/SpotPhoto.jsx';
import AddressSearch from './AddressSearch.jsx';
import PinMap from './PinMap.jsx';
import { useLiveLocation } from '../../lib/useLiveLocation.js';
import { api } from '../../lib/api.js';
import { categoryLabel } from '../../lib/spots.js';
import { PLACE_MAX, inArea } from './spotDraft.js';
import { isOn } from '../../lib/features.js';

/** How to turn location back on, for the browser the student is using. */
function deniedHelp() {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua)) return 'On iPhone: Settings, then Privacy & Security, Location Services, Safari Websites (or your browser), and pick While Using the App. Then try again.';
  if (/Android/.test(ua)) return 'On Android: tap the icon left of the address bar, then Permissions, and allow Location. Then try again.';
  if (/Safari/.test(ua) && !/Chrome|Chromium|Edg/.test(ua)) return 'In Safari: Safari menu, Settings for This Website (or Settings, Websites, Location), and set it to Allow. Then try again.';
  if (/Firefox/.test(ua)) return 'In Firefox: click the icon left of the address bar, remove the Location block, and try again.';
  return 'Click the icon left of the address bar, open Site settings, set Location to Allow, and try again.';
}

/** The line under the map: what the pin is doing. */
function PinStatus({ loc, draft, lookup, wantGps }) {
  if (draft.pos && !inArea(draft.pos)) {
    return <p className="locate-status locate-status--warn" role="status"><TriangleAlert aria-hidden="true" /><span>{isOn('dropPin') ? 'That pin is outside Berkeley. Drag it, or search for the address.' : 'That location is outside Berkeley. Search for the address, or use your current location.'}</span></p>;
  }
  if (wantGps && loc.status === 'locating') {
    return <p className="locate-status" role="status"><LoaderCircle className="spin" aria-hidden="true" /><span>Finding where you are…</span></p>;
  }
  if (wantGps && loc.status === 'found' && loc.fix && draft.posSource === 'gps') {
    return (
      <p className="locate-status locate-status--ok" role="status">
        {loc.refining ? <LoaderCircle className="spin" aria-hidden="true" /> : <Check aria-hidden="true" />}
        <span>
          {loc.refining ? 'Sharpening your location' : isOn('dropPin') ? 'Pinned to where you are' : 'Using where you are'}, {loc.fix.accuracy < 5 ? 'within a few meters' : `accurate to about ${loc.fix.accuracy} m`}.
          {!loc.refining && isOn('dropPin') && ' Drag the pin if the spot is a few steps away.'}
        </span>
      </p>
    );
  }
  if (!draft.pos) {
    return <p className="locate-status" role="status"><MapPin aria-hidden="true" /><span>{isOn('dropPin') ? 'No pin yet. Use your location, search above, or tap the map where the spot is.' : 'No location yet. Use your current location or search for the address above.'}</span></p>;
  }
  return (
    <p className="locate-status" role="status">
      <MapPin aria-hidden="true" />
      <span>{draft.posSource === 'search' ? (isOn('dropPin') ? 'Pinned from your search.' : 'Set from your search.') : (isOn('dropPin') ? 'Pin placed by you.' : 'Set from your location.')} {lookup === 'loading' ? 'Finding the address…' : isOn('dropPin') ? 'Drag it to fine-tune.' : ''}</span>
    </p>
  );
}

/** "Is this the same place?" for spots already on CalSpots near the pin. */
export function SameSpotQuestion({ nearby, cleared, onClear, onOpen, units = 'mi' }) {
  const open = nearby.status === 'ready' ? nearby.matches.filter((m) => !cleared.includes(m.spot.id)) : [];
  if (nearby.status === 'loading') {
    return <p className="sf-dupes__note label-13 secondary" role="status"><LoaderCircle className="spin" aria-hidden="true" /> Checking for spots already here…</p>;
  }
  if (nearby.status === 'error') {
    return (
      <p className="sf-dupes__note label-13" role="status">
        We couldn’t check for spots already here. You can still go on.{' '}
        <button type="button" className="link-button" onClick={nearby.retry}>Check again</button>
      </p>
    );
  }
  if (!open.length) return null;
  const meters = (m) => (units === 'km' ? `${m} m away` : `${Math.max(1, Math.round(m * 3.281))} ft away`);
  return (
    <section className="sf-dupes" aria-labelledby="sf-dupes-title" data-field="dupes">
      <h3 id="sf-dupes-title" className="sf-dupes__title">Is this the same place?</h3>
      <p className="body-14 secondary">{open.length === 1 ? 'This spot is already on CalSpots, right here.' : 'These spots are already on CalSpots, right around here.'} If it’s the same place, add your review there instead.</p>
      <ul className="sf-dupes__list">
        {open.map(({ spot, distanceM }) => (
          <li key={spot.id} className="sf-dupe">
            <div className="sf-dupe__photo"><SpotPhoto photo={spot.photos?.[0] || null} category={spot.category} ratio={1} credit={false} /></div>
            <div className="sf-dupe__text">
              <p className="sf-dupe__name">{spot.name}</p>
              <p className="label-12 secondary">{[categoryLabel(spot.category, spot.categoryOther), spot.building, meters(distanceM)].filter(Boolean).join(' · ')}</p>
            </div>
            <button type="button" className="btn btn--secondary btn--sm sf-dupe__go" onClick={() => onOpen(spot)}>Yes, take me there</button>
          </li>
        ))}
      </ul>
      <button type="button" className="btn btn--secondary" onClick={() => onClear(open.map((m) => m.spot.id))}>No, it’s different</button>
    </section>
  );
}

/**
 * Step 1, Location. New spot: current location (asks permission), address search, or a pin to drag or tap; the pin
 * and the address follow each other. Edit mode: the pin is fixed, with "Suggest a location fix".
 */
export default function LocationStep({ draft, set, errors, edit, nearby, onOpenExisting, onSuggestLocation, units }) {
  const loc = useLiveLocation({ auto: false });
  const [wantGps, setWantGps] = useState(false);
  const [lookup, setLookup] = useState('idle');
  const [query, setQuery] = useState(draft.address || '');
  const lastAddress = useRef(draft.address || '');

  // Location already allowed (an earlier visit): drop the pin straight away, no prompt.
  useEffect(() => {
    if (edit || draft.pos || !navigator.permissions?.query) return;
    let live = true;
    navigator.permissions.query({ name: 'geolocation' }).then((p) => { if (live && p.state === 'granted') { setWantGps(true); loc.start(); } }).catch(() => {});
    return () => { live = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Follow the GPS while it sharpens, until the student moves the pin themselves.
  const fix = loc.fix;
  useEffect(() => {
    if (!wantGps || !fix) return;
    set({ pos: { lat: fix.lat, lng: fix.lng }, posSource: 'gps', placeName: '' });
  }, [wantGps, fix?.lat, fix?.lng]); // eslint-disable-line react-hooks/exhaustive-deps

  // Pin → address: look up the street address wherever the pin settles (not for a picked search result).
  const lat = draft.pos?.lat;
  const lng = draft.pos?.lng;
  const settling = wantGps && loc.refining;
  useEffect(() => {
    if (edit || lat == null || draft.posSource === 'search' || !inArea(draft.pos)) return undefined;
    const ctrl = new AbortController();
    setLookup('loading');
    const t = setTimeout(() => {
      api(`/spots/address?lat=${lat.toFixed(6)}&lng=${lng.toFixed(6)}`, { signal: ctrl.signal })
        .then((d) => {
          const address = d.address || '';
          set({ address });
          lastAddress.current = address;
          setQuery(address);
          setLookup('done');
        })
        .catch((err) => { if (err.name !== 'AbortError') setLookup('error'); });
    }, settling ? 1500 : 500);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [lat, lng, settling, draft.posSource, edit]); // eslint-disable-line react-hooks/exhaustive-deps

  const useMine = () => { setWantGps(true); loc.start(); };
  const movePin = (p) => { loc.stop(); setWantGps(false); set({ pos: p, posSource: 'pin', placeName: '' }); };
  const picked = (r) => {
    loc.stop();
    setWantGps(false);
    const address = r.address || r.name;
    lastAddress.current = address;
    setQuery(address);
    setLookup('done');
    set({ pos: { lat: r.lat, lng: r.lng }, posSource: 'search', address, placeName: r.name || '' });
  };

  const denied = wantGps && (loc.status === 'denied' || loc.status === 'unavailable' || loc.status === 'unsupported');

  if (edit) {
    return (
      <div className="sf-step__body">
        <div className="sf-map sf-map--fixed">
          <PinMap pos={draft.pos} category={draft.category} label={`${draft.name || 'Spot'} pin`} />
        </div>
        <div className="sf-fixed-loc">
          <div className="stack-1">
            <p className="label-13">Address</p>
            <p className="body-14 break-anywhere">{draft.address || (isOn('dropPin') ? 'No street address. The pin marks the spot.' : 'No street address. The map marks the spot.')}</p>
          </div>
          <p className="body-14 secondary">The pin can’t be moved here, so links and directions others saved keep working. If it’s in the wrong place, suggest a fix and a moderator will move it.</p>
          <button type="button" className="btn btn--secondary sf-fixed-loc__btn" onClick={onSuggestLocation}>Suggest a location fix</button>
        </div>
        <PlaceFields draft={draft} set={set} errors={errors} />
      </div>
    );
  }

  return (
    <div className="sf-step__body">
      <div className="sf-loc-actions">
        <button type="button" className="btn btn--secondary" onClick={useMine} disabled={wantGps && loc.status === 'locating'}>
          <LocateFixed aria-hidden="true" />
          Use my current location
        </button>
      </div>
      {denied && (
        <div className="sf-callout" role="alert">
          <p className="label-14-strong">
            {loc.status === 'denied' ? 'Location is turned off for CalSpots' : loc.status === 'unsupported' ? 'This browser can’t share your location' : 'Your location couldn’t be found'}
          </p>
          <p className="body-14">
            {loc.status === 'denied' ? deniedHelp() : loc.status === 'unsupported' ? '' : 'Try again near a window or outside. '}
            {' '}You can also search for the address below{isOn('dropPin') ? ', or tap the map where the spot is' : ''}.
          </p>
          {loc.status !== 'unsupported' && <button type="button" className="btn btn--secondary btn--sm" onClick={useMine}>Try again</button>}
        </div>
      )}

      <div className="field" data-field="address">
        <label className="field__label" htmlFor="sf-address">Address or place</label>
        <AddressSearch
          inputId="sf-address"
          value={query}
          onChange={setQuery}
          onPick={picked}
          describedBy="sf-address-hint"
        />
        <p id="sf-address-hint" className="field__hint">
          {lookup === 'loading' ? (isOn('dropPin') ? 'Finding the address for the pin…' : 'Finding the address…') : query.trim() && query !== lastAddress.current ? (!isOn('placeSuggestions') ? 'Press Enter or Search to set the location.' : isOn('dropPin') ? 'Pick a result to move the pin there.' : 'Pick a result to set the location.') : (isOn('dropPin') ? 'Fills in from the pin. Search to move the pin.' : 'Search for the address, or use your current location above.')}
        </p>
      </div>

      <div className={`sf-map location-picker ${errors.location ? 'is-invalid' : ''}`} data-field="location">
        <LocationPicker
          pos={draft.pos}
          accuracy={draft.posSource === 'gps' ? loc.fix?.accuracy : 0}
          follow={draft.posSource === 'gps' || draft.posSource === 'search'}
          category={draft.category}
          onMove={movePin}
          label={isOn('dropPin') ? `New spot pin${draft.name ? `: ${draft.name}` : ''}. Drag to move.` : `New spot location${draft.name ? `: ${draft.name}` : ''}`}
        />
      </div>
      <PinStatus loc={loc} draft={draft} lookup={lookup} wantGps={wantGps} />
      {errors.location && <p className="field__hint field__hint--error" role="alert">{errors.location}</p>}
      <p className="label-12 secondary">Only the spot’s position is saved, never where you are.</p>

      {isOn('duplicateCheck') && draft.pos && inArea(draft.pos) && (
        <SameSpotQuestion nearby={nearby} cleared={draft.dupesCleared} units={units} onOpen={onOpenExisting} onClear={(ids) => set({ dupesCleared: [...new Set([...draft.dupesCleared, ...ids])] })} />
      )}
      {errors.dupes && <p className="field__hint field__hint--error" role="alert">{errors.dupes}</p>}

      <PlaceFields draft={draft} set={set} errors={errors} />
    </div>
  );
}

/** Building and Floor or room, both optional. */
function PlaceFields({ draft, set, errors }) {
  return (
    <div className="sf-place">
      <div className="field" data-field="building">
        <label className="field__label" htmlFor="sf-building">Building <span className="secondary">(optional)</span></label>
        <input id="sf-building" className="input" value={draft.building} maxLength={PLACE_MAX} autoComplete="off" placeholder="Doe Library"
          aria-invalid={errors.building ? 'true' : undefined} aria-describedby={errors.building ? 'sf-building-hint' : undefined}
          onChange={(e) => set({ building: e.target.value })} />
        {errors.building && <p id="sf-building-hint" className="field__hint field__hint--error">{errors.building}</p>}
      </div>
      <div className="field" data-field="floorOrRoom">
        <label className="field__label" htmlFor="sf-floor">Floor or room <span className="secondary">(optional)</span></label>
        <input id="sf-floor" className="input" value={draft.floorOrRoom} maxLength={PLACE_MAX} autoComplete="off" placeholder="4th floor, by the east windows"
          aria-invalid={errors.floorOrRoom ? 'true' : undefined} aria-describedby={errors.floorOrRoom ? 'sf-floor-hint' : undefined}
          onChange={(e) => set({ floorOrRoom: e.target.value })} />
        {errors.floorOrRoom && <p id="sf-floor-hint" className="field__hint field__hint--error">{errors.floorOrRoom}</p>}
      </div>
    </div>
  );
}
