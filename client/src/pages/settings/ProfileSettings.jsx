import { useEffect } from 'react';
import { initials } from '../../components/AppShell.jsx';
import { useAuth } from '../../auth/AuthContext.jsx';
import { SectionHeader } from './SettingsLayout.jsx';

const formatBirthday = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

export default function ProfileSettings() {
  const { user } = useAuth();
  useEffect(() => { document.title = 'Profile · Settings · CalSpots'; }, []);

  const rows = [
    ['Name', `${user.firstName} ${user.lastName}`],
    ['Username', `@${user.username}`],
    ['Berkeley email', user.email],
    ['Birthday', formatBirthday(user.birthday), 'Only you can see this.'],
    ['Graduation year', user.gradYear ? `Class of ${user.gradYear}` : 'Not set'],
    ['Major', user.major || 'Not set'],
    ['Member since', new Date(user.createdAt).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })],
  ];

  return (
    <div className="stack-8">
      <SectionHeader title="Profile">This is how you appear to other students on CalSpots.</SectionHeader>

      <div className="profile-card">
        <span className="avatar avatar--xl" aria-hidden="true">{initials(user)}</span>
        <div className="stack-1">
          <p className="display-20 break-anywhere">{user.firstName} {user.lastName}</p>
          <p className="body-14 secondary">@{user.username}{user.major ? ` · ${user.major}` : ''}{user.gradYear ? ` · Class of ${user.gradYear}` : ''}</p>
        </div>
      </div>

      <dl className="details">
        {rows.map(([label, value, hint]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd className="break-anywhere">
              {value}
              {hint && <span className="details__hint">{hint}</span>}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
