'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';

/**
 * Shared reason dialog (Phase 4) — like ConfirmDialog, but the action
 * needs an audited reason (void invoice / void expense / void sale /
 * cancel purchase). The reason is required: voids and cancellations are
 * audit-logged with it, so a bare confirm would lose the trail.
 *
 * Accessibility mirrors ConfirmDialog: `role="alertdialog"`, Escape or
 * the overlay cancels, focus moves to the reason field on open.
 */

export interface ReasonOptions {
  title: string;
  description?: string;
  /** Label for the reason field. Defaults to "Reason". */
  reasonLabel?: string;
  /** Label for the confirm button. Defaults to "Confirm". */
  confirmLabel?: string;
  /** Label for the cancel button. Defaults to "Cancel". */
  cancelLabel?: string;
  /** Placeholder for the reason field. */
  reasonPlaceholder?: string;
}

export function ReasonDialog({
  open,
  title,
  description,
  reasonLabel = 'Reason',
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  reasonPlaceholder = 'Why is this being done? (required)',
  busy = false,
  onConfirm,
  onCancel,
}: ReasonOptions & {
  open: boolean;
  busy?: boolean;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
}) {
  const [reason, setReason] = useState('');
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const previouslyFocused = useRef<Element | null>(null);

  useEffect(() => {
    if (!open) return;
    previouslyFocused.current = document.activeElement;
    setReason('');
    reasonRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancel();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (previouslyFocused.current instanceof HTMLElement) {
        previouslyFocused.current.focus();
      }
    };
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="presentation">
      <button
        aria-label="Cancel"
        className="absolute inset-0 bg-black/50"
        onClick={onCancel}
        disabled={busy}
      />
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="reason-dialog-title"
        aria-describedby={description ? 'reason-dialog-description' : undefined}
        className="relative w-full max-w-md rounded-xl border bg-card p-6 text-card-foreground shadow-raised"
      >
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-destructive/10 text-destructive">
            <AlertTriangle className="size-5" />
          </span>
          <div className="min-w-0">
            <h2 id="reason-dialog-title" className="text-lg font-semibold leading-snug">
              {title}
            </h2>
            {description && (
              <p id="reason-dialog-description" className="mt-1 text-sm text-muted-foreground">
                {description}
              </p>
            )}
          </div>
        </div>
        <div className="mt-4 space-y-2">
          <Label htmlFor="reason-dialog-reason">{reasonLabel}</Label>
          <textarea
            id="reason-dialog-reason"
            ref={reasonRef}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={reasonPlaceholder}
            rows={3}
            className="flex min-h-9 w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm outline-none placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring"
          />
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <Button variant="outline" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button
            variant="destructive"
            onClick={() => onConfirm(reason.trim())}
            disabled={busy || reason.trim().length === 0}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

interface PendingReason {
  options: ReasonOptions;
  resolve: (reason: string | null) => void;
}

/**
 * Hook form of the dialog:
 *
 *   const { askReason, dialog } = useReason();
 *   const reason = await askReason({ title: 'Void this invoice?', confirmLabel: 'Void invoice' });
 *   if (reason === null) return; // cancelled
 *   await api.voidInvoice(id, reason);
 */
export function useReason(): { askReason: (options: ReasonOptions) => Promise<string | null>; dialog: ReactNode } {
  const [pending, setPending] = useState<PendingReason | null>(null);

  const askReason = useCallback(
    (options: ReasonOptions) =>
      new Promise<string | null>((resolve) => {
        setPending({ options, resolve });
      }),
    [],
  );

  const close = useCallback(
    (value: string | null) => {
      setPending((current) => {
        if (current) current.resolve(value);
        return null;
      });
    },
    [],
  );

  const handleCancel = useCallback(() => close(null), [close]);
  const handleConfirm = useCallback((reason: string) => close(reason), [close]);

  const dialog = pending ? (
    <ReasonDialog open {...pending.options} onConfirm={handleConfirm} onCancel={handleCancel} />
  ) : null;

  return { askReason, dialog };
}
