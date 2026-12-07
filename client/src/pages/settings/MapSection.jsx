import { useEffect } from 'react';
import { FEATURE_LABELS } from '../../lib/spots.js';
import { ChipSelect, SectionHeader, Segmented, SettingGroup, SettingRow, Toggle, useSettingsSave } from '../../components/settings/ui.jsx';

const ZOOMS = [
  [15, 'Wide (all of campus and Southside)'],
  [16, 'Campus'],
  [17, 'Neighborhood (default)'],
  [18, 'Close'],
  [19, 'Street level'],
];

export default function MapSection() {
  const [m, save] = useSettingsSave('map');
  useEffect(() => { document.title = 'Map and Study Preferences · Settings · CalSpots'; }, []);

  return (
    <div className="settings-section">
      <SectionHeader title="Map and Study Preferences">How the map opens and which spots it shows.</SectionHeader>

      <SettingGroup title="When the map opens">
        <SettingRow label="Center the map on" labelId="lbl-center" stack>
          <Segmented name="center" labelledBy="lbl-center" value={m.center} options={[{ value: 'location', label: 'My location' }, { value: 'campus', label: 'Campus (Memorial Glade)' }, { value: 'last', label: 'Where I left off' }]} onChange={(v) => save({ center: v })} />
        </SettingRow>
        <SettingRow label="Default zoom level" htmlFor="zoom">
          <select id="zoom" className="select select--auto" value={m.zoom} onChange={(e) => save({ zoom: Number(e.target.value) })}>
            {ZOOMS.map(([z, label]) => <option key={z} value={z}>{label}</option>)}
          </select>
        </SettingRow>
        <SettingRow label="Distance units" labelId="lbl-units">
          <Segmented name="units" labelledBy="lbl-units" value={m.units} options={[{ value: 'mi', label: 'Miles' }, { value: 'km', label: 'Kilometers' }]} onChange={(v) => save({ units: v })} />
        </SettingRow>
        <SettingRow label="Default filters" description="Turned on every time the map opens." labelId="lbl-filters" stack>
          <ChipSelect labelledBy="lbl-filters" value={m.defaultFilters} options={Object.entries(FEATURE_LABELS).map(([value, label]) => ({ value, label }))} onChange={(v) => save({ defaultFilters: v })} />
        </SettingRow>
      </SettingGroup>

      <SettingGroup title="Which spots to show">
        <SettingRow label="Hide spots that are closed right now" description="Most spots don’t have machine-readable hours yet, so this hides nothing for now." labelId="lbl-closed">
          <Toggle labelledBy="lbl-closed" checked={m.hideClosed} onChange={(v) => save({ hideClosed: v })} />
        </SettingRow>
        <SettingRow label="Sort spots by" htmlFor="sortby" description="Rating and most reviewed use student reviews as they come in.">
          <select id="sortby" className="select select--auto" value={m.sortBy} onChange={(e) => save({ sortBy: e.target.value })}>
            <option value="distance">Distance</option>
            <option value="rating">Rating</option>
            <option value="reviews">Most reviewed</option>
            <option value="newest">Newest</option>
          </select>
        </SettingRow>
        <SettingRow label="Spots to show" labelId="lbl-sources" description="Starter spots are the ones CalSpots added; student spots are posted by students." stack>
          <Segmented name="sources" labelledBy="lbl-sources" value={m.sources} options={[{ value: 'all', label: 'Both' }, { value: 'seed', label: 'Starter spots only' }, { value: 'student', label: 'Student spots only' }]} onChange={(v) => save({ sources: v })} />
        </SettingRow>
        <SettingRow label="Minimum rating to show" htmlFor="minrating" description="Spots without ratings yet are always shown.">
          <select id="minrating" className="select select--auto" value={m.minRating} onChange={(e) => save({ minRating: Number(e.target.value) })}>
            <option value={0}>Show all</option>
            {[2, 2.5, 3, 3.5, 4, 4.5].map((r) => <option key={r} value={r}>{r} stars and up</option>)}
          </select>
        </SettingRow>
      </SettingGroup>
    </div>
  );
}
