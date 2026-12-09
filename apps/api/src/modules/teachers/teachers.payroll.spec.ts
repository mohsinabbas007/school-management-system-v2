/**
 * Unit tests for Module 6 — Teachers & Salaries.
 *
 * Pure payroll maths is tested directly (teachers.payroll.ts); service
 * rules are tested with a mocked Prisma layer (full flows against a real
 * database live in test/teachers.e2e-spec.ts).
 */
import { componentValue, computePayslip, percentOfBase } from './teachers.payroll';

describe('teachers.payroll (pure maths)', () => {
  describe('percentOfBase', () => {
    it('computes a percent of base in minor units', () => {
      expect(percentOfBase(180000, 20)).toBe(36000);
      expect(percentOfBase(180000, 5)).toBe(9000);
    });

    it('rounds half-up', () => {
      // 50% of 999 = 499.5 -> 500.
      expect(percentOfBase(999, 50)).toBe(500);
      // 33% of 100 = 33 exactly.
      expect(percentOfBase(100, 33)).toBe(33);
    });
  });

  describe('componentValue', () => {
    it('uses a fixed amount when set', () => {
      expect(
        componentValue(180000, { name: 'Transport', type: 'ALLOWANCE', amountMinor: 10000, percentOfBase: null }),
      ).toEqual({ name: 'Transport', type: 'ALLOWANCE', amountMinor: 10000 });
    });

    it('derives a percent of base when no fixed amount is set', () => {
      expect(
        componentValue(180000, { name: 'HRA', type: 'ALLOWANCE', amountMinor: null, percentOfBase: 20 }),
      ).toEqual({ name: 'HRA', type: 'ALLOWANCE', amountMinor: 36000 });
    });
  });

  describe('computePayslip', () => {
    const components = [
      { name: 'HRA', type: 'ALLOWANCE' as const, amountMinor: null, percentOfBase: 20 },
      { name: 'Transport', type: 'ALLOWANCE' as const, amountMinor: 10000, percentOfBase: null },
      { name: 'Tax', type: 'DEDUCTION' as const, amountMinor: null, percentOfBase: 5 },
      { name: 'Pension', type: 'DEDUCTION' as const, amountMinor: null, percentOfBase: 3 },
    ];

    it('computes net pay = base + allowances − deductions − advance recovery', () => {
      const result = computePayslip(180000, components, [
        { id: 'a1', balanceMinor: 20000, recoveryPerMonthMinor: 10000 },
      ]);
      // Gross 180000 + 36000 + 10000 = 226000; deductions 9000 + 5400 = 14400;
      // advance 10000; net 226000 − 14400 − 10000 = 201600.
      expect(result.grossMinor).toBe(226000);
      expect(result.deductionsMinor).toBe(14400);
      expect(result.advanceRecoveredMinor).toBe(10000);
      expect(result.netMinor).toBe(201600);
      expect(result.advanceBreakdown).toEqual([{ advanceId: 'a1', recoveredMinor: 10000 }]);
    });

    it('works with no components and no advances', () => {
      const result = computePayslip(150000, [], []);
      expect(result).toMatchObject({
        grossMinor: 150000,
        deductionsMinor: 0,
        advanceRecoveredMinor: 0,
        netMinor: 150000,
        advanceBreakdown: [],
      });
    });

    it('caps recovery at the remaining advance balance', () => {
      const result = computePayslip(150000, [], [
        { id: 'a1', balanceMinor: 4000, recoveryPerMonthMinor: 10000 },
      ]);
      expect(result.advanceRecoveredMinor).toBe(4000);
      expect(result.netMinor).toBe(146000);
      expect(result.advanceBreakdown).toEqual([{ advanceId: 'a1', recoveredMinor: 4000 }]);
    });

    it('recovers multiple advances in order', () => {
      const result = computePayslip(200000, [], [
        { id: 'a1', balanceMinor: 5000, recoveryPerMonthMinor: 5000 },
        { id: 'a2', balanceMinor: 30000, recoveryPerMonthMinor: 10000 },
      ]);
      expect(result.advanceRecoveredMinor).toBe(15000);
      expect(result.advanceBreakdown).toEqual([
        { advanceId: 'a1', recoveredMinor: 5000 },
        { advanceId: 'a2', recoveredMinor: 10000 },
      ]);
    });

    it('never lets recovery take the net below zero', () => {
      // Gross 10000, deductions 8000, advance wants 10000/month.
      const result = computePayslip(10000, [
        { name: 'Tax', type: 'DEDUCTION' as const, amountMinor: 8000, percentOfBase: null },
      ], [{ id: 'a1', balanceMinor: 50000, recoveryPerMonthMinor: 10000 }]);
      expect(result.advanceRecoveredMinor).toBe(2000);
      expect(result.netMinor).toBe(0);
    });

    it('skips an advance with a zero balance', () => {
      const result = computePayslip(150000, [], [
        { id: 'a1', balanceMinor: 0, recoveryPerMonthMinor: 10000 },
      ]);
      expect(result.advanceRecoveredMinor).toBe(0);
      expect(result.advanceBreakdown).toEqual([]);
    });
  });
});
