import { memo, useRef } from 'react';
import { Link } from 'react-router-dom';
import { Download, Ellipsis, FileText, Forward, Reply, SmilePlus, Users } from 'lucide-react';
import Avatar from '../Avatar.jsx';
import { getCard } from './registry.js';
import { RichText, clockTime, reactionMeta } from './text.jsx';
import { formatBytes } from './media.js';
import { summaryOf } from '../../lib/chatStore.js';

/** The quoted message above a reply. Clicking it scrolls to the original. */
export function ReplyQuote({ reply, onJump, compact = false }) {
  if (!reply) return null;
  const body = reply.deleted ? 'Deleted message' : reply.preview || 'Message';
  const inner = (
    <>
      <span className="chat-quote__name truncate">{reply.senderName || 'Someone'}</span>
      <span className={`chat-quote__text ${compact ? 'truncate' : 'clamp-2'}`}>{body}</span>
    </>
  );
  if (!onJump || !reply.id) return <span className="chat-quote">{inner}</span>;
  return (
    <button type="button" className="chat-quote" onClick={() => onJump(reply.id)} aria-label={`Replying to ${reply.senderName || 'a message'}: ${body}. Show original`}>
      {inner}
    </button>
  );
}

function Attachments({ message, onOpenPhoto }) {
  const list = message.attachments || [];
  if (!list.length) return null;
  const photos = list.filter((a) => a.kind === 'photo');
  const files = list.filter((a) => a.kind !== 'photo');
  return (
    <>
      {photos.length > 0 && (
        <div className={`chat-photos chat-photos--${Math.min(photos.length, 4)}`}>
          {photos.map((p, i) => {
            const ratio = p.width && p.height ? Math.min(1.4, Math.max(0.6, p.height / p.width)) : 0.75;
            return (
              <button
                key={p.url || i}
                type="button"
                className="chat-photo"
                style={photos.length === 1 ? { aspectRatio: `1 / ${ratio}` } : undefined}
                onClick={() => p.url && onOpenPhoto?.(photos, i)}
                aria-label={`Open photo ${i + 1} of ${photos.length}`}
              >
                {p.url ? <img src={p.url} alt="" loading="lazy" decoding="async" draggable="false" /> : null}
              </button>
            );
          })}
        </div>
      )}
      {files.map((f, i) => (
        <a key={f.url || i} className="chat-file" href={f.url && !f._local ? f.url : undefined} download={f.name} target="_blank" rel="noopener noreferrer" aria-disabled={!f.url || f._local ? 'true' : undefined}>
          <span className="chat-file__icon" aria-hidden="true"><FileText /></span>
          <span className="chat-file__text">
            <span className="chat-file__name">{f.name || 'File'}</span>
            <span className="chat-file__meta">{[extLabel(f.name), formatBytes(f.size)].filter(Boolean).join(' · ')}</span>
          </span>
          {f.url && !f._local && <Download className="chat-file__dl" aria-hidden="true" />}
        </a>
      ))}
    </>
  );
}
const extLabel = (name = '') => (name.match(/\.([a-z0-9]+)$/i)?.[1] || '').toUpperCase();

export function LinkCard({ link, onDismiss }) {
  if (!link?.url || (!link.title && !link.description && !link.image)) return null; // nothing beyond the URL itself
  let host = link.siteName;
  try { host = host || new URL(link.url).hostname.replace(/^www\./, ''); } catch { /* keep siteName */ }
  return (
    <div className="chat-linkcard">
      <a href={link.url} target="_blank" rel="noopener noreferrer nofollow ugc" className="chat-linkcard__main">
        {link.image && <img className="chat-linkcard__img" src={link.image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.display = 'none'; }} />}
        <span className="chat-linkcard__text">
          <span className="chat-linkcard__site truncate">{host}</span>
          {link.title && <span className="chat-linkcard__title clamp-2">{link.title}</span>}
          {link.description && <span className="chat-linkcard__desc clamp-2">{link.description}</span>}
        </span>
      </a>
      {onDismiss}
    </div>
  );
}

const CARD_TYPES = new Set(['spot', 'location', 'live_location', 'session', 'poll']);

function Body({ message, ctx }) {
  const { members, meId, groupId, group, me, mine, onJump, onOpenPhoto, onUpdate } = ctx;
  if (message.blocked) return <p className="chat-bubble__placeholder">Message from a blocked user</p>;
  if (message.deleted) return <p className="chat-bubble__placeholder">This message was deleted</p>;
  const Card = getCard(message.type);
  return (
    <>
      {message.forwarded && <p className="chat-bubble__fwd"><Forward aria-hidden="true" />Forwarded</p>}
      {message.replyTo && <ReplyQuote reply={message.replyTo} onJump={onJump} />}
      <Attachments message={message} onOpenPhoto={onOpenPhoto} />
      {Card ? (
        <div className="chat-bubble__card">
          <Card message={message} groupId={groupId} group={group} me={me} mine={mine} onUpdate={(patch) => onUpdate(message.id, patch)} />
        </div>
      ) : CARD_TYPES.has(message.type) ? (
        <p className="chat-bubble__summary">{summaryOf(message)}</p>
      ) : null}
      {message.text && (
        <p className="chat-bubble__text">
          <RichText text={message.text} members={members} mentions={message.mentions} mentionsEveryone={message.mentionsEveryone} meId={meId} />
          {message.edited && <span className="chat-bubble__edited"> (edited)</span>}
        </p>
      )}
      {message.link && message.type !== 'spot' && <LinkCard link={message.link} />}
    </>
  );
}

