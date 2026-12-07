import ChatView from '../chat/ChatView.jsx';

/** The chat for a group you're in (F-Chat's ChatView), imported only here. The back arrow only makes sense on phones. */
export default function ChatSlot({ group, onOpenInfo, onBack, narrow }) {
  return <ChatView groupId={group.id} onOpenInfo={onOpenInfo} onBack={narrow ? onBack : undefined} />;
}
