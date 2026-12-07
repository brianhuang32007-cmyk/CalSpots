import { useEffect, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import Avatar from '../Avatar.jsx';
import { searchMessages, summaryOf } from '../../lib/chatStore.js';
import { dayLabel, clockTime } from './text.jsx';

const TYPES = [
  { key: '', label: 'All' },
  { key: 'photo', label: 'Photos' },
  { key: 'spot', label: 'Spots' },
  { key: 'link', label: 'Links' },
  { key: 'file', label: 'Files' },
  { key: 'session', label: 'Sessions' },
  { key: 'poll', label: 'Polls' },
];

function Highlight({ text, q }) {
  if (!q) return text;
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i === -1) return text;
  // Show the match even when it's deep in a long message.
  const from = Math.max(0, i - 40);
  return (
    <>
      {from > 0 ? '…' : ''}{text.slice(from, i)}<mark>{text.slice(i, i + q.length)}</mark>{text.slice(i + q.length)}
    </>
  );
}

/** Search inside one chat: text, a person, a kind of message. Picking a result jumps to it. */
export default function ChatSearch({ groupId, members, appearance, onJump, onClose }) {
  const [q, setQ] = useState('');
  const [from, setFrom] = useState('');
  const [type, setType] = useState('');
  const [state, setState] = useState({ status: 'idle', items: [], next: null, error: '' });
  const input = useRef(null);
  const active = q.trim().length >= 2 || from || type;

  useEffect(() => { input.current?.focus(); }, []);

  useEffect(() => {
    if (!active) { setState({ status: 'idle', items: [], next: null, error: '' }); return undefined; }
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      setState((s) => ({ ...s, status: 'loading', error: '' }));
      searchMessages(groupId, { q: q.trim(), from, type }, { signal: ctrl.signal })
        .then((d) => setState({ status: 'ready', items: d.messages || [], next: d.nextCursor || null, error: '' }))
        .catch((err) => { if (err.name !== 'AbortError') setState({ status: 'error', items: [], next: null, error: err.message }); });
    }, 300);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [groupId, q, from, type, active]);

  const more = async () => {
    setState((s) => ({ ...s, status: 'more' }));
    try {
      const d = await searchMessages(groupId, { q: q.trim(), from, type, cursor: state.next });
      setState((s) => ({ status: 'ready', items: [...s.items, ...(d.messages || [])], next: d.nextCursor || null, error: '' }));
    } catch (err) {
      setState((s) => ({ ...s, status: 'ready', error: err.message }));
    }
  };

  return (
    <section className="chat-search" aria-label="Search this chat" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      <div className="chat-search__head">
        <label className="chat-search__box">
          <Search aria-hidden="true" />
          <input ref={input} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search messages" aria-label="Search messages" enterKeyHint="search" />
        </label>
        <button type="button" className="chat-icon-btn" onClick={onClose} aria-label="Close search"><X aria-hidden="true" /></button>
      </div>
      <div className="chat-search__filters">
        <select className="select chat-search__from" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From">
          <option value="">Anyone</option>
          {members.map((m) => <option key={m.id} value={m.username}>{m.name || m.username}</option>)}
        </select>
        <div className="chat-search__types" role="group" aria-label="Kind of message">
          {TYPES.map((t) => (
            <button key={t.key || 'all'} type="button" className="pill" aria-pressed={type === t.key} onClick={() => setType(t.key)}>{t.label}</button>
          ))}
        </div>
      </div>
      <div className="chat-search__results">
        {!active && <p className="chat-search__hint">Type at least two letters, or pick a person or a kind of message.</p>}
        {active && state.status === 'loading' && (
          <div aria-busy="true" role="status" aria-label="Searching">
            {[58, 74, 46].map((w) => (
              <div className="chat-search__row chat-search__row--skel" key={w}><span className="skeleton chat-search__skav" /><span className="stack-2" style={{ flex: 1 }}><span className="skeleton" style={{ width: '30%' }} /><span className="skeleton" style={{ width: `${w}%` }} /></span></div>
            ))}
          </div>
        )}
        {active && state.status === 'error' && (
          <div className="state state--error" role="alert"><p className="state__title">Search didn’t load</p><p className="state__body">{state.error}</p></div>
        )}
        {active && state.status !== 'loading' && state.status !== 'error' && state.items.length === 0 && (
          <div className="state"><p className="state__title">No messages match</p><p className="state__body">Try other words or clear a filter.</p></div>
        )}
        {state.items.length > 0 && state.status !== 'loading' && (
          <ul className="chat-search__list">
            {state.items.map((m) => {
              const text = m.text || summaryOf(m);
              return (
                <li key={m.id}>
                  <button type="button" className="chat-search__row" onClick={() => onJump(m.id)}>
                    <Avatar person={m.sender || { initials: '?' }} size={32} />
                    <span className="chat-search__text">
                      <span className="chat-search__meta">
                        <span className="medium truncate">{m.sender?.name || 'Former member'}</span>
                        <span className="secondary label-12">{dayLabel(m.createdAt)}, {clockTime(m.createdAt, appearance)}</span>
                      </span>
                      <span className="chat-search__snippet clamp-2"><Highlight text={text} q={q.trim()} /></span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {state.next && state.status !== 'loading' && (
          <button type="button" className="btn btn--secondary btn--sm chat-search__more" onClick={more} disabled={state.status === 'more'} aria-busy={state.status === 'more' || undefined}>
            {state.status === 'more' ? 'Loading…' : 'Show more'}
          </button>
        )}
      </div>
    </section>
  );
}
