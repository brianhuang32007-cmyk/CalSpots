import { createContext, useCallback, useContext, useRef, useState } from 'react';
import { X } from 'lucide-react';

const ToastContext = createContext(() => {});

// Lets non-React code (lib/saves.js) raise a toast through the mounted provider.
let globalShow = null;
export const pushToast = (message, opts) => globalShow?.(message, opts);

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id) => setToasts((t) => t.filter((x) => x.id !== id)), []);

  const show = useCallback(
    (message, { duration = 5000 } = {}) => {
      const id = nextId.current++;
      // The same message again (e.g. several quick "Saved") replaces the last one instead of stacking.
      setToasts((t) => [...(t.length && t[t.length - 1].message === message ? t.slice(0, -1) : t).slice(-2), { id, message }]);
      setTimeout(() => dismiss(id), duration);
    },
    [dismiss]
  );

  globalShow = show;

  return (
    <ToastContext.Provider value={show}>
      {children}
      <div className="toast-region" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div className="toast" key={t.id}>
            <span>{t.message}</span>
            <button type="button" className="btn btn--sm" onClick={() => dismiss(t.id)} aria-label="Dismiss">
              <X aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);
