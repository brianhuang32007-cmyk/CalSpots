import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { SectionHeader, SettingGroup, SettingRow, Toggle, useSettingsSave } from '../../components/settings/ui.jsx';

export default function AccessibilitySection() {
  const [x, save] = useSettingsSave('accessibility');
  useEffect(() => { document.title = 'Accessibility · Settings · CalSpots'; }, []);
  const row = (key, label, description) => (
    <SettingRow label={label} description={description} labelId={`ax-${key}`}>
      <Toggle labelledBy={`ax-${key}`} checked={x[key]} onChange={(v) => save({ [key]: v })} />
    </SettingRow>
  );

  return (
    <div className="settings-section">
      <SectionHeader title="Accessibility">Make CalSpots easier to see, read and use.</SectionHeader>
      <SettingGroup title="Display">
        {row('reduceMotion', 'Reduce motion', 'Turns off map animations and page transitions.')}
        {row('highContrast', 'High-contrast mode', 'Darker text and stronger borders.')}
        {row('underlineLinks', 'Underline links', 'Makes links easy to spot without relying on color.')}
      </SettingGroup>
      <SettingGroup title="Spots">
        {row('accessibleOnly', 'Show only accessible spots', 'Wheelchair access and elevators. No spots have accessibility info yet, so the map shows a note instead of hiding everything.')}
      </SettingGroup>
      <SettingGroup title="Keyboard">
        <SettingRow label="Keyboard shortcuts" description={<>Press <kbd>?</kbd> anywhere to see them. <Link to="/shortcuts">View the shortcut list</Link></>} labelId="ax-shortcuts">
          <Toggle labelledBy="ax-shortcuts" checked={x.shortcuts} onChange={(v) => save({ shortcuts: v })} />
        </SettingRow>
      </SettingGroup>
    </div>
  );
}
