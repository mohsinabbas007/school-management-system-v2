import type { OnlineTestStatus, QuestionType, TestAttemptStatus } from '@sms/shared';

/** Badge colours for an online test status (shared by the online-tests pages). */
export function onlineTestStatusClasses(status: OnlineTestStatus): string {
  switch (status) {
    case 'ACTIVE':
      return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400';
    case 'SCHEDULED':
      return 'bg-sky-500/15 text-sky-700 dark:text-sky-400';
    case 'CLOSED':
      return 'bg-muted text-muted-foreground';
    case 'DRAFT':
    default:
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-400';
  }
}

/** Badge colours for a test attempt status (shared by the online-tests pages). */
export function testAttemptStatusClasses(status: TestAttemptStatus): string {
  switch (status) {
    case 'SUBMITTED':
      return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400';
    case 'EXPIRED':
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-400';
    case 'IN_PROGRESS':
    default:
      return 'bg-sky-500/15 text-sky-700 dark:text-sky-400';
  }
}

/** Badge colours for a question type (shared by the online-tests pages). */
export function questionTypeClasses(type: QuestionType): string {
  switch (type) {
    case 'MCQ':
      return 'bg-sky-500/15 text-sky-700 dark:text-sky-400';
    case 'TRUE_FALSE':
      return 'bg-violet-500/15 text-violet-700 dark:text-violet-400';
    case 'SHORT':
    default:
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-400';
  }
}

/** Format a duration in seconds as "mm:ss" for the take-page countdown. */
export function formatCountdown(totalSeconds: number): string {
  const seconds = Math.max(0, totalSeconds);
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
}

/** Format an ISO date-time for display (local time, short). */
export function formatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
