import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { File as FileIcon, Image as ImageIcon, Paperclip, Pencil, Reply, SendHorizontal, X } from 'lucide-react';
import Avatar from '../Avatar.jsx';
import Popover from './Popover.jsx';
import { LinkCard, ReplyQuote } from './MessageBubble.jsx';
import { getAttachments, useRegistry } from './registry.js';
import { firstUrl } from './text.jsx';
import { FILE_ACCEPT, MAX_PHOTOS, checkFile, compressPhoto, fileContentType, formatBytes, isImageFile } from './media.js';
import { SlowModeError, clearUnreadMarker, editMessage, emitTyping, emitTypingStopped, linkPreview, sendAttachments, sendMessage, summaryOf, useChat } from '../../lib/chatStore.js';
import { useToast } from '../Toast.jsx';

const draftKey = (gid) => `cs-chat-draft:${gid}`;
const readDraft = (gid) => { try { return localStorage.getItem(draftKey(gid)) || ''; } catch { return ''; } };
const writeDraft = (gid, text) => {
  try {
    if (text.trim()) localStorage.setItem(draftKey(gid), text);
    else localStorage.removeItem(draftKey(gid));
  } catch { /* storage blocked */ }
};

const MENTION_RE = /(^|\s)@([a-z0-9_.]*)$/i;
const MAX_LEN = 4000;

/** Usernames mentioned in the text that belong to members → their ids. */
function mentionsIn(text, members) {
  const ids = new Set();
  const byName = new Map(members.map((m) => [m.username?.toLowerCase(), m.id]));
  for (const m of text.matchAll(/(^|[^\w@])@([a-z0-9_.]{2,30})/gi)) {
    const id = byName.get(m[2].replace(/\.+$/, '').toLowerCase());
    if (id) ids.add(id);
  }
  return [...ids];
}

/**
 * The message box. Enter sends, Shift+Enter adds a line. Handles @mentions, the reply/edit chip,
 * photo and file attachments (+ registered attach items), link previews, drafts and slow mode.
 */
