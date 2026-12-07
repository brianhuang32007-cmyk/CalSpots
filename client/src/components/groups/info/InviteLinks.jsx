import { useEffect, useId, useState } from 'react';
import QRCode from 'qrcode';
import Modal, { ConfirmDialog } from '../../Modal.jsx';
import { ErrorState } from '../../States.jsx';
import { useToast } from '../../Toast.jsx';
import { Segmented } from '../../settings/ui.jsx';
import { useAuth } from '../../../auth/AuthContext.jsx';
import { formatDate } from '../../../lib/format.js';
import { cached } from '../../../lib/api.js';
import { groupsApi } from '../groupsApi.js';

const EXPIRY = [
  { value: '1d', label: '1 day' },
  { value: '7d', label: '7 days' },
  { value: 'never', label: 'Never' },
];
const MAX_USES = ['', '1', '5', '10', '25', '50', '100'];

const linkUrl = (l) => l.url || `${window.location.origin}/groups/join/${l.code}`;

/** Invite links: make one (expiry, max uses), copy it, show a QR code, revoke it. */
export default function InviteLinks({ group: g }) {
  const toast = useToast();
  const { user } = useAuth();
  const ap = user?.settings?.appearance;
  const path = `/groups/${g.id}/links`;
  const [state, setState] = useState(() => (cached(path) ? { status: 'ready', links: cached(path).links || [] } : { status: 'loading', links: [] }));
  const [attempt, setAttempt] = useState(0);
  const [expiresIn, setExpiresIn] = useState('7d');
  const [maxUses, setMaxUses] = useState('');
  const [creating, setCreating] = useState(false);
  const [qr, setQr] = useState(null);
  const [revoke, setRevoke] = useState(null);
  const expiryId = useId();
  const usesId = useId();

  useEffect(() => {
    const ctrl = new AbortController();
    groupsApi.links(g.id, { signal: ctrl.signal })
      .then((d) => setState({ status: 'ready', links: d.links || [] }))
      .catch((err) => { if (err.name !== 'AbortError') setState((s) => (s.status === 'ready' ? s : { status: 'error', links: [], error: err.message })); });
    return () => ctrl.abort();
  }, [g.id, attempt]);

  const create = async () => {
    setCreating(true);
    try {
      const d = await groupsApi.createLink(g.id, { expiresIn, maxUses: maxUses ? Number(maxUses) : null });
      setState((s) => ({ status: 'ready', links: [d.link, ...s.links.filter((l) => l.code !== d.link.code)] }));
      await copy(d.link, 'Link created and copied');
    } catch (err) {
      toast(err.message);
    } finally {
      setCreating(false);
    }
  };

  const copy = async (l, message = 'Link copied') => {
    try {
      await navigator.clipboard.writeText(linkUrl(l));
      toast(message);
    } catch {
      toast('Couldn’t copy. Select the link and copy it yourself.');
    }
  };

  const doRevoke = async () => {
    const l = revoke;
    setRevoke(null);
    const before = state.links;
    setState((s) => ({ ...s, links: s.links.filter((x) => x.code !== l.code) }));
    try {
      await groupsApi.revokeLink(g.id, l.code);
      toast('Link revoked. It no longer works.');
    } catch (err) {
      setState((s) => ({ ...s, links: before }));
      toast(`Couldn’t revoke the link. ${err.message}`);
    }
  };

  const detail = (l) => [
    l.expiresAt ? `Expires ${formatDate(l.expiresAt, ap)}` : 'Doesn’t expire',
    l.maxUses ? `${l.uses || 0} of ${l.maxUses} uses` : `${l.uses || 0} ${l.uses === 1 ? 'use' : 'uses'}`,
  ].join(' · ');

  return (
    <section className="gr-info__section" aria-labelledby="gr-links">
      <h3 className="gr-info__title" id="gr-links">Invite link</h3>
      <p className="gr-info__desc">Anyone with the link can {g.privacy === 'public' ? 'join' : 'join without asking'}. Banned people can’t use it.</p>

      {state.status === 'error' && <ErrorState title="Links didn’t load" onRetry={() => { setState({ status: 'loading', links: [] }); setAttempt((n) => n + 1); }}>{state.error}</ErrorState>}
      {state.status === 'ready' && state.links.length > 0 && (
        <ul className="gr-links">
          {state.links.map((l) => (
            <li key={l.code} className="gr-link">
              <span className="gr-link__url" title={linkUrl(l)}>{linkUrl(l).replace(/^https?:\/\//, '')}</span>
              <span className="gr-link__meta">{detail(l)}</span>
              <span className="gr-link__actions">
                <button type="button" className="btn btn--secondary btn--sm" onClick={() => copy(l)}>Copy</button>
                <button type="button" className="btn btn--secondary btn--sm" onClick={() => setQr(l)}>QR code</button>
                <button type="button" className="btn btn--ghost btn--sm gr-link__revoke" onClick={() => setRevoke(l)}>Revoke</button>
              </span>
            </li>
          ))}
        </ul>
      )}

      <div className="gr-link-new">
        <div className="gr-link-new__row">
          <span className="label-13" id={expiryId}>Expires after</span>
          <Segmented name={`${expiryId}-exp`} value={expiresIn} options={EXPIRY} onChange={setExpiresIn} labelledBy={expiryId} />
        </div>
        <div className="gr-link-new__row">
          <label className="label-13" htmlFor={usesId}>Max uses</label>
          <select id={usesId} className="select select--auto gr-link-new__uses" value={maxUses} onChange={(e) => setMaxUses(e.target.value)}>
            {MAX_USES.map((n) => <option key={n} value={n}>{n ? `${n} ${n === '1' ? 'person' : 'people'}` : 'No limit'}</option>)}
          </select>
        </div>
        <button type="button" className="btn btn--secondary" onClick={create} disabled={creating} aria-busy={creating || undefined}>
          {creating ? 'Creating…' : state.links.length ? 'Create another link' : 'Create link'}
        </button>
      </div>

      {qr && <QrModal link={qr} groupName={g.name} onClose={() => setQr(null)} onCopy={() => copy(qr)} />}
      {revoke && (
        <ConfirmDialog title="Revoke this link?" confirmLabel="Revoke" danger onConfirm={doRevoke} onCancel={() => setRevoke(null)}>
          <p>People who already joined stay in the group. Anyone who opens the link after this sees that it no longer works.</p>
        </ConfirmDialog>
      )}
    </section>
  );
}

function QrModal({ link, groupName, onClose, onCopy }) {
  const [src, setSrc] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    // Black on white whatever the theme: phone cameras read that most reliably.
    QRCode.toDataURL(linkUrl(link), { width: 480, margin: 2, errorCorrectionLevel: 'M', color: { dark: '#111111', light: '#ffffff' } })
      .then(setSrc)
      .catch(() => setFailed(true));
  }, [link]);
  return (
    <Modal
      title="Scan to join"
      size="sm"
      onClose={onClose}
      footer={(
        <>
          {src && <a className="btn btn--secondary" href={src} download={`${groupName.replace(/[^\w-]+/g, '-').slice(0, 40) || 'group'}-invite.png`}>Download</a>}
          <button type="button" className="btn btn--primary" onClick={onCopy}>Copy link</button>
        </>
      )}
    >
      <div className="gr-qr">
        {src && <img src={src} alt={`QR code for the invite link to ${groupName}`} width={240} height={240} />}
        {!src && !failed && <span className="skeleton gr-qr__skel" aria-label="Making the QR code" role="status" />}
        {failed && <p className="body-14 secondary">The QR code couldn’t be made. Copy the link instead.</p>}
        <p className="label-12 secondary gr-qr__url">{linkUrl(link).replace(/^https?:\/\//, '')}</p>
      </div>
    </Modal>
  );
}
