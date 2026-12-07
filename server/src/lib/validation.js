import { z } from 'zod';

export const MIN_AGE = 13;
export const RESERVED_USERNAMES = new Set([
  'admin', 'administrator', 'root', 'support', 'help', 'calcorners', 'calspots', 'berkeley',
  'ucberkeley', 'moderator', 'mod', 'staff', 'system', 'api', 'null', 'undefined', 'me', 'settings',
]);

const NAME_RE = /^[\p{L}\p{M}' .-]+$/u;

export const emailSchema = z
  .string({ error: 'Enter your Berkeley email' })
  .trim()
  .toLowerCase()
  .min(1, 'Enter your Berkeley email')
  .max(254, 'That email is too long')
  .regex(/^[^\s@]+@berkeley\.edu$/, 'Use your @berkeley.edu email');

export const usernameSchema = z
  .string({ error: 'Pick a username' })
  .trim()
  .min(3, 'Use at least 3 characters')
  .max(20, 'Use 20 characters or fewer')
  .regex(/^[A-Za-z0-9_.]+$/, 'Use letters, numbers, _ and . only')
  .refine((u) => !u.startsWith('.') && !u.endsWith('.') && !u.includes('..'), 'Dots can’t be at the start, end or next to each other')
  .refine((u) => !RESERVED_USERNAMES.has(u.toLowerCase()), 'That username is reserved');

export const passwordSchema = z
  .string({ error: 'Choose a password' })
  .min(10, 'Use at least 10 characters')
  .max(128, 'Use 128 characters or fewer')
  .refine((p) => /[A-Za-z]/.test(p) && /\d/.test(p), 'Include at least one letter and one number');

const nameSchema = (label) =>
  z
    .string({ error: `Enter your ${label}` })
    .trim()
    .min(1, `Enter your ${label}`)
    .max(50, `Keep your ${label} under 50 characters`)
    .regex(NAME_RE, `Use letters, spaces, hyphens or apostrophes in your ${label}`);

export function passwordContainsIdentity(password, username, email) {
  const p = password.toLowerCase();
  const parts = [username, email?.split('@')[0]].filter((s) => s && s.length >= 3).map((s) => s.toLowerCase());
  return parts.some((s) => p.includes(s));
}

/** Parses YYYY-MM-DD into a UTC date, or null when the date doesn't exist (e.g. 2005-02-30). */
export function parseBirthday(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
  return date;
}

export function ageOn(birthday, today = new Date()) {
  let age = today.getUTCFullYear() - birthday.getUTCFullYear();
  const beforeBirthday =
    today.getUTCMonth() < birthday.getUTCMonth() ||
    (today.getUTCMonth() === birthday.getUTCMonth() && today.getUTCDate() < birthday.getUTCDate());
  if (beforeBirthday) age -= 1;
  return age;
}

const thisYear = () => new Date().getUTCFullYear();

export const signupSchema = z
  .object({
    email: emailSchema,
    username: usernameSchema,
    password: passwordSchema,
    firstName: nameSchema('first name'),
    lastName: nameSchema('last name'),
    birthday: z.string({ error: 'Enter your birthday' }),
    gradYear: z
      .union([z.number().int(), z.null(), z.literal('')])
      .optional()
      .transform((v) => (v === '' || v === undefined ? null : v)),
    major: z.string().trim().max(80, 'Keep your major under 80 characters').optional().default(''),
    acceptTerms: z.literal(true, { error: 'Agree to the terms to create an account' }),
  })
  .superRefine((d, ctx) => {
    const date = parseBirthday(d.birthday);
    if (!date) {
      ctx.addIssue({ code: 'custom', path: ['birthday'], message: 'Enter a real date' });
    } else {
      const age = ageOn(date);
      if (age < MIN_AGE) ctx.addIssue({ code: 'custom', path: ['birthday'], message: `You need to be ${MIN_AGE} or older to use CalCorners` });
      if (age > 110) ctx.addIssue({ code: 'custom', path: ['birthday'], message: 'Check the year' });
    }
    if (d.gradYear !== null && (d.gradYear < thisYear() || d.gradYear > thisYear() + 7)) {
      ctx.addIssue({ code: 'custom', path: ['gradYear'], message: 'Pick a year from the list' });
    }
    if (typeof d.password === 'string' && passwordContainsIdentity(d.password, d.username, d.email)) {
      ctx.addIssue({ code: 'custom', path: ['password'], message: 'Your password can’t include your username or email' });
    }
  });

export const signinSchema = z.object({
  identifier: z.string({ error: 'Enter your email or username' }).trim().min(1, 'Enter your email or username').max(254),
  password: z.string({ error: 'Enter your password' }).min(1, 'Enter your password').max(128),
});

export const forgotSchema = z.object({
  email: z.string({ error: 'Enter your Berkeley email' }).trim().toLowerCase().min(1, 'Enter your Berkeley email').max(254),
});

export const resetSchema = z.object({
  token: z.string({ error: 'This reset link is missing its code' }).min(20).max(200),
  password: passwordSchema,
});

/** Turns a zod error into { field: firstMessage }. */
export function fieldErrors(error) {
  const out = {};
  for (const issue of error.issues) {
    const key = issue.path[0] ?? 'form';
    if (!out[key]) out[key] = issue.message;
  }
  return out;
}
