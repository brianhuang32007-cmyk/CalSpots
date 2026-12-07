/**
 * Study features for the group chat: spots, locations (once, live, dropped pin), study sessions and
 * polls. Importing this file once (from ChatView) registers the attach-menu items and message cards
 * with ../registry.js; nothing else in the chat needs to know about them.
 *
 * Also exported for the chat to place: <LiveShareBanner me={me} /> (above the message list; renders
 * nothing unless the student is sharing live location).
 */
import { createElement } from 'react';
import { CalendarPlus, ListChecks, MapPin, Navigation } from 'lucide-react';
import '../../../styles/discover.css'; // SpotPhoto styles
import '../../../styles/chat-study.css';
import { registerAttachment, registerCard } from '../registry.js';
import StudyModal from './StudyModal.jsx';
import { SpotAttach, SpotMessageCard } from './SpotMessageCard.jsx';
import LocationShare from './LocationShare.jsx';
import { LiveLocationCard, LiveShareBanner, LocationCard } from './LocationCards.jsx';
import { SessionCard, SessionCreator } from './Sessions.jsx';
import { PollCard, PollCreator } from './Polls.jsx';

export { LiveShareBanner };
export { useLiveShare, stopLiveShare } from './liveShare.js';

/** Group permission createSessions: 'everyone' | 'admins' (covers polls too). DMs have no settings. */
export function canCreateSessions(group) {
  if (!group || group.isDirect) return true;
  if (group.permissions?.createSessions !== 'admins') return true;
  return ['owner', 'admin'].includes(group.myMember?.role || group.role);
}

// Kept for menus that call it before the item is shown; render() checks again in case they don't.
const sessionsAllowed = ({ group }) => canCreateSessions(group);

function NotAllowed({ onClose, what }) {
  return createElement(StudyModal, { title: `Only admins can create ${what}`, onClose, size: 'sm' },
    createElement('p', { className: 'body-14 secondary' }, `In this group, ${what} are created by admins. Ask one of them, or suggest a time in a message.`));
}

const guarded = (Component, what) => (props) =>
  canCreateSessions(props.group) ? createElement(Component, props) : createElement(NotAllowed, { onClose: props.onClose, what });

registerAttachment({ id: 'spot', label: 'Spot', icon: MapPin, order: 30, render: (props) => createElement(SpotAttach, props) });
registerAttachment({ id: 'location', label: 'Location', icon: Navigation, order: 40, render: (props) => createElement(LocationShare, props) });
registerAttachment({ id: 'session', label: 'Study session', icon: CalendarPlus, order: 50, visible: sessionsAllowed, render: guarded(SessionCreator, 'study sessions') });
registerAttachment({ id: 'poll', label: 'Poll', icon: ListChecks, order: 60, visible: sessionsAllowed, render: guarded(PollCreator, 'polls') });

registerCard('spot', SpotMessageCard);
registerCard('location', LocationCard);
registerCard('live_location', LiveLocationCard);
registerCard('session', SessionCard);
registerCard('poll', PollCard);
