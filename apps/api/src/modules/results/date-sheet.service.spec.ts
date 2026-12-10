/**
 * Date sheet overlap predicate (Phase 9) — unit tests.
 *
 * `timesOverlap` decides whether two papers for the same class on the same
 * day clash. It is the pure core of the service's overlap validation (the
 * full validation — date window, exam subjects, duplicates — is covered by
 * the results e2e suite, which runs the real service against Postgres).
 */
import { timesOverlap } from './date-sheet.service';

describe('timesOverlap', () => {
  it('detects a partial overlap', () => {
    expect(timesOverlap('09:00', '11:00', '10:00', '12:00')).toBe(true);
    expect(timesOverlap('10:00', '12:00', '09:00', '11:00')).toBe(true);
  });

  it('detects one paper fully inside another', () => {
    expect(timesOverlap('09:00', '13:00', '10:00', '11:00')).toBe(true);
    expect(timesOverlap('10:00', '11:00', '09:00', '13:00')).toBe(true);
  });

  it('detects identical times', () => {
    expect(timesOverlap('09:00', '11:00', '09:00', '11:00')).toBe(true);
  });

  it('allows back-to-back papers (end == start is not an overlap)', () => {
    expect(timesOverlap('09:00', '11:00', '11:00', '13:00')).toBe(false);
    expect(timesOverlap('11:00', '13:00', '09:00', '11:00')).toBe(false);
  });

  it('allows disjoint papers', () => {
    expect(timesOverlap('09:00', '10:00', '12:00', '13:00')).toBe(false);
    expect(timesOverlap('12:00', '13:00', '09:00', '10:00')).toBe(false);
  });
});
