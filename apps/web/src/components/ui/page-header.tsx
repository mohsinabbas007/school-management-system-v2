import type { ReactNode } from 'react';
import Link from 'next/link';

/**
 * Shared page header (Phase 2 §2) — every page uses the same pattern:
 * optional back link, title, description, and actions on the right.
 * Keeps the title size, spacing and action placement identical
 * across pages instead of each page inventing its own header.
 */
export function PageHeader({
  title,
  description,
  actions,
  backHref,
  backLabel,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  backHref?: string;
  backLabel?: string;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        {backHref && (
          <Link href={backHref} className="text-sm text-accent hover:underline">
            ← {backLabel ?? 'Back'}
          </Link>
        )}
        <h2 className="text-[28px] font-bold leading-tight tracking-tight">{title}</h2>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {/* Phase 5 — header actions are navigation buttons (Fee structures,
          Add student, …) and never belong on paper. The Print button is
          not passed here — it lives in each printable page's own
          no-print row — so hiding this slot in print is safe. */}
      {actions && <div className="no-print flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
