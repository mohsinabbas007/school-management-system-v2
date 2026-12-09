import {
  buildWaLink,
  feeReminderWhatsAppMessage,
  reportWhatsAppMessage,
} from '@sms/shared';

/**
 * Phase 8 — WhatsApp is wa.me deep links only (there is no free WhatsApp
 * Business API). These builders produce the prefilled messages used by the
 * student report and the fee-reminder links.
 */
describe('WhatsApp message builders (Phase 8)', () => {
  it('builds a wa.me link from a Pakistani number and returns null without one', () => {
    expect(buildWaLink('+92 300 1234567', 'hello')).toBe('https://wa.me/923001234567?text=hello');
    expect(buildWaLink(null, 'hello')).toBeNull();
    expect(buildWaLink('03001234567', 'hi there')).toBe('https://wa.me/923001234567?text=hi%20there');
  });

  it('builds a fee reminder with the overdue amount and days', () => {
    const msg = feeReminderWhatsAppMessage({
      schoolName: 'Qaid E Azam Model School',
      studentName: 'Ayesha Khan',
      admissionNo: 'QAMS-26-0001',
      overdueMinor: 125000,
      daysOverdue: 12,
      currency: 'PKR',
    });
    expect(msg).toContain('Ayesha Khan');
    expect(msg).toContain('QAMS-26-0001');
    // en-PK renders "Rs" followed by a non-breaking space.
    expect(msg).toMatch(/Rs\s1,250\.00/);
    expect(msg).toContain('12 days overdue');
  });

  it('builds a student-report summary with attendance and outstanding fee', () => {
    const msg = reportWhatsAppMessage({
      schoolName: 'Qaid E Azam Model School',
      studentName: 'Ayesha Khan',
      admissionNo: 'QAMS-26-0001',
      className: 'Class-1',
      sectionName: 'A',
      attendancePercent: 92.5,
      outstandingMinor: 0,
      currency: 'PKR',
    });
    expect(msg).toContain('Ayesha Khan');
    expect(msg).toContain('Class-1 A');
    expect(msg).toContain('Attendance: 92.5%');
    expect(msg).toContain('No outstanding fee.');
  });

  it('omits the attendance line when there is no attendance yet', () => {
    const msg = reportWhatsAppMessage({
      schoolName: 'Qaid E Azam Model School',
      studentName: 'Bilal Ahmed',
      admissionNo: 'QAMS-26-0002',
      className: 'Class-1',
      sectionName: 'A',
      attendancePercent: null,
      outstandingMinor: 50000,
      currency: 'PKR',
    });
    expect(msg).not.toContain('Attendance:');
    expect(msg).toMatch(/Rs\s500\.00/);
  });
});
