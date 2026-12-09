import type {
  ExpenseCategoryTotal,
  ExpenseMethodTotal,
  ExpenseMonthlyReport,
  ExpenseMonthTotal,
  ExpenseStatus,
  ExpenseVendorTotal,
  ExpenseYearlyReport,
  PaymentMethod,
} from '@sms/shared';

/**
 * Pure expense maths (Module 7). No Prisma, no Nest — unit-tested directly.
 *
 * Report rule (architecture §8, §14): reports count APPROVED + PAID
 * expenses only — money the school has committed or spent. PENDING,
 * REJECTED and VOID rows never appear in a total. Category/vendor/method
 * totals are derived from the expense rows every time, never stored.
 */

export const REPORTABLE_EXPENSE_STATUSES: ReadonlySet<ExpenseStatus> = new Set([
  'APPROVED',
  'PAID',
]);

export function isReportable(status: ExpenseStatus): boolean {
  return REPORTABLE_EXPENSE_STATUSES.has(status);
}

/** Minimal row shape the aggregation needs (a Prisma Expense with names joined). */
export interface ReportExpenseRow {
  amountMinor: number;
  expenseDate: Date;
  paymentMethod: PaymentMethod;
  status: ExpenseStatus;
  categoryId: string;
  categoryName: string;
  vendorId: string | null;
  vendorName: string | null;
}

/** "YYYY-MM" label for a year/month pair. */
export function monthLabel(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

/** [from, to) UTC bounds of a calendar month (to is exclusive). */
export function monthRange(year: number, month: number): { from: Date; to: Date } {
  return { from: new Date(Date.UTC(year, month - 1, 1)), to: new Date(Date.UTC(year, month, 1)) };
}

/** [from, to) UTC bounds of a calendar year (to is exclusive). */
export function yearRange(year: number): { from: Date; to: Date } {
  return { from: new Date(Date.UTC(year, 0, 1)), to: new Date(Date.UTC(year + 1, 0, 1)) };
}

function byTotalDesc<T extends { totalMinor: number }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => b.totalMinor - a.totalMinor);
}

function groupByCategory(rows: ReportExpenseRow[]): ExpenseCategoryTotal[] {
  const map = new Map<string, ExpenseCategoryTotal>();
  for (const r of rows) {
    const row = map.get(r.categoryId) ?? {
      categoryId: r.categoryId,
      categoryName: r.categoryName,
      totalMinor: 0,
      expenseCount: 0,
    };
    row.totalMinor += r.amountMinor;
    row.expenseCount += 1;
    map.set(r.categoryId, row);
  }
  return byTotalDesc([...map.values()]);
}

function groupByVendor(rows: ReportExpenseRow[]): ExpenseVendorTotal[] {
  const map = new Map<string, ExpenseVendorTotal>();
  for (const r of rows) {
    if (!r.vendorId) continue;
    const row = map.get(r.vendorId) ?? {
      vendorId: r.vendorId,
      vendorName: r.vendorName ?? 'Unknown vendor',
      totalMinor: 0,
      expenseCount: 0,
    };
    row.totalMinor += r.amountMinor;
    row.expenseCount += 1;
    map.set(r.vendorId, row);
  }
  return byTotalDesc([...map.values()]);
}

function groupByMethod(rows: ReportExpenseRow[]): ExpenseMethodTotal[] {
  const map = new Map<PaymentMethod, ExpenseMethodTotal>();
  for (const r of rows) {
    const row = map.get(r.paymentMethod) ?? {
      method: r.paymentMethod,
      totalMinor: 0,
      expenseCount: 0,
    };
    row.totalMinor += r.amountMinor;
    row.expenseCount += 1;
    map.set(r.paymentMethod, row);
  }
  return byTotalDesc([...map.values()]);
}

function groupByMonth(rows: ReportExpenseRow[]): ExpenseMonthTotal[] {
  const map = new Map<string, ExpenseMonthTotal>();
  for (const r of rows) {
    const month = r.expenseDate.toISOString().slice(0, 7);
    const row = map.get(month) ?? { month, totalMinor: 0, expenseCount: 0 };
    row.totalMinor += r.amountMinor;
    row.expenseCount += 1;
    map.set(month, row);
  }
  return [...map.values()].sort((a, b) => a.month.localeCompare(b.month));
}

/** Aggregate reportable rows into a monthly report. */
export function aggregateMonthly(
  year: number,
  month: number,
  rows: ReportExpenseRow[],
): ExpenseMonthlyReport {
  const reportable = rows.filter((r) => isReportable(r.status));
  return {
    year,
    month,
    totalMinor: reportable.reduce((sum, r) => sum + r.amountMinor, 0),
    expenseCount: reportable.length,
    byCategory: groupByCategory(reportable),
    byVendor: groupByVendor(reportable),
    byPaymentMethod: groupByMethod(reportable),
  };
}

/**
 * Aggregate reportable rows into a yearly report. byMonth always has all
 * 12 months (zero-filled) so the dashboard income-vs-expenses chart can
 * consume it directly without filling gaps itself.
 */
export function aggregateYearly(year: number, rows: ReportExpenseRow[]): ExpenseYearlyReport {
  const reportable = rows.filter((r) => isReportable(r.status));
  const byMonthMap = new Map(groupByMonth(reportable).map((m) => [m.month, m]));
  const byMonth: ExpenseMonthTotal[] = [];
  for (let m = 1; m <= 12; m += 1) {
    const label = monthLabel(year, m);
    byMonth.push(byMonthMap.get(label) ?? { month: label, totalMinor: 0, expenseCount: 0 });
  }
  return {
    year,
    totalMinor: reportable.reduce((sum, r) => sum + r.amountMinor, 0),
    expenseCount: reportable.length,
    byMonth,
    byCategory: groupByCategory(reportable),
    byVendor: groupByVendor(reportable),
  };
}

export type ExpenseTransition = 'APPROVED' | 'REJECTED' | 'PAID' | 'VOID';

/**
 * Status-transition rule (architecture §8: PENDING → APPROVED → PAID, or
 * PENDING → REJECTED; VOID is terminal and keeps the history).
 * Returns an error message when the transition is illegal, null when it is
 * allowed. The service turns the message into a 400.
 */
export function transitionError(from: ExpenseStatus, to: ExpenseTransition): string | null {
  switch (to) {
    case 'APPROVED':
      return from === 'PENDING' ? null : `Only a pending expense can be approved (current status: ${from})`;
    case 'REJECTED':
      return from === 'PENDING' ? null : `Only a pending expense can be rejected (current status: ${from})`;
    case 'PAID':
      return from === 'APPROVED'
        ? null
        : `Only an approved expense can be marked paid (current status: ${from})`;
    case 'VOID':
      return from === 'VOID' ? 'This expense is already void' : null;
    default:
      return `Unknown transition to ${to}`;
  }
}
