import { useEffect, useRef, useState } from 'react';
import { ArrowBigDown, ArrowBigUp } from 'lucide-react';
import { useToast } from '../Toast.jsx';
import { vote } from './postsApi.js';

/**
 * Up and down votes (posts and comments) with the score between them. Optimistic: the number changes at
 * once, the server's answer settles it, and a failure puts it back with a toast.
 * layout: 'column' (thread list) | 'row' (thread page, comments).
 */
export default function VoteControl({ targetType, targetId, score = 0, myVote = 0, allowDown = true, layout = 'column', label = 'this', onChange, disabled = false }) {
  const toast = useToast();
  const [state, setState] = useState({ score, myVote });
  const seq = useRef(0);
  useEffect(() => { setState({ score, myVote }); }, [score, myVote]);

  const cast = async (value) => {
    if (disabled) return;
    const next = state.myVote === value ? 0 : value;
    const before = state;
    const optimistic = { score: state.score - state.myVote + next, myVote: next };
    setState(optimistic);
    const n = ++seq.current;
    try {
      const r = await vote(targetType, targetId, next);
      if (n !== seq.current) return;
      const settled = { score: r?.score ?? optimistic.score, myVote: r?.myVote ?? next };
      setState(settled);
      onChange?.(settled);
    } catch (err) {
      if (n !== seq.current) return;
      setState(before);
      toast(err.status === 429 ? 'You’re voting too fast. Wait a minute and try again.' : err.message || 'Your vote didn’t count. Try again.');
    }
  };

  const up = state.myVote === 1;
  const down = state.myVote === -1;
  return (
    <div className={`vote vote--${layout} ${up ? 'is-up' : ''} ${down ? 'is-down' : ''}`} role="group" aria-label={`Votes for ${label}`}>
      <button type="button" className="vote-btn vote-btn--up" aria-pressed={up} onClick={() => cast(1)} disabled={disabled}
        aria-label={up ? 'Remove upvote' : 'Upvote'} title={up ? 'Remove upvote' : 'Upvote'}>
        <ArrowBigUp aria-hidden="true" />
      </button>
      <span className="vote__score tabular" aria-live="polite">
        <span aria-hidden="true">{state.score.toLocaleString('en-US')}</span>
        <span className="visually-hidden">Score {state.score}</span>
      </span>
      {allowDown && (
        <button type="button" className="vote-btn vote-btn--down" aria-pressed={down} onClick={() => cast(-1)} disabled={disabled}
          aria-label={down ? 'Remove downvote' : 'Downvote'} title={down ? 'Remove downvote' : 'Downvote'}>
          <ArrowBigDown aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
