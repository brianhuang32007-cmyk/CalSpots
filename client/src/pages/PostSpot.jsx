import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Check, LoaderCircle, LocateFixed, MapPin, TriangleAlert } from 'lucide-react';
import AppShell from '../components/AppShell.jsx';
import LocationPicker from '../components/LocationPicker.jsx';
import { Field, TextInput } from '../components/Field.jsx';
import { Segmented } from '../components/settings/ui.jsx';
import { CategoryIcon } from '../lib/categoryIcons.jsx';
import { useToast } from '../components/Toast.jsx';
import { api, clearApiCache } from '../lib/api.js';
import { CATEGORY_LABELS, CATEGORY_ORDER, FEATURE_LABELS } from '../lib/spots.js';
import { useLiveLocation } from '../lib/useLiveLocation.js';

// Same box the server checks (routes/spots.js): campus and the neighborhoods around it.
const AREA = { south: 37.835, north: 37.905, west: -122.32, east: -122.225 };
const inArea = (p) => p && p.lat >= AREA.south && p.lat <= AREA.north && p.lng >= AREA.west && p.lng <= AREA.east;
const NOTE_MAX = 280;

/** What the location line under the map says. */
function LocationStatus({ loc, pos, manual, outside, lookup, onRetry }) {
  if (outside) {
    return (
      <p className="locate-status locate-status--warn" role="status">
        <TriangleAlert aria-hidden="true" />
        <span>That pin is outside Berkeley. Drag it to where the spot is.</span>
      </p>
    );
  }
  if (manual && pos) {
    return (
      <p className="locate-status" role="status">
        <MapPin aria-hidden="true" />
        <span>Pin placed by you. {lookup === 'loading' ? 'Finding the address…' : 'Drag it again any time.'}</span>
      </p>
    );
  }
  if (loc.status === 'locating' || (loc.status === 'idle' && !pos)) {
    return (
      <p className="locate-status" role="status">
        <LoaderCircle className="spin" aria-hidden="true" />
        <span>Finding where you are…</span>
      </p>
    );
  }
  if (loc.status === 'found' && loc.fix) {
    return (
      <p className="locate-status locate-status--ok" role="status">
        {loc.refining ? <LoaderCircle className="spin" aria-hidden="true" /> : <Check aria-hidden="true" />}
        <span>
          {loc.refining ? 'Sharpening your location' : 'Pinned to where you are'}, {loc.fix.accuracy < 5 ? 'within a few meters' : `accurate to about ${loc.fix.accuracy} m`}.
          {!loc.refining && ' Drag the pin if the spot is a few steps away.'}
        </span>
      </p>
    );
  }
  const msg = {
    denied: 'Location is off for CalSpots. Turn it on in your browser’s site settings, or tap the map where the spot is.',
    unavailable: 'Your location couldn’t be found. Try again outside or near a window, or tap the map where the spot is.',
    unsupported: 'This browser can’t share your location. Tap the map where the spot is.',
  }[loc.status];
  return (
    <p className="locate-status locate-status--warn" role="status">
      <TriangleAlert aria-hidden="true" />
      <span>{msg}</span>
      {loc.status !== 'unsupported' && <button type="button" className="link-button" onClick={onRetry}>Try again</button>}
    </p>
  );
}

