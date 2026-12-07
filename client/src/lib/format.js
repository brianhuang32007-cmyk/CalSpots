// Dates and times in the student's chosen format (Settings > Appearance).

export function formatDate(value, appearance = {}) {
  if (!value) return '';
  const d = new Date(value);
  if (appearance.dateFormat === 'numeric') {
    return d.toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' });
  }
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function formatTime(value, appearance = {}) {
  if (!value) return '';
  return new Date(value).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: appearance.timeFormat !== '24h' });
}

export const formatDateTime = (value, appearance) => `${formatDate(value, appearance)}, ${formatTime(value, appearance)}`;

/** "Active now", "12 minutes ago", "Yesterday"… falling back to the full date after a week. */
export function timeAgo(value, appearance) {
  const ms = Date.now() - new Date(value).getTime();
  const min = Math.round(ms / 60000);
  if (min < 2) return 'Active now';
  if (min < 60) return `${min} minutes ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`;
  const days = Math.round(h / 24);
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return formatDate(value, appearance);
}

export const KM_PER_MILE = 1.60934;
export function formatDistance(miles, units = 'mi') {
  if (units === 'km') {
    const km = miles * KM_PER_MILE;
    return km < 0.1 ? '< 0.1 km' : `${km.toFixed(1)} km`;
  }
  return miles < 0.1 ? '< 0.1 mi' : `${miles.toFixed(1)} mi`;
}
