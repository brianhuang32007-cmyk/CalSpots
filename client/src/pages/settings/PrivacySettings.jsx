import { useEffect } from 'react';
import { EmptyState } from '../../components/States.jsx';
import { SectionHeader } from './SettingsLayout.jsx';

export default function PrivacySettings() {
  useEffect(() => { document.title = 'Privacy · Settings · CalSpots'; }, []);
  return (
    <div className="stack-8">
      <SectionHeader title="Privacy">Control who can see your profile and what you do on CalSpots.</SectionHeader>
      <EmptyState title="Privacy controls are on the way">
        Your birthday is already private. More options for your profile and activity will show up here.
      </EmptyState>
    </div>
  );
}
