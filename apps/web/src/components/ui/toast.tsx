'use client';

import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Shared toast style (Phase 2 §2) — the only toast in the app. Success and
 * error feedback for mutations (saved, deleted, failed) all look and
 * behave the same: bottom-right stack, auto-dismiss after 5 seconds,
 * dismiss button, `role="status"` (success) / `role="alert"` (error).
 *
 * Usage (any client component inside <ToastProvider>):
 *
 *   const toast = useToast();
 *   toast.success('Fee structure deleted.');
 *   toast.error('Could not delete the fee structure.');
 *
 * Inline page errors (form validation, failed loads) stay as inline
 * Alerts — toasts are for the outcome of an action the user just took.
 */

export type ToastKind = 'success' | 'error';

interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
}

interface ToastApi {
  toast: (kind: ToastKind, message: string) => void;
  success: (message: string) => void;
  error: (message: string) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

const AUTO_DISMISS_MS = 5000;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((t) => t.id !== id));
  }, []);

  const toast = useCallback(
    (kind: ToastKind, message: string) => {
      const id = nextId.current++;
      setToasts((current) => [...current.slice(-2), { id, kind, message }]);
      window.setTimeout(() => dismiss(id), AUTO_DISMISS_MS);
    },
    [dismiss],
  );

  const api: ToastApi = {
    toast,
    success: (message: string) => toast('success', message),
    error: (message: string) => toast('error', message),
  };

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-[min(92vw,22rem)] flex-col gap-2"
      >
        {toasts.map((item) => (
          <div
            key={item.id}
            role={item.kind === 'error' ? 'alert' : 'status'}
            className={cn(
              'pointer-events-auto flex items-start gap-2 rounded-lg border px-3 py-2.5 text-sm shadow-raised',
              item.kind === 'success'
                ? 'border-accent/40 bg-card text-card-foreground'
                : 'border-destructive/40 bg-card text-card-foreground',
            )}
          >
            {item.kind === 'success' ? (
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-accent" />
            ) : (
              <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
            )}
            <span className="min-w-0 flex-1">{item.message}</span>
            <button
              type="button"
              aria-label="Dismiss notification"
              className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground"
              onClick={() => dismiss(item.id)}
            >
              <X className="size-4" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error('useToast must be used inside <ToastProvider>.');
  return api;
}
