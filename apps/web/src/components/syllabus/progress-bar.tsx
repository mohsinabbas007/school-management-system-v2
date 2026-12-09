/**
 * Progress bar for syllabus completion (derived: DONE topics / total topics).
 * Text always accompanies the bar, so progress is never carried by colour alone.
 */
export function ProgressBar({ percent, label }: { percent: number; label?: string }) {
  return (
    <div className="flex items-center gap-2">
      <div
        className="h-2 min-w-24 flex-1 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label ?? `Completion ${percent}%`}
      >
        <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${percent}%` }} />
      </div>
      <span className="w-12 shrink-0 text-right text-xs font-medium tabular-nums">{percent}%</span>
    </div>
  );
}
