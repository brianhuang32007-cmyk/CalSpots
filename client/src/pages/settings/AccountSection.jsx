import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { BadgeCheck, Laptop, Monitor, Smartphone, Tablet } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext.jsx';
import { useToast } from '../../components/Toast.jsx';
import { api, cached } from '../../lib/api.js';
import { checkPassword, passwordChecks } from '../../lib/rules.js';
import { formatDate, formatDateTime, timeAgo } from '../../lib/format.js';
import { PasswordChecklist, PasswordInput } from '../../components/Field.jsx';
import Modal, { ConfirmDialog } from '../../components/Modal.jsx';
import { EmptyState, ErrorState } from '../../components/States.jsx';
import { SectionHeader, SettingGroup, SettingRow, Toggle, useUnsavedChanges } from '../../components/settings/ui.jsx';

const deviceIcon = (d = '') => (/iPhone|phone/i.test(d) ? Smartphone : /iPad|tablet/i.test(d) ? Tablet : /Mac|Windows|Linux|Chromebook/i.test(d) ? Laptop : Monitor);

/** Rough strength: 0–4 from length and character variety, after the hard rules pass. */
function strength(pw) {
  if (!pw) return { score: 0, label: '' };
  let score = 0;
  if (pw.length >= 10) score++;
  if (pw.length >= 14) score++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++;
  if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) score++;
  if (pw.length < 10) score = Math.min(score, 1);
  return { score, label: ['Too short', 'Weak', 'Fair', 'Good', 'Strong'][score] };
}

/** Email code entry used to turn on two-step verification and to verify the Berkeley email. */
function CodeDialog({ title, sentTo, onSubmit, onResend, onClose }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(code.trim())) return setError('Enter the 6-digit code from the email');
    setBusy(true);
    try { await onSubmit(code.trim()); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <Modal title={title} onClose={onClose} size="sm">
      <form className="stack-4" onSubmit={submit} noValidate>
        <p className="body-14 secondary break-anywhere">We sent a 6-digit code to {sentTo}. It expires in 10 minutes.</p>
        <div className="field">
          <label className="field__label" htmlFor="email-code">Code</label>
          <input id="email-code" className="input input--code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => { setCode(e.target.value.replace(/\D/g, '')); setError(''); }} aria-invalid={error ? 'true' : undefined} data-autofocus />
          {error && <p className="field__hint field__hint--error">{error}</p>}
        </div>
        <div className="form-actions">
          <button type="button" className="btn btn--ghost" onClick={onResend}>Send a new code</button>
          <button type="submit" className="btn btn--primary" disabled={busy} aria-busy={busy || undefined}>{busy ? 'Checking…' : 'Confirm'}</button>
        </div>
      </form>
    </Modal>
  );
}

function PasswordConfirmDialog({ title, children, confirmLabel, danger, onConfirm, onClose }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (!password) return setError('Enter your password');
    setBusy(true);
    try { await onConfirm(password); } catch (err) { setError(err.fields?.password || err.message); setBusy(false); }
  };
  return (
    <Modal title={title} onClose={onClose} size="sm">
      <form className="stack-4" onSubmit={submit} noValidate>
        <div className="body-14 secondary stack-2">{children}</div>
        <div className="field">
          <label className="field__label" htmlFor="confirm-pw">Your password</label>
          <PasswordInput id="confirm-pw" value={password} onChange={(e) => { setPassword(e.target.value); setError(''); }} autoComplete="current-password" aria-invalid={error ? 'true' : undefined} data-autofocus />
          {error && <p className="field__hint field__hint--error">{error}</p>}
        </div>
        <div className="form-actions form-actions--end">
          <button type="button" className="btn btn--secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className={`btn ${danger ? 'btn--danger' : 'btn--primary'}`} disabled={busy} aria-busy={busy || undefined}>{busy ? 'Working…' : confirmLabel}</button>
        </div>
      </form>
    </Modal>
  );
}

