import { useState } from 'react';
import { ConfirmDialog } from '../Modal.jsx';
import { useToast } from '../Toast.jsx';
import { firstName, friendsApi } from './friendsApi.js';

/**
 * Remove friend and Block, with their confirmations. Shared by FriendButton's menu and the "…" menu
 * on each row of the Friends list so the wording is the same everywhere.
 *
 * askRemove(person, apply) / askBlock(person, apply): `apply()` updates the screen at once and
 * returns an undo function, which runs if the server says no.
 */
export function useFriendActions() {
  const toast = useToast();
  const [ask, setAsk] = useState(null);

  const run = async ({ kind, person, apply }) => {
    setAsk(null);
    const undo = apply?.();
    const name = firstName(person);
    try {
      if (kind === 'remove') {
        await friendsApi.remove(person.username);
        toast(`Removed ${name} from your friends`);
      } else {
        await friendsApi.block(person.username);
        toast(`Blocked ${name}. You can unblock them in Settings › Privacy.`);
      }
    } catch (err) {
      undo?.();
      toast(err.message || (kind === 'remove' ? `Couldn’t remove ${name}. Try again.` : `Couldn’t block ${name}. Try again.`));
    }
  };

  const name = ask && firstName(ask.person);
  const dialog = ask && (
    ask.kind === 'remove' ? (
      <ConfirmDialog
        title={`Remove ${name} from your friends?`}
        confirmLabel="Remove friend"
        danger
        onConfirm={() => run(ask)}
        onCancel={() => setAsk(null)}
      >
        <p>{name} won’t be notified. You can send a new request later.</p>
      </ConfirmDialog>
    ) : (
      <ConfirmDialog
        title={`Block ${name}?`}
        confirmLabel="Block"
        danger
        onConfirm={() => run(ask)}
        onCancel={() => setAsk(null)}
      >
        <p>
          You and {name} won’t see each other’s profiles, and neither of you will show up in the other’s search
          or suggestions. Their Discussion posts and comments are hidden from you, and yours from them. {name} can’t
          send you friend requests. Any friendship, pending request or follow between you ends, both ways.
        </p>
        <p>Anonymous posts and comments still show, since hiding them would reveal who wrote them.</p>
        <p>{name} isn’t told. You can unblock them any time in Settings › Privacy.</p>
      </ConfirmDialog>
    )
  );

  return {
    askRemove: (person, apply) => setAsk({ kind: 'remove', person, apply }),
    askBlock: (person, apply) => setAsk({ kind: 'block', person, apply }),
    dialog,
  };
}