const Composer = forwardRef(function Composer({ groupId, group, members, me, isAdmin, canSend, cantSendReason, replyTo, onCancelReply, editing, onCancelEdit, onEditLast, onJump, onAttachItem }, ref) {
  useRegistry();
  const toast = useToast();
  const chat = useChat(groupId);
  const [text, setText] = useState(() => readDraft(groupId));
  const [files, setFiles] = useState([]); // prepared: { blob, name, kind, width, height, previewUrl }
  const [preparing, setPreparing] = useState(false);
  const [attachOpen, setAttachOpen] = useState(false);
  const [mention, setMention] = useState(null); // { query, start, index }
  const [preview, setPreview] = useState(null); // { url, data|null, status }
  const [dismissedUrl, setDismissedUrl] = useState(null);
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState('');
  const box = useRef(null);
  const attachBtn = useRef(null);
  const photoInput = useRef(null);
  const fileInput = useRef(null);

  // Put the caret after an inserted @mention in the same commit as the new text, so typing continues there.
  const pendingCaret = useRef(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (el && pendingCaret.current !== null) {
      el.setSelectionRange(pendingCaret.current, pendingCaret.current);
      pendingCaret.current = null;
    }
  }, [text]);

  useImperativeHandle(ref, () => ({ focus: () => box.current?.focus() }), []);

  // Switching groups loads that group's draft.
  const loadedFor = useRef(groupId);
  useEffect(() => {
    if (loadedFor.current === groupId) return;
    loadedFor.current = groupId;
    setText(readDraft(groupId));
    setFiles([]);
    setPreview(null);
    setError('');
  }, [groupId]);

  // Save the draft (not while editing an old message).
  useEffect(() => {
    if (editing) return undefined;
    const t = setTimeout(() => writeDraft(groupId, text), 300);
    return () => clearTimeout(t);
  }, [groupId, text, editing]);

  // Editing puts the old text in the box; leaving edit mode brings the draft back.
  const beforeEdit = useRef(null);
  useEffect(() => {
    if (editing) {
      beforeEdit.current = text;
      setText(editing.text || '');
      requestAnimationFrame(() => { const el = box.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } });
    } else if (beforeEdit.current !== null) {
      setText(beforeEdit.current);
      beforeEdit.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing?.id]);

  useEffect(() => { if (replyTo) box.current?.focus(); }, [replyTo]);

  // Grow with the text up to about six lines.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 168)}px`;
  }, [text]);

  // Errors fade out on their own after a while.
  useEffect(() => {
    if (!error) return undefined;
    const t = setTimeout(() => setError(''), 8000);
    return () => clearTimeout(t);
  }, [error]);

  // Slow mode countdown.
  const slowLeft = Math.max(0, Math.ceil((chat.slowUntil - now) / 1000));
  useEffect(() => {
    setNow(Date.now());
    if (chat.slowUntil <= Date.now()) return undefined;
    const t = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= chat.slowUntil) clearInterval(t);
    }, 500);
    return () => clearInterval(t);
  }, [chat.slowUntil]);

  // Link preview for the first URL being typed.
  const url = editing ? null : firstUrl(text);
  useEffect(() => {
    if (!url || url === dismissedUrl) { setPreview(null); return undefined; }
    if (preview?.url === url) return undefined;
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      setPreview({ url, data: null, status: 'loading' });
      linkPreview(url, { signal: ctrl.signal })
        .then((d) => setPreview({ url, data: d?.title || d?.description ? { ...d, url: d.url || url } : null, status: 'ready' }))
        .catch((err) => { if (err.name !== 'AbortError') setPreview({ url, data: null, status: 'error' }); });
    }, 600);
    return () => { clearTimeout(t); ctrl.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, dismissedUrl]);

  // @mention suggestions.
  const suggestions = useMemo(() => {
    if (!mention) return [];
    const q = mention.query.toLowerCase();
    const list = members
      .filter((m) => m.id !== me?.id)
      .filter((m) => !q || m.username?.toLowerCase().startsWith(q) || (m.name || '').toLowerCase().split(/\s+/).some((w) => w.startsWith(q)) || (m.name || '').toLowerCase().startsWith(q))
      .slice(0, 6)
      .map((m) => ({ key: m.id, username: m.username, label: m.name || m.username, person: m }));
    if (isAdmin && 'everyone'.startsWith(q)) list.push({ key: 'everyone', username: 'everyone', label: 'Everyone', hint: 'Notify the whole group' });
    return list;
  }, [mention, members, me?.id, isAdmin]);

  const updateMention = (value, caret) => {
    const m = value.slice(0, caret).match(MENTION_RE);
    if (m) setMention((prev) => ({ query: m[2], start: caret - m[2].length - 1, index: prev && prev.query === m[2] ? prev.index : 0 }));
    else setMention(null);
  };

  const pickMention = (s) => {
    const el = box.current;
    const caret = el.selectionStart;
    const before = text.slice(0, mention.start);
    const after = text.slice(caret);
    const insert = `@${s.username} `;
    const next = before + insert + after;
    pendingCaret.current = before.length + insert.length;
    setText(next);
    setMention(null);
    el.focus();
  };

  const onChange = (e) => {
    const v = e.target.value.slice(0, MAX_LEN);
    setText(v);
    setError('');
    updateMention(v, e.target.selectionStart);
    if (v.trim()) emitTyping(groupId);
    else if (text.trim()) emitTypingStopped(groupId);
  };

  const onKeyDown = (e) => {
    if (mention && suggestions.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setMention((m) => ({ ...m, index: (m.index + 1) % suggestions.length })); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setMention((m) => ({ ...m, index: (m.index - 1 + suggestions.length) % suggestions.length })); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pickMention(suggestions[mention.index] || suggestions[0]); return; }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setMention(null); return; }
    }
    if (e.key === 'Escape') {
      if (editing) { e.preventDefault(); onCancelEdit(); return; }
      if (replyTo) { e.preventDefault(); onCancelReply(); return; }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      submit();
    }
    if (e.key === 'ArrowUp' && !text && !editing && !files.length) {
      // Up in an empty box edits your last message, like most chat apps.
      const last = [...chat.messages].reverse().find((m) => m.id && m.sender?.id === me?.id && (m.type === 'text' || m.type === 'link') && !m.deleted);
      if (last) { e.preventDefault(); onEditLast(last); }
    }
  };

  // ---- attachments ----
  const addPhotos = async (list) => {
    const picked = [...list].filter(isImageFile);
    const room = MAX_PHOTOS - files.filter((f) => f.kind === 'photo').length;
    if (files.some((f) => f.kind === 'file')) { setError('Send the file first, then add photos.'); return; }
    if (picked.length > room) toast(`Up to ${MAX_PHOTOS} photos per message. Added the first ${room}.`);
    setPreparing(true);
    setError('');
    try {
      const ready = [];
      for (const f of picked.slice(0, Math.max(0, room))) {
        try { ready.push(await compressPhoto(f)); } catch (err) { setError(err.message); }
      }
      setFiles((cur) => [...cur, ...ready]);
    } finally {
      setPreparing(false);
      box.current?.focus();
    }
  };

  const addFile = (file) => {
    if (!file) return;
    const problem = checkFile(file);
    if (problem) { setError(problem); return; }
    files.forEach((f) => f.previewUrl && URL.revokeObjectURL(f.previewUrl));
    const blob = file.type === fileContentType(file) ? file : new Blob([file], { type: fileContentType(file) });
    setFiles([{ blob, name: file.name, kind: 'file' }]);
    setError('');
    box.current?.focus();
  };

  const removeFile = (i) => {
    setFiles((cur) => {
      const f = cur[i];
      if (f?.previewUrl) URL.revokeObjectURL(f.previewUrl);
      return cur.filter((_, j) => j !== i);
    });
  };

  const onPaste = (e) => {
    const imgs = [...(e.clipboardData?.files || [])].filter(isImageFile);
    if (imgs.length) { e.preventDefault(); addPhotos(imgs); }
  };

  // ---- send ----
  const trimmed = text.trim();
  const canSubmit = canSend && !preparing && slowLeft === 0 && (editing ? trimmed && trimmed !== editing.text : trimmed || files.length);

  const submit = useCallback(async () => {
    if (!canSubmit) {
      if (slowLeft > 0) setError(`Slow mode is on. You can send again in ${slowLeft}s.`);
      return;
    }
    const body = text.trim();
    if (editing) {
      const target = editing;
      onCancelEdit(); // brings the draft back
      try { await editMessage(groupId, target.id, body); } catch (err) { toast(err.message || 'That edit didn’t save.'); }
      return;
    }
    const mentions = mentionsIn(body, members);
    const mentionsEveryone = isAdmin && /(^|[^\w@])@everyone\b/i.test(body);
    const reply = replyTo;
    const sending = files;
    const link = !sending.length && preview?.data && preview.url !== dismissedUrl ? preview.data : null;
    setText('');
    writeDraft(groupId, '');
    emitTypingStopped(groupId);
    setFiles([]);
    setPreview(null);
    setMention(null);
    setDismissedUrl(null);
    onCancelReply();
    clearUnreadMarker(groupId);
    try {
      if (sending.length) {
        await sendAttachments(groupId, sending, { text: body, reply, mentions, mentionsEveryone });
      } else {
        await sendMessage(groupId, { type: link ? 'link' : 'text', text: body, replyTo: reply?.id || null, mentions, mentionsEveryone, link }, { reply });
      }
    } catch (err) {
      if (err instanceof SlowModeError) setError(`${err.message} It will send automatically.`);
      // Other failures show on the message itself with Retry.
    }
  }, [canSubmit, slowLeft, text, editing, groupId, members, isAdmin, replyTo, files, preview, dismissedUrl, onCancelReply, onCancelEdit, toast]);

  if (!canSend) {
    return <div className="chat-composer chat-composer--locked"><p className="body-14 secondary">{cantSendReason || 'You can’t send messages here.'}</p></div>;
  }

  const items = getAttachments({ group, me });
  const placeholder = editing ? 'Edit message' : replyTo ? `Reply to ${replyTo.sender?.name || 'message'}` : 'Message';

  return (
    <div className="chat-composer">
      {(replyTo || editing) && (
        <div className="chat-composer__chip">
          {editing ? <Pencil aria-hidden="true" /> : <Reply aria-hidden="true" />}
          <div className="chat-composer__chip-text">
            {editing ? (
              <><span className="chat-quote__name">Editing message</span><span className="chat-quote__text truncate">{editing.text}</span></>
            ) : (
              <ReplyQuote compact reply={{ id: replyTo.id, senderName: replyTo.sender?.name || replyTo.sender?.username, preview: replyTo.text || summaryOf(replyTo) }} onJump={onJump} />
            )}
          </div>
          <button type="button" className="chat-x" onClick={() => (editing ? onCancelEdit() : onCancelReply())} aria-label={editing ? 'Cancel editing' : 'Cancel reply'}>
            <X aria-hidden="true" />
          </button>
        </div>
      )}

      {(files.length > 0 || preparing) && (
        <div className="chat-tray" aria-label="Attachments">
          {files.map((f, i) => (f.kind === 'photo' ? (
            <div className="chat-tray__photo" key={f.previewUrl}>
              <img src={f.previewUrl} alt="" />
              <button type="button" className="chat-tray__remove" onClick={() => removeFile(i)} aria-label={`Remove photo ${i + 1}`}><X aria-hidden="true" /></button>
            </div>
          ) : (
            <div className="chat-tray__file" key={f.name}>
              <FileIcon aria-hidden="true" />
              <span className="chat-tray__file-text"><span className="truncate">{f.name}</span><span className="label-12 secondary">{formatBytes(f.blob.size)}</span></span>
              <button type="button" className="chat-x" onClick={() => removeFile(i)} aria-label={`Remove ${f.name}`}><X aria-hidden="true" /></button>
            </div>
          )))}
          {preparing && <div className="chat-tray__photo chat-tray__photo--busy" role="status" aria-label="Preparing photos"><span className="chat-spinner" /></div>}
        </div>
      )}

      {preview?.data && !files.length && (
        <div className="chat-composer__preview">
          <LinkCard
            link={preview.data}
            onDismiss={<button type="button" className="chat-x" onClick={() => setDismissedUrl(preview.url)} aria-label="Remove link preview"><X aria-hidden="true" /></button>}
          />
        </div>
      )}

      {error && <p className="chat-composer__error" role="alert">{error}</p>}

      <div className="chat-composer__bar">
        <button
          type="button"
          ref={attachBtn}
          className="chat-icon-btn"
          aria-label="Attach"
          aria-haspopup="menu"
          aria-expanded={attachOpen}
          onClick={() => setAttachOpen((o) => !o)}
          disabled={!!editing}
        >
          <Paperclip aria-hidden="true" />
        </button>
        <div className="chat-composer__field">
          <textarea
            ref={box}
            className="chat-composer__input"
            rows={1}
            value={text}
            placeholder={placeholder}
            aria-label={placeholder}
            onChange={onChange}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            onClick={(e) => updateMention(e.target.value, e.target.selectionStart)}
            onBlur={() => setTimeout(() => setMention(null), 150)}
            enterKeyHint="send"
            maxLength={MAX_LEN}
            aria-autocomplete="list"
            aria-controls={mention && suggestions.length ? `mentions-${groupId}` : undefined}
            aria-activedescendant={mention && suggestions.length ? `mention-${groupId}-${mention.index}` : undefined}
          />
          {text.length > MAX_LEN - 200 && <span className="chat-composer__count tabular" aria-live="polite">{MAX_LEN - text.length}</span>}
        </div>
        {slowLeft > 0 ? (
          <span className="chat-composer__slow tabular" role="status" aria-label={`Slow mode: ${slowLeft} seconds`}>{slowLeft}s</span>
        ) : (
          <button type="button" className="chat-send" onClick={submit} disabled={!canSubmit} aria-label={editing ? 'Save edit' : 'Send'}>
            <SendHorizontal aria-hidden="true" />
          </button>
        )}
      </div>

      {mention && suggestions.length > 0 && (
        <ul className="chat-mentions" id={`mentions-${groupId}`} role="listbox" aria-label="Mention someone">
          {suggestions.map((s, i) => (
            <li
              key={s.key}
              id={`mention-${groupId}-${i}`}
              role="option"
              aria-selected={i === mention.index}
              className={`chat-mentions__item ${i === mention.index ? 'is-active' : ''}`}
              onMouseDown={(e) => { e.preventDefault(); pickMention(s); }}
            >
              {s.person ? <Avatar person={s.person} size={24} /> : <span className="chat-mentions__all" aria-hidden="true">@</span>}
              <span className="chat-mentions__name truncate">{s.label}</span>
              <span className="chat-mentions__user truncate">{s.hint || `@${s.username}`}</span>
            </li>
          ))}
        </ul>
      )}

      {attachOpen && attachBtn.current && (
        <Popover anchor={attachBtn.current} onClose={(refocus) => { setAttachOpen(false); if (refocus) attachBtn.current?.focus(); }} role="menu" label="Attach" prefer="above" className="chat-menu">
          <button type="button" role="menuitem" className="chat-menu__item" onClick={() => { setAttachOpen(false); photoInput.current?.click(); }}>
            <ImageIcon aria-hidden="true" />Photo
          </button>
          <button type="button" role="menuitem" className="chat-menu__item" onClick={() => { setAttachOpen(false); fileInput.current?.click(); }}>
            <FileIcon aria-hidden="true" />File
          </button>
          {items.map((it) => {
            const Icon = it.icon;
            return (
              <button key={it.id} type="button" role="menuitem" className="chat-menu__item" onClick={() => { setAttachOpen(false); onAttachItem(it); }}>
                {Icon ? <Icon aria-hidden="true" /> : <span className="chat-menu__noicon" />}{it.label}
              </button>
            );
          })}
        </Popover>
      )}

      <input ref={photoInput} type="file" accept="image/*" multiple hidden onChange={(e) => { addPhotos(e.target.files); e.target.value = ''; }} />
      <input ref={fileInput} type="file" accept={FILE_ACCEPT} hidden onChange={(e) => { addFile(e.target.files?.[0]); e.target.value = ''; }} />
    </div>
  );
});

export default Composer;