export default function AccountSection() {
  const { user, updateUser, signOut } = useAuth();
  const toast = useToast();
  const appearance = user.settings.appearance;
  useEffect(() => { document.title = 'Account · Settings · CalSpots'; }, []);

  // ---- Backup email
  const [backup, setBackup] = useState(user.backupEmail || '');
  const [backupErr, setBackupErr] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);
  const backupDirty = backup.trim().toLowerCase() !== (user.backupEmail || '');
  const saveBackup = async (e) => {
    e.preventDefault();
    setBackupBusy(true);
    try {
      const d = await api('/me/account', { method: 'PATCH', body: { backupEmail: backup.trim() } });
      updateUser(d.user);
      setBackup(d.user.backupEmail);
      setBackupErr('');
      toast(d.user.backupEmail ? 'Backup email saved' : 'Backup email removed');
    } catch (err) {
      setBackupErr(err.fields?.backupEmail || err.message);
    } finally {
      setBackupBusy(false);
    }
  };

  // ---- Change password
  const [pw, setPw] = useState({ current: '', next: '', confirm: '' });
  const [pwErr, setPwErr] = useState({});
  const [pwBusy, setPwBusy] = useState(false);
  const pwDirty = !!(pw.current || pw.next || pw.confirm);
  useUnsavedChanges(backupDirty || pwDirty);
  const checks = useMemo(() => passwordChecks(pw.next, user.username, user.email), [pw.next, user.username, user.email]);
  const meter = strength(pw.next);
  const savePassword = async (e) => {
    e.preventDefault();
    const er = {
      current: pw.current ? '' : 'Enter your current password',
      next: checkPassword(pw.next, user.username, user.email),
      confirm: !pw.confirm ? 'Type the new password again' : pw.confirm !== pw.next ? 'The passwords don’t match' : '',
    };
    Object.keys(er).forEach((k) => !er[k] && delete er[k]);
    setPwErr(er);
    if (Object.keys(er).length) return;
    setPwBusy(true);
    try {
      const d = await api('/me/password', { method: 'POST', body: { currentPassword: pw.current, newPassword: pw.next } });
      setPw({ current: '', next: '', confirm: '' });
      toast(d.signedOutOtherDevices ? `Password changed. Signed out ${d.signedOutOtherDevices} other device${d.signedOutOtherDevices === 1 ? '' : 's'}.` : 'Password changed');
      loadSessions();
    } catch (err) {
      setPwErr({ current: err.fields?.currentPassword, next: err.fields?.newPassword, form: err.fields ? '' : err.message });
    } finally {
      setPwBusy(false);
    }
  };

  // ---- Email verification and two-step
  const [codeFor, setCodeFor] = useState(null); // 'verify' | 'enable'
  const startCode = async (purpose) => {
    try {
      const d = await api(purpose === 'verify' ? '/me/verify-email/start' : '/me/2fa/start', { method: 'POST' });
      if (d.alreadyVerified) return toast('Your email is already verified');
      setCodeFor(purpose);
    } catch (err) {
      toast(err.message);
    }
  };
  const confirmCode = async (code) => {
    const d = await api(codeFor === 'verify' ? '/me/verify-email/confirm' : '/me/2fa/confirm', { method: 'POST', body: { code } });
    updateUser(d.user);
    toast(codeFor === 'verify' ? 'Email verified' : 'Two-step verification is on');
    setCodeFor(null);
  };
  const [disable2fa, setDisable2fa] = useState(false);

  // ---- Sessions and sign-ins
  // Shows the last copy straight away when you come back, then refreshes.
  const [sessions, setSessions] = useState(() => (cached('/me/sessions') ? { status: 'ready', items: cached('/me/sessions').sessions } : { status: 'loading', items: [] }));
  const [logins, setLogins] = useState(() => (cached('/me/logins') ? { status: 'ready', items: cached('/me/logins').logins } : { status: 'loading', items: [] }));
  const loadSessions = useCallback(() => {
    api('/me/sessions').then((d) => setSessions({ status: 'ready', items: d.sessions })).catch((err) => setSessions({ status: 'error', items: [], error: err.message }));
  }, []);
  const loadLogins = useCallback(() => {
    api('/me/logins').then((d) => setLogins({ status: 'ready', items: d.logins })).catch((err) => setLogins({ status: 'error', items: [], error: err.message }));
  }, []);
  useEffect(() => { loadSessions(); loadLogins(); }, [loadSessions, loadLogins]);
  const [confirmOthers, setConfirmOthers] = useState(false);
  const [busyOthers, setBusyOthers] = useState(false);
  const signOutSession = async (s) => {
    try {
      const d = await api(`/me/sessions/${s.id}`, { method: 'DELETE' });
      if (d.current) { await signOut(); return toast('You’re signed out.'); }
      toast(`Signed out ${s.device}`);
      loadSessions();
    } catch (err) {
      toast(err.message);
    }
  };
  const signOutOthers = async () => {
    setBusyOthers(true);
    try {
      const d = await api('/me/sessions/revoke-others', { method: 'POST' });
      toast(d.signedOut ? `Signed out ${d.signedOut} other device${d.signedOut === 1 ? '' : 's'}` : 'No other devices were signed in');
      setConfirmOthers(false);
      loadSessions();
    } catch (err) {
      toast(err.message);
    } finally {
      setBusyOthers(false);
    }
  };

  // ---- Deactivate / delete
  const [deactivating, setDeactivating] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const leave = async (message) => { await signOut(); toast(message); }; // signing out sends the page home
  const others = sessions.items.filter((s) => !s.current).length;

  return (
    <div className="settings-section">
      <SectionHeader title="Account">Your sign-in details, security and account controls.</SectionHeader>

      <SettingGroup title="Login and email">
        <SettingRow label="Berkeley email" description="You sign in with this address. It can’t be changed.">
          <div className="row wrap email-readonly">
            <span className="body-14 break-anywhere">{user.email}</span>
            {user.emailVerified ? (
              <span className="badge badge--ok"><BadgeCheck aria-hidden="true" /> Verified</span>
            ) : (
              <button type="button" className="btn btn--secondary btn--sm" onClick={() => startCode('verify')}>Verify</button>
            )}
          </div>
        </SettingRow>
        <form onSubmit={saveBackup} noValidate>
          <SettingRow label="Backup email" description="Optional. For password resets after you graduate and lose your Berkeley address." htmlFor="backup-email" stack>
            <div className="inline-form">
              <input id="backup-email" type="email" className="input" value={backup} onChange={(e) => { setBackup(e.target.value); setBackupErr(''); }} placeholder="you@gmail.com" autoComplete="email" aria-invalid={backupErr ? 'true' : undefined} aria-describedby={backupErr ? 'backup-err' : undefined} />
              <button type="submit" className="btn btn--primary" disabled={!backupDirty || backupBusy} aria-busy={backupBusy || undefined}>Save</button>
            </div>
            {backupErr && <p id="backup-err" className="field__hint field__hint--error">{backupErr}</p>}
          </SettingRow>
        </form>
        <form onSubmit={savePassword} noValidate className="setting-row setting-row--stack">
          <div className="setting-row__text">
            <span className="setting-row__label">Change password</span>
            <span className="setting-row__desc">Other devices are signed out when you change it. <Link to="/forgot-password">Forgot your password?</Link></span>
          </div>
          <div className="password-form">
            {pwErr.form && <p className="form-alert" role="alert">{pwErr.form}</p>}
            <div className="field">
              <label className="field__label" htmlFor="pw-current">Current password</label>
              <PasswordInput id="pw-current" value={pw.current} onChange={(e) => setPw((p) => ({ ...p, current: e.target.value }))} autoComplete="current-password" aria-invalid={pwErr.current ? 'true' : undefined} />
              {pwErr.current && <p className="field__hint field__hint--error">{pwErr.current}</p>}
            </div>
            <div className="field">
              <label className="field__label" htmlFor="pw-next">New password</label>
              <PasswordInput id="pw-next" value={pw.next} onChange={(e) => setPw((p) => ({ ...p, next: e.target.value }))} autoComplete="new-password" maxLength={128} aria-invalid={pwErr.next ? 'true' : undefined} aria-describedby="pw-meter" />
              {pw.next && (
                <div className="meter" id="pw-meter" aria-live="polite">
                  <span className="meter__bar" aria-hidden="true">{[1, 2, 3, 4].map((i) => <span key={i} className={i <= meter.score ? `is-on is-${meter.score}` : ''} />)}</span>
                  <span className="label-12">{meter.label}</span>
                </div>
              )}
              {pwErr.next && <p className="field__hint field__hint--error">{pwErr.next}</p>}
            </div>
            <PasswordChecklist checks={checks} />
            <div className="field">
              <label className="field__label" htmlFor="pw-confirm">Confirm new password</label>
              <PasswordInput id="pw-confirm" value={pw.confirm} onChange={(e) => setPw((p) => ({ ...p, confirm: e.target.value }))} autoComplete="new-password" maxLength={128} aria-invalid={pwErr.confirm ? 'true' : undefined} />
              {pwErr.confirm && <p className="field__hint field__hint--error">{pwErr.confirm}</p>}
            </div>
            <div className="form-actions form-actions--end">
              {pwDirty && <button type="button" className="btn btn--ghost" onClick={() => { setPw({ current: '', next: '', confirm: '' }); setPwErr({}); }}>Cancel</button>}
              <button type="submit" className="btn btn--primary" disabled={!pwDirty || pwBusy} aria-busy={pwBusy || undefined}>{pwBusy ? 'Saving…' : 'Change password'}</button>
            </div>
          </div>
        </form>
      </SettingGroup>

      <SettingGroup title="Security">
        <SettingRow label="Two-step verification" description="After your password, we’ll email a 6-digit code to your Berkeley address." labelId="lbl-2fa">
          <Toggle labelledBy="lbl-2fa" checked={user.twoFactorEnabled} onChange={(on) => (on ? startCode('enable') : setDisable2fa(true))} />
        </SettingRow>
        <div className="setting-row setting-row--stack">
          <div className="setting-row__text">
            <span className="setting-row__label">Active sessions</span>
            <span className="setting-row__desc">Devices signed in to your account. Locations are approximate.</span>
          </div>
          {sessions.status === 'error' && <ErrorState title="Couldn’t load your devices" onRetry={loadSessions}>{sessions.error}</ErrorState>}
          {sessions.status === 'loading' && <p className="body-14 secondary">Loading devices…</p>}
          {sessions.status === 'ready' && !sessions.items.length && <EmptyState title="No devices signed in">Devices you sign in on will appear here.</EmptyState>}
          {sessions.items.length > 0 && (
            <ul className="session-list">
              {sessions.items.map((s) => {
                const Icon = deviceIcon(s.device);
                return (
                  <li key={s.id} className="session">
                    <Icon className="session__icon" aria-hidden="true" />
                    <div className="session__text">
                      <span className="body-14 medium truncate">{s.device} · {s.browser}{s.current && <span className="badge badge--neutral">This device</span>}</span>
                      <span className="label-12 secondary truncate">{[s.location || 'Location unknown', s.current ? 'Active now' : timeAgo(s.lastActiveAt, appearance)].join(' · ')}</span>
                    </div>
                    <button type="button" className="btn btn--secondary btn--sm" onClick={() => signOutSession(s)}>Sign out</button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <SettingRow label="Sign out of all other devices" description={others ? `${others} other device${others === 1 ? '' : 's'} signed in.` : 'Only this device is signed in.'}>
          <button type="button" className="btn btn--danger-outline" disabled={!others} onClick={() => setConfirmOthers(true)}>Sign out others</button>
        </SettingRow>
        <div className="setting-row setting-row--stack">
          <div className="setting-row__text">
            <span className="setting-row__label">Login history</span>
            <span className="setting-row__desc">Your last 10 sign-ins. If one isn’t you, change your password.</span>
          </div>
          {logins.status === 'error' && <ErrorState title="Couldn’t load sign-ins" onRetry={loadLogins}>{logins.error}</ErrorState>}
          {logins.status === 'ready' && !logins.items.length && <EmptyState title="No sign-ins yet">Sign-ins to your account will be listed here.</EmptyState>}
          {logins.items.length > 0 && (
            <ul className="login-list">
              {logins.items.map((l, i) => (
                <li key={i}>
                  <span className={`badge ${l.success ? 'badge--neutral' : 'badge--danger'}`}>{l.success ? (l.method === 'two_step' ? 'Signed in with code' : l.method === 'signup' ? 'Account created' : 'Signed in') : 'Failed attempt'}</span>
                  <span className="body-14 truncate">{[l.device, l.browser].filter(Boolean).join(' · ')}</span>
                  <span className="label-12 secondary truncate">{[l.location, formatDateTime(l.at, appearance)].filter(Boolean).join(' · ')}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </SettingGroup>

      <SettingGroup title="Personal info">
        <SettingRow label="Birthday" description="Only you can see your birthday.">
          <span className="body-14">{formatDate(`${user.birthday}T12:00:00Z`, appearance)}</span>
        </SettingRow>
        <SettingRow label="Language" description="More languages will be added later." htmlFor="language">
          <select id="language" className="select select--auto" value={user.language} onChange={() => {}}>
            <option value="en">English</option>
          </select>
        </SettingRow>
      </SettingGroup>

      <SettingGroup title="Account actions">
        <SettingRow label="Deactivate account" description="Hides your profile until you sign in again. Your spots and reviews stay.">
          <button type="button" className="btn btn--danger-outline" onClick={() => setDeactivating(true)}>Deactivate</button>
        </SettingRow>
        <SettingRow label="Delete account" description="Permanently removes your account. You choose what happens to your spots and reviews.">
          <button type="button" className="btn btn--danger" onClick={() => setDeleting(true)}>Delete account</button>
        </SettingRow>
      </SettingGroup>

      {codeFor && (
        <CodeDialog
          title={codeFor === 'verify' ? 'Verify your email' : 'Turn on two-step verification'}
          sentTo={user.email}
          onSubmit={confirmCode}
          onResend={() => startCode(codeFor).then(() => toast('New code sent'))}
          onClose={() => setCodeFor(null)}
        />
      )}
      {disable2fa && (
        <PasswordConfirmDialog
          title="Turn off two-step verification?"
          confirmLabel="Turn off"
          danger
          onClose={() => setDisable2fa(false)}
          onConfirm={async (password) => {
            const d = await api('/me/2fa/disable', { method: 'POST', body: { password } });
            updateUser(d.user);
            setDisable2fa(false);
            toast('Two-step verification is off');
          }}
        >
          <p>You’ll sign in with just your password.</p>
        </PasswordConfirmDialog>
      )}
      {confirmOthers && (
        <ConfirmDialog title="Sign out of all other devices?" confirmLabel="Sign out others" danger busy={busyOthers} onConfirm={signOutOthers} onCancel={() => setConfirmOthers(false)}>
          <p>{others} other device{others === 1 ? '' : 's'} will need to sign in again. This device stays signed in.</p>
        </ConfirmDialog>
      )}
      {deactivating && (
        <PasswordConfirmDialog
          title="Deactivate your account?"
          confirmLabel="Deactivate"
          danger
          onClose={() => setDeactivating(false)}
          onConfirm={async (password) => {
            await api('/me/deactivate', { method: 'POST', body: { password } });
            await leave('Your account is deactivated. Sign in any time to bring it back.');
          }}
        >
          <p>Your profile will be hidden and you’ll be signed out everywhere. Your spots and reviews stay up.</p>
          <p>To come back, just sign in again.</p>
        </PasswordConfirmDialog>
      )}
      {deleting && <DeleteDialog user={user} onClose={() => setDeleting(false)} onDeleted={() => leave('Your account has been deleted.')} />}
    </div>
  );
}

function DeleteDialog({ user, onClose, onDeleted }) {
  const [keep, setKeep] = useState(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    const er = {};
    if (keep === null) er.keepContent = 'Choose what happens to your spots and reviews';
    if (username.trim().toLowerCase() !== user.username.toLowerCase()) er.username = `Type ${user.username} to confirm`;
    if (!password) er.password = 'Enter your password';
    setErrors(er);
    if (Object.keys(er).length) return;
    setBusy(true);
    try {
      await api('/me/delete', { method: 'POST', body: { username: username.trim(), password, keepContent: keep } });
      onDeleted();
    } catch (err) {
      setErrors(err.fields || { form: err.message });
      setBusy(false);
    }
  };
  return (
    <Modal title="Delete your account" onClose={onClose}>
      <form className="stack-4" onSubmit={submit} noValidate>
        <p className="body-14 secondary">This can’t be undone. Your profile, saved spots, sessions and settings are deleted right away.</p>
        {errors.form && <p className="form-alert" role="alert">{errors.form}</p>}
        <fieldset className="fieldset">
          <legend className="field__label">Your spots and reviews</legend>
          <label className="radio-card">
            <input type="radio" name="keep" checked={keep === true} onChange={() => setKeep(true)} />
            <span><span className="body-14 medium">Keep them as “Deleted user”</span><span className="label-12 secondary">Other students can still use what you added. Your name is removed.</span></span>
          </label>
          <label className="radio-card">
            <input type="radio" name="keep" checked={keep === false} onChange={() => setKeep(false)} />
            <span><span className="body-14 medium">Delete everything</span><span className="label-12 secondary">Spots you posted and every review you wrote are removed too.</span></span>
          </label>
          {errors.keepContent && <p className="field__hint field__hint--error">{errors.keepContent}</p>}
        </fieldset>
        <div className="field">
          <label className="field__label" htmlFor="del-username">Type your username, {user.username}, to confirm</label>
          <input id="del-username" className="input" value={username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="none" spellCheck="false" autoComplete="off" aria-invalid={errors.username ? 'true' : undefined} />
          {errors.username && <p className="field__hint field__hint--error">{errors.username}</p>}
        </div>
        <div className="field">
          <label className="field__label" htmlFor="del-password">Your password</label>
          <PasswordInput id="del-password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" aria-invalid={errors.password ? 'true' : undefined} />
          {errors.password && <p className="field__hint field__hint--error">{errors.password}</p>}
        </div>
        <div className="form-actions form-actions--end">
          <button type="button" className="btn btn--secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn--danger" disabled={busy} aria-busy={busy || undefined}>{busy ? 'Deleting…' : 'Delete my account'}</button>
        </div>
      </form>
    </Modal>
  );
}
