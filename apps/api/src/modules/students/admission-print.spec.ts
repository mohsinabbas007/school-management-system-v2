/**
 * Admission print fee summary (Phase 9) — unit tests.
 *
 * The paper admission form shows the monthly fee, the discount (flat amount
 * or percent), the monthly fee after discount, the one-time charges and the
 * total payable on admission. The arithmetic lives in the shared package
 * (`computeAdmissionFeeSummary`) so it is tested here, not in the browser.
 */
import { computeAdmissionFeeSummary } from '@sms/shared';

describe('computeAdmissionFeeSummary', () => {
  it('sums one-time charges and adds the first monthly fee', () => {
    const summary = computeAdmissionFeeSummary({
      monthlyFeeMinor: 17000,
      oneTime: [
        { label: 'Admission Fee', amountMinor: 500000 },
        { label: 'Books Fee', amountMinor: 120000 },
      ],
    });
    expect(summary.discountMinor).toBe(0);
    expect(summary.monthlyAfterDiscount).toBe(17000);
    expect(summary.oneTimeTotal).toBe(620000);
    expect(summary.totalPayableOnAdmission).toBe(637000);
  });

  it('applies a flat discount to the monthly fee only', () => {
    const summary = computeAdmissionFeeSummary({
      monthlyFeeMinor: 17000,
      discountAmountMinor: 2000,
      oneTime: [{ label: 'Admission Fee', amountMinor: 500000 }],
    });
    expect(summary.discountMinor).toBe(2000);
    expect(summary.monthlyAfterDiscount).toBe(15000);
    expect(summary.totalPayableOnAdmission).toBe(515000);
  });

  it('applies a percentage discount to the monthly fee only', () => {
    const summary = computeAdmissionFeeSummary({
      monthlyFeeMinor: 17000,
      discountPercent: 10,
      oneTime: [],
    });
    expect(summary.discountMinor).toBe(1700);
    expect(summary.monthlyAfterDiscount).toBe(15300);
    expect(summary.totalPayableOnAdmission).toBe(15300);
  });

  it('prefers the flat discount when both are given', () => {
    const summary = computeAdmissionFeeSummary({
      monthlyFeeMinor: 17000,
      discountAmountMinor: 1000,
      discountPercent: 50,
      oneTime: [],
    });
    expect(summary.discountMinor).toBe(1000);
    expect(summary.monthlyAfterDiscount).toBe(16000);
  });

  it('never goes below zero when the discount exceeds the fee', () => {
    const summary = computeAdmissionFeeSummary({
      monthlyFeeMinor: 17000,
      discountAmountMinor: 999999,
      oneTime: [],
    });
    expect(summary.monthlyAfterDiscount).toBe(0);
    expect(summary.totalPayableOnAdmission).toBe(0);
  });

  it('returns null totals when the monthly fee is unknown', () => {
    const summary = computeAdmissionFeeSummary({
      monthlyFeeMinor: null,
      oneTime: [{ label: 'Admission Fee', amountMinor: 500000 }],
    });
    expect(summary.monthlyAfterDiscount).toBeNull();
    expect(summary.oneTimeTotal).toBe(500000);
    expect(summary.totalPayableOnAdmission).toBeNull();
  });
});
