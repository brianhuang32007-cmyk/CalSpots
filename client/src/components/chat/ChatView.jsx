import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, CalendarClock, Copy, Flag, Forward, Info, Pencil, Pin, PinOff, Reply, Search, Trash2 } from 'lucide-react';
import Avatar from '../Avatar.jsx';
import { GroupAvatar } from '../groups/ui.jsx';
import { ConfirmDialog } from '../Modal.jsx';
import { useToast } from '../Toast.jsx';
import { useAuth } from '../../auth/AuthContext.jsx';
import Popover from './Popover.jsx';
import MessageList from './MessageList.jsx';
import Composer from './Composer.jsx';
import PinnedBar from './PinnedBar.jsx';
import ChatSearch from './ChatSearch.jsx';
import { ForwardDialog, PhotoViewer, ReportDialog } from './Dialogs.jsx';
import { getAttachment, useRegistry } from './registry.js';
import { REACTIONS, reactionMeta, whenLabel } from './text.jsx';
import {
  deleteMessage, discardMessage, jumpTo, openGroup, reactionsOf, retryMessage, searchMessages, seenBy, sendMessage,
  setChatUser, setPinned, toggleReaction, updateMessage, useChat, useRealtime, idGte,
} from '../../lib/chatStore.js';
import '../../styles/chat.css';

// Study features (spot, location, session, poll) register themselves from chat/study/ when that folder exists.
const study = Object.values(import.meta.glob('./study/index.js', { eager: true }))[0] || {};
const LiveShareBanner = study.LiveShareBanner || null;

