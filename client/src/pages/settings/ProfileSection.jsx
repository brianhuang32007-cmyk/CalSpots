import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink, ImagePlus, Trash2 } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext.jsx';
import { useToast } from '../../components/Toast.jsx';
import { api, apiUpload, cached } from '../../lib/api.js';
import { checkName, checkUsername } from '../../lib/rules.js';
import { BERKELEY_MAJORS } from '../../lib/majors.js';
import { CATEGORY_LABELS, CATEGORY_ORDER, FEATURES, pickFeatures, useSpots } from '../../lib/spots.js';
import { migrateCategory, migrateFeatures } from '@shared/taxonomy.js';
import Avatar, { AVATAR_COLORS } from '../../components/Avatar.jsx';
import ProfileCard, { publicViewOf, TIME_LABELS } from '../../components/ProfileCard.jsx';
import ProfileTabs from '../../components/ProfileTabs.jsx';
import ImageCropper, { ACCEPT, loadImageFile } from '../../components/ImageCropper.jsx';
import { ChipSelect, SectionHeader, Segmented, SettingGroup, SettingRow, useUnsavedChanges } from '../../components/settings/ui.jsx';

const BANNER_COLORS = ['blue', 'gold', 'coral', 'teal', 'green', 'purple', 'slate', 'sand'];
const RESIDENCES = ['Unit 1', 'Unit 2', 'Unit 3', 'Clark Kerr', 'Foothill', 'Stern Hall', 'Blackwell Hall', 'Martinez Commons', 'Northside', 'Southside', 'Downtown', 'Elmwood', 'North Berkeley', 'Oakland', 'Commuter', 'Other'];
const ABOUT_FIELDS = ['firstName', 'lastName', 'displayName', 'username', 'pronouns', 'bio', 'major', 'secondMajor', 'gradYear', 'residence'];

const aboutFrom = (u) => Object.fromEntries(ABOUT_FIELDS.map((k) => [k, k === 'gradYear' ? (u.gradYear ? String(u.gradYear) : '') : u[k] || '']));

function ColorSwatches({ name, value, colors, onChange, labelledBy, kind }) {
  return (
    <div className="swatches" role="radiogroup" aria-labelledby={labelledBy}>
      {colors.map((c) => (
        <label key={c} className={`swatch ${kind}--${c}`} title={c}>
          <input type="radio" name={name} value={c} checked={value === c} onChange={() => onChange(c)} />
          <span className="visually-hidden">{c}</span>
        </label>
      ))}
    </div>
  );
}

