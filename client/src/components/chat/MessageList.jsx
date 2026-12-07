import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown } from 'lucide-react';
import MessageBubble from './MessageBubble.jsx';
import { dayLabel, sameDay } from './text.jsx';
import { clearJump, clearNewCount, idGte, lastServerId, loadNewer, loadOlder, markRead, jumpToLatest } from '../../lib/chatStore.js';

const GROUP_GAP_MS = 5 * 60 * 1000;
const NEAR_BOTTOM = 96;

function systemText(m) {
  if (m.text) return m.text;
  const s = m.system || {};
  const actor = s.actor?.name || s.actorName || 'Someone';
  const target = s.target?.name || s.targetName || 'someone';
  switch (s.kind) {
    case 'joined': return `${actor} joined`;
    case 'left': return `${actor} left`;
    case 'added': return `${actor} added ${target}`;
    case 'removed': return `${actor} removed ${target}`;
    case 'renamed': return `${actor} renamed the group${s.detail ? ` to “${s.detail}”` : ''}`;
    case 'photo': return `${actor} changed the group photo`;
    case 'privacy': return `${actor} changed who can join${s.detail ? `: ${s.detail}` : ''}`;
    case 'session': return `${actor} planned a study session${s.detail ? ` ${s.detail}` : ''}`;
    case 'poll': return `${actor} started a poll`;
    case 'pinned': return `${actor} pinned a message`;
    case 'role': return `${actor} made ${target} ${s.detail || 'an admin'}`;
    case 'created': return `${actor} created the group`;
    default: return s.detail || 'Group updated';
  }
}

/** Splits messages into rows: date separators, the unread marker, system lines and runs of bubbles. */
function buildRows(messages, firstUnreadId, meId) {
  const rows = [];
  let prev = null;
  for (const m of messages) {
    const key = m.id || `c:${m.clientId}`;
    const newDay = !prev || !sameDay(prev.createdAt, m.createdAt);
    if (newDay) rows.push({ kind: 'day', key: `d:${key}`, label: dayLabel(m.createdAt) });
    const unread = firstUnreadId && m.id === firstUnreadId && m.sender?.id !== meId;
    if (unread) rows.push({ kind: 'unread', key: 'unread' });
    if (m.type === 'system') {
      rows.push({ kind: 'system', key, message: m });
      prev = m;
      continue;
    }
    const joins = prev && !newDay && !unread && prev.type !== 'system'
      && (prev.sender?.id || null) === (m.sender?.id || null)
      && new Date(m.createdAt) - new Date(prev.createdAt) < GROUP_GAP_MS;
    const row = { kind: 'msg', key, message: m, start: !joins, end: true };
    if (joins) {
      const last = rows[rows.length - 1];
      if (last?.kind === 'msg') last.end = false;
    }
    rows.push(row);
    prev = m;
  }
  return rows;
}