/** Keeps the chat inside the visible area when the on-screen keyboard opens (phones). */
function useVisualViewport(ref) {
  useEffect(() => {
    const vv = window.visualViewport;
    const el = ref.current;
    if (!vv || !el) return undefined;
    const update = () => {
      el.style.setProperty('--chat-vv-h', `${Math.round(vv.height)}px`);
      el.style.setProperty('--chat-vv-top', `${Math.round(vv.offsetTop)}px`);
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, [ref]);
}

function ChatSkeleton() {
  return (
    <div className="chat-skeleton" role="status" aria-busy="true" aria-label="Loading messages">
      {[{ w: 46 }, { w: 64 }, { w: 38, mine: true }, { w: 58 }, { w: 30, mine: true }].map((r, i) => (
        <div key={i} className={`chat-skeleton__row ${r.mine ? 'is-mine' : ''}`}>
          {!r.mine && <span className="skeleton chat-skeleton__av" />}
          <span className="skeleton chat-skeleton__bubble" style={{ width: `${r.w}%` }} />
        </div>
      ))}
    </div>
  );
}

/**
 * One group's (or DM's) chat: header, pinned bar, messages, composer.
 * Fills its parent; on phones (< 768 px) it covers the screen and follows the on-screen keyboard.
 */
export default function ChatView({ groupId, onOpenInfo, onBack, infoOpen = false }) {
  useRegistry();
  const { user } = useAuth();
  const toast = useToast();
  const chat = useChat(groupId);
  const root = useRef(null);
  const composer = useRef(null);
  useVisualViewport(root);
  useRealtime(!!user);

  const [replyTo, setReplyTo] = useState(null);
  const [editing, setEditing] = useState(null);
  const [menu, setMenu] = useState(null); // { message, anchor }
  const [picker, setPicker] = useState(null);
  const [who, setWho] = useState(null); // { message, anchor, data, status }
  const [seen, setSeen] = useState(null);
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [forward, setForward] = useState(null);
  const [report, setReport] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [viewer, setViewer] = useState(null);
  const [attachItem, setAttachItem] = useState(null);
  const sessionBtn = useRef(null);

  if (user) setChatUser(user);
  const meId = user?.id;
  const me = useMemo(() => (user ? { id: user.id, username: user.username, name: user.displayName || `${user.firstName} ${user.lastName}`, avatar: user.avatar } : null), [user]);

  useEffect(() => {
    setReplyTo(null);
    setEditing(null);
    setSearchOpen(false);
    setMenu(null);
    openGroup(groupId);
  }, [groupId]);

  const detail = chat.detail;
  const role = detail?.role || detail?.myMember?.role || null;
  const isAdmin = role === 'admin' || role === 'owner';
  const isDirect = !!detail?.isDirect;
  const perms = detail?.permissions || {};
  const isMember = !!(detail?.myMember || role);
  const canSend = isMember && (isDirect || perms.send !== 'admins' || isAdmin);
  const canPin = isMember && (isDirect || perms.pin !== 'admins' || isAdmin);
  const appearance = user?.settings?.appearance;

  const members = chat.members;
  const onlineCount = members.length ? Object.keys(chat.online).length : detail?.onlineCount || 0;

  const typingNames = useMemo(() => Object.values(chat.typing).filter((t) => t.until > Date.now()).map((t) => t.name.split(' ')[0]), [chat.typing]);

  const jump = useCallback((id) => {
    // In a narrow chat the search panel covers the messages, so close it to show the result.
    setSearchOpen((o) => ((root.current?.offsetWidth || 0) < 760 ? false : o));
    jumpTo(groupId, id).catch((err) => toast(err.message || 'That message isn’t available.'));
  }, [groupId, toast]);

  const ctx = useMemo(() => ({
    groupId,
    group: detail,
    me,
    meId,
    members,
    appearance,
    isDirect,
    onJump: jump,
    onReply: (m) => { setEditing(null); setReplyTo(m); },
    onMenu: (message, anchor) => { setPicker(null); setMenu({ message, anchor }); },
    onPicker: (message, anchor) => { setMenu(null); setPicker({ message, anchor }); },
    onReact: (m, emoji) => toggleReaction(groupId, m.id, emoji).catch((err) => toast(err.message || 'That didn’t save.')),
    onWho: (message, anchor) => {
      setWho({ message, anchor, status: 'loading', data: null });
      reactionsOf(groupId, message.id)
        .then((d) => setWho((w) => (w?.message.id === message.id ? { ...w, status: 'ready', data: d.reactions || d.who || [] } : w)))
        .catch((err) => setWho((w) => (w?.message.id === message.id ? { ...w, status: 'error', error: err.message } : w)));
    },
    onSeen: (message, anchor) => {
      // Who has read up to it, from what we know; the server list replaces it when it arrives.
      const local = members.filter((p) => p.id !== meId && idGte(chat.readers[p.id], message.id));
      setSeen({ message, anchor, users: local, status: local.length ? 'ready' : 'loading' });
      seenBy(groupId, message.id)
        .then((d) => setSeen((s) => (s?.message.id === message.id ? { ...s, users: d.users || [], status: 'ready' } : s)))
        .catch(() => setSeen((s) => (s?.message.id === message.id ? { ...s, status: 'ready' } : s)));
    },
    onRetry: (m) => retryMessage(groupId, m),
    onDiscard: (m) => discardMessage(groupId, m),
    onOpenPhoto: (photos, index) => setViewer({ photos, index }),
    onUpdate: (mid, patch) => updateMessage(groupId, mid, patch),
  }), [groupId, detail, me, meId, members, appearance, isDirect, jump, toast, chat.readers]);

  const copyText = async (m) => {
    try { await navigator.clipboard.writeText(m.text); toast('Copied'); } catch { toast('Couldn’t copy. Select the text instead.'); }
  };

  const doDelete = async () => {
    const m = confirmDelete;
    setConfirmDelete(null);
    try { await deleteMessage(groupId, m.id); } catch (err) { toast(err.message || 'That didn’t delete. Try again.'); }
  };

  const togglePin = async (m, pinned) => {
    try { await setPinned(groupId, m, pinned); toast(pinned ? 'Pinned' : 'Unpinned'); } catch (err) { toast(err.message || 'That didn’t save.'); }
  };

  const openSession = async (s) => {
    setSessionsOpen(false);
    if (s.messageId) { jump(s.messageId); return; }
    const loaded = chat.messages.find((m) => m.session?.id === s.id);
    if (loaded) { jump(loaded.id); return; }
    try {
      const d = await searchMessages(groupId, { type: 'session' });
      const hit = (d.messages || []).find((m) => m.session?.id === s.id);
      if (hit) jump(hit.id); else toast('That session’s message isn’t in the chat anymore.');
    } catch (err) {
      toast(err.message || 'That didn’t load.');
    }
  };

  const shareSpot = getAttachment('spot');

  // ---- header ----
  const title = isDirect ? detail?.other?.name || detail?.other?.username || 'Direct message' : detail?.name || '';
  const sub = !detail ? '' : isDirect
    ? (detail.other && chat.online[detail.other.id] ? 'Online' : detail.other ? `@${detail.other.username}` : '')
    : [`${detail.memberCount} member${detail.memberCount === 1 ? '' : 's'}`, onlineCount > 0 ? `${onlineCount} online` : null].filter(Boolean).join(' · ');
  const sessions = detail?.upcomingSessions || [];

  const failed = chat.status === 'error';
  const notFound = failed && (chat.errorStatus === 404 || chat.errorStatus === 403);

  let body;
  if (chat.status === 'loading' || (chat.status === 'idle' && !chat.messages.length)) body = <ChatSkeleton />;
  else if (failed) {
    body = (
      <div className="chat-state">
        <div className="state state--error" role="alert">
          <p className="state__title">{notFound ? 'This chat isn’t available' : 'Messages didn’t load'}</p>
          <p className="state__body">{notFound ? 'It may have been deleted, or you’re no longer a member.' : chat.errorStatus >= 500 || !chat.errorStatus ? 'CalSpots didn’t answer. Check your connection, then try again.' : chat.error}</p>
          {!notFound && <button type="button" className="btn btn--secondary" onClick={() => openGroup(groupId, { force: true })}>Try again</button>}
        </div>
      </div>
    );
  } else {
    body = (
      <MessageList
        key={groupId}
        groupId={groupId}
        chat={chat}
        ctx={ctx}
        meId={meId}
        typingNames={typingNames}
        footer={!chat.messages.some((x) => x.type !== 'system') && !chat.hasMoreBefore && (
          <div className="chat-empty">
            <p className="state__title">No messages yet.</p>
            <p className="state__body">{isDirect ? 'Say hi, or share a spot to get started.' : 'Share a spot to get started.'}</p>
            {shareSpot && canSend && <button type="button" className="btn btn--secondary btn--sm" onClick={() => setAttachItem(shareSpot)}>Share a spot</button>}
          </div>
        )}
      />
    );
  }

  const m = menu?.message;
  const mine = m && m.sender?.id === meId;

  return (
    <section className="chat" ref={root} aria-label={title ? `Chat: ${title}` : 'Chat'}>
      <header className="chat-head">
        {onBack && (
          <button type="button" className="chat-icon-btn chat-head__back" onClick={onBack} aria-label="Back to groups"><ArrowLeft aria-hidden="true" /></button>
        )}
        <button type="button" className="chat-head__who" onClick={onOpenInfo} disabled={!onOpenInfo || !detail} aria-label={title ? `${title}, group info` : 'Group info'}>
          {detail ? <GroupAvatar group={detail} size={40} /> : !failed && <span className="skeleton chat-head__skav" />}
          <span className="chat-head__text">
            {detail ? <span className="chat-head__name">{title}</span> : !failed && <span className="skeleton" style={{ width: 140, height: 16 }} />}
            {sub && <span className="chat-head__sub truncate">{sub}</span>}
          </span>
        </button>
        <div className="chat-head__actions">
          <button type="button" className={`chat-icon-btn ${searchOpen ? 'is-on' : ''}`} onClick={() => setSearchOpen((o) => !o)} aria-label="Search in chat" aria-pressed={searchOpen} disabled={!detail}>
            <Search aria-hidden="true" />
          </button>
          {sessions.length > 0 && (
            <button type="button" ref={sessionBtn} className="chat-icon-btn chat-head__session" onClick={() => setSessionsOpen((o) => !o)} aria-label={`Upcoming sessions (${sessions.length})`} aria-expanded={sessionsOpen} aria-haspopup="dialog">
              <CalendarClock aria-hidden="true" />
              <span className="chat-head__dot" aria-hidden="true" />
            </button>
          )}
          {onOpenInfo && (
            <button type="button" className={`chat-icon-btn ${infoOpen ? 'is-on' : ''}`} onClick={onOpenInfo} aria-label={isDirect ? 'Conversation info' : 'Group info'} aria-pressed={!!infoOpen} disabled={!detail}>
              <Info aria-hidden="true" />
            </button>
          )}
        </div>
      </header>

      {detail?.pinnedMessages?.length > 0 && (
        <PinnedBar pins={detail.pinnedMessages} canPin={canPin} onJump={jump} onUnpin={(p) => togglePin(p, false)} />
      )}

      {LiveShareBanner && me && <LiveShareBanner me={me} />}

      <div className="chat-body">
        {body}
        {searchOpen && detail && (
          <ChatSearch groupId={groupId} members={members} appearance={appearance} onJump={jump} onClose={() => setSearchOpen(false)} />
        )}
      </div>

      {!failed && (
        <Composer
          ref={composer}
          groupId={groupId}
          group={detail}
          members={members}
          me={me}
          isAdmin={isAdmin}
          canSend={!detail || canSend}
          cantSendReason={!isMember ? 'Join this group to send messages.' : 'Only admins can send messages in this group.'}
          replyTo={replyTo}
          onCancelReply={() => setReplyTo(null)}
          editing={editing}
          onCancelEdit={() => setEditing(null)}
          onEditLast={(msg) => { setReplyTo(null); setEditing(msg); }}
          onJump={jump}
          onAttachItem={setAttachItem}
        />
      )}

      {/* Message menu: reactions on top, then actions. */}
      {menu && menu.anchor?.isConnected && (
        <Popover anchor={menu.anchor} onClose={() => setMenu(null)} role="menu" label="Message actions" align={mine ? 'end' : 'start'} prefer="above" className="chat-menu">
          {!m.deleted && (
            <div className="chat-react-row" role="group" aria-label="React">
              {REACTIONS.map(({ key, label, Icon }) => {
                const on = m.reactions?.some((r) => r.emoji === key && r.mine);
                return (
                  <button key={key} type="button" className={`chat-react-btn ${on ? 'is-on' : ''}`} aria-pressed={on} aria-label={label} title={label} onClick={() => { setMenu(null); ctx.onReact(m, key); }}>
                    <Icon aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          )}
          {!m.deleted && <MenuItem icon={Reply} onClick={() => { setMenu(null); ctx.onReply(m); }}>Reply</MenuItem>}
          {!m.deleted && m.text && <MenuItem icon={Copy} onClick={() => { setMenu(null); copyText(m); }}>Copy text</MenuItem>}
          {mine && !m.deleted && (m.type === 'text' || m.type === 'link') && <MenuItem icon={Pencil} onClick={() => { setMenu(null); setReplyTo(null); setEditing(m); }}>Edit</MenuItem>}
          {canPin && !m.deleted && <MenuItem icon={m.pinned ? PinOff : Pin} onClick={() => { setMenu(null); togglePin(m, !m.pinned); }}>{m.pinned ? 'Unpin' : 'Pin'}</MenuItem>}
          {!m.deleted && <MenuItem icon={Forward} onClick={() => { setMenu(null); setForward(m); }}>Forward</MenuItem>}
          {!mine && !m.deleted && <MenuItem icon={Flag} onClick={() => { setMenu(null); setReport(m); }}>Report</MenuItem>}
          {(mine || isAdmin) && !m.deleted && <MenuItem icon={Trash2} danger onClick={() => { setMenu(null); setConfirmDelete(m); }}>Delete</MenuItem>}
        </Popover>
      )}

      {picker && picker.anchor?.isConnected && (
        <Popover anchor={picker.anchor} onClose={() => setPicker(null)} role="group" label="React" align="end" prefer="above" className="chat-menu chat-menu--react">
          <div className="chat-react-row">
            {REACTIONS.map(({ key, label, Icon }) => {
              const on = picker.message.reactions?.some((r) => r.emoji === key && r.mine);
              return (
                <button key={key} type="button" className={`chat-react-btn ${on ? 'is-on' : ''}`} aria-pressed={on} aria-label={label} title={label} onClick={() => { const msg = picker.message; setPicker(null); ctx.onReact(msg, key); }}>
                  <Icon aria-hidden="true" />
                </button>
              );
            })}
          </div>
        </Popover>
      )}

      {who && who.anchor?.isConnected && (
        <Popover anchor={who.anchor} onClose={() => setWho(null)} label="Reactions" className="chat-people">
          <p className="chat-people__title">Reactions</p>
          {who.status === 'loading' && <span className="chat-spinner" role="status" aria-label="Loading" />}
          {who.status === 'error' && <p className="body-14 secondary">{who.error}</p>}
          {who.status === 'ready' && who.data.map((r) => {
            const { label, Icon } = reactionMeta(r.emoji);
            return (
              <div key={r.emoji} className="chat-people__group">
                <p className="chat-people__label"><Icon aria-hidden="true" />{label}</p>
                <ul>
                  {(r.users || []).map((p) => <li key={p.id} className="chat-people__row"><Avatar person={p} size={24} /><span className="truncate">{p.id === meId ? 'You' : p.name || p.username}</span></li>)}
                </ul>
              </div>
            );
          })}
        </Popover>
      )}

      {seen && seen.anchor?.isConnected && (
        <Popover anchor={seen.anchor} onClose={() => setSeen(null)} label="Seen by" className="chat-people" align="end" prefer="above">
          <p className="chat-people__title">Seen by</p>
          {seen.status === 'loading' && <span className="chat-spinner" role="status" aria-label="Loading" />}
          {seen.status === 'ready' && !seen.users.length && <p className="body-14 secondary">No one yet</p>}
          <ul>
            {seen.users.map((p) => <li key={p.id} className="chat-people__row"><Avatar person={p} size={24} /><span className="truncate">{p.name || p.username}</span></li>)}
          </ul>
        </Popover>
      )}

      {sessionsOpen && sessionBtn.current && (
        <Popover anchor={sessionBtn.current} onClose={(refocus) => { setSessionsOpen(false); if (refocus) sessionBtn.current?.focus(); }} label="Upcoming sessions" align="end" className="chat-sessions">
          <p className="chat-people__title">Upcoming sessions</p>
          <ul>
            {sessions.map((s) => (
              <li key={s.id}>
                <button type="button" className="chat-sessions__row" onClick={() => openSession(s)}>
                  <span className="chat-sessions__when">{whenLabel(s.startsAt, appearance)}</span>
                  <span className="chat-sessions__where truncate">{s.spot?.name || 'Spot to be decided'}</span>
                  <span className="label-12 secondary">{s.counts?.going || 0} going{s.myRsvp === 'going' ? ', including you' : ''}</span>
                </button>
              </li>
            ))}
          </ul>
        </Popover>
      )}

      {forward && <ForwardDialog groupId={groupId} message={forward} onClose={() => setForward(null)} />}
      {report && <ReportDialog groupId={groupId} message={report} onClose={() => setReport(null)} />}
      {confirmDelete && (
        <ConfirmDialog title="Delete message?" danger confirmLabel="Delete" onConfirm={doDelete} onCancel={() => setConfirmDelete(null)}>
          <p>{confirmDelete.sender?.id === meId ? 'It will be removed for everyone in this chat.' : `This removes ${confirmDelete.sender?.name ? `${confirmDelete.sender.name}’s message` : 'this message'} for everyone.`}</p>
        </ConfirmDialog>
      )}
      {viewer && <PhotoViewer photos={viewer.photos} index={viewer.index} onClose={() => setViewer(null)} />}
      {attachItem && attachItem.render({
        groupId,
        group: detail,
        me,
        onClose: () => { setAttachItem(null); composer.current?.focus(); },
        send: (payload) => sendMessage(groupId, payload, { reply: replyTo }).finally(() => setReplyTo(null)),
      })}
    </section>
  );
}

function MenuItem({ icon: Icon, children, onClick, danger }) {
  return (
    <button type="button" role="menuitem" className={`chat-menu__item ${danger ? 'chat-menu__item--danger' : ''}`} onClick={onClick}>
      <Icon aria-hidden="true" />{children}
    </button>
  );
}
