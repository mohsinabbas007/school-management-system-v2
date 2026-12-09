import type { ExpenseStatus } from '@sms/shared';

/** Badge colours for an expense status (shared by the expenses pages). */
export function expenseStatusClasses(status: ExpenseStatus): string {
  switch (status) {
    case 'PAID':
      return 'bg-accent/15 text-accent';
    case 'APPROVED':
      return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400';
    case 'PENDING':
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-400';
    case 'REJECTED':
      return 'bg-destructive/10 text-destructive';
    case 'VOID':
      return 'bg-muted text-muted-foreground';
    default:
      return 'bg-muted text-muted-foreground';
  }
}