export default function PostSpot() {
  const navigate = useNavigate();
  const toast = useToast();
  const loc = useLiveLocation();

  // Where the pin is. It follows the live location until the student moves it themselves.
  const [manualPos, setManualPos] = useState(null);
  const pos = manualPos || (loc.fix ? { lat: loc.fix.lat, lng: loc.fix.lng } : null);
  const outside = !!pos && !inArea(pos);

  const [form, setForm] = useState({ name: '', category: '', features: [], hours: '', note: '', accessible: 'unknown', address: '' });
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const addressEdited = useRef(false);
  const [lookup, setLookup] = useState('idle'); // 'idle' | 'loading' | 'done'
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [dupe, setDupe] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { document.title = 'Post a spot · CalSpots'; }, []);

  // Fill in the street address for wherever the pin settles, unless the student typed their own.
  const lat = pos?.lat;
  const lng = pos?.lng;
  const settling = !manualPos && loc.refining;
  useEffect(() => {
    if (lat == null || outside || addressEdited.current) return undefined;
    setLookup('loading');
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      api(`/spots/address?lat=${lat.toFixed(6)}&lng=${lng.toFixed(6)}`, { signal: ctrl.signal })
        .then((d) => { if (!addressEdited.current) set({ address: d.address || '' }); setLookup('done'); })
        .catch((err) => { if (err.name !== 'AbortError') setLookup('done'); });
    }, settling ? 1500 : 500);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [lat, lng, outside, settling]);

  const movePin = (p) => {
    loc.stop();
    setManualPos(p);
    setErrors((e) => ({ ...e, location: undefined }));
  };
  const useMyLocation = () => {
    setManualPos(null);
    addressEdited.current = false;
    loc.start();
  };

  const toggleFeature = (f) => set({ features: form.features.includes(f) ? form.features.filter((x) => x !== f) : [...form.features, f] });

  const submit = async (e) => {
    e.preventDefault();
    setFormError('');
    setDupe(null);
    const errs = {};
    if (form.name.trim().length < 2) errs.name = 'Name the spot (at least 2 characters)';
    if (!form.category) errs.category = 'Pick what kind of place it is';
    if (!pos) errs.location = 'Set the spot’s location: allow location, or tap the map where it is';
    else if (outside) errs.location = 'That pin is outside Berkeley. Move it to where the spot is.';
    setErrors(errs);
    if (Object.keys(errs).length) {
      document.querySelector(`[data-field="${Object.keys(errs)[0]}"]`)?.querySelector('input, button, textarea, .leaflet-container')?.focus();
      return;
    }
    setBusy(true);
    try {
      const { spot } = await api('/spots', {
        method: 'POST',
        body: {
          name: form.name.trim(),
          category: form.category,
          features: form.features,
          lat: pos.lat,
          lng: pos.lng,
          address: form.address.trim(),
          hours: form.hours.trim(),
          note: form.note.trim(),
          accessible: form.accessible === 'unknown' ? null : form.accessible === 'yes',
        },
      });
      clearApiCache(); // the map should show the new spot straight away
      toast(`${spot.name} is on the map. Thanks for sharing it.`);
      navigate(`/map?spot=${spot.id}`);
    } catch (err) {
      setBusy(false);
      if (err.status === 409) { setDupe(err.body.spotId); setFormError(err.message); return; }
      setErrors(err.fields || {});
      setFormError(err.message);
    }
  };

  return (
    <AppShell>
      <div className="container container--narrow post-spot">
        <header className="stack-2">
          <h1 className="display-28">Post a spot</h1>
          <p className="body-14 secondary">Share a place to study. We’ll pin it where you’re standing, so there’s no address to type.</p>
        </header>

        <form className="post-spot__form" onSubmit={submit} noValidate>
          <section className="post-spot__location" data-field="location" aria-labelledby="loc-title">
            <div className="post-spot__location-head">
              <h2 id="loc-title" className="label-14-strong">Location</h2>
              <button type="button" className="btn btn--secondary btn--sm" onClick={useMyLocation} disabled={loc.status === 'locating'}>
                <LocateFixed aria-hidden="true" />
                Use my location
              </button>
            </div>
            <div className={`location-picker ${errors.location ? 'is-invalid' : ''}`}>
              <LocationPicker
                pos={pos}
                accuracy={loc.fix?.accuracy}
                follow={!manualPos}
                category={form.category}
                onMove={movePin}
                label={`New spot pin${form.name ? `: ${form.name}` : ''}. Drag to move.`}
              />
            </div>
            <LocationStatus loc={loc} pos={pos} manual={!!manualPos} outside={outside} lookup={lookup} onRetry={useMyLocation} />
            {errors.location && <p className="field__hint field__hint--error">{errors.location}</p>}
            <p className="label-12 secondary">Only the spot’s position is saved, not where you are. The address comes from OpenStreetMap.</p>
          </section>

          <Field label="Address" hint={lookup === 'loading' ? 'Finding the address…' : addressEdited.current ? 'Your wording is kept.' : 'Filled in from the pin. Change it if it reads wrong.'} error={errors.address}>
            {(p) => (
              <TextInput {...p} value={form.address} maxLength={160} autoComplete="off" placeholder={pos ? 'No street address here; the pin is enough' : 'Set the pin first'}
                onChange={(e) => { addressEdited.current = e.target.value.trim() !== ''; set({ address: e.target.value }); }} />
            )}
          </Field>

          <div data-field="name">
            <Field label="Name" hint="What students call it, like “Moffitt 4th floor” or “Strada back patio”." error={errors.name}>
              {(p) => <TextInput {...p} value={form.name} maxLength={80} autoComplete="off" onChange={(e) => set({ name: e.target.value })} required />}
            </Field>
          </div>

          <fieldset className="post-spot__group" data-field="category" aria-describedby={errors.category ? 'cat-error' : undefined}>
            <legend className="field__label">Kind of place</legend>
            <div className="pill-group">
              {CATEGORY_ORDER.map((c) => (
                <label key={c} className="pill-choice">
                  <input type="radio" name="category" value={c} checked={form.category === c} onChange={() => { set({ category: c }); setErrors((er) => ({ ...er, category: undefined })); }} />
                  <span className="pill"><CategoryIcon category={c} size={14} />{CATEGORY_LABELS[c]}</span>
                </label>
              ))}
            </div>
            {errors.category && <p id="cat-error" className="field__hint field__hint--error">{errors.category}</p>}
          </fieldset>

          <fieldset className="post-spot__group">
            <legend className="field__label">What’s it good for? <span className="secondary">(optional)</span></legend>
            <div className="pill-group">
              {Object.entries(FEATURE_LABELS).map(([f, label]) => (
                <button key={f} type="button" className="pill" aria-pressed={form.features.includes(f)} onClick={() => toggleFeature(f)}>
                  <Check className="pill__check" aria-hidden="true" />
                  {label}
                </button>
              ))}
            </div>
          </fieldset>

          <Field label="Hours (optional)" hint="For example: 8 AM – 10 PM, or Open 24 hours." error={errors.hours}>
            {(p) => <TextInput {...p} value={form.hours} maxLength={80} autoComplete="off" onChange={(e) => set({ hours: e.target.value })} />}
          </Field>

          <Field label="Tips (optional)" hint={`${form.note.length}/${NOTE_MAX}. Best seats, when it fills up, how to get in.`} error={errors.note}>
            {(p) => <textarea {...p} className="textarea" rows={3} maxLength={NOTE_MAX} value={form.note} onChange={(e) => set({ note: e.target.value })} />}
          </Field>

          <div className="post-spot__group">
            <span className="field__label" id="lbl-access">Wheelchair accessible?</span>
            <Segmented name="accessible" labelledBy="lbl-access" value={form.accessible} options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }, { value: 'unknown', label: 'Not sure' }]} onChange={(v) => set({ accessible: v })} />
          </div>

          {formError && (
            <p className="form-alert" role="alert">
              {formError}
              {dupe && <> <Link to={`/map?spot=${dupe}`}>See it on the map</Link></>}
            </p>
          )}

          <div className="post-spot__actions">
            <button type="submit" className="btn btn--primary" disabled={busy}>{busy ? 'Posting…' : 'Post spot'}</button>
            <Link to="/map" className="btn btn--ghost">Cancel</Link>
          </div>
        </form>
      </div>
    </AppShell>
  );
}
