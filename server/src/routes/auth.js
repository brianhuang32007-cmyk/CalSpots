import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { User } from '../models/User.js';
import { config, isTest } from '../config.js';
import {
  hashPassword, verifyPassword, burnTime, clearSessionCookie, newResetToken, hashToken,
} from '../lib/auth.js';
import {
  signupSchema, signinSchema, forgotSchema, resetSchema, usernameSchema, fieldErrors, parseBirthday,
  passwordContainsIdentity,
} from '../lib/validation.js';
import { sendMail } from '../lib/mailer.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { startSession, recordFailedLogin, revokeSessions } from '../lib/sessions.js';
import { Session } from '../models/Activity.js';
import { emailCode, checkEmailCode } from './me.js';
import { publicOrigin } from '../lib/origin.js';

export const authRouter = Router();

const limiter = (windowMinutes, limit, message) =>
  rateLimit({
    windowMs: windowMinutes * 60 * 1000,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: () => isTest,
    message: { error: message },
  });

const signinLimit = limiter(15, 10, 'Too many sign-in attempts. Wait 15 minutes and try again.');
const signupLimit = limiter(60, 5, 'Too many new accounts from this network. Try again in an hour.');
const forgotLimit = limiter(60, 5, 'Too many reset requests. Try again in an hour.');

const invalid = (res, error) =>
  res.status(400).json({ error: 'Check the highlighted fields.', fields: fieldErrors(error) });

authRouter.get('/me', (req, res) => {
  res.json({ user: req.user ? req.user.toPublic() : null });
});

authRouter.get('/username-available', async (req, res) => {
  const parsed = usernameSchema.safeParse(String(req.query.u ?? ''));
  if (!parsed.success) return res.json({ available: false, reason: parsed.error.issues[0].message });
  const taken = await User.exists({ usernameLower: parsed.data.toLowerCase() });
  res.json(taken ? { available: false, reason: 'That username is taken' } : { available: true });
});

authRouter.post('/signup', signupLimit, async (req, res) => {
  const parsed = signupSchema.safeParse(req.body ?? {});
  if (!parsed.success) return invalid(res, parsed.error);
  const d = parsed.data;

  const [emailTaken, usernameTaken] = await Promise.all([
    User.exists({ email: d.email }),
    User.exists({ usernameLower: d.username.toLowerCase() }),
  ]);
  if (emailTaken || usernameTaken) {
    const fields = {};
    if (emailTaken) fields.email = 'There’s already an account with this email. Sign in instead?';
    if (usernameTaken) fields.username = 'That username is taken';
    return res.status(409).json({ error: 'Check the highlighted fields.', fields });
  }

  try {
    const user = await User.create({
      firstName: d.firstName,
      lastName: d.lastName,
      username: d.username,
      usernameLower: d.username.toLowerCase(),
      email: d.email,
      passwordHash: await hashPassword(d.password),
      birthday: parseBirthday(d.birthday),
      gradYear: d.gradYear,
      major: d.major,
      acceptedTermsAt: new Date(),
    });
    await startSession(req, res, user, 'signup');
    res.status(201).json({ user: user.toPublic() });
  } catch (err) {
    if (err?.code === 11000) {
      const field = Object.keys(err.keyPattern ?? {})[0] === 'email' ? 'email' : 'username';
      return res.status(409).json({
        error: 'Check the highlighted fields.',
        fields: { [field]: field === 'email' ? 'There’s already an account with this email. Sign in instead?' : 'That username is taken' },
      });
    }
    throw err;
  }
});

authRouter.post('/signin', signinLimit, async (req, res) => {
  const parsed = signinSchema.safeParse(req.body ?? {});
  if (!parsed.success) return invalid(res, parsed.error);
  const { identifier, password } = parsed.data;
  const id = identifier.toLowerCase();
  const user = await User.findOne(id.includes('@') ? { email: id } : { usernameLower: id });

  const ok = user ? await verifyPassword(password, user.passwordHash) : await burnTime(password);
  if (!user || !ok) {
    await recordFailedLogin(req, user);
    return res.status(401).json({ error: 'That email or username and password don’t match.' });
  }
  // Two-step verification: the password was right, now prove access to the Berkeley inbox.
  if (user.twoFactor?.enabled) {
    const challengeId = await emailCode(user, 'signin');
    return res.json({ twoFactor: true, challengeId, sentTo: maskEmail(user.email) });
  }
  return finishSignIn(req, res, user, 'password');
});

const maskEmail = (e) => e.replace(/^(.)(.*)(@.*)$/, (_, a, b, c) => `${a}${'•'.repeat(Math.min(b.length, 6))}${c}`);

