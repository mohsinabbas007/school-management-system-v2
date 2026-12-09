import type { InvoiceStatus } from '@sms/shared';

/** Badge colours for an invoice status (shared by the fees pages). */
export function invoiceStatusClasses(status: InvoiceStatus): string {
  switch (status) {
    case 'PAID':
      return 'bg-accent/15 text-accent';
    case 'PARTIALLY_PAID':
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-400';
    case 'OVERDUE':
      return 'bg-destructive/10 text-destructive';
    case 'VOID':
      return 'bg-muted text-muted-foreground';
    default:
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-400';
  }
}
