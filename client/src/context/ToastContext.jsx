import { createContext, useContext, useState, useCallback, useRef } from 'react';
const ToastContext = createContext(null);

/** Provides toast state and actions to the React component tree. */
export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const idRef = useRef(0);
  const remove = useCallback((id) => {
    setToasts((t) => t.filter((x) => x.id !== id));
  }, []);
  const push = useCallback(
    (toast) => {
      const id = (idRef.current += 1);
      setToasts((t) => [...t, { id, ...toast }]);
      setTimeout(() => remove(id), toast.duration || 4000);
      return id;
    },
    [remove],
  );

  const api = {
    push,
    success: (title, msg) => push({ type: 'success', title, msg }),
    error: (title, msg) => push({ type: 'error', title, msg }),
    info: (title, msg) => push({ type: 'info', title, msg }),
  };

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="toast-wrap">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.type}`} role="status" onClick={() => remove(t.id)}>
            <div style={{ flex: 1 }}>
              <div className="toast-title">{t.title}</div>
              {t.msg && <div className="toast-msg">{t.msg}</div>}
            </div>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

/** Returns the toast actions from the nearest ToastProvider. */
export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}
