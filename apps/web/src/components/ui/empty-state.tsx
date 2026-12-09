import type { LucideIcon } from 'lucide-react';
import { Inbox } from 'lucide-react';

/**
 * Shared empty state (Phase 6) — every list page renders the same centred
 * treatment (icon tile, title, description, optional action) instead of
 * each page inventing its own dashed box. Keeps empty lists looking
 * deliberate rather than unfinished.
 */
export function EmptyState({
  icon: Icon = Inbox,
  title,
  description,
  action,
}: {
  icon?: LucideIcon;
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed bg-muted/30 px-4 py-14 text-center">
      <span className="flex size-11 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Icon className="size-5" />
      </span>
      <p className="text-sm font-semibold">{title}</p>
      {description && <p className="max-w-md text-sm text-muted-foreground">{description}</p>}
      {action}
    </div>
  );
}