function Reactions({ message, onToggle, onWho }) {
  const list = (message.reactions || []).filter((r) => r.count > 0);
  if (!list.length || message.deleted || message.blocked) return null;
  return (
    <div className="chat-reactions">
      {list.map((r) => {
        const { label, Icon } = reactionMeta(r.emoji);
        return (
          <button
            key={r.emoji}
            type="button"
            className={`chat-reaction ${r.mine ? 'is-mine' : ''}`}
            aria-pressed={r.mine}
            aria-label={`${label}, ${r.count}${r.mine ? ', including you' : ''}`}
            onClick={() => onToggle(message, r.emoji)}
          >
            <Icon aria-hidden="true" />
            <span className="tabular">{r.count}</span>
          </button>
        );
      })}
      <button type="button" className="chat-reaction chat-reaction--who" onClick={(e) => onWho(message, e.currentTarget)} aria-label="Who reacted">
        <Users aria-hidden="true" />
      </button>
    </div>
  );
}

/**
 * One message. Others' messages sit on the left with an avatar on the last of a run; ours on the right.
 * `start`/`end` say whether this is the first/last message of a run from the same sender.
 */
function MessageBubble({ message, mine, start, end, ctx }) {
  const ref = useRef(null);
  const press = useRef(null);
  const m = message;
  const pending = m.status === 'sending' || m.status === 'failed' || m.status === 'queued';
  const canAct = !!m.id && !m.blocked;
  const time = clockTime(m.createdAt, ctx.appearance);

  const openMenu = () => canAct && ctx.onMenu(m, ref.current);
  const onTouchStart = () => {
    if (!canAct) return;
    press.current = setTimeout(() => { press.current = null; navigator.vibrate?.(8); openMenu(); }, 450);
  };
  const cancelPress = () => { if (press.current) { clearTimeout(press.current); press.current = null; } };

  return (
    <div
      className={`chat-msg ${mine ? 'chat-msg--mine' : ''} ${start ? 'is-start' : ''} ${end ? 'is-end' : ''} ${m.status === 'failed' ? 'is-failed' : ''} ${ctx.flashId === m.id ? 'is-flash' : ''}`}
      data-mid={m.id || undefined}
      data-cid={m.clientId || undefined}
    >
      {!mine && (
        <div className="chat-msg__avatar">
          {start && (m.sender ? (
            <Link to={`/u/${encodeURIComponent(m.sender.username)}`} tabIndex={-1} aria-hidden="true"><Avatar person={m.sender} size={32} /></Link>
          ) : <Avatar person={{ initials: '?' }} size={32} />)}
        </div>
      )}
      <div className="chat-msg__col">
        {!mine && start && (
          <span className="chat-msg__name truncate">{m.sender?.name || m.sender?.username || 'Former member'}</span>
        )}
        <div className="chat-msg__row">
          <div
            ref={ref}
            className={`chat-bubble chat-bubble--${m.type} ${m.deleted || m.blocked ? 'chat-bubble--ghost' : ''} ${!m.deleted && !m.blocked && getCard(m.type) ? 'chat-bubble--card' : ''} ${(m.attachments?.length && !m.text && !m.replyTo && !m.deleted) ? 'chat-bubble--media' : ''}`}
            title={new Date(m.createdAt).toLocaleString()}
            onContextMenu={(e) => {
              if (e.target.closest('a') || !canAct) return;
              e.preventDefault();
              openMenu();
            }}
            onTouchStart={onTouchStart}
            onTouchMove={cancelPress}
            onTouchEnd={cancelPress}
            onTouchCancel={cancelPress}
          >
            <Body message={m} ctx={{ ...ctx, mine }} />
          </div>
          {canAct && (
            <div className="chat-msg__tools" role="group" aria-label="Message actions">
              {!m.deleted && (
                <button type="button" className="chat-tool" onClick={(e) => ctx.onPicker(m, e.currentTarget)} aria-label="Add reaction">
                  <SmilePlus aria-hidden="true" />
                </button>
              )}
              {!m.deleted && (
                <button type="button" className="chat-tool" onClick={() => ctx.onReply(m)} aria-label="Reply">
                  <Reply aria-hidden="true" />
                </button>
              )}
              <button type="button" className="chat-tool" onClick={(e) => ctx.onMenu(m, ref.current, e.currentTarget)} aria-label="More actions" aria-haspopup="menu">
                <Ellipsis aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
        <Reactions message={m} onToggle={ctx.onReact} onWho={ctx.onWho} />
        {pending ? (
          <span className={`chat-msg__status ${m.status === 'failed' ? 'is-failed' : ''}`} role={m.status === 'failed' ? 'alert' : undefined}>
            {m.status === 'sending' ? 'Sending…' : m.status === 'queued' ? (
              <>
                <span>{m.error || 'Waiting for connection'}</span>
                <button type="button" className="chat-inline-btn" onClick={() => ctx.onDiscard(m)}>Delete</button>
              </>
            ) : (
              <>
                <span>{m.error || 'Not sent.'}</span>
                <button type="button" className="chat-inline-btn" onClick={() => ctx.onRetry(m)}>Retry</button>
                <button type="button" className="chat-inline-btn" onClick={() => ctx.onDiscard(m)}>Delete</button>
              </>
            )}
          </span>
        ) : (end || ctx.seen?.id === m.id) && (
          <span className="chat-msg__meta">
            <time dateTime={m.createdAt}>{time}</time>
            {ctx.seen?.id === m.id && (ctx.seen.count > 0 ? (
              <>
                <span aria-hidden="true"> · </span>
                <button type="button" className="chat-inline-btn" onClick={(e) => ctx.onSeen(m, e.currentTarget)}>
                  {ctx.isDirect ? 'Seen' : `Seen by ${ctx.seen.count}`}
                </button>
              </>
            ) : <span> · Sent</span>)}
          </span>
        )}
      </div>
    </div>
  );
}

export default memo(MessageBubble);
