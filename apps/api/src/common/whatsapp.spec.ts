/**
 * Unit tests for Phase 7 — WhatsApp (wa.me) deep links.
 *
 * The fee screen and the admission form send messages through wa.me
 * links, not a WhatsApp Business API (there is no such integration).
 * The helpers must normalise Pakistani numbers (03XX… → 92…, strip
 * spaces/dashes/+, tolerate a 00 prefix) and never produce a link for
 * an unusable number — a bad link would open WhatsApp to nowhere.
 */
import {
  admissionWhatsAppMessage,
  buildWaLink,
  feeWhatsAppMessage,
  normalizeWaNumber,
} from '@sms/shared';

describe('normalizeWaNumber (Phase 7)', () => {
  it('converts a Pakistani mobile to international form', () => {
    expect(normalizeWaNumber('0300-1234567')).toBe('923001234567');
    expect(normalizeWaNumber('+92 300 1234567')).toBe('923001234567');
    expect(normalizeWaNumber('0092 300 1234567')).toBe('923001234567');
    expect(normalizeWaNumber('923001234567')).toBe('923001234567');
  });

  it('keeps other international numbers as-is', () => {
    expect(normalizeWaNumber('+966 50 000 0004')).toBe('966500000004');
  });

  it('returns null for anything too short to dial', () => {
    expect(normalizeWaNumber('')).toBeNull();
    expect(normalizeWaNumber('   ')).toBeNull();
    expect(normalizeWaNumber('123')).toBeNull();
    expect(normalizeWaNumber(null)).toBeNull();
    expect(normalizeWaNumber(undefined)).toBeNull();
  });
});

describe('buildWaLink (Phase 7)', () => {
  it('builds a wa.me link with the message URL-encoded', () => {
    const link = buildWaLink('03001234567', 'Hello, fee due.');
    expect(link).toBe('https://wa.me/923001234567?text=Hello%2C%20fee%20due.');
  });

  it('returns null when there is no usable number', () => {
    expect(buildWaLink(null, 'Hello')).toBeNull();
    expect(buildWaLink('123', 'Hello')).toBeNull();
  });
});

describe('feeWhatsAppMessage (Phase 7)', () => {
  it('summarises the month, net payable and outstanding in PKR', () => {
    const msg = feeWhatsAppMessage({
      schoolName: 'Qaid E Azam Model School',
      studentName: 'Ayesha Khan',
      admissionNo: 'ADM-2026-0001',
      periodLabel: '2026-12',
      netPayableMinor: 315000,
      outstandingMinor: 3895000,
      currency: 'PKR',
    });
    expect(msg).toContain('Qaid E Azam Model School');
    expect(msg).toContain('Ayesha Khan');
    expect(msg).toContain('2026-12');
    expect(msg).toContain('Rs');
    expect(msg).toContain('3,150.00');
    expect(msg).toContain('38,950.00');
  });
});

describe('admissionWhatsAppMessage (Phase 7)', () => {
  it('welcomes the admitted student with class and fee when known', () => {
    const msg = admissionWhatsAppMessage({
      schoolName: 'Qaid E Azam Model School',
      studentName: 'Zain Ali',
      admissionNo: 'ADM-2026-0003',
      className: 'Play Group',
      sectionName: 'A',
      monthlyFeeMinor: 315000,
      currency: 'PKR',
    });
    expect(msg).toContain('Zain Ali');
    expect(msg).toContain('ADM-2026-0003');
    expect(msg).toContain('Play Group A');
    expect(msg).toContain('Rs');
  });

  it('omits the fee line when no monthly fee is known', () => {
    const msg = admissionWhatsAppMessage({
      schoolName: 'Qaid E Azam Model School',
      studentName: 'Zain Ali',
      admissionNo: 'ADM-2026-0003',
      className: 'Play Group',
      sectionName: 'A',
      monthlyFeeMinor: 0,
      currency: 'PKR',
    });
    expect(msg).not.toContain('Monthly fee');
  });
});
