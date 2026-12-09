/**
 * Results engine unit tests (Module 5) — pure maths, no database.
 * Covers grade derivation at band boundaries, percentages, standard
 * competition ranking with ties, and promotion preview outcomes.
 */
import {
  assignPositions,
  DEFAULT_PROMOTION_RULE,
  evaluatePromotion,
  gradeFor,
  percentOf,
  type PromotionRuleInput,
} from './results.engine';

const BANDS = [
  { minPercent: 90, maxPercent: 100, grade: 'A+', point: 4 },
  { minPercent: 80, maxPercent: 89.99, grade: 'A', point: 4 },
  { minPercent: 70, maxPercent: 79.99, grade: 'B', point: 3 },
  { minPercent: 60, maxPercent: 69.99, grade: 'C', point: 2 },
  { minPercent: 50, maxPercent: 59.99, grade: 'D', point: 1 },
  { minPercent: 40, maxPercent: 49.99, grade: 'E', point: 0.5 },
  { minPercent: 0, maxPercent: 39.99, grade: 'F', point: 0 },
];

describe('results engine', () => {
  describe('percentOf', () => {
    it('computes a percent to 2 decimals', () => {
      expect(percentOf(456, 600)).toBe(76);
      expect(percentOf(1, 3)).toBe(33.33);
      expect(percentOf(0, 100)).toBe(0);
    });

    it('returns 0 when the max is 0', () => {
      expect(percentOf(5, 0)).toBe(0);
    });
  });

  describe('gradeFor', () => {
    it('derives grades at band boundaries', () => {
      expect(gradeFor(100, BANDS)).toBe('A+');
      expect(gradeFor(90, BANDS)).toBe('A+');
      expect(gradeFor(89.99, BANDS)).toBe('A');
      expect(gradeFor(80, BANDS)).toBe('A');
      expect(gradeFor(79.99, BANDS)).toBe('B');
      expect(gradeFor(70, BANDS)).toBe('B');
      expect(gradeFor(69.99, BANDS)).toBe('C');
      expect(gradeFor(60, BANDS)).toBe('C');
      expect(gradeFor(59.99, BANDS)).toBe('D');
      expect(gradeFor(50, BANDS)).toBe('D');
      expect(gradeFor(49.99, BANDS)).toBe('E');
      expect(gradeFor(40, BANDS)).toBe('E');
      expect(gradeFor(39.99, BANDS)).toBe('F');
      expect(gradeFor(0, BANDS)).toBe('F');
    });

    it('returns null outside every band', () => {
      expect(gradeFor(101, BANDS)).toBeNull();
      expect(gradeFor(-1, BANDS)).toBeNull();
    });
  });

  describe('assignPositions', () => {
    it('uses standard competition ranking (1, 2, 2, 4) per class and section', () => {
      const rows = [
        { enrollmentId: 'a', sectionId: 's1', admissionNo: 'ADM-1', totalObtained: 500, coreObtained: 400 },
        { enrollmentId: 'b', sectionId: 's1', admissionNo: 'ADM-2', totalObtained: 480, coreObtained: 380 },
        { enrollmentId: 'c', sectionId: 's2', admissionNo: 'ADM-3', totalObtained: 480, coreObtained: 380 },
        { enrollmentId: 'd', sectionId: 's2', admissionNo: 'ADM-4', totalObtained: 450, coreObtained: 350 },
      ];
      const out = assignPositions(rows);
      const byId = new Map(out.map((o) => [o.enrollmentId, o]));
      expect(byId.get('a')).toEqual({ enrollmentId: 'a', positionInClass: 1, positionInSection: 1 });
      expect(byId.get('b')).toEqual({ enrollmentId: 'b', positionInClass: 2, positionInSection: 2 });
      expect(byId.get('c')).toEqual({ enrollmentId: 'c', positionInClass: 2, positionInSection: 1 });
      expect(byId.get('d')).toEqual({ enrollmentId: 'd', positionInClass: 4, positionInSection: 2 });
    });

    it('breaks a total tie on core-subject marks, then admission number', () => {
      const rows = [
        { enrollmentId: 'x', sectionId: 's1', admissionNo: 'ADM-9', totalObtained: 400, coreObtained: 300 },
        { enrollmentId: 'y', sectionId: 's1', admissionNo: 'ADM-2', totalObtained: 400, coreObtained: 320 },
        { enrollmentId: 'z', sectionId: 's1', admissionNo: 'ADM-1', totalObtained: 400, coreObtained: 300 },
      ];
      const out = assignPositions(rows);
      const byId = new Map(out.map((o) => [o.enrollmentId, o.positionInClass]));
      // y wins on core marks. x and z tie on total AND core, so they
      // share position 2 (admission number only makes the order
      // deterministic — it does not split a genuine tie).
      expect(byId.get('y')).toBe(1);
      expect(byId.get('z')).toBe(2);
      expect(byId.get('x')).toBe(2);
    });

    it('returns empty for an empty class', () => {
      expect(assignPositions([])).toEqual([]);
    });
  });

  describe('evaluatePromotion', () => {
    const rule: PromotionRuleInput = { ...DEFAULT_PROMOTION_RULE };

    it('promotes at exactly the pass mark', () => {
      const out = evaluatePromotion({ overallPercent: 40, failedSubjects: 0, attendancePercent: null, rule });
      expect(out.outcome).toBe('PROMOTE');
      expect(out.isBorderline).toBe(false);
    });

    it('repeats below the pass mark', () => {
      const out = evaluatePromotion({ overallPercent: 39.99, failedSubjects: 0, attendancePercent: null, rule });
      expect(out.outcome).toBe('REPEAT');
      expect(out.reason).toContain('39.99%');
    });

    it('repeats a student with no result', () => {
      const out = evaluatePromotion({ overallPercent: null, failedSubjects: 0, attendancePercent: null, rule });
      expect(out.outcome).toBe('REPEAT');
      expect(out.reason).toContain('No result');
    });

    it('marks a student within 5 points below the line as borderline', () => {
      const out = evaluatePromotion({ overallPercent: 37, failedSubjects: 0, attendancePercent: null, rule });
      expect(out.outcome).toBe('REPEAT');
      expect(out.isBorderline).toBe(true);
      const far = evaluatePromotion({ overallPercent: 30, failedSubjects: 0, attendancePercent: null, rule });
      expect(far.isBorderline).toBe(false);
    });

    it('enforces the failed-subject limit when set', () => {
      const strict: PromotionRuleInput = { ...rule, maxFailedSubjects: 1 };
      const ok = evaluatePromotion({ overallPercent: 65, failedSubjects: 1, attendancePercent: null, rule: strict });
      expect(ok.outcome).toBe('PROMOTE');
      expect(ok.isBorderline).toBe(true); // exactly at the limit
      const over = evaluatePromotion({ overallPercent: 65, failedSubjects: 2, attendancePercent: null, rule: strict });
      expect(over.outcome).toBe('REPEAT');
      expect(over.reason).toContain('2 failed subjects');
    });

    it('enforces the attendance requirement when set', () => {
      const withAttendance: PromotionRuleInput = { ...rule, requireAttendancePercent: 75 };
      const ok = evaluatePromotion({ overallPercent: 80, failedSubjects: 0, attendancePercent: 75, rule: withAttendance });
      expect(ok.outcome).toBe('PROMOTE');
      const low = evaluatePromotion({ overallPercent: 80, failedSubjects: 0, attendancePercent: 74.9, rule: withAttendance });
      expect(low.outcome).toBe('REPEAT');
      expect(low.reason).toContain('attendance');
      const missing = evaluatePromotion({ overallPercent: 80, failedSubjects: 0, attendancePercent: null, rule: withAttendance });
      expect(missing.outcome).toBe('REPEAT');
    });
  });
});
