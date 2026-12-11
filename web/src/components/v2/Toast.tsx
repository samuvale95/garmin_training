"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastProps {
  message: string;
  action?: ToastAction;
  /** Starts the exit transition (opacity + 12px drop, 240ms). */
  leaving?: boolean;
}

/** One confirmation line at the bottom (mock-up `.toast`), with an optional undo-style
 * action. Enters with a transition from @starting-style (retargets if fired twice). */
export function Toast({ message, action, leaving = false }: ToastProps) {
  return (
    <div className="ui-toast" role="status" aria-live="polite" data-leaving={leaving || undefined}>
      <span>{message}</span>
      {action && (
        <button type="button" className="ui-toast-action" onClick={action.onClick} data-track="toast.action">
          {action.label}
        </button>
      )}
    </div>
  );
}

interface ToastItem {
  id: number;
  message: string;
  action?: ToastAction;
  leaving: boolean;
}

interface ToastApi {
  show: (message: string, options?: { action?: ToastAction; duration?: number }) => void;
  dismiss: () => void;
}

const ToastContext = createContext<ToastApi | null>(null);
const EXIT_MS = 240;

/** One toast at a time; a new one replaces the current. Mounted once in AppShell. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [item, setItem] = useState<ToastItem | null>(null);
  const timers = useRef<number[]>([]);
  const seq = useRef(0);

  const clearTimers = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  };

  const dismiss = useCallback(() => {
    clearTimers();
    setItem((cur) => (cur ? { ...cur, leaving: true } : cur));
    timers.current.push(window.setTimeout(() => setItem(null), EXIT_MS));
  }, []);

  const show = useCallback<ToastApi["show"]>(
    (message, options) => {
      clearTimers();
      seq.current += 1;
      setItem({ id: seq.current, message, action: options?.action, leaving: false });
      timers.current.push(window.setTimeout(dismiss, options?.duration ?? (options?.action ? 6000 : 3500)));
    },
    [dismiss],
  );

  useEffect(() => clearTimers, []);

  const api = useMemo(() => ({ show, dismiss }), [show, dismiss]);
  return (
    <ToastContext.Provider value={api}>
      {children}
      {item && (
        <Toast
          key={item.id}
          message={item.message}
          leaving={item.leaving}
          action={item.action && { label: item.action.label, onClick: () => { item.action?.onClick(); dismiss(); } }}
        />
      )}
    </ToastContext.Provider>
  );
}

/** `const toast = useToast(); toast.show("Check-in salvato.")` */
export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used inside <ToastProvider> (mounted in AppShell)");
  return ctx;
}
