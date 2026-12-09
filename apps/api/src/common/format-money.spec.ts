/**
 * Unit tests for Phase 2 — Pakistan money formatting.
 *
 * formatMoney is the single shared formatter (web pages, fee receipts,
 * salary slips, inventory invoices). PKR must render with the Rs symbol,
 * en-PK grouping and two fraction digits — Node's ICU data renders PKR
 * with zero fraction digits by default, which would round displayed
 * amounts (Rs 125.50 shown as "Rs 126").
 */
import { formatMoney } from '@sms/shared';

describe('formatMoney (Phase 2 — PKR)', () => {
  it('formats PKR with the Rs symbol and two fraction digits', () => {
    expect(formatMoney(1250000, 'PKR')).toBe('Rs\u00A012,500.00');
    expect(formatMoney(12550, 'PKR')).toBe('Rs\u00A0125.50');
    expect(formatMoney(0, 'PKR')).toBe('Rs\u00A00.00');
  });

  it('keeps the minor-unit precision for paisa amounts', () => {
    expect(formatMoney(1, 'PKR')).toBe('Rs\u00A00.01');
    expect(formatMoney(12099, 'PKR')).toBe('Rs\u00A0120.99');
  });

  it('still formats USD the old way', () => {
    expect(formatMoney(12500, 'USD')).toBe('$125.00');
  });

  it('is case-insensitive on the currency code and falls back to en-US', () => {
    expect(formatMoney(12500, 'pkr')).toBe('Rs\u00A0125.00');
    expect(formatMoney(12500, 'XXX')).toContain('125.00');
  });
});
