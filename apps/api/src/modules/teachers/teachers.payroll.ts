import type { SalaryComponentType } from '@sms/shared';

/**
 * Payroll maths (Module 6) — pure functions, no database access, so they
 * are unit-tested directly (see teachers.payroll.spec.ts).
 *
 * net = base + allowances − deductions − advance recovery
 *
 * - A component is either a fixed amount or a percent of base (never
 *   both — enforced by a CHECK constraint and the service). A percent is
 *   rounded half-up in integer maths: (base * percent + 50) / 100.
 * - Deductions are computed on the base only, never on allowances.
 * - Advance recovery takes each ACTIVE advance in creation order and
 *   recovers min(recoveryPerMonth, remaining balance), but never more
 *   than the payslip can still pay (gross − deductions − recovery so far),
 *   so the net can never go negative.
 * - Money is integer minor units throughout (architecture §5).
 */

export interface PayrollComponentInput {
  name: string;
  type: SalaryComponentType;
  amountMinor: number | null;
  percentOfBase: number | null;
}

export interface PayrollAdvanceInput {
  id: string;
  balanceMinor: number;
  recoveryPerMonthMinor: number;
}

export interface PayrollComponentValue {
  name: string;
  type: SalaryComponentType;
  amountMinor: number;
}

export interface AdvanceRecovery {
  advanceId: string;
  recoveredMinor: number;
}

export interface PayslipComputation {
  baseMinor: number;
  allowances: PayrollComponentValue[];
  deductions: PayrollComponentValue[];
  grossMinor: number;
  deductionsMinor: number;
  advanceRecoveredMinor: number;
  netMinor: number;
  advanceBreakdown: AdvanceRecovery[];
}

/** Half-up percent of a base, in integer minor units. */
export function percentOfBase(baseMinor: number, percent: number): number {
  return Math.floor((baseMinor * percent + 50) / 100);
}

export function componentValue(
  baseMinor: number,
  component: PayrollComponentInput,
): PayrollComponentValue {
  const amountMinor =
    component.amountMinor !== null && component.amountMinor !== undefined
      ? component.amountMinor
      : percentOfBase(baseMinor, component.percentOfBase ?? 0);
  return { name: component.name, type: component.type, amountMinor };
}

export function computePayslip(
  baseMinor: number,
  components: PayrollComponentInput[],
  advances: PayrollAdvanceInput[],
): PayslipComputation {
  const allowances: PayrollComponentValue[] = [];
  const deductions: PayrollComponentValue[] = [];
  for (const component of components) {
    const value = componentValue(baseMinor, component);
    if (value.type === 'ALLOWANCE') allowances.push(value);
    else deductions.push(value);
  }
  const grossMinor = baseMinor + allowances.reduce((sum, c) => sum + c.amountMinor, 0);
  const deductionsMinor = deductions.reduce((sum, c) => sum + c.amountMinor, 0);

  // Advance recovery: in creation order, capped by the remaining balance
  // and by what the payslip can still pay (net must stay >= 0).
  const advanceBreakdown: AdvanceRecovery[] = [];
  let advanceRecoveredMinor = 0;
  for (const advance of advances) {
    const payable = Math.max(0, grossMinor - deductionsMinor - advanceRecoveredMinor);
    const recovered = Math.min(advance.recoveryPerMonthMinor, advance.balanceMinor, payable);
    if (recovered > 0) {
      advanceBreakdown.push({ advanceId: advance.id, recoveredMinor: recovered });
      advanceRecoveredMinor += recovered;
    }
  }

  return {
    baseMinor,
    allowances,
    deductions,
    grossMinor,
    deductionsMinor,
    advanceRecoveredMinor,
    netMinor: grossMinor - deductionsMinor - advanceRecoveredMinor,
    advanceBreakdown,
  };
}