export default function ProfileSection() {
  const { user, updateUser } = useAuth();
  const toast = useToast();
  const { spots } = useSpots();
  const spotsById = useMemo(() => Object.fromEntries(spots.map((s) => [s.id, s])), [spots]);
  const [stats, setStats] = useState(() => cached('/me')?.stats ?? null);
  const appearance = user.settings.appearance;

  useEffect(() => { document.title = 'Profile · Settings · CalSpots'; }, []);
  useEffect(() => { api('/me').then((d) => setStats(d.stats)).catch(() => {}); }, []);

  const saveProfile = async (patch, message = 'Saved') => {
    try {
      const d = await api('/me/profile', { method: 'PATCH', body: patch });
      updateUser(d.user);
      setStats(d.stats);
      if (message) toast(message);
      return d;
    } catch (err) {
      toast(err.message);
      throw err;
    }
  };

  // ---- Photo and banner
  const fileInputs = { avatar: useRef(null), banner: useRef(null) };
  const [crop, setCrop] = useState(null); // { kind, source }
  const [uploading, setUploading] = useState(false);
  const pickFile = async (kind, file) => {
    if (!file) return;
    try {
      setCrop({ kind, source: await loadImageFile(file) });
    } catch (err) {
      toast(err.message);
    }
  };
  const upload = async (blob) => {
    setUploading(true);
    try {
      const d = await apiUpload(`/me/images/${crop.kind}`, blob);
      updateUser(d.user);
      toast(crop.kind === 'avatar' ? 'Profile photo updated' : 'Banner updated');
      setCrop(null);
    } catch (err) {
      toast(err.message);
    } finally {
      setUploading(false);
    }
  };
  const removeImage = async (kind) => {
    try {
      const d = await api(`/me/images/${kind}`, { method: 'DELETE' });
      updateUser(d.user);
      toast(kind === 'avatar' ? 'Profile photo removed' : 'Banner image removed');
    } catch (err) {
      toast(err.message);
    }
  };

  // ---- About you (explicit Save)
  const [about, setAbout] = useState(() => aboutFrom(user));
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [nameStatus, setNameStatus] = useState({ state: 'idle', message: '' });
  const saved = aboutFrom(user);
  const dirty = ABOUT_FIELDS.some((k) => about[k] !== saved[k]);
  useUnsavedChanges(dirty);

  useEffect(() => {
    const u = about.username.trim();
    if (!u || u.toLowerCase() === user.username.toLowerCase()) return setNameStatus({ state: 'idle', message: '' });
    const local = checkUsername(u);
    if (local) return setNameStatus({ state: 'invalid', message: local });
    setNameStatus({ state: 'checking', message: 'Checking…' });
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      api(`/auth/username-available?u=${encodeURIComponent(u)}`, { signal: ctrl.signal })
        .then((d) => setNameStatus(d.available ? { state: 'ok', message: `@${u} is available` } : { state: 'invalid', message: d.reason }))
        .catch(() => setNameStatus({ state: 'idle', message: '' }));
    }, 400);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [about.username, user.username]);

  const set = (k) => (e) => { setAbout((a) => ({ ...a, [k]: e.target.value })); setErrors((er) => ({ ...er, [k]: undefined })); };

  const submitAbout = async (e) => {
    e.preventDefault();
    const er = {
      firstName: checkName(about.firstName, 'first name'),
      lastName: checkName(about.lastName, 'last name'),
      username: checkUsername(about.username) || (nameStatus.state === 'invalid' ? nameStatus.message : ''),
      bio: about.bio.length > 160 ? 'Keep your bio to 160 characters' : '',
    };
    Object.keys(er).forEach((k) => !er[k] && delete er[k]);
    setErrors(er);
    if (Object.keys(er).length) return document.getElementById(`about-${Object.keys(er)[0]}`)?.focus();
    const patch = {};
    for (const k of ABOUT_FIELDS) if (about[k] !== saved[k]) patch[k] = k === 'gradYear' ? (about.gradYear ? Number(about.gradYear) : null) : about[k].trim();
    setSaving(true);
    try {
      const d = await saveProfile(patch, 'Profile saved');
      setAbout(aboutFrom(d.user));
    } catch (err) {
      setErrors(err.fields || {});
    } finally {
      setSaving(false);
    }
  };

  const thisYear = new Date().getFullYear();
  const years = Array.from({ length: 8 }, (_, i) => thisYear + i);
  const study = user.study;
  const saveStudy = (patch) => saveProfile({ study: patch }).catch(() => {});
  const preview = publicViewOf(user, stats, spotsById);

  return (
    <div className="settings-section">
      <SectionHeader title="Profile">How other students see you on CalSpots.</SectionHeader>

      <div className="stack-2">
        <ProfileCard profile={preview} appearance={appearance} />
        <p className="label-12 secondary row wrap">
          This is exactly what others see, with your privacy settings applied.
          <Link to={`/u/${user.username}`} className="row">View public profile <ExternalLink width={14} height={14} aria-hidden="true" /></Link>
        </p>
      </div>

      <SettingGroup title="Photo and banner">
        <SettingRow label="Profile picture" description="JPG, PNG, WebP or HEIC, up to 5 MB. You’ll crop it to a circle." stack>
          <div className="row wrap photo-control">
            <Avatar person={user} size={96} />
            <div className="row wrap">
              <button type="button" className="btn btn--secondary" onClick={() => fileInputs.avatar.current.click()}>
                <ImagePlus aria-hidden="true" /> {user.avatar.url ? 'Replace photo' : 'Upload photo'}
              </button>
              {user.avatar.url && (
                <button type="button" className="btn btn--ghost" onClick={() => removeImage('avatar')}>
                  <Trash2 aria-hidden="true" /> Remove
                </button>
              )}
              <input ref={fileInputs.avatar} type="file" accept={ACCEPT} hidden onChange={(e) => { pickFile('avatar', e.target.files[0]); e.target.value = ''; }} />
            </div>
          </div>
        </SettingRow>
        <SettingRow label="Initials color" description="Shown behind your initials when you don’t have a photo." labelId="lbl-avatar-color" stack>
          <ColorSwatches name="avatar-color" kind="av" labelledBy="lbl-avatar-color" value={user.avatar.color} colors={AVATAR_COLORS} onChange={(c) => saveProfile({ avatarColor: c }, 'Color saved').catch(() => {})} />
        </SettingRow>
        <SettingRow label="Banner" description="A color, or your own image cropped to fit (3:1)." labelId="lbl-banner" stack>
          <div className="stack-2">
            <ColorSwatches name="banner-color" kind="banner" labelledBy="lbl-banner" value={user.banner.color} colors={BANNER_COLORS} onChange={(c) => saveProfile({ bannerColor: c }, 'Banner color saved').catch(() => {})} />
            <div className="row wrap">
              <button type="button" className="btn btn--secondary btn--sm" onClick={() => fileInputs.banner.current.click()}>
                <ImagePlus aria-hidden="true" /> {user.banner.url ? 'Replace image' : 'Upload image'}
              </button>
              {user.banner.url && <button type="button" className="btn btn--ghost btn--sm" onClick={() => removeImage('banner')}><Trash2 aria-hidden="true" /> Remove image</button>}
              <input ref={fileInputs.banner} type="file" accept={ACCEPT} hidden onChange={(e) => { pickFile('banner', e.target.files[0]); e.target.value = ''; }} />
            </div>
          </div>
        </SettingRow>
      </SettingGroup>

      <SettingGroup title="About you">
        <form className="about-form" onSubmit={submitAbout} noValidate>
          <div className="field-row">
            <AboutField id="firstName" label="First name" value={about.firstName} onChange={set('firstName')} error={errors.firstName} autoComplete="given-name" maxLength={50} />
            <AboutField id="lastName" label="Last name" value={about.lastName} onChange={set('lastName')} error={errors.lastName} autoComplete="family-name" maxLength={50} />
          </div>
          <AboutField id="displayName" label="Display name" hint="Optional. Shown instead of your full name if you go by something else." value={about.displayName} onChange={set('displayName')} error={errors.displayName} maxLength={50} />
          <AboutField
            id="username" label="Username" value={about.username} onChange={set('username')} error={errors.username} autoCapitalize="none" spellCheck="false" maxLength={20}
            hint={nameStatus.message || '3–20 characters. If you change it, links to your old profile address stop working.'}
          />
          <AboutField id="pronouns" label="Pronouns" hint="Optional" value={about.pronouns} onChange={set('pronouns')} error={errors.pronouns} maxLength={30} placeholder="e.g. she/her" />
          <div className="field">
            <div className="field__label-row">
              <label className="field__label" htmlFor="about-bio">Bio</label>
              <span className={`label-12 ${about.bio.length > 160 ? 'field__hint--error' : 'secondary'}`} aria-live="polite">{about.bio.length}/160</span>
            </div>
            <textarea id="about-bio" className="textarea" rows={3} value={about.bio} onChange={set('bio')} maxLength={200} aria-invalid={errors.bio ? 'true' : undefined} placeholder="What you study, where you like to work" />
            {errors.bio && <p className="field__hint field__hint--error">{errors.bio}</p>}
          </div>
          <div className="field-row">
            <AboutField id="major" label="Major" list="majors-list" value={about.major} onChange={set('major')} error={errors.major} maxLength={80} />
            <AboutField id="secondMajor" label="Second major or minor" hint="Optional" list="majors-list" value={about.secondMajor} onChange={set('secondMajor')} error={errors.secondMajor} maxLength={80} />
            <datalist id="majors-list">{BERKELEY_MAJORS.map((m) => <option key={m} value={m} />)}</datalist>
          </div>
          <div className="field-row">
            <div className="field">
              <label className="field__label" htmlFor="about-gradYear">Class year</label>
              <select id="about-gradYear" className="select" value={about.gradYear} onChange={set('gradYear')}>
                <option value="">Prefer not to say</option>
                {[...new Set([...(user.gradYear && !years.includes(user.gradYear) ? [user.gradYear] : []), ...years])].map((y) => <option key={y} value={y}>Class of {y}</option>)}
              </select>
            </div>
            <div className="field">
              <label className="field__label" htmlFor="about-residence">Residence or neighborhood</label>
              <select id="about-residence" className="select" value={about.residence} onChange={set('residence')}>
                <option value="">Prefer not to say</option>
                {RESIDENCES.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
          </div>
          <div className="form-actions form-actions--end">
            {dirty && <button type="button" className="btn btn--ghost" onClick={() => { setAbout(saved); setErrors({}); }}>Discard changes</button>}
            <button type="submit" className="btn btn--primary" disabled={!dirty || saving} aria-busy={saving || undefined}>{saving ? 'Saving…' : 'Save'}</button>
          </div>
        </form>
      </SettingGroup>

      <SettingGroup title="Study style" description="Changes save as you go.">
        <SettingRow label="Favorite spot types" labelId="lbl-types" stack>
          <ChipSelect labelledBy="lbl-types" value={[...new Set(study.spotTypes.map(migrateCategory))]} options={CATEGORY_ORDER.filter((c) => c !== 'other').map((c) => ({ value: c, label: CATEGORY_LABELS[c] }))} onChange={(v) => saveStudy({ spotTypes: v })} />
        </SettingRow>
        <SettingRow label="What I look for" description="Silent and Talking allowed can’t both be on." labelId="lbl-look" stack>
          <ChipSelect labelledBy="lbl-look" value={migrateFeatures(study.lookFor)} options={FEATURES.map((f) => ({ value: f.key, label: f.label }))} onChange={(v) => saveStudy({ lookFor: pickFeatures(migrateFeatures(study.lookFor), v) })} />
        </SettingRow>
        <SettingRow label="Preferred study time" labelId="lbl-times" stack>
          <ChipSelect labelledBy="lbl-times" value={study.times} options={Object.entries(TIME_LABELS).map(([value, label]) => ({ value, label }))} onChange={(v) => saveStudy({ times: v })} />
        </SettingRow>
        <SettingRow label="I usually study" labelId="lbl-mode">
          <Segmented name="mode" labelledBy="lbl-mode" value={study.mode} options={[{ value: 'solo', label: 'Solo' }, { value: 'group', label: 'With a group' }, { value: 'both', label: 'Both' }]} onChange={(v) => saveStudy({ mode: v })} />
        </SettingRow>
        <SettingRow label="Noise level I like" labelId="lbl-noise">
          <Segmented name="noise" labelledBy="lbl-noise" value={study.noise} options={[{ value: 'silent', label: 'Silent' }, { value: 'low', label: 'Low chatter' }, { value: 'background', label: 'Background is fine' }]} onChange={(v) => saveStudy({ noise: v })} />
        </SettingRow>
        <SettingRow label="Favorite spot" description="Featured on your profile." htmlFor="fav-spot">
          <select id="fav-spot" className="select select--auto" value={study.favoriteSpot || ''} onChange={(e) => saveStudy({ favoriteSpot: e.target.value || null })}>
            <option value="">None</option>
            {[...spots].sort((a, b) => a.name.localeCompare(b.name)).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </SettingRow>
      </SettingGroup>

      <SettingGroup title="What shows on your profile" description="Your stats and lists. Choose what others can see in Privacy and Location.">
        {stats ? (
          <dl className="profile-stats profile-stats--wide">
            <div><dt>Spots posted</dt><dd className="number-32">{stats.spotsPosted}</dd></div>
            <div><dt>Reviews written</dt><dd className="number-32">{stats.reviewsWritten}</dd></div>
            <div><dt>Average rating given</dt><dd className="number-32">{stats.averageRatingGiven ?? '–'}</dd></div>
            <div><dt>Helpful votes received</dt><dd className="number-32">{stats.helpfulVotes}</dd></div>
          </dl>
        ) : (
          <p className="body-14 secondary">Loading your stats…</p>
        )}
        <ProfileTabs username={user.username} isSelf appearance={appearance} />
      </SettingGroup>

      {crop && <ImageCropper source={crop.source} shape={crop.kind === 'avatar' ? 'circle' : 'banner'} busy={uploading} onCancel={() => setCrop(null)} onDone={upload} />}
    </div>
  );
}

function AboutField({ id, label, hint, error, ...props }) {
  const hintId = `about-${id}-hint`;
  return (
    <div className="field">
      <label className="field__label" htmlFor={`about-${id}`}>{label}</label>
      <input id={`about-${id}`} className="input" aria-invalid={error ? 'true' : undefined} aria-describedby={error || hint ? hintId : undefined} {...props} />
      {(error || hint) && <p id={hintId} className={`field__hint ${error ? 'field__hint--error' : ''}`}>{error || hint}</p>}
    </div>
  );
}
