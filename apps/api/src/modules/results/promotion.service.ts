import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type Prisma } from '@prisma/client';
import {
  type PromotionDecisionRow,
  type PromotionRunSummary,
  type PublicPromotionRule,
} from '@sms/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import { attendanceSummaryForEnrollment } from './attendance.util';
import {
  DEFAULT_PROMOTION_RULE,
  evaluatePromotion,
  percentOf,
  type PromotionRuleInput,
} from './results.engine';
import type {
  CreatePromotionRuleDto,
  PromotionOverrideDto,
  PromotionPreviewDto,
  UpdatePromotionRuleDto,
} from './dto/results.dto';

type RunRow = Prisma.PromotionRunGetPayload<{
  include: {
    fromYear: true;
    toYear: true;
    fromClass: true;
    toClass: true;
    exam: true;
    decisions: {
      include: { student: true; toClass: true; decidedBy: true; enrollment: { include: { section: true } } };
    };
  };
}>;

function toDateString(value: Date): string {
  return value.toISOString().slice(0, 10);
}

/**
 * Promotion (Module 5): configurable rules, preview-then-confirm runs and
 * manual overrides.
 *
 * - Preview computes decisions without writing any enrolment; confirm
 *   creates the next-year enrolments in one transaction. Confirming a run
 *   twice is a no-op — enrolments are never duplicated (the run's
 *   enrolments are linked via Enrollment.previousEnrollmentId, and a
 *   student who already has an enrolment in the target year is skipped).
 * - Promoted students keep full academic history: previous years'
 *   enrolments and results are untouched; the old enrolment is only
 *   re-marked PROMOTED / REPEATED.
 * - A manual override always requires a reason and is audit-logged.
 * - The default rule is "pass at 40% overall" (architecture §18); every
 *   other criterion is off until an admin sets it.
 */
