import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation } from 'react-router-dom';
import { MapPinPlus, MessageSquarePlus, Plus } from 'lucide-react';
import Modal from '../Modal.jsx';
import '../../styles/posts.css';

export const POST_OPTIONS = [
  { to: '/post/spot', icon: MapPinPlus, title: 'Study spot', text: 'Add a new place to study' },
  { to: '/post/thread', icon: MessageSquarePlus, title: 'Thread', text: 'Ask a question or find people to study with' },
];

/** The two choices. role "menu" in the popover, a plain list in the sheet and on /post. */
export function PostOptions({ onPick, asMenu = false, itemRef }) {
  return POST_OPTIONS.map(({ to, icon: Icon, title, text }, i) => (
    <Link
      key={to}
      to={to}
      className="post-option"
      role={asMenu ? 'menuitem' : undefined}
      tabIndex={asMenu ? -1 : undefined}
      onClick={onPick}
      ref={i === 0 ? itemRef : undefined}
    >
      <span className="post-option__icon" aria-hidden="true"><Icon /></span>
      <span className="post-option__text">
        <span className="post-option__title">{title}</span>
        <span className="post-option__desc">{text}</span>
      </span>
    </Link>
  ));
}

const narrow = () => window.matchMedia('(max-width: 768px)').matches;

/**
 * "Post" in the sidebar. On a wide screen it opens a small menu under the button; in the phone
 * drawer it opens the same bottom sheet as the floating button.
 */
export function PostButton() {
  const [open, setOpen] = useState(null); // null | 'menu' | 'sheet'
  const btn = useRef(null);
  const close = useCallback((refocus = true) => { setOpen(null); if (refocus) btn.current?.focus(); }, []);
  return (
    <>
      <button
        ref={btn}
        type="button"
        className="btn btn--primary btn--block sidebar__action"
        aria-haspopup={open === 'sheet' ? 'dialog' : 'menu'}
        aria-expanded={!!open}
        onClick={(e) => { if (open) close(false); else setOpen(narrow() ? 'sheet' : 'menu'); btn.current.dataset.kb = e.detail === 0 ? '1' : ''; }}
        onKeyDown={(e) => { if (e.key === 'ArrowDown' && !open && !narrow()) { e.preventDefault(); btn.current.dataset.kb = '1'; setOpen('menu'); } }}
      >
        <Plus aria-hidden="true" />
        Post
      </button>
      {open === 'menu' && <PostMenu anchor={btn.current} onClose={close} focusFirst={btn.current?.dataset.kb === '1'} />}
      {open === 'sheet' && <PostSheet onClose={() => close(false)} />}
    </>
  );
}

function PostMenu({ anchor, onClose, focusFirst }) {
  const ref = useRef(null);
  const first = useRef(null);
  const id = useId();
  const [pos, setPos] = useState(null);

  const place = useCallback(() => {
    const el = ref.current;
    if (!el || !anchor) return;
    const r = anchor.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const left = Math.max(8, Math.min(r.left, vw - w - 8));
    let top = r.bottom + 6;
    if (top + h > vh - 8 && r.top - 6 - h >= 8) top = r.top - 6 - h;
    setPos({ left, top });
  }, [anchor]);
  useLayoutEffect(() => { place(); }, [place]);

  useEffect(() => {
    if (focusFirst) first.current?.focus(); else ref.current?.focus({ preventScroll: true });
    const onDown = (e) => { if (!ref.current?.contains(e.target) && !anchor?.contains(e.target)) onClose(false); };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(true); } };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [anchor, onClose, place, focusFirst]);

  const onKeyDown = (e) => {
    const items = [...ref.current.querySelectorAll('[role="menuitem"]')];
    const i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
    else if (e.key === 'Home') { e.preventDefault(); items[0]?.focus(); }
    else if (e.key === 'End') { e.preventDefault(); items[items.length - 1]?.focus(); }
    else if (e.key === 'Tab') onClose(false);
  };

  return createPortal(
    <div
      ref={ref}
      id={id}
      role="menu"
      aria-label="Post"
      tabIndex={-1}
      className={`post-menu ${pos ? 'is-placed' : ''}`}
      style={pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0 }}
      onKeyDown={onKeyDown}
    >
      <PostOptions asMenu onPick={() => onClose(false)} itemRef={first} />
    </div>,
    document.body
  );
}

export function PostSheet({ onClose }) {
  return (
    <Modal title="Post" onClose={onClose} size="sm">
      <div className="post-options post-options--sheet">
        <PostOptions onPick={onClose} />
      </div>
    </Modal>
  );
}

// Pages where the phone's floating Post button shows. Hidden on the map (it has its own controls and
// list), chats, forms, settings and moderation.
const FAB_PAGES = [/^\/discover\/?$/, /^\/discuss\/?$/, /^\/t\/[^/]+(\/about)?\/?$/, /^\/t\/[^/]+\/posts\/[^/]+(\/comment\/[^/]+)?\/?$/, /^\/saved\/?$/, /^\/friends\/?$/, /^\/groups\/?$/, /^\/search\/?$/, /^\/spots\/[^/]+\/?$/, /^\/u\/[^/]+\/?$/];

/** Does this page show the floating Post button (for a signed-in student)? AppShell pads the page for it. */
export const showsPostFab = (pathname) => FAB_PAGES.some((re) => re.test(pathname));

/**
 * Floating "Post" button for phones (CSS shows it at 768 px and below), bottom right above the
 * safe area. Hides while the student types, so it never sits on top of the keyboard or a text box.
 */
export function PostFab() {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [typing, setTyping] = useState(false);
  const btn = useRef(null);

  useEffect(() => {
    const isField = (el) => el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'submit', 'range', 'file'].includes(el.type)) || el.isContentEditable);
    const onIn = (e) => setTyping(isField(e.target));
    const onOut = () => setTimeout(() => setTyping(isField(document.activeElement)), 0);
    document.addEventListener('focusin', onIn);
    document.addEventListener('focusout', onOut);
    return () => { document.removeEventListener('focusin', onIn); document.removeEventListener('focusout', onOut); };
  }, []);

  if (!showsPostFab(pathname)) return null;
  return (
    <>
      <button
        ref={btn}
        type="button"
        className={`post-fab ${typing ? 'is-hidden' : ''}`}
        aria-label="Post"
        aria-haspopup="dialog"
        aria-expanded={open}
        tabIndex={typing ? -1 : undefined}
        onClick={() => setOpen(true)}
      >
        <Plus aria-hidden="true" />
      </button>
      {open && <PostSheet onClose={() => setOpen(false)} />}
    </>
  );
}