export default function MessageList({ groupId, chat, ctx, meId, typingNames, footer }) {
  const scroller = useRef(null);
  const topSentinel = useRef(null);
  const bottomSentinel = useRef(null);
  const atBottom = useRef(true);
  const snap = useRef({ firstKey: null, lastKey: null, height: 0, top: 0 });
  const initial = useRef(true);
  const [showJump, setShowJump] = useState(false);
  const [flashId, setFlashId] = useState(null);

  const { messages, firstUnreadId, hasMoreBefore, hasMoreAfter, loadingOlder, jumpTarget, newSinceScroll, readers } = chat;
  const rows = useMemo(() => buildRows(messages, firstUnreadId, meId), [messages, firstUnreadId, meId]);

  // "Seen by" goes under my latest sent message.
  const seen = useMemo(() => {
    const mineLast = [...messages].reverse().find((m) => m.id && m.sender?.id === meId && m.type !== 'system');
    if (!mineLast) return null;
    const count = Object.entries(readers || {}).filter(([uid, mid]) => uid !== meId && idGte(mid, mineLast.id)).length;
    return { id: mineLast.id, count };
  }, [messages, readers, meId]);

  const fullCtx = useMemo(() => ({ ...ctx, seen, flashId }), [ctx, seen, flashId]);

  const nearBottom = () => {
    const el = scroller.current;
    return el ? el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM : true;
  };
  const toBottom = (smooth = false) => {
    const el = scroller.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  };

  // Keep the reading position when older messages are added above, and follow new ones at the bottom.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const firstKey = messages[0] ? messages[0].id || messages[0].clientId : null;
    const last = messages[messages.length - 1];
    const lastKey = last ? last.id || last.clientId : null;
    const s = snap.current;
    if (initial.current && messages.length) {
      initial.current = false;
      const marker = el.querySelector('.chat-unread');
      if (marker && !jumpTarget) el.scrollTop = Math.max(0, marker.offsetTop - 24);
      else toBottom();
    } else if (s.firstKey && firstKey !== s.firstKey && lastKey === s.lastKey) {
      el.scrollTop = s.top + (el.scrollHeight - s.height);
    } else if (lastKey !== s.lastKey) {
      const minePending = last && !last.id && last.sender?.id === meId;
      if (atBottom.current || minePending) toBottom();
    }
    snap.current = { firstKey, lastKey, height: el.scrollHeight, top: el.scrollTop };
  }, [messages, meId, jumpTarget]);

  // Scroll to a quoted/searched/pinned message and flash it.
  useEffect(() => {
    if (!jumpTarget) return;
    const el = scroller.current;
    if (jumpTarget.id === 'latest') {
      requestAnimationFrame(() => toBottom(true));
      clearJump(groupId);
      return;
    }
    const node = el?.querySelector(`[data-mid="${CSS.escape(jumpTarget.id)}"]`);
    if (node) {
      initial.current = false;
      node.scrollIntoView({ block: 'center', behavior: 'auto' });
      setFlashId(jumpTarget.id);
      const t = setTimeout(() => setFlashId(null), 1600);
      clearJump(groupId);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [jumpTarget, groupId, messages]);

  // Infinite scroll in both directions.
  useEffect(() => {
    const root = scroller.current;
    if (!root) return undefined;
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting || initial.current) continue;
        if (e.target === topSentinel.current) loadOlder(groupId);
        if (e.target === bottomSentinel.current) loadNewer(groupId);
      }
    }, { root, rootMargin: '600px 0px' });
    if (topSentinel.current) io.observe(topSentinel.current);
    if (bottomSentinel.current) io.observe(bottomSentinel.current);
    return () => io.disconnect();
  }, [groupId, hasMoreBefore, hasMoreAfter, rows.length]);

  // Read receipts: whenever the newest message is on screen and the tab is visible.
  const lastId = lastServerId(messages);
  useEffect(() => {
    const check = () => {
      if (document.visibilityState === 'visible' && atBottom.current && !hasMoreAfter && lastId) markRead(groupId, lastId);
    };
    check();
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, [groupId, lastId, hasMoreAfter]);

  const onScroll = () => {
    const el = scroller.current;
    const bottom = nearBottom();
    atBottom.current = bottom;
    const far = el.scrollHeight - el.scrollTop - el.clientHeight > 400;
    setShowJump(hasMoreAfter || far || (!bottom && newSinceScroll > 0));
    if (bottom && !hasMoreAfter) {
      clearNewCount(groupId);
      if (lastId && document.visibilityState === 'visible') markRead(groupId, lastId);
    }
    snap.current.top = el.scrollTop;
    snap.current.height = el.scrollHeight;
  };

  // The keyboard opening (or the composer growing) shrinks the list: stay pinned to the bottom.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(() => { if (atBottom.current) toBottom(); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => { setShowJump((v) => v || hasMoreAfter); }, [hasMoreAfter]);

  return (
    <div className="chat-list-wrap">
      <div className="chat-list" ref={scroller} onScroll={onScroll} role="log" aria-live="polite" aria-relevant="additions" aria-label="Messages" tabIndex={0}>
        <div className={`chat-list__inner ${showJump ? 'has-jump' : ''}`}>
          {hasMoreBefore ? (
            <div ref={topSentinel} className="chat-list__more" aria-hidden={!loadingOlder}>
              {loadingOlder && <span className="chat-spinner" role="status" aria-label="Loading earlier messages" />}
            </div>
          ) : messages.length > 0 && <div className="chat-list__start" />}
          {rows.map((r) => {
            if (r.kind === 'day') return <div key={r.key} className="chat-day" role="separator"><span>{r.label}</span></div>;
            if (r.kind === 'unread') return <div key={r.key} className="chat-unread" role="separator"><span>New messages</span></div>;
            if (r.kind === 'system') return <p key={r.key} className="chat-system" data-mid={r.message.id || undefined}>{systemText(r.message)}</p>;
            return (
              <Fragment key={r.key}>
                <MessageBubble message={r.message} mine={!!meId && r.message.sender?.id === meId} start={r.start} end={r.end} ctx={fullCtx} />
              </Fragment>
            );
          })}
          {hasMoreAfter && <div ref={bottomSentinel} className="chat-list__more"><span className="chat-spinner" aria-hidden="true" /></div>}
          {typingNames.length > 0 && !hasMoreAfter && (
            <p className="chat-typing" aria-live="off">
              <span className="chat-typing__dots" aria-hidden="true"><i /><i /><i /></span>
              {typingLine(typingNames)}
            </p>
          )}
          {footer}
        </div>
      </div>
      {showJump && (
        <button type="button" className="chat-jump" onClick={() => { atBottom.current = true; setShowJump(false); jumpToLatest(groupId).catch(() => {}); }}>
          <ArrowDown aria-hidden="true" />
          {newSinceScroll > 0 ? `${newSinceScroll} new` : 'Jump to latest'}
        </button>
      )}
    </div>
  );
}

function typingLine(names) {
  if (names.length === 1) return `${names[0]} is typing…`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`;
  return `${names.length} people are typing…`;
}