@Injectable()
export class PromotionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ── Years & rules ─────────────────────────────────────────────────────

  async listAcademicYears(): Promise<
    {
      id: string;
      name: string;
      startDate: string;
      endDate: string;
      isCurrent: boolean;
      status: string;
      terms: { id: string; name: string; sequence: number; startDate: string; endDate: string }[];
    }[]
  > {
    const years = await this.prisma.academicYear.findMany({
      include: { terms: { orderBy: { sequence: 'asc' } } },
      orderBy: { startDate: 'desc' },
    });
    return years.map((y) => ({
      id: y.id,
      name: y.name,
      startDate: toDateString(y.startDate),
      endDate: toDateString(y.endDate),
      isCurrent: y.isCurrent,
      status: y.status,
      terms: y.terms.map((t) => ({
        id: t.id,
        name: t.name,
        sequence: t.sequence,
        startDate: toDateString(t.startDate),
        endDate: toDateString(t.endDate),
      })),
    }));
  }

  private defaultRuleShape(academicYearId: string, classId: string): PublicPromotionRule {
    return {
      id: '',
      academicYearId,
      classId,
      minPercent: DEFAULT_PROMOTION_RULE.minPercent,
      minPerSubjectPercent: null,
      maxFailedSubjects: null,
      requireAttendancePercent: null,
    };
  }

  async getRule(actor: AuthenticatedUser, academicYearId: string, classId: string): Promise<PublicPromotionRule> {
    const rule = await this.prisma.promotionRule.findUnique({
      where: { academicYearId_classId: { academicYearId, classId } },
    });
    if (!rule) return this.defaultRuleShape(academicYearId, classId);
    return {
      id: rule.id,
      academicYearId: rule.academicYearId,
      classId: rule.classId,
      minPercent: Number(rule.minPercent),
      minPerSubjectPercent: rule.minPerSubjectPercent === null ? null : Number(rule.minPerSubjectPercent),
      maxFailedSubjects: rule.maxFailedSubjects,
      requireAttendancePercent:
        rule.requireAttendancePercent === null ? null : Number(rule.requireAttendancePercent),
    };
  }

  async upsertRule(actor: AuthenticatedUser, dto: CreatePromotionRuleDto): Promise<PublicPromotionRule> {
    const classRow = await this.prisma.class.findFirst({
      where: { id: dto.classId, academicYearId: dto.academicYearId, deletedAt: null },
    });
    if (!classRow) throw new NotFoundException('Class not found for this academic year');
    const rule = await this.prisma.promotionRule.upsert({
      where: { academicYearId_classId: { academicYearId: dto.academicYearId, classId: dto.classId } },
      update: {
        minPercent: dto.minPercent,
        minPerSubjectPercent: dto.minPerSubjectPercent ?? null,
        maxFailedSubjects: dto.maxFailedSubjects ?? null,
        requireAttendancePercent: dto.requireAttendancePercent ?? null,
      },
      create: {
        academicYearId: dto.academicYearId,
        classId: dto.classId,
        minPercent: dto.minPercent,
        minPerSubjectPercent: dto.minPerSubjectPercent ?? null,
        maxFailedSubjects: dto.maxFailedSubjects ?? null,
        requireAttendancePercent: dto.requireAttendancePercent ?? null,
        createdById: actor.id,
      },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'PROMOTION_RULE_UPDATED',
      entityType: 'PromotionRule',
      entityId: rule.id,
      after: {
        classId: dto.classId,
        minPercent: dto.minPercent,
        minPerSubjectPercent: dto.minPerSubjectPercent ?? null,
        maxFailedSubjects: dto.maxFailedSubjects ?? null,
        requireAttendancePercent: dto.requireAttendancePercent ?? null,
      },
    });
    return this.getRule(actor, dto.academicYearId, dto.classId);
  }

  async updateRule(
    actor: AuthenticatedUser,
    id: string,
    dto: UpdatePromotionRuleDto,
  ): Promise<PublicPromotionRule> {
    const existing = await this.prisma.promotionRule.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Promotion rule not found');
    const updated = await this.prisma.promotionRule.update({
      where: { id },
      data: {
        minPercent: dto.minPercent,
        minPerSubjectPercent: dto.minPerSubjectPercent,
        maxFailedSubjects: dto.maxFailedSubjects,
        requireAttendancePercent: dto.requireAttendancePercent,
      },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'PROMOTION_RULE_UPDATED',
      entityType: 'PromotionRule',
      entityId: id,
      before: { minPercent: Number(existing.minPercent) },
      after: { minPercent: Number(updated.minPercent) },
    });
    return this.getRule(actor, updated.academicYearId, updated.classId);
  }

  // ── Runs ──────────────────────────────────────────────────────────────

  private serializeRun(run: RunRow, rule: PromotionRuleInput): PromotionRunSummary {
    const decisions: PromotionDecisionRow[] = run.decisions.map((d) => ({
      id: d.id,
      studentId: d.studentId,
      admissionNo: d.student.admissionNo,
      firstName: d.student.firstName,
      lastName: d.student.lastName,
      sectionName: d.enrollment.section.name,
      rollNo: d.enrollment.rollNo,
      outcome: d.outcome,
      toClassId: d.toClassId,
      toClassName: d.toClass?.name ?? null,
      overallPercent: d.overallPercent === null ? null : Number(d.overallPercent),
      grade: d.grade,
      failedSubjects: d.failedSubjects,
      attendancePercent: d.attendancePercent === null ? null : Number(d.attendancePercent),
      isBorderline: d.isBorderline,
      reason: d.reason,
      overrideReason: d.overrideReason,
      decidedByName: d.decidedBy ? `${d.decidedBy.firstName} ${d.decidedBy.lastName}` : null,
    }));
    const promoteCount = decisions.filter(
      (d) => d.outcome === 'PROMOTE' || (d.outcome === 'MANUAL' && d.toClassId === run.toClassId),
    ).length;
    return {
      id: run.id,
      fromYearId: run.fromYearId,
      fromYearName: run.fromYear.name,
      toYearId: run.toYearId,
      toYearName: run.toYear.name,
      fromClassId: run.fromClassId,
      fromClassName: run.fromClass.name,
      toClassId: run.toClassId,
      toClassName: run.toClass?.name ?? null,
      isGraduating: run.toClassId === null,
      examId: run.examId,
      examName: run.exam.name,
      status: run.status,
      rule: {
        id: '',
        academicYearId: run.fromYearId,
        classId: run.fromClassId,
        minPercent: rule.minPercent,
        minPerSubjectPercent: rule.minPerSubjectPercent,
        maxFailedSubjects: rule.maxFailedSubjects,
        requireAttendancePercent: rule.requireAttendancePercent,
      },
      promoteCount,
      repeatCount: decisions.length - promoteCount,
      borderlineCount: decisions.filter((d) => d.isBorderline).length,
      totalCount: decisions.length,
      decisions,
      createdAt: run.createdAt.toISOString(),
      updatedAt: run.updatedAt.toISOString(),
    };
  }

  private async runOr404(id: string): Promise<RunRow> {
    const run = await this.prisma.promotionRun.findUnique({
      where: { id },
      include: {
        fromYear: true,
        toYear: true,
        fromClass: true,
        toClass: true,
        exam: true,
        decisions: {
          include: {
            student: true,
            toClass: true,
            decidedBy: true,
            enrollment: { include: { section: true } },
          },
          orderBy: { student: { admissionNo: 'asc' } },
        },
      },
    });
    if (!run) throw new NotFoundException('Promotion run not found');
    return run;
  }

  private async ruleFor(fromYearId: string, fromClassId: string): Promise<PromotionRuleInput> {
    const rule = await this.prisma.promotionRule.findUnique({
      where: { academicYearId_classId: { academicYearId: fromYearId, classId: fromClassId } },
    });
    if (!rule) return { ...DEFAULT_PROMOTION_RULE };
    return {
      minPercent: Number(rule.minPercent),
      minPerSubjectPercent: rule.minPerSubjectPercent === null ? null : Number(rule.minPerSubjectPercent),
      maxFailedSubjects: rule.maxFailedSubjects,
      requireAttendancePercent:
        rule.requireAttendancePercent === null ? null : Number(rule.requireAttendancePercent),
    };
  }

  /** How many subjects a student failed in the deciding exam. */
  private async failedSubjectCount(
    examId: string,
    enrollmentId: string,
    classId: string,
    rule: PromotionRuleInput,
  ): Promise<number> {
    const exam = await this.prisma.exam.findUniqueOrThrow({
      where: { id: examId },
      include: { subjects: true },
    });
    const [marks, classSubjects] = await Promise.all([
      this.prisma.mark.findMany({ where: { examId, enrollmentId } }),
      this.prisma.classSubject.findMany({
        where: { classId, subjectId: { in: exam.subjects.map((s) => s.subjectId) } },
      }),
    ]);
    let failed = 0;
    for (const es of exam.subjects) {
      const mark = marks.find((m) => m.subjectId === es.subjectId);
      const obtained = mark ? Number(mark.marksObtained) : null;
      // A missing mark for a subject the exam covers counts as failed —
      // the result engine already counts it as 0 towards the total.
      if (obtained === null) {
        failed += 1;
        continue;
      }
      const percent = percentOf(obtained, es.maxMarks);
      const cs = classSubjects.find((c) => c.subjectId === es.subjectId);
      const threshold =
        rule.minPerSubjectPercent ?? (cs ? (cs.passMarks / cs.maxMarks) * 100 : 0);
      if (percent < threshold) failed += 1;
    }
    return failed;
  }

  /**
   * Preview a promotion run. Nothing is written except the run itself
   * and its decisions (status PREVIEW) — no enrolments are created.
   */
  async preview(actor: AuthenticatedUser, dto: PromotionPreviewDto): Promise<PromotionRunSummary> {
    if (dto.fromAcademicYearId === dto.toAcademicYearId) {
      throw new BadRequestException('The target year must be different from the source year');
    }
    const [fromYear, toYear, fromClass, exam] = await Promise.all([
      this.prisma.academicYear.findUnique({ where: { id: dto.fromAcademicYearId } }),
      this.prisma.academicYear.findUnique({ where: { id: dto.toAcademicYearId } }),
      this.prisma.class.findFirst({
        where: { id: dto.fromClassId, academicYearId: dto.fromAcademicYearId, deletedAt: null },
      }),
      this.prisma.exam.findFirst({
        where: { id: dto.examId, academicYearId: dto.fromAcademicYearId },
      }),
    ]);
    if (!fromYear) throw new NotFoundException('Source academic year not found');
    if (!toYear) throw new NotFoundException('Target academic year not found');
    if (!fromClass) throw new NotFoundException('Class not found for the source year');
    if (!exam) throw new NotFoundException('Exam not found for the source year');
    if (exam.status !== 'PUBLISHED') {
      throw new BadRequestException('Promotion can only be decided on a published exam');
    }

    // Promote target: the class one level above in the target year, or
    // null when the source class is the top level (graduating class).
    let toClass: { id: string; name: string } | null = null;
    if (dto.toClassId) {
      toClass = await this.prisma.class.findFirst({
        where: { id: dto.toClassId, academicYearId: dto.toAcademicYearId, deletedAt: null },
      });
      if (!toClass) throw new NotFoundException('Target class not found for the target year');
    } else {
      toClass = await this.prisma.class.findFirst({
        where: { academicYearId: dto.toAcademicYearId, level: fromClass.level + 1, deletedAt: null },
      });
    }
    // Repeat target: the same-level class in the target year — it must
    // exist, otherwise there is nowhere to place repeaters.
    const repeatClass = await this.prisma.class.findFirst({
      where: { academicYearId: dto.toAcademicYearId, level: fromClass.level, deletedAt: null },
    });
    if (!repeatClass) {
      throw new BadRequestException(
        `No ${fromClass.name} class exists in ${toYear.name} — create the target year's classes first`,
      );
    }

    const rule = await this.ruleFor(dto.fromAcademicYearId, dto.fromClassId);
    const enrolments = await this.prisma.enrollment.findMany({
      where: { academicYearId: dto.fromAcademicYearId, classId: dto.fromClassId, status: 'ACTIVE' },
      include: { student: true, section: true },
      orderBy: [{ section: { name: 'asc' } }, { rollNo: 'asc' }, { student: { admissionNo: 'asc' } }],
    });
    const results = await this.prisma.result.findMany({
      where: { examId: dto.examId, enrollmentId: { in: enrolments.map((e) => e.id) } },
    });
    const resultByEnrollment = new Map(results.map((r) => [r.enrollmentId, r]));

    const decisions: Prisma.PromotionDecisionCreateManyInput[] = [];
    for (const enrolment of enrolments) {
      const result = resultByEnrollment.get(enrolment.id);
      const overallPercent = result ? Number(result.percent) : null;
      const failedSubjects = result
        ? await this.failedSubjectCount(dto.examId, enrolment.id, dto.fromClassId, rule)
        : 0;
      let attendancePercent: number | null = null;
      if (rule.requireAttendancePercent !== null) {
        const summary = await attendanceSummaryForEnrollment(
          this.prisma,
          dto.fromAcademicYearId,
          enrolment.id,
          toDateString(fromYear.startDate),
          toDateString(fromYear.endDate),
        );
        attendancePercent = summary.percent;
      }
      const evaluation = evaluatePromotion({
        overallPercent,
        failedSubjects,
        attendancePercent,
        rule,
      });
      const isPromote = evaluation.outcome === 'PROMOTE';
      decisions.push({
        runId: '',
        studentId: enrolment.studentId,
        enrollmentId: enrolment.id,
        outcome: evaluation.outcome,
        toClassId: isPromote ? toClass?.id ?? null : repeatClass.id,
        overallPercent,
        grade: result?.grade ?? null,
        failedSubjects,
        attendancePercent,
        isBorderline: evaluation.isBorderline,
        reason: evaluation.reason,
      });
    }

    const run = await this.prisma.$transaction(async (tx) => {
      const created = await tx.promotionRun.create({
        data: {
          fromYearId: dto.fromAcademicYearId,
          toYearId: dto.toAcademicYearId,
          fromClassId: dto.fromClassId,
          toClassId: toClass?.id ?? null,
          examId: dto.examId,
          status: 'PREVIEW',
          createdById: actor.id,
        },
      });
      if (decisions.length > 0) {
        await tx.promotionDecision.createMany({
          data: decisions.map((d) => ({ ...d, runId: created.id })),
        });
      }
      return created;
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'PROMOTION_RUN_CREATED',
      entityType: 'PromotionRun',
      entityId: run.id,
      after: {
        fromClass: fromClass.name,
        toClass: toClass?.name ?? null,
        students: decisions.length,
        promote: decisions.filter((d) => d.outcome === 'PROMOTE').length,
      },
    });
    return this.serializeRun(await this.runOr404(run.id), rule);
  }

  async getRun(actor: AuthenticatedUser, id: string): Promise<PromotionRunSummary> {
    const run = await this.runOr404(id);
    const rule = await this.ruleFor(run.fromYearId, run.fromClassId);
    return this.serializeRun(run, rule);
  }

  async listRuns(actor: AuthenticatedUser): Promise<PromotionRunSummary[]> {
    const runs = await this.prisma.promotionRun.findMany({
      include: {
        fromYear: true,
        toYear: true,
        fromClass: true,
        toClass: true,
        exam: true,
        decisions: {
          include: {
            student: true,
            toClass: true,
            decidedBy: true,
            enrollment: { include: { section: true } },
          },
          orderBy: { student: { admissionNo: 'asc' } },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    const out: PromotionRunSummary[] = [];
    for (const run of runs) {
      out.push(this.serializeRun(run, await this.ruleFor(run.fromYearId, run.fromClassId)));
    }
    return out;
  }

  /** Manual override of one decision (reason required, audit-logged). */
  async overrideDecision(
    actor: AuthenticatedUser,
    runId: string,
    decisionId: string,
    dto: PromotionOverrideDto,
  ): Promise<PromotionRunSummary> {
    const run = await this.runOr404(runId);
    if (run.status !== 'PREVIEW') {
      throw new BadRequestException('Only a preview run can be changed');
    }
    const decision = run.decisions.find((d) => d.id === decisionId);
    if (!decision) throw new NotFoundException('Promotion decision not found');
    let toClassId: string | null;
    if (dto.toClassId) {
      const target = await this.prisma.class.findFirst({
        where: { id: dto.toClassId, academicYearId: run.toYearId, deletedAt: null },
      });
      if (!target) throw new NotFoundException('Target class not found for the target year');
      toClassId = target.id;
    } else if (dto.outcome === 'PROMOTE') {
      toClassId = run.toClassId;
    } else {
      const repeatClass = await this.prisma.class.findFirst({
        where: { academicYearId: run.toYearId, level: run.fromClass.level, deletedAt: null },
      });
      if (!repeatClass) {
        throw new BadRequestException('No repeat class exists in the target year');
      }
      toClassId = repeatClass.id;
    }
    const before = { outcome: decision.outcome, toClassId: decision.toClassId };
    await this.prisma.promotionDecision.update({
      where: { id: decisionId },
      data: {
        outcome: 'MANUAL',
        toClassId,
        overrideReason: dto.overrideReason.trim(),
        decidedById: actor.id,
      },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'PROMOTION_OVERRIDDEN',
      entityType: 'PromotionDecision',
      entityId: decisionId,
      before,
      after: { outcome: 'MANUAL', intendedOutcome: dto.outcome, toClassId },
      reason: dto.overrideReason.trim(),
    });
    const rule = await this.ruleFor(run.fromYearId, run.fromClassId);
    return this.serializeRun(await this.runOr404(runId), rule);
  }

  /**
   * Confirm a run: create the next-year enrolments in one transaction.
   * Idempotent — confirming an already-confirmed run returns its summary
   * without creating anything, and a student who already has a target-year
   * enrolment (e.g. from another run) is skipped.
   */
  async confirmRun(actor: AuthenticatedUser, runId: string): Promise<PromotionRunSummary> {
    const run = await this.runOr404(runId);
    if (run.status === 'CONFIRMED') {
      const rule = await this.ruleFor(run.fromYearId, run.fromClassId);
      return this.serializeRun(run, rule);
    }
    if (run.status !== 'PREVIEW') {
      throw new BadRequestException('Only a preview run can be confirmed');
    }

    const repeatClass = await this.prisma.class.findFirst({
      where: { academicYearId: run.toYearId, level: run.fromClass.level, deletedAt: null },
    });
    if (!repeatClass) {
      throw new BadRequestException('No repeat class exists in the target year');
    }

    let createdCount = 0;
    let graduatedCount = 0;
    await this.prisma.$transaction(async (tx) => {
      for (const decision of run.decisions) {
        const fromEnrolment = await tx.enrollment.findUniqueOrThrow({
          where: { id: decision.enrollmentId },
        });
        // Already placed in the target year (another run, or a re-confirm
        // after a partial failure) — never duplicate the enrolment.
        const alreadyPlaced = await tx.enrollment.findFirst({
          where: { previousEnrollmentId: decision.enrollmentId },
        });
        const alreadyEnrolled = await tx.enrollment.findFirst({
          where: { studentId: decision.studentId, academicYearId: run.toYearId },
        });
        const toClassId = decision.toClassId;
        const isGraduating = toClassId === null;
        const isPromote =
          decision.outcome === 'PROMOTE' ||
          (decision.outcome === 'MANUAL' && toClassId === run.toClassId);

        if (isGraduating) {
          if (!alreadyEnrolled) {
            await tx.student.update({
              where: { id: decision.studentId },
              data: { status: 'GRADUATED' },
            });
            graduatedCount += 1;
          }
          await tx.enrollment.update({
            where: { id: decision.enrollmentId },
            data: { status: 'PROMOTED' },
          });
          continue;
        }

        if (alreadyPlaced || alreadyEnrolled) {
          await tx.enrollment.update({
            where: { id: decision.enrollmentId },
            data: { status: isPromote ? 'PROMOTED' : 'REPEATED' },
          });
          continue;
        }

        const targetClass = await tx.class.findUniqueOrThrow({ where: { id: toClassId } });
        void targetClass;
        // Same section name in the target class when it exists, else the
        // first section (alphabetically).
        const fromSection = await tx.section.findUniqueOrThrow({
          where: { id: fromEnrolment.sectionId },
        });
        const targetSection =
          (await tx.section.findFirst({
            where: { classId: toClassId, name: fromSection.name, deletedAt: null },
          })) ??
          (await tx.section.findFirst({
            where: { classId: toClassId, deletedAt: null },
            orderBy: { name: 'asc' },
          }));
        if (!targetSection) {
          throw new BadRequestException('The target class has no sections');
        }
        // Keep the roll number when it is free in the target section,
        // otherwise take the next free number.
        let rollNo = fromEnrolment.rollNo;
        if (rollNo !== null) {
          const taken = await tx.enrollment.findFirst({
            where: {
              academicYearId: run.toYearId,
              classId: toClassId,
              sectionId: targetSection.id,
              rollNo,
            },
          });
          if (taken) rollNo = null;
        }
        if (rollNo === null) {
          const maxRoll = await tx.enrollment.aggregate({
            where: {
              academicYearId: run.toYearId,
              classId: toClassId,
              sectionId: targetSection.id,
            },
            _max: { rollNo: true },
          });
          rollNo = (maxRoll._max.rollNo ?? 0) + 1;
        }
        await tx.enrollment.create({
          data: {
            studentId: decision.studentId,
            academicYearId: run.toYearId,
            classId: toClassId,
            sectionId: targetSection.id,
            rollNo,
            status: 'ACTIVE',
            previousEnrollmentId: decision.enrollmentId,
            createdById: actor.id,
          },
        });
        createdCount += 1;
        await tx.enrollment.update({
          where: { id: decision.enrollmentId },
          data: { status: isPromote ? 'PROMOTED' : 'REPEATED' },
        });
      }
      await tx.promotionRun.update({ where: { id: runId }, data: { status: 'CONFIRMED' } });
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'PROMOTION_RUN_CONFIRMED',
      entityType: 'PromotionRun',
      entityId: runId,
      after: { enrolmentsCreated: createdCount, graduated: graduatedCount },
    });
    const rule = await this.ruleFor(run.fromYearId, run.fromClassId);
    return this.serializeRun(await this.runOr404(runId), rule);
  }

  async cancelRun(actor: AuthenticatedUser, runId: string): Promise<PromotionRunSummary> {
    const run = await this.runOr404(runId);
    if (run.status !== 'PREVIEW') {
      throw new BadRequestException('Only a preview run can be cancelled');
    }
    await this.prisma.promotionRun.update({ where: { id: runId }, data: { status: 'CANCELLED' } });
    await this.audit.write({
      actorId: actor.id,
      action: 'PROMOTION_RUN_CANCELLED',
      entityType: 'PromotionRun',
      entityId: runId,
    });
    const rule = await this.ruleFor(run.fromYearId, run.fromClassId);
    return this.serializeRun(await this.runOr404(runId), rule);
  }
}
