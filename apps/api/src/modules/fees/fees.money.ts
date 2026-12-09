/**
 * Pure money maths for Module 4 — Fees.
 *
 * These functions have no database or framework dependency, so they are
 * unit-tested directly (fees.service.spec.ts). The service calls them
 * inside transactions; the rules are stated once, here:
 *
 * - Money is integer minor units; division rounds half-up (Math.round).
 * - Discounts reduce the invoice BEFORE fines are computed, and are
 *   applied in creation order against the running subtotal.
 * - A late fine is computed on the subtotal (fees − discounts, fines
 *   excluded), only for days past (due date + grace days), and is capped
 *   at maxMinor when the rule sets one.
 * - OVERDUE is derived at read time, never stored: an ISSUED or
 *   PARTIALLY_PAID invoice past its due date with an outstanding balance
 *   is overdue. No nightly job is needed to keep statuses correct.
 */
import type { DiscountType, InvoiceStatus, LateFineType } from '@sms/shared';

export interface DiscountInput {
  id: string;
  type: DiscountType;
  value: number;
  reason: string;
}

export interface DiscountLine {
  discountId: string;
  description: string;
  /** Negative minor amount. */
  amountMinor: number;
}

/**
 * Discount lines for a fee subtotal, applied in the given order against
 * the running subtotal. A FIXED discount never takes the subtotal below
 * zero; a PERCENT discount is value% of the running subtotal.
 */
export function computeDiscountLines(
  subtotalMinor: number,
  discounts: DiscountInput[],
): DiscountLine[] {
  let running = subtotalMinor;
  const lines: DiscountLine[] = [];
  for (const d of discounts) {
    if (running <= 0) break;
    const amount =
      d.type === 'PERCENT' ? -Math.round((running * d.value) / 100) : -Math.min(d.value, running);
    if (amount === 0) continue;
    running += amount;
    lines.push({
      discountId: d.id,
      description: `Discount — ${d.reason}`,
      amountMinor: amount,
    });
  }
  return lines;
}

export interface LateFineRuleInput {
  id: string;
  type: LateFineType;
  value: number;
  graceDays: number;
  maxMinor: number | null;
}

export interface LateFineResult {
  amountMinor: number;
  /** Whole days past the due date (before grace days). */
  daysPastDue: number;
  /** Days the fine actually accrues for (past due date + grace days). */
  daysChargeable: number;
}

/**
 * Fine for one invoice as of `asOf` (both dates YYYY-MM-DD).
 * PERCENT is value% of the subtotal, FIXED is a flat amount once, PER_DAY
 * is value × daysChargeable. Zero when the invoice is not yet past its
 * due date + grace days, or when there is no rule.
 */
export function computeLateFine(
  subtotalMinor: number,
  dueDate: string,
  asOf: string,
  rule: LateFineRuleInput | null,
): LateFineResult {
  const due = new Date(`${dueDate}T00:00:00.000Z`).getTime();
  const asOfMs = new Date(`${asOf}T00:00:00.000Z`).getTime();
  const daysPastDue = Math.max(0, Math.floor((asOfMs - due) / 86_400_000));
  if (!rule || daysPastDue <= rule.graceDays) {
    return { amountMinor: 0, daysPastDue, daysChargeable: 0 };
  }
  const daysChargeable = daysPastDue - rule.graceDays;
  let amount = 0;
  if (rule.type === 'PERCENT') amount = Math.round((subtotalMinor * rule.value) / 100);
  else if (rule.type === 'FIXED') amount = rule.value;
  else amount = rule.value * daysChargeable;
  if (rule.maxMinor !== null && rule.maxMinor !== undefined) {
    amount = Math.min(amount, rule.maxMinor);
  }
  return { amountMinor: amount, daysPastDue, daysChargeable };
}

/** Stored (payment-driven) invoice statuses — OVERDUE is never stored. */
export type StoredInvoiceStatus = 'DRAFT' | 'ISSUED' | 'PARTIALLY_PAID' | 'PAID' | 'VOID';

/**
 * The status a client sees: stored status, except an ISSUED or
 * PARTIALLY_PAID invoice past its due date with an outstanding balance
 * is OVERDUE. Date strings compare lexicographically (YYYY-MM-DD).
 * (An already-OVERDUE stored value passes through unchanged.)
 */
export function deriveInvoiceStatus(
  storedStatus: InvoiceStatus,
  dueDate: string,
  outstandingMinor: number,
  asOf: string,
): InvoiceStatus {
  if (storedStatus === 'VOID' || storedStatus === 'PAID' || storedStatus === 'DRAFT') {
    return storedStatus;
  }
  if (outstandingMinor > 0 && asOf > dueDate) return 'OVERDUE';
  return storedStatus;
}

/** Whole days past a due date as of `asOf` (0 when not overdue). */
export function daysOverdue(dueDate: string, asOf: string): number {
  const due = new Date(`${dueDate}T00:00:00.000Z`).getTime();
  const asOfMs = new Date(`${asOf}T00:00:00.000Z`).getTime();
  return Math.max(0, Math.floor((asOfMs - due) / 86_400_000));
}

/** Sum of POSTED payments. */
export function sumPostedPayments(payments: { amountMinor: number; status: string }[]): number {
  return payments.reduce((sum, p) => (p.status === 'POSTED' ? sum + p.amountMinor : sum), 0);
}

/** Outstanding balance: total minus posted payments, never below zero. */
export function outstandingBalance(totalMinor: number, paidMinor: number): number {
  return Math.max(0, totalMinor - paidMinor);
}

/** Payment-driven stored status from the balance after a payment change. */
export function storedStatusAfterPayment(
  totalMinor: number,
  paidMinor: number,
): 'ISSUED' | 'PARTIALLY_PAID' | 'PAID' {
  const outstanding = outstandingBalance(totalMinor, paidMinor);
  if (outstanding === 0) return 'PAID';
  if (paidMinor > 0) return 'PARTIALLY_PAID';
  return 'ISSUED';
}

/** "YYYY-MM" for a Date (UTC). */
export function periodLabelForDate(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Today as YYYY-MM-DD in a given IANA timezone. */
export function todayInTimezone(timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

/** A Date as YYYY-MM-DD (UTC). */
export function toDateString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Parse a YYYY-MM-DD string as a UTC midnight Date (throws on a bad date). */
export function parseDateString(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`Invalid date: ${value}`);
  }
  const d = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) {
    throw new Error(`Invalid date: ${value}`);
  }
  return d;
}

/** Add whole days to a YYYY-MM-DD date string. */
export function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
