import { useEffect } from 'react';
import { formatDate } from '../../lib/format.js';
import { SectionHeader, Segmented, SettingGroup, SettingRow, Toggle, useSettingsSave } from '../../components/settings/ui.jsx';

const SAMPLE = '2026-12-06T21:30:00';

function ThemePicker({ value, onChange }) {
  const options = [
    { value: 'light', label: 'Light' },
    { value: 'berkeley', label: 'Berkeley' },
    { value: 'system', label: 'Match system' },
  ];
  return (
    <div className="theme-picker" role="radiogroup" aria-labelledby="lbl-theme">
      {options.map((o) => (
        <label key={o.value} className="theme-option">
          <input type="radio" name="theme" value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} />
          <span className={`theme-thumb theme-thumb--${o.value}`} aria-hidden="true">
            <span className="theme-thumb__side" />
            <span className="theme-thumb__main"><span /><span /><span /></span>
          </span>
          <span className="label-13">{o.label}</span>
        </label>
      ))}
    </div>
  );
}

export default function AppearanceSection() {
  const [a, save] = useSettingsSave('appearance');
  useEffect(() => { document.title = 'Appearance · Settings · CalSpots'; }, []);

  return (
    <div className="settings-section">
      <SectionHeader title="Appearance">How CalSpots looks on this account, on every device.</SectionHeader>

      <SettingGroup title="Display">
        <SettingRow label="Theme" labelId="lbl-theme" description="Match system uses Berkeley when your device is set to dark." stack>
          <ThemePicker value={a.theme} onChange={(v) => save({ theme: v })} />
        </SettingRow>
        <SettingRow label="Text size" labelId="lbl-text">
          <Segmented name="text" labelledBy="lbl-text" value={a.textSize} options={[{ value: 'small', label: 'Small' }, { value: 'default', label: 'Default' }, { value: 'large', label: 'Large' }]} onChange={(v) => save({ textSize: v })} />
        </SettingRow>
        <SettingRow label="Compact mode" description="Tighter lists, so more spots fit on screen." labelId="lbl-compact">
          <Toggle labelledBy="lbl-compact" checked={a.compact} onChange={(v) => save({ compact: v })} />
        </SettingRow>
      </SettingGroup>

      <SettingGroup title="Map and lists">
        <SettingRow label="Map style" labelId="lbl-mapstyle" description="Minimal grays out the map so the pins stand out.">
          <Segmented name="mapstyle" labelledBy="lbl-mapstyle" value={a.mapStyle} options={[{ value: 'standard', label: 'Standard' }, { value: 'minimal', label: 'Minimal' }, { value: 'dark', label: 'Dark' }]} onChange={(v) => save({ mapStyle: v })} />
        </SettingRow>
        <SettingRow label="Show spot photos in lists" description="Spots don’t have photos yet; this applies when they do." labelId="lbl-photos">
          <Toggle labelledBy="lbl-photos" checked={a.showPhotos} onChange={(v) => save({ showPhotos: v })} />
        </SettingRow>
      </SettingGroup>

      <SettingGroup title="Dates and times">
        <SettingRow label="Date format" labelId="lbl-date">
          <Segmented name="date" labelledBy="lbl-date" value={a.dateFormat} options={[{ value: 'short', label: formatDate(SAMPLE, { dateFormat: 'short' }) }, { value: 'numeric', label: formatDate(SAMPLE, { dateFormat: 'numeric' }) }]} onChange={(v) => save({ dateFormat: v })} />
        </SettingRow>
        <SettingRow label="Time format" labelId="lbl-time">
          <Segmented name="time" labelledBy="lbl-time" value={a.timeFormat} options={[{ value: '12h', label: '12-hour (9:30 PM)' }, { value: '24h', label: '24-hour (21:30)' }]} onChange={(v) => save({ timeFormat: v })} />
        </SettingRow>
      </SettingGroup>
    </div>
  );
}
