import Modal from '../Modal.jsx';
import SpotPicker from '../chat/study/SpotPicker.jsx';
import { useAuth } from '../../auth/AuthContext.jsx';
import '../../styles/discover.css';
import '../../styles/chat-study.css';

/**
 * "Link a spot": the chat's SpotPicker (search, Suggested / Saved / Nearby / All, filters) in a
 * dialog. onPick(spot) gets { id, name, category, photo, … }. Spots already linked can't be picked twice.
 */
export default function SpotLinkDialog({ onPick, onClose, taken = [] }) {
  const { user } = useAuth();
  return (
    <Modal title="Link a spot" onClose={onClose} size="md">
      <div className="spot-link-dialog">
        <SpotPicker
          groupId="post"
          me={user}
          postLink={false}
          selectedId={taken[taken.length - 1] || null}
          onPick={(s) => {
            if (!taken.includes(s.id)) onPick({ id: s.id, name: s.name, category: s.category, photo: s.photo || null, isOfficial: !!s.isOfficial });
            onClose();
          }}
        />
      </div>
    </Modal>
  );
}
