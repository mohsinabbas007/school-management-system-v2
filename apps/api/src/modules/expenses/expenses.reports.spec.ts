/**
 * Unit tests for Module 7 — Expenses (pure maths).
 *
 * Report aggregation and status-transition rules are pure functions
 * (expenses.reports.ts); service rules with a mocked Prisma layer live in
 * expenses.service.spec.ts, and full flows against a real database live in
 * test/expenses.e2e-spec.ts.
 */
import {
  aggregateMonthly,
  aggregateYearly,
  isReportable,
  monthRange,
  transitionError,
  yearRange,
  type ReportExpenseRow,
} from './expenses.reports';

function row(overrides: Partial<ReportExpenseRow> = {}): ReportExpenseRow {
  return {
    amountMinor: 10000,
    expenseDate: new Date('2026-12-05T00:00:00.000Z'),
    paymentMethod: 'BANK',
    status: 'PAID',
    categoryId: 'cat-util',
    categoryName: 'Utilities',
    vendorId: 'ven-power',
    vendorName: 'City Power & Water Co.',
    ...overrides,
  };
}

describe('expenses.reports (pure maths)', () => {
  describe('isReportable', () => {
    it('counts APPROVED and PAID expenses in reports', () => {
      expect(isReportable('APPROVED')).toBe(true);
      expect(isReportable('PAID')).toBe(true);
    });

    it('excludes PENDING, REJECTED and VOID expenses from reports', () => {
      expect(isReportable('PENDING')).toBe(false);
      expect(isReportable('REJECTED')).toBe(false);
      expect(isReportable('VOID')).toBe(false);
    });
  });

  describe('monthRange / yearRange', () => {
    it('covers exactly one calendar month, [from, to)', () => {
      const { from, to } = monthRange(2026, 12);
      expect(from.toISOString()).toBe('2026-12-01T00:00:00.000Z');
      expect(to.toISOString()).toBe('2027-01-01T00:00:00.000Z');
    });

    it('covers exactly one calendar year, [from, to)', () => {
      const { from, to } = yearRange(2026);
      expect(from.toISOString()).toBe('2026-01-01T00:00:00.000Z');
      expect(to.toISOString()).toBe('2027-01-01T00:00:00.000Z');
    });
  });

  describe('aggregateMonthly', () => {
    it('totals reportable rows and groups by category, vendor and method', () => {
      const report = aggregateMonthly(2026, 12, [
        row({ amountMinor: 45000 }),
        row({ amountMinor: 12000, categoryId: 'cat-stat', categoryName: 'Stationery', vendorId: 'ven-noor', vendorName: 'Al-Noor Stationery', paymentMethod: 'CASH' }),
        row({ amountMinor: 8000, paymentMethod: 'CASH' }),
      ]);
      expect(report.totalMinor).toBe(65000);
      expect(report.expenseCount).toBe(3);
      expect(report.byCategory).toEqual([
        { categoryId: 'cat-util', categoryName: 'Utilities', totalMinor: 53000, expenseCount: 2 },
        { categoryId: 'cat-stat', categoryName: 'Stationery', totalMinor: 12000, expenseCount: 1 },
      ]);
      expect(report.byVendor).toEqual([
        { vendorId: 'ven-power', vendorName: 'City Power & Water Co.', totalMinor: 53000, expenseCount: 2 },
        { vendorId: 'ven-noor', vendorName: 'Al-Noor Stationery', totalMinor: 12000, expenseCount: 1 },
      ]);
      expect(report.byPaymentMethod).toEqual([
        { method: 'BANK', totalMinor: 45000, expenseCount: 1 },
        { method: 'CASH', totalMinor: 20000, expenseCount: 2 },
      ]);
    });

    it('excludes PENDING, REJECTED and VOID rows from every total', () => {
      const report = aggregateMonthly(2026, 12, [
        row({ amountMinor: 45000, status: 'PAID' }),
        row({ amountMinor: 99999, status: 'PENDING' }),
        row({ amountMinor: 88888, status: 'REJECTED' }),
        row({ amountMinor: 77777, status: 'VOID' }),
        row({ amountMinor: 5000, status: 'APPROVED' }),
      ]);
      expect(report.totalMinor).toBe(50000);
      expect(report.expenseCount).toBe(2);
      expect(report.byCategory).toHaveLength(1);
      expect(report.byCategory[0]?.totalMinor).toBe(50000);
    });

    it('skips vendor-less expenses in the vendor breakdown but counts them in the total', () => {
      const report = aggregateMonthly(2026, 12, [
        row({ amountMinor: 45000 }),
        row({ amountMinor: 3000, vendorId: null, vendorName: null }),
      ]);
      expect(report.totalMinor).toBe(48000);
      expect(report.expenseCount).toBe(2);
      expect(report.byVendor).toHaveLength(1);
    });

    it('returns zero totals for an empty month', () => {
      const report = aggregateMonthly(2026, 12, []);
      expect(report).toEqual({
        year: 2026,
        month: 12,
        totalMinor: 0,
        expenseCount: 0,
        byCategory: [],
        byVendor: [],
        byPaymentMethod: [],
      });
    });
  });

  describe('aggregateYearly', () => {
    it('returns all 12 months, zero-filled, in order', () => {
      const report = aggregateYearly(2026, [
        row({ amountMinor: 45000, expenseDate: new Date('2026-10-05T00:00:00.000Z') }),
        row({ amountMinor: 12000, expenseDate: new Date('2026-12-05T00:00:00.000Z') }),
      ]);
      expect(report.totalMinor).toBe(57000);
      expect(report.expenseCount).toBe(2);
      expect(report.byMonth).toHaveLength(12);
      expect(report.byMonth.map((m) => m.month)).toEqual([
        '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06',
        '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12',
      ]);
      expect(report.byMonth[9]).toEqual({ month: '2026-10', totalMinor: 45000, expenseCount: 1 });
      expect(report.byMonth[10]).toEqual({ month: '2026-11', totalMinor: 0, expenseCount: 0 });
      expect(report.byMonth[11]).toEqual({ month: '2026-12', totalMinor: 12000, expenseCount: 1 });
    });

    it('excludes non-reportable rows from the yearly total too', () => {
      const report = aggregateYearly(2026, [
        row({ amountMinor: 45000, status: 'PAID' }),
        row({ amountMinor: 99999, status: 'VOID' }),
      ]);
      expect(report.totalMinor).toBe(45000);
      expect(report.expenseCount).toBe(1);
    });
  });

  describe('transitionError', () => {
    it('allows PENDING → APPROVED and PENDING → REJECTED', () => {
      expect(transitionError('PENDING', 'APPROVED')).toBeNull();
      expect(transitionError('PENDING', 'REJECTED')).toBeNull();
    });

    it('allows APPROVED → PAID only from APPROVED', () => {
      expect(transitionError('APPROVED', 'PAID')).toBeNull();
      expect(transitionError('PENDING', 'PAID')).toMatch(/Only an approved expense can be marked paid/);
      expect(transitionError('PAID', 'PAID')).toMatch(/Only an approved expense can be marked paid/);
    });

    it('rejects approving or rejecting a non-pending expense', () => {
      expect(transitionError('APPROVED', 'APPROVED')).toMatch(/Only a pending expense can be approved/);
      expect(transitionError('PAID', 'REJECTED')).toMatch(/Only a pending expense can be rejected/);
      expect(transitionError('VOID', 'APPROVED')).toMatch(/Only a pending expense can be approved/);
    });

    it('allows voiding from any status except VOID', () => {
      for (const from of ['PENDING', 'APPROVED', 'REJECTED', 'PAID'] as const) {
        expect(transitionError(from, 'VOID')).toBeNull();
      }
      expect(transitionError('VOID', 'VOID')).toMatch(/already void/);
    });
  });
});
