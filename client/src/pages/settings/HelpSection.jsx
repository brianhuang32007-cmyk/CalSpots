import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bug, ExternalLink, Flag, Mail, MessageSquareText } from 'lucide-react';
import { useToast } from '../../components/Toast.jsx';
import { api, apiUpload } from '../../lib/api.js';
import { loadImageFile } from '../../components/ImageCropper.jsx';
import Modal from '../../components/Modal.jsx';
import { SectionHeader, SettingGroup, SettingRow, useUnsavedChanges } from '../../components/settings/ui.jsx';

export const APP_VERSION = '0.4.0';

const FORMS = {
  feedback: { title: 'Send feedback', label: 'What should we know?', placeholder: 'Something you like, something that’s confusing, a spot type we’re missing…', success: 'Thanks, your feedback was sent' },
  problem: { title: 'Report a problem', label: 'What went wrong?', placeholder: 'What you did, what you expected, and what happened instead', success: 'Thanks, we got your report', screenshot: true },
  contact: { title: 'Contact the team', label: 'Your message', placeholder: 'Questions, partnerships, press…', success: 'Message sent. We reply by email.', replyTo: true },
  report: { title: 'Report', label: 'What’s wrong?', placeholder: 'Tell us which guideline this breaks and anything we should look at', success: 'Thanks, we’ll review it' },
};

/** Downscales a screenshot in the browser so it uploads quickly. */
async function shrink(file) {
  const { img, url } = await loadImageFile(file);
  const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * scale);
  c.height = Math.round(img.naturalHeight * scale);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  URL.revokeObjectURL(url);
  return new Promise((res) => c.toBlob((b) => res(b), 'image/jpeg', 0.85));
}

export function MessageForm({ kind, subject = '', onClose }) {
  const f = FORMS[kind];
  const toast = useToast();
  const [message, setMessage] = useState('');
  const [replyTo, setReplyTo] = useState('');
  const [shot, setShot] = useState(null);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);
  useUnsavedChanges(!!message.trim());

  const submit = async (e) => {
    e.preventDefault();
    if (message.trim().length < 5) return setErrors({ message: 'Write at least a few words' });
    setBusy(true);
    try {
      let screenshotId = null;
      if (shot) screenshotId = (await apiUpload('/me/images/screenshot', await shrink(shot))).id;
      await api('/feedback', { method: 'POST', body: { kind, subject, message: message.trim(), replyTo: replyTo.trim(), page: window.location.pathname, screenshotId } });
      toast(f.success);
      setMessage('');
      onClose();
    } catch (err) {
      setErrors(err.fields || { form: err.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={subject ? `${f.title} ${subject}` : f.title} onClose={onClose}>
      <form className="stack-4" onSubmit={submit} noValidate>
        {errors.form && <p className="form-alert" role="alert">{errors.form}</p>}
        <div className="field">
          <div className="field__label-row">
            <label className="field__label" htmlFor="msg">{f.label}</label>
            <span className="label-12 secondary">{message.length}/2000</span>
          </div>
          <textarea id="msg" className="textarea" rows={5} maxLength={2000} value={message} onChange={(e) => { setMessage(e.target.value); setErrors({}); }} placeholder={f.placeholder} aria-invalid={errors.message ? 'true' : undefined} data-autofocus />
          {errors.message && <p className="field__hint field__hint--error">{errors.message}</p>}
        </div>
        {f.replyTo && (
          <div className="field">
            <label className="field__label" htmlFor="reply">Reply to</label>
            <input id="reply" type="email" className="input" value={replyTo} onChange={(e) => setReplyTo(e.target.value)} placeholder="Leave blank to use your Berkeley email" aria-invalid={errors.replyTo ? 'true' : undefined} />
            {errors.replyTo && <p className="field__hint field__hint--error">{errors.replyTo}</p>}
          </div>
        )}
        {f.screenshot && (
          <div className="field">
            <span className="field__label">Screenshot <span className="secondary">(optional)</span></span>
            <div className="row wrap">
              <button type="button" className="btn btn--secondary btn--sm" onClick={() => fileRef.current.click()}>{shot ? 'Choose a different image' : 'Attach a screenshot'}</button>
              {shot && <span className="label-12 secondary truncate">{shot.name}</span>}
              {shot && <button type="button" className="btn btn--ghost btn--sm" onClick={() => setShot(null)}>Remove</button>}
            </div>
            <input ref={fileRef} type="file" hidden accept="image/jpeg,image/png,image/webp" onChange={(e) => { const file = e.target.files[0]; if (file && file.size > 5 * 1024 * 1024) toast('That image is over 5 MB'); else setShot(file || null); e.target.value = ''; }} />
            <p className="field__hint">Only you and the CalSpots team can see it.</p>
          </div>
        )}
        <div className="form-actions form-actions--end">
          <button type="button" className="btn btn--secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn--primary" disabled={busy} aria-busy={busy || undefined}>{busy ? 'Sending…' : 'Send'}</button>
        </div>
      </form>
    </Modal>
  );
}

export default function HelpSection() {
  const [open, setOpen] = useState(null);
  useEffect(() => { document.title = 'Help and About · Settings · CalSpots'; }, []);

  return (
    <div className="settings-section">
      <SectionHeader title="Help and About">Get help, tell us what’s wrong, and read the fine print.</SectionHeader>

      <SettingGroup title="Get help">
        <SettingRow label="Help center and FAQ" description="Answers to common questions about spots, accounts and privacy.">
          <Link to="/help" className="btn btn--secondary">Open</Link>
        </SettingRow>
        <SettingRow label="Send feedback" description="Ideas, missing spots, things that confuse you.">
          <button type="button" className="btn btn--secondary" onClick={() => setOpen('feedback')}><MessageSquareText aria-hidden="true" /> Send feedback</button>
        </SettingRow>
        <SettingRow label="Report a problem" description="Something broken? A screenshot helps.">
          <button type="button" className="btn btn--secondary" onClick={() => setOpen('problem')}><Bug aria-hidden="true" /> Report</button>
        </SettingRow>
        <SettingRow label="Report a spot or a user" description="Use Report on the spot or profile. Read what’s not allowed first.">
          <Link to="/guidelines#reporting" className="btn btn--secondary"><Flag aria-hidden="true" /> How to report</Link>
        </SettingRow>
        <SettingRow label="Contact the team" description="We reply by email.">
          <button type="button" className="btn btn--secondary" onClick={() => setOpen('contact')}><Mail aria-hidden="true" /> Contact</button>
        </SettingRow>
      </SettingGroup>

      <SettingGroup title="Policies">
        <SettingRow label="Community guidelines"><Link to="/guidelines" className="row">Read <ExternalLink width={14} height={14} aria-hidden="true" /></Link></SettingRow>
        <SettingRow label="Terms of service"><Link to="/terms" className="row">Read <ExternalLink width={14} height={14} aria-hidden="true" /></Link></SettingRow>
        <SettingRow label="Privacy policy"><Link to="/privacy" className="row">Read <ExternalLink width={14} height={14} aria-hidden="true" /></Link></SettingRow>
      </SettingGroup>

      <SettingGroup title="About">
        <SettingRow label="App version" description="CalSpots is made by Berkeley students. Not affiliated with UC Berkeley.">
          <span className="row wrap"><span className="body-14 tabular">{APP_VERSION}</span><Link to="/whats-new">What’s new</Link></span>
        </SettingRow>
      </SettingGroup>

      {open && <MessageForm kind={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
