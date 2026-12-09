import type { LeaveStatus, PayrollRunStatus, PayslipStatus, TeacherStatus } from '@sms/shared';

/** Badge colours for a teacher status (shared by the teachers pages). */
export function teacherStatusClasses(status: TeacherStatus): string {
  switch (status) {
    case 'ACTIVE':
      return 'bg-accent/15 text-accent';
    case 'ON_LEAVE':
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-400';
    case 'LEFT':
      return 'bg-muted text-muted-foreground';
    default:
      return 'bg-muted text-muted-foreground';
  }
}

export function leaveStatusClasses(status: LeaveStatus): string {
  switch (status) {
    case 'APPROVED':
      return 'bg-accent/15 text-accent';
    case 'PENDING':
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-400';
    case 'REJECTED':
      return 'bg-destructive/10 text-destructive';
    case 'CANCELLED':
      return 'bg-muted text-muted-foreground';
    default:
      return 'bg-muted text-muted-foreground';
  }
}

export function payslipStatusClasses(status: PayslipStatus): string {
  switch (status) {
    case 'PAID':
      return 'bg-accent/15 text-accent';
    case 'PARTIAL':
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-400';
    case 'UNPAID':
      return 'bg-destructive/10 text-destructive';
    default:
      return 'bg-muted text-muted-foreground';
  }
}

export function payrollRunStatusClasses(status: PayrollRunStatus): string {
  switch (status) {
    case 'PAID':
      return 'bg-accent/15 text-accent';
    case 'APPROVED':
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-400';
    case 'DRAFT':
      return 'bg-muted text-muted-foreground';
    default:
      return 'bg-muted text-muted-foreground';
  }
}

export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export function monthYearLabel(month: number, year: number): string {
  return `${MONTH_NAMES[month - 1] ?? ''} ${year}`;
}