async function finishSignIn(req, res, user, method) {
  const reactivated = !!user.deactivatedAt;
  if (reactivated) {
    user.deactivatedAt = null;
    await user.save();
  }
  await startSession(req, res, user, method);
  res.json({ user: user.toPublic(), reactivated });
}

authRouter.post('/2fa/verify', signinLimit, async (req, res) => {
  const { challengeId, code } = req.body ?? {};
  const user = challengeId ? await User.findOne({ 'twoFactor.challengeId': String(challengeId) }) : null;
  if (!user) return res.status(400).json({ error: 'That code has expired. Sign in again to get a new one.', code: 'expired' });
  const err = await checkEmailCode(user, code, 'signin');
  if (err) {
    if (/expired|Too many/.test(err)) await recordFailedLogin(req, user);
    return res.status(400).json({ error: err, fields: { code: err } });
  }
  user.emailVerifiedAt ||= new Date();
  await user.save();
  return finishSignIn(req, res, user, 'two_step');
});

authRouter.post('/2fa/resend', signinLimit, async (req, res) => {
  const user = req.body?.challengeId ? await User.findOne({ 'twoFactor.challengeId': String(req.body.challengeId), 'twoFactor.purpose': 'signin' }) : null;
  if (!user) return res.status(400).json({ error: 'Sign in again to get a new code.', code: 'expired' });
  const challengeId = await emailCode(user, 'signin');
  res.json({ ok: true, challengeId });
});

authRouter.post('/signout', async (req, res) => {
  if (req.session) await Session.updateOne({ _id: req.session._id }, { revokedAt: new Date() });
  clearSessionCookie(res);
  res.json({ ok: true });
});

authRouter.post('/forgot-password', forgotLimit, async (req, res) => {
  const parsed = forgotSchema.safeParse(req.body ?? {});
  if (!parsed.success) return invalid(res, parsed.error);

  // Accept the Berkeley email or the backup email (for students who have graduated); reply to the address entered.
  const user = await User.findOne({ $or: [{ email: parsed.data.email }, { backupEmail: parsed.data.email }] });
  if (user) {
    const { token, tokenHash } = newResetToken();
    user.passwordReset = { tokenHash, expiresAt: new Date(Date.now() + config.resetMinutes * 60 * 1000), sentTo: parsed.data.email };
    await user.save();
    const link = `${config.clientOrigin || publicOrigin(req)}/reset-password?token=${token}`;
    try {
      await sendMail({
        to: parsed.data.email,
        subject: 'Reset your CalSpots password',
        text: [
          `Hi ${user.firstName},`,
          '',
          `Someone asked to reset the password for your CalSpots account (@${user.username}).`,
          `Open this link to choose a new one. It works once and expires in ${config.resetMinutes} minutes:`,
          '',
          link,
          '',
          'If you didn’t ask for this, you can ignore this email. Your password won’t change.',
          '',
          'CalSpots',
        ].join('\n'),
      });
    } catch (err) {
      console.error('[mail] Could not send reset email:', err.message);
    }
  }
  // Same answer either way, so this can't be used to find out who has an account.
  res.json({ ok: true });
});

authRouter.post('/reset-password', async (req, res) => {
  const parsed = resetSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    const fields = fieldErrors(parsed.error);
    if (fields.token) return res.status(400).json({ error: 'This reset link has expired or was already used.', code: 'invalid_token' });
    return res.status(400).json({ error: 'Check the highlighted fields.', fields });
  }
  const user = await User.findOne({
    'passwordReset.tokenHash': hashToken(parsed.data.token),
    'passwordReset.expiresAt': { $gt: new Date() },
  });
  if (!user) {
    return res.status(400).json({ error: 'This reset link has expired or was already used.', code: 'invalid_token' });
  }
  if (passwordContainsIdentity(parsed.data.password, user.username, user.email)) {
    return res.status(400).json({
      error: 'Check the highlighted fields.',
      fields: { password: 'Your password can’t include your username or email' },
    });
  }
  user.passwordHash = await hashPassword(parsed.data.password);
  // Using a link sent to the Berkeley address proves they can read that inbox.
  if (user.passwordReset.sentTo === user.email) user.emailVerifiedAt ||= new Date();
  user.passwordReset = { tokenHash: null, expiresAt: null, sentTo: null };
  user.tokenVersion += 1; // signs out every existing session
  await user.save();
  await revokeSessions(user._id);
  clearSessionCookie(res);
  res.json({ ok: true });
});

authRouter.get('/session-check', requireAuth, (req, res) => res.json({ ok: true }));
