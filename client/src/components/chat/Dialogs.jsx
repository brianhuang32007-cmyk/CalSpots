import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import Modal from '../Modal.jsx';
import Avatar from '../Avatar.jsx';
import { api } from '../../lib/api.js';
import { forwardMessage, reportMessage, summaryOf } from '../../lib/chatStore.js';
import { useToast } from '../Toast.jsx';

/**
 * Forward a message to groups and friends (up to 5, the server's limit). Friends without a chat yet get one
 * (POST /api/dm) before forwarding.
 */
export function ForwardDialog({ groupId, message, onClose }) {
  const toast = useToast();
  const [data, setData] = useState({ status: 'loading', groups: [], friends: [], error: '' });
  const [picked, setPicked] = useState([]); // keys 'g:<id>' or 'f:<username>'
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => {
    setData((d) => ({ ...d, status: 'loading', error: '' }));
    Promise.all([api('/groups/mine'), api('/friends?sort=recent').catch(() => ({ friends: [] }))])
      .then(([g, f]) => setData({ status: 'ready', groups: g.groups || [], friends: f.friends || [], error: '' }))
      .catch((err) => setData({ status: 'error', groups: [], friends: [], error: err.message }));
  };
  useEffect(load, []);

  const rows = useMemo(() => {
    const dmWith = new Set(data.groups.filter((g) => g.isDirect && g.other).map((g) => g.other.username));
    const all = [
      ...data.groups.filter((g) => g.id !== groupId).map((g) => ({
        key: `g:${g.id}`, id: g.id, name: g.isDirect ? g.other?.name || 'Direct message' : g.name,
        sub: g.isDirect ? `@${g.other?.username || ''}` : `${g.memberCount} member${g.memberCount === 1 ? '' : 's'}`,
        person: g.isDirect ? g.other : { avatar: g.photo },
      })),
      ...data.friends.filter((f) => !dmWith.has(f.username)).map((f) => ({ key: `f:${f.username}`, username: f.username, name: f.name || f.username, sub: `@${f.username}`, person: f })),
    ];
    const needle = q.trim().toLowerCase();
    return needle ? all.filter((r) => `${r.name} ${r.sub}`.toLowerCase().includes(needle)) : all;
  }, [data, groupId, q]);

  const toggle = (key) => setPicked((p) => (p.includes(key) ? p.filter((k) => k !== key) : p.length >= 5 ? p : [...p, key]));

  const send = async () => {
    setBusy(true);
    try {
      const ids = [];
      for (const key of picked) {
        if (key.startsWith('g:')) ids.push(key.slice(2));
        else {
          const d = await api('/dm', { method: 'POST', body: { username: key.slice(2) } });
          ids.push(d.group.id);
        }
      }
      await forwardMessage(groupId, message.id, ids);
      toast(ids.length === 1 ? 'Forwarded' : `Forwarded to ${ids.length} chats`);
      onClose();
    } catch (err) {
      toast(err.message || 'That didn’t forward. Try again.');
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Forward message"
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn--secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn--primary" onClick={send} disabled={!picked.length || busy} aria-busy={busy || undefined}>
            {busy ? 'Forwarding…' : picked.length > 1 ? `Forward to ${picked.length}` : 'Forward'}
          </button>
        </>
      )}
    >
      <div className="stack-4">
        <p className="chat-fwd__preview clamp-2">{message.text || summaryOf(message)}</p>
        <label className="chat-search__box chat-fwd__search">
          <Search aria-hidden="true" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search groups and friends" aria-label="Search groups and friends" data-autofocus />
        </label>
        {data.status === 'loading' && <div className="stack-2" role="status" aria-label="Loading chats">{[60, 44, 52].map((w) => <span key={w} className="skeleton" style={{ width: `${w}%`, height: 16 }} />)}</div>}
        {data.status === 'error' && (
          <div className="state state--error" role="alert"><p className="state__title">Your chats didn’t load</p><p className="state__body">{data.error}</p><button type="button" className="btn btn--secondary" onClick={load}>Try again</button></div>
        )}
        {data.status === 'ready' && rows.length === 0 && (
          <div className="state"><p className="state__title">{q ? 'No matches' : 'Nowhere to forward yet'}</p><p className="state__body">{q ? 'Try another name.' : 'Join a group or add friends first.'}</p></div>
        )}
        {rows.length > 0 && (
          <ul className="chat-fwd__list">
            {rows.map((r) => (
              <li key={r.key}>
                <label className="chat-fwd__row">
                  <Avatar person={r.person} size={32} />
                  <span className="chat-fwd__text"><span className="medium truncate">{r.name}</span><span className="label-12 secondary truncate">{r.sub}</span></span>
                  <input type="checkbox" className="chat-fwd__check" checked={picked.includes(r.key)} onChange={() => toggle(r.key)} disabled={!picked.includes(r.key) && picked.length >= 5} />
                </label>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}

const REASONS = [
  { key: 'spam', label: 'Spam or scam' },
  { key: 'harassment', label: 'Harassment or bullying' },
  { key: 'hate', label: 'Hate or threats' },
  { key: 'inappropriate', label: 'Sexual or graphic content' },
  { key: 'privacy', label: 'Shares someone’s private info' },
  { key: 'other', label: 'Something else' },
];

export function ReportDialog({ groupId, message, onClose }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [detail, setDetail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      await reportMessage(groupId, message.id, reason === 'other' ? `other: ${detail.trim()}`.slice(0, 500) : reason);
      toast('Thanks. We’ll review this message.');
      onClose();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Report message"
      size="sm"
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn--secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn--danger" onClick={submit} disabled={!reason || (reason === 'other' && !detail.trim()) || busy} aria-busy={busy || undefined}>{busy ? 'Sending…' : 'Report'}</button>
        </>
      )}
    >
      <div className="stack-4">
        <p className="body-14 secondary">{message.sender?.name || 'This person'} won’t be told who reported it.</p>
        <fieldset className="chat-report">
          <legend className="visually-hidden">Reason</legend>
          {REASONS.map((r) => (
            <label key={r.key} className="chat-report__row">
              <input type="radio" name="report-reason" value={r.key} checked={reason === r.key} onChange={() => setReason(r.key)} />
              <span>{r.label}</span>
            </label>
          ))}
        </fieldset>
        {reason === 'other' && (
          <textarea className="textarea" rows={3} maxLength={480} value={detail} onChange={(e) => setDetail(e.target.value)} placeholder="What’s wrong with it?" aria-label="What’s wrong with it?" />
        )}
        {error && <p className="field__hint field__hint--error" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

/** Full-size photo viewer with previous/next. */
export function PhotoViewer({ photos, index, onClose }) {
  const [i, setI] = useState(index);
  const p = photos[i];
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'ArrowRight') setI((n) => Math.min(photos.length - 1, n + 1));
      if (e.key === 'ArrowLeft') setI((n) => Math.max(0, n - 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [photos.length]);
  return (
    <Modal title={photos.length > 1 ? `Photo ${i + 1} of ${photos.length}` : 'Photo'} onClose={onClose} size="lg">
      <div className="chat-viewer">
        <img src={p.url} alt="" width={p.width || undefined} height={p.height || undefined} />
        {photos.length > 1 && (
          <div className="chat-viewer__nav">
            <button type="button" className="icon-btn" onClick={() => setI((n) => n - 1)} disabled={i === 0} aria-label="Previous photo"><ChevronLeft aria-hidden="true" /></button>
            <button type="button" className="icon-btn" onClick={() => setI((n) => n + 1)} disabled={i === photos.length - 1} aria-label="Next photo"><ChevronRight aria-hidden="true" /></button>
          </div>
        )}
        {p.url && !p._local && <a className="link-button" href={p.url} target="_blank" rel="noopener noreferrer">Open original</a>}
      </div>
    </Modal>
  );
}
