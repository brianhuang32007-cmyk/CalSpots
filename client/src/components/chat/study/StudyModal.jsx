import { createPortal } from 'react-dom';
import Modal from '../../Modal.jsx';

/**
 * The app's Modal, rendered into <body> so no chat container (overflow, transforms) can clip it or
 * pull it under the composer. Multi-step dialogs change their title and body instead of stacking
 * a second modal on top.
 */
export default function StudyModal({ className = '', ...props }) {
  return createPortal(
    <div className={`study-modal ${className}`}>
      <Modal {...props} />
    </div>,
    document.body
  );
}
