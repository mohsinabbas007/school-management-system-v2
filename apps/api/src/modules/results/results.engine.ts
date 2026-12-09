/**
 * Results engine — pure functions for the Module 5 maths.
 *
 * Everything here is deterministic and side-effect free so it can be unit
 * tested without a database. The service (results.service.ts) is the only
 * caller: it feeds these functions DB rows and writes their outputs.
 *
 * Rules (architecture §12, §16 and docs/module-5-results.md):
 * - Percent is totalObtained / totalMax × 100, rounded half-up to 2 decimals.
 * - Grades come from the school's configured grading scale bands.
 * - Rankings use standard competition ranking (1, 2, 2, 4): students with
 *   the same total share a position and the next position is skipped.
 *   Ties on total are broken by core-subject total, then admission number
 *   (so the order is deterministic and reproducible).
 * - A subject is "failed" when its percent is below the per-subject
 *   threshold: the rule's minPerSubjectPercent when set, otherwise the
 *   ClassSubject.passMarks of the student's class.
 * - Promotion: overall percent >= minPercent AND failed subjects <=
 *   maxFailedSubjects (when set) AND attendance >= requireAttendancePercent
 *   (when set). A student is borderline when the overall percent is within
 *   5 points below minPercent, or when the failed-subject count is exactly
 *   at the limit.
 */
import { gradeForPercent, type GradeBandInput } from '@sms/shared';

/** Percent to 2 decimal places, half-up (via Number.toFixed). */
export function percentOf(obtained: number, max: number): number {
  if (max <= 0) return 0;
  return Number(((obtained / max) * 100).toFixed(2));
}

/** Grade for a percent from the configured bands (null when no band covers it). */
export function gradeFor(percent: number, bands: GradeBandInput[]): string | null {
  return gradeForPercent(percent, bands)?.grade ?? null;
}

/** One student's totals for one exam, as the ranking needs them. */
export interface RankingInput {
  enrollmentId: string;
  sectionId: string;
  admissionNo: string;
  totalObtained: number;
  /** Sum of marks in core subjects — the tie-break after total. */
  coreObtained: number;
}

export interface RankingOutput {
  enrollmentId: string;
  positionInClass: number;
  positionInSection: number;
}

/**
 * Standard competition ranking (1, 2, 2, 4) per class and per section.
 * Order: totalObtained desc, coreObtained desc, admissionNo asc.
 */
export function assignPositions(rows: RankingInput[]): RankingOutput[] {
  const sorted = [...rows].sort((a, b) => {
    if (b.totalObtained !== a.totalObtained) return b.totalObtained - a.totalObtained;
    if (b.coreObtained !== a.coreObtained) return b.coreObtained - a.coreObtained;
    return a.admissionNo.localeCompare(b.admissionNo);
  });

  const byEnrollment = new Map<string, { positionInClass: number; positionInSection: number }>();

  const assign = (list: RankingInput[], key: 'positionInClass' | 'positionInSection') => {
    let position = 0;
    let previousTotal: number | null = null;
    let previousCore: number | null = null;
    list.forEach((row, index) => {
      if (previousTotal === null || row.totalObtained !== previousTotal || row.coreObtained !== previousCore) {
        position = index + 1;
      }
      const entry = byEnrollment.get(row.enrollmentId) ?? { positionInClass: 0, positionInSection: 0 };
      entry[key] = position;
      byEnrollment.set(row.enrollmentId, entry);
      previousTotal = row.totalObtained;
      previousCore = row.coreObtained;
    });
  };

  assign(sorted, 'positionInClass');
  const bySection = new Map<string, RankingInput[]>();
  for (const row of sorted) {
    const list = bySection.get(row.sectionId) ?? [];
    list.push(row);
    bySection.set(row.sectionId, list);
  }
  for (const list of bySection.values()) assign(list, 'positionInSection');

  return rows.map((row) => ({
    enrollmentId: row.enrollmentId,
    positionInClass: byEnrollment.get(row.enrollmentId)!.positionInClass,
    positionInSection: byEnrollment.get(row.enrollmentId)!.positionInSection,
  }));
}

/** The promotion rule as the engine sees it (null = criterion disabled). */
export interface PromotionRuleInput {
  minPercent: number;
  minPerSubjectPercent: number | null;
  maxFailedSubjects: number | null;
  requireAttendancePercent: number | null;
}

/** Default rule: pass at 40% overall, every other criterion disabled. */
export const DEFAULT_PROMOTION_RULE: PromotionRuleInput = {
  minPercent: 40,
  minPerSubjectPercent: null,
  maxFailedSubjects: null,
  requireAttendancePercent: null,
};

export interface PromotionEvaluationInput {
  /** Null when the student has no result for the deciding exam. */
  overallPercent: number | null;
  failedSubjects: number;
  attendancePercent: number | null;
  rule: PromotionRuleInput;
}

export interface PromotionEvaluation {
  outcome: 'PROMOTE' | 'REPEAT';
  reason: string;
  isBorderline: boolean;
}

export const BORDERLINE_MARGIN = 5;

/**
 * Apply the promotion rule to one student. A student with no result
 * repeats ("No result for the deciding exam") — promotion never happens
 * on missing data.
 */
export function evaluatePromotion(input: PromotionEvaluationInput): PromotionEvaluation {
  const { overallPercent, failedSubjects, attendancePercent, rule } = input;
  if (overallPercent === null) {
    return { outcome: 'REPEAT', reason: 'No result for the deciding exam', isBorderline: false };
  }

  const failures: string[] = [];
  if (overallPercent < rule.minPercent) {
    failures.push(`overall ${overallPercent}% is below the ${rule.minPercent}% pass mark`);
  }
  if (rule.maxFailedSubjects !== null && failedSubjects > rule.maxFailedSubjects) {
    failures.push(
      `${failedSubjects} failed subject${failedSubjects === 1 ? '' : 's'} exceeds the limit of ${rule.maxFailedSubjects}`,
    );
  }
  if (rule.requireAttendancePercent !== null) {
    if (attendancePercent === null) {
      failures.push('no attendance record for the year');
    } else if (attendancePercent < rule.requireAttendancePercent) {
      failures.push(`attendance ${attendancePercent}% is below the required ${rule.requireAttendancePercent}%`);
    }
  }

  const isBorderline =
    (overallPercent >= rule.minPercent - BORDERLINE_MARGIN && overallPercent < rule.minPercent) ||
    (rule.maxFailedSubjects !== null && failedSubjects === rule.maxFailedSubjects && failedSubjects > 0);

  if (failures.length > 0) {
    return { outcome: 'REPEAT', reason: failures.join('; '), isBorderline };
  }
  const parts = [`overall ${overallPercent}% meets the ${rule.minPercent}% pass mark`];
  if (failedSubjects > 0) parts.push(`${failedSubjects} failed subject${failedSubjects === 1 ? '' : 's'}`);
  return { outcome: 'PROMOTE', reason: parts.join('; '), isBorderline };
}
