import { Fragment } from 'react';
import { Check, Frown, Heart, Laugh, ThumbsUp } from 'lucide-react';

/** Lucide has no "surprised" face; this one is drawn to the same 24px grid and stroke. */
function Wow(props) {
  const { size = 24, strokeWidth = 2, ...rest } = props;
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" {...rest}>
      <circle cx="12" cy="12" r="10" />
      <circle cx="12" cy="15.5" r="2" />
      <line x1="9" x2="9.01" y1="9" y2="9" />
      <line x1="15" x2="15.01" y1="9" y2="9" />
    </svg>
  );
}

export const REACTIONS = [
  { key: 'thumbs_up', label: 'Thumbs up', Icon: ThumbsUp },
  { key: 'heart', label: 'Heart', Icon: Heart },
  { key: 'laugh', label: 'Laugh', Icon: Laugh },
  { key: 'wow', label: 'Wow', Icon: Wow },
  { key: 'sad', label: 'Sad', Icon: Frown },
  { key: 'check', label: 'Done', Icon: Check },
];
export const reactionMeta = (key) => REACTIONS.find((r) => r.key === key) || { key, label: key, Icon: Check };

const URL_RE = /\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]}]/gi;
export const firstUrl = (text = '') => text.match(URL_RE)?.[0] || null;

/**
 * Message text as React nodes: links become <a>, @mentions of members are highlighted. Never HTML.
 * members: [{ id, username, name }]; mentions: [userId]; mentionsEveryone: bool.
 */
export function RichText({ text = '', members = [], mentions = [], mentionsEveryone = false, meId }) {
  if (!text) return null;
  const known = new Map(members.map((m) => [m.username?.toLowerCase(), m]));
  const out = [];
  let last = 0;
  const re = new RegExp(`${URL_RE.source}|(^|[^\\w@])@([a-z0-9_.]{2,30})`, 'gi');
  let m;
  while ((m = re.exec(text))) {
    if (m[0].startsWith('http')) {
      out.push(text.slice(last, m.index));
      const href = m[0];
      out.push(<a key={m.index} href={href} target="_blank" rel="noopener noreferrer nofollow ugc" className="chat-link">{href}</a>);
      last = m.index + href.length;
    } else {
      const lead = m[1] || '';
      const handle = m[2].replace(/\.+$/, '');
      const lower = handle.toLowerCase();
      const member = known.get(lower);
      const isEveryone = lower === 'everyone' && mentionsEveryone;
      if (!member && !isEveryone) continue;
      if (member && mentions.length && !mentions.includes(member.id)) continue;
      const start = m.index + lead.length;
      out.push(text.slice(last, start));
      const self = member && member.id === meId;
      out.push(
        <span key={start} className={`chat-mention ${self || isEveryone ? 'chat-mention--me' : ''}`}>@{handle}</span>
      );
      last = start + 1 + handle.length;
      re.lastIndex = last;
    }
  }
  out.push(text.slice(last));
  return out.map((n, i) => (typeof n === 'string' ? <Fragment key={`t${i}`}>{n}</Fragment> : n));
}

// ---- dates -------------------------------------------------------------------------------------------
const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
export const sameDay = (a, b) => startOfDay(a).getTime() === startOfDay(b).getTime();

/** "Today", "Yesterday", "Dec 3", or "Dec 3, 2025" for another year. */
export function dayLabel(value) {
  const d = new Date(value);
  const today = startOfDay(new Date());
  const diff = Math.round((today - startOfDay(d)) / 864e5);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return d.toLocaleDateString('en-US', d.getFullYear() === today.getFullYear() ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
}

export function clockTime(value, appearance) {
  return new Date(value).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: appearance?.timeFormat !== '24h' });
}

/** "Tomorrow, 7:30 PM" / "Fri, Dec 12, 4:00 PM" for sessions. */
export function whenLabel(value, appearance) {
  const d = new Date(value);
  const diff = Math.round((startOfDay(d) - startOfDay(new Date())) / 864e5);
  const t = clockTime(d, appearance);
  if (diff === 0) return `Today, ${t}`;
  if (diff === 1) return `Tomorrow, ${t}`;
  return `${d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}, ${t}`;
}
