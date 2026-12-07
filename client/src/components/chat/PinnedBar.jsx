import { useEffect, useState } from 'react';
import { Pin, X } from 'lucide-react';
import { summaryOf } from '../../lib/chatStore.js';

/**
 * The pinned messages, one at a time under the header. Clicking shows that message in the chat and
 * moves on to the next pin, so repeated clicks walk through all of them.
 */
export default function PinnedBar({ pins, canPin, onJump, onUnpin }) {
  const [i, setI] = useState(0);
  useEffect(() => { if (i >= pins.length) setI(0); }, [pins.length, i]);
  if (!pins.length) return null;
  const p = pins[Math.min(i, pins.length - 1)];
  const text = p.text || summaryOf(p);
  return (
    <div className="chat-pinned">
      <button
        type="button"
        className="chat-pinned__main"
        onClick={() => { onJump(p.id); setI((n) => (n + 1) % pins.length); }}
        aria-label={`Pinned message${pins.length > 1 ? ` ${i + 1} of ${pins.length}` : ''} from ${p.sender?.name || 'someone'}: ${text}. Show in chat`}
      >
        <Pin aria-hidden="true" />
        <span className="chat-pinned__text">
          <span className="chat-pinned__label">{pins.length > 1 ? `Pinned ${i + 1} of ${pins.length}` : 'Pinned'}</span>
          <span className="truncate"><span className="medium">{p.sender?.name || 'Someone'}:</span> {text}</span>
        </span>
      </button>
      {canPin && (
        <button type="button" className="chat-x" onClick={() => onUnpin(p)} aria-label="Unpin this message"><X aria-hidden="true" /></button>
      )}
    </div>
  );
}
