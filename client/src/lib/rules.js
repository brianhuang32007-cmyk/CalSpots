// Mirrors server/src/lib/validation.js so students see problems before submitting.
// The server re-checks everything.

export const MIN_AGE = 13;
export const RESERVED = new Set([
  'admin', 'administrator', 'root', 'support', 'help', 'calcorners', 'calspots', 'berkeley',
  'ucberkeley', 'moderator', 'mod', 'staff', 'system', 'api', 'null', 'undefined', 'me', 'settings',
]);

export function checkEmail(email) {
  const e = email.trim().toLowerCase();
  if (!e) return 'Enter your Berkeley email';
  if (!/^[^\s@]+@berkeley\.edu$/.test(e)) return 'Use your @berkeley.edu email';
  return '';
}

export function checkUsername(u) {
  const v = u.trim();
  if (!v) return 'Pick a username';
  if (v.length < 3) return 'Use at least 3 characters';
  if (v.length > 20) return 'Use 20 characters or fewer';
  if (!/^[A-Za-z0-9_.]+$/.test(v)) return 'Use letters, numbers, _ and . only';
  if (v.startsWith('.') || v.endsWith('.') || v.includes('..')) return 'Dots can’t be at the start, end or next to each other';
  if (RESERVED.has(v.toLowerCase())) return 'That username is reserved';
  return '';
}

export function passwordChecks(password, username = '', email = '') {
  const p = password.toLowerCase();
  const parts = [username.trim(), email.trim().split('@')[0]].filter((s) => s.length >= 3).map((s) => s.toLowerCase());
  return [
    { id: 'length', label: 'At least 10 characters', ok: password.length >= 10 && password.length <= 128 },
    { id: 'mix', label: 'A letter and a number', ok: /[A-Za-z]/.test(password) && /\d/.test(password) },
    ...(parts.length
      ? [{ id: 'identity', label: 'Doesn’t include your username or email', ok: password.length > 0 && !parts.some((s) => p.includes(s)) }]
      : []),
  ];
}

export function checkPassword(password, username, email) {
  if (!password) return 'Choose a password';
  const failed = passwordChecks(password, username, email).find((c) => !c.ok);
  if (!failed) return '';
  return {
    length: 'Use at least 10 characters',
    mix: 'Include at least one letter and one number',
    identity: 'Your password can’t include your username or email',
  }[failed.id];
}

export function checkName(v, label) {
  const t = v.trim();
  if (!t) return `Enter your ${label}`;
  if (t.length > 50) return `Keep your ${label} under 50 characters`;
  if (!/^[\p{L}\p{M}' .-]+$/u.test(t)) return `Use letters, spaces, hyphens or apostrophes in your ${label}`;
  return '';
}

export function checkBirthday({ year, month, day }) {
  if (!year || !month || !day) return 'Enter your full birthday';
  const y = Number(year), m = Number(month), d = Number(day);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return 'Enter a real date';
  const now = new Date();
  let age = now.getUTCFullYear() - y;
  if (now.getUTCMonth() + 1 < m || (now.getUTCMonth() + 1 === m && now.getUTCDate() < d)) age -= 1;
  if (age < MIN_AGE) return `You need to be ${MIN_AGE} or older to use CalCorners`;
  return '';
}

export const toIsoDate = ({ year, month, day }) =>
  `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
