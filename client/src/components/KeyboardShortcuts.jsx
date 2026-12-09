import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.jsx';
import Modal from './Modal.jsx';
import { SHORTCUTS } from '../pages/InfoPages.jsx';
import { isOn } from '../lib/features.js';
import { settingsHome } from '../lib/nav.js';

const typing = (el) => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

/** Global shortcuts for signed-in students who leave them on (Settings › Accessibility). */
export default function KeyboardShortcuts() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const pendingG = useRef(0);
  const enabled = !!user && user.settings?.accessibility?.shortcuts !== false;

  useEffect(() => {
    if (!enabled) return undefined;
    const onKey = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target) || document.body.classList.contains('modal-open')) return;
      if (e.key === '?') { e.preventDefault(); setOpen(true); return; }
      if (e.key === '/') {
        const search = document.getElementById('spot-search');
        if (search) { e.preventDefault(); search.focus(); }
        return;
      }
      if (e.key === 'g') { pendingG.current = Date.now(); return; }
      if (Date.now() - pendingG.current < 1200) {
        const to = { d: '/discover', m: '/map', ...(isOn('settings') && { s: settingsHome() }), ...(isOn('profileLinks') && { p: `/u/${user.username}` }) }[e.key];
        pendingG.current = 0;
        if (to) { e.preventDefault(); navigate(to); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled, navigate, user?.username]);

  if (!open) return null;
  return (
    <Modal title="Keyboard shortcuts" onClose={() => setOpen(false)} size="sm">
      <dl className="shortcut-list">
        {SHORTCUTS.map(([k, label]) => (
          <div key={k}><dt>{k.split(' then ').map((p, i) => <span key={p}>{i > 0 && ' then '}<kbd>{p}</kbd></span>)}</dt><dd>{label}</dd></div>
        ))}
      </dl>
      {isOn('settings') && <p className="label-12 secondary">Turn shortcuts off in Settings › Accessibility.</p>}
    </Modal>
  );
}
