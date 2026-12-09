import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type Prisma } from '@prisma/client';
import {
  gradeForPercent,
  type ClassResults,
  type ExamStatus,
  type FinalResultCardData,
  type GradeBandInput,
  type MarkGridRow,
  type PublicExam,
  type PublicExamSubject,
  type PublicMark,
  type PublicResult,
  type ReportCardData,
  type ResultSubjectRow,
} from '@sms/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import { attendanceSummaryForEnrollment } from './attendance.util';
import {
  assignPositions,
  gradeFor,
  percentOf,
  type RankingInput,
} from './results.engine';
import { ReportCardPdfService } from './report-card-pdf.service';
import type {
  BulkMarkEntryDto,
  ClassResultsQueryDto,
  CorrectMarkDto,
  CreateExamDto,
  ExamQueryDto,
  MarkGridQueryDto,
  SingleMarkEntryDto,
  UpdateExamDto,
} from './dto/results.dto';

const STAFF = ['SUPER_ADMIN', 'ADMIN', 'TEACHER'] as const;

/** Exam with the relations the serializers need. */
type ExamRow = Prisma.ExamGetPayload<{
  include: {
    academicYear: true;
    term: true;
    subjects: { include: { subject: true } };
  };
}>;

type ResultRow = Prisma.ResultGetPayload<{
  include: {
    enrollment: { include: { student: true; class: true; section: true } };
    exam: true;
  };
}>;

export interface BulkMarkResult {
  created: number;
  updated: number;
  errors: { enrollmentId: string; message: string }[];
}

function toDateString(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function isValidDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/**
 * Results (Module 5): exams, mark entry, the results engine, rankings and
 * report cards.
 *
 * Access rules (architecture §13, task brief — the brief wins where the
 * matrix is ambiguous):
 * - Super Admin / Admin: everything.
 * - Teacher: mark entry and corrections only for their own class-subjects
 *   (a ClassSubject they teach, or a section they are class teacher of),
 *   and read results for their own classes.
 * - Accountant: no access to results at all (the matrix's "totals only"
 *   would need a dedicated aggregate endpoint — none is built here).
 * - Student / Parent: only their own results, only once the exam is
 *   PUBLISHED, and never with rankings. Out-of-scope reads are 404, not
 *   403, so existence is not leaked.
 */
@Injectable()
export class ResultsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly reportCardPdf: ReportCardPdfService,
  ) {}

  // ── Scoping helpers ───────────────────────────────────────────────────

  /** Classes a teacher may work in: their sections + subjects they teach. */
  private async teacherClassIds(teacherUserId: string): Promise<string[]> {
    const [sections, subjects] = await Promise.all([
      this.prisma.section.findMany({
        where: { classTeacherId: teacherUserId, deletedAt: null },
        select: { classId: true },
      }),
      this.prisma.classSubject.findMany({
        where: { teacherId: teacherUserId },
        select: { classId: true },
      }),
    ]);
    return [...new Set([...sections.map((s) => s.classId), ...subjects.map((s) => s.classId)])];
  }

  /** Student ids a parent (via guardian link) or a student (self) may see. */
  private async ownStudentIds(actor: AuthenticatedUser): Promise<string[]> {
    if (actor.role === 'PARENT') {
      const links = await this.prisma.studentGuardian.findMany({
        where: { guardian: { userId: actor.id }, student: { deletedAt: null } },
        select: { studentId: true },
      });
      return links.map((l) => l.studentId);
    }
    if (actor.role === 'STUDENT') {
      const student = await this.prisma.student.findFirst({
        where: { userId: actor.id, deletedAt: null },
        select: { id: true },
      });
      return student ? [student.id] : [];
    }
    return [];
  }

  /**
   * 404-not-403: a student/parent asking for another child gets "not
   * found"; a teacher asking for a class that is not theirs likewise.
   */
  private async assertCanReadStudent(
    actor: AuthenticatedUser,
    studentId: string,
    academicYearIds: string[],
  ): Promise<void> {
    if (actor.role === 'SUPER_ADMIN' || actor.role === 'ADMIN') return;
    if (actor.role === 'TEACHER') {
      const classIds = await this.teacherClassIds(actor.id);
      const enrolment = await this.prisma.enrollment.findFirst({
        where: { studentId, academicYearId: { in: academicYearIds }, classId: { in: classIds } },
      });
      if (!enrolment) throw new NotFoundException('Student not found');
      return;
    }
    const own = await this.ownStudentIds(actor);
    if (!own.includes(studentId)) throw new NotFoundException('Student not found');
  }

  /** Whether a teacher may enter/correct marks for this subject in this section. */
  private async canMarkSubject(
    actor: AuthenticatedUser,
    classId: string,
    sectionId: string | null,
    subjectId: string,
  ): Promise<boolean> {
    if (actor.role === 'SUPER_ADMIN' || actor.role === 'ADMIN') return true;
    if (actor.role !== 'TEACHER') return false;
    const [assigned, classTeacher] = await Promise.all([
      this.prisma.classSubject.findUnique({
        where: { classId_subjectId: { classId, subjectId } },
        select: { teacherId: true },
      }),
      sectionId
        ? this.prisma.section.findUnique({ where: { id: sectionId }, select: { classTeacherId: true } })
        : Promise.resolve(null),
    ]);
    if (assigned?.teacherId === actor.id) return true;
    if (classTeacher?.classTeacherId === actor.id) return true;
    // A teacher of any section of the class may mark when the grid is
    // class-wide (no section picked yet).
    if (!sectionId) {
      const anySection = await this.prisma.section.findFirst({
        where: { classId, classTeacherId: actor.id },
        select: { id: true },
      });
      if (anySection) return true;
    }
    return false;
  }

  private async assertCanMark(
    actor: AuthenticatedUser,
    classId: string,
    sectionId: string | null,
    subjectId: string,
  ): Promise<void> {
    if (actor.role !== 'TEACHER') return;
    if (!(await this.canMarkSubject(actor, classId, sectionId, subjectId))) {
      throw new ForbiddenException('You can only enter marks for your own classes and subjects');
    }
  }

  /** The school's grading scale bands (settings row, else the default scale). */
  private async gradeBands(): Promise<GradeBandInput[]> {
    const settings = await this.prisma.schoolSettings.findFirst();
    let scale = settings?.gradingScaleId
      ? await this.prisma.gradingScale.findUnique({
          where: { id: settings.gradingScaleId },
          include: { bands: true },
        })
      : null;
    if (!scale) {
      scale = await this.prisma.gradingScale.findFirst({
        where: { name: 'Default Percentage Scale' },
        include: { bands: true },
      });
    }
    if (!scale) {
      scale = await this.prisma.gradingScale.findFirst({ include: { bands: true } });
    }
    if (!scale) throw new BadRequestException('No grading scale is configured');
    return scale.bands.map((b) => ({
      minPercent: Number(b.minPercent),
      maxPercent: Number(b.maxPercent),
      grade: b.grade,
      point: Number(b.point),
    }));
  }

  // ── Exams ─────────────────────────────────────────────────────────────

  private serializeExam(exam: ExamRow): PublicExam {
    return {
      id: exam.id,
      academicYearId: exam.academicYearId,
      academicYearName: exam.academicYear.name,
      termId: exam.termId,
      termName: exam.term?.name ?? null,
      name: exam.name,
      type: exam.type,
      startDate: toDateString(exam.startDate),
      endDate: toDateString(exam.endDate),
      status: exam.status,
      subjects: exam.subjects.map((s): PublicExamSubject => ({
        id: s.id,
        examId: s.examId,
        subjectId: s.subjectId,
        subjectCode: s.subject.code,
        subjectName: s.subject.name,
        maxMarks: s.maxMarks,
      })),
      createdAt: exam.createdAt.toISOString(),
      updatedAt: exam.updatedAt.toISOString(),
    };
  }

  private async examOr404(id: string): Promise<ExamRow> {
    const exam = await this.prisma.exam.findUnique({
      where: { id },
      include: {
        academicYear: true,
        term: true,
        subjects: { include: { subject: true }, orderBy: { subject: { code: 'asc' } } },
      },
    });
    if (!exam) throw new NotFoundException('Exam not found');
    return exam;
  }

  async createExam(actor: AuthenticatedUser, dto: CreateExamDto): Promise<PublicExam> {
    if (!isValidDate(dto.startDate) || !isValidDate(dto.endDate)) {
      throw new BadRequestException('startDate and endDate must be real dates (YYYY-MM-DD)');
    }
    if (dto.endDate < dto.startDate) {
      throw new BadRequestException('endDate must be on or after startDate');
    }
    const year = await this.prisma.academicYear.findUnique({ where: { id: dto.academicYearId } });
    if (!year) throw new NotFoundException('Academic year not found');
    let term: { id: string } | null = null;
    if (dto.termId) {
      term = await this.prisma.term.findFirst({
        where: { id: dto.termId, academicYearId: dto.academicYearId },
      });
      if (!term) throw new NotFoundException('Term not found for this academic year');
    }
    const exam = await this.prisma.exam.create({
      data: {
        academicYearId: dto.academicYearId,
        termId: dto.termId ?? null,
        name: dto.name.trim(),
        type: dto.type,
        startDate: new Date(`${dto.startDate}T00:00:00.000Z`),
        endDate: new Date(`${dto.endDate}T00:00:00.000Z`),
        status: 'DRAFT',
        createdById: actor.id,
      },
      include: {
        academicYear: true,
        term: true,
        subjects: { include: { subject: true } },
      },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'EXAM_CREATED',
      entityType: 'Exam',
      entityId: exam.id,
      after: { name: exam.name, type: exam.type, status: exam.status },
    });
    return this.serializeExam(exam);
  }

  async listExams(actor: AuthenticatedUser, query: ExamQueryDto): Promise<PublicExam[]> {
    const exams = await this.prisma.exam.findMany({
      where: {
        academicYearId: query.academicYearId,
        termId: query.termId,
        type: query.type,
        status: query.status,
      },
      include: {
        academicYear: true,
        term: true,
        subjects: { include: { subject: true }, orderBy: { subject: { code: 'asc' } } },
      },
      orderBy: [{ startDate: 'desc' }, { name: 'asc' }],
    });
    return exams.map((e) => this.serializeExam(e));
  }

  async getExam(actor: AuthenticatedUser, id: string): Promise<PublicExam> {
    return this.serializeExam(await this.examOr404(id));
  }

  async updateExam(actor: AuthenticatedUser, id: string, dto: UpdateExamDto): Promise<PublicExam> {
    const exam = await this.examOr404(id);
    if (exam.status !== 'DRAFT') {
      throw new BadRequestException('Only a draft exam can be edited — unlock it first');
    }
    if (dto.startDate && !isValidDate(dto.startDate)) {
      throw new BadRequestException('startDate must be a real date (YYYY-MM-DD)');
    }
    if (dto.endDate && !isValidDate(dto.endDate)) {
      throw new BadRequestException('endDate must be a real date (YYYY-MM-DD)');
    }
    const startDate = dto.startDate ?? toDateString(exam.startDate);
    const endDate = dto.endDate ?? toDateString(exam.endDate);
    if (endDate < startDate) throw new BadRequestException('endDate must be on or after startDate');
    if (dto.termId) {
      const term = await this.prisma.term.findFirst({
        where: { id: dto.termId, academicYearId: exam.academicYearId },
      });
      if (!term) throw new NotFoundException('Term not found for this academic year');
    }
    const updated = await this.prisma.exam.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        termId: dto.termId ?? undefined,
        type: dto.type,
        startDate: dto.startDate ? new Date(`${dto.startDate}T00:00:00.000Z`) : undefined,
        endDate: dto.endDate ? new Date(`${dto.endDate}T00:00:00.000Z`) : undefined,
      },
      include: {
        academicYear: true,
        term: true,
        subjects: { include: { subject: true }, orderBy: { subject: { code: 'asc' } } },
      },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'EXAM_UPDATED',
      entityType: 'Exam',
      entityId: id,
      before: { name: exam.name, status: exam.status },
      after: { name: updated.name, type: updated.type },
    });
    return this.serializeExam(updated);
  }

  async deleteExam(actor: AuthenticatedUser, id: string): Promise<void> {
    const exam = await this.examOr404(id);
    if (exam.status !== 'DRAFT') {
      throw new BadRequestException('Only a draft exam can be deleted');
    }
    const markCount = await this.prisma.mark.count({ where: { examId: id } });
    if (markCount > 0) {
      throw new BadRequestException('This exam already has marks — it cannot be deleted');
    }
    await this.prisma.exam.delete({ where: { id } });
    await this.audit.write({
      actorId: actor.id,
      action: 'EXAM_DELETED',
      entityType: 'Exam',
      entityId: id,
      before: { name: exam.name, type: exam.type },
    });
  }

  /**
   * Set which subjects an exam covers. Allowed in DRAFT, and in OPEN for
   * additions / max-marks changes on subjects with no marks yet. Removing
   * a subject that already has marks is refused — marks are never deleted.
   */
  async setExamSubjects(
    actor: AuthenticatedUser,
    examId: string,
    subjectIds: { subjectId: string; maxMarks?: number }[],
  ): Promise<PublicExam> {
    const exam = await this.examOr404(examId);
    if (exam.status === 'LOCKED' || exam.status === 'PUBLISHED') {
      throw new BadRequestException('Subjects cannot be changed once an exam is locked or published');
    }
    const subjectRows = await this.prisma.subject.findMany({
      where: { id: { in: subjectIds.map((s) => s.subjectId) }, deletedAt: null },
    });
    if (subjectRows.length !== subjectIds.length) {
      throw new NotFoundException('One or more subjects were not found');
    }
    const existing = await this.prisma.examSubject.findMany({ where: { examId } });
    const removed = existing.filter((e) => !subjectIds.some((s) => s.subjectId === e.subjectId));
    if (removed.length > 0) {
      const marked = await this.prisma.mark.count({
        where: { examId, subjectId: { in: removed.map((r) => r.subjectId) } },
      });
      if (marked > 0) {
        throw new BadRequestException('Cannot remove a subject that already has marks entered');
      }
    }
    // Changing max marks after marks are entered would invalidate them.
    const changed = existing.filter((e) => {
      const next = subjectIds.find((s) => s.subjectId === e.subjectId);
      return next && next.maxMarks !== undefined && next.maxMarks !== e.maxMarks;
    });
    if (changed.length > 0) {
      const marked = await this.prisma.mark.count({
        where: { examId, subjectId: { in: changed.map((c) => c.subjectId) } },
      });
      if (marked > 0) {
        throw new BadRequestException('Cannot change max marks for a subject that already has marks entered');
      }
    }
    // Default max marks: the class scheme for the exam's year (highest
    // maxMarks among the classes taking the subject), else 100.
    const classSubjects = await this.prisma.classSubject.findMany({
      where: {
        subjectId: { in: subjectIds.map((s) => s.subjectId) },
        class: { academicYearId: exam.academicYearId, deletedAt: null },
      },
      select: { subjectId: true, maxMarks: true },
    });
    const defaultMax = new Map<string, number>();
    for (const cs of classSubjects) {
      defaultMax.set(cs.subjectId, Math.max(defaultMax.get(cs.subjectId) ?? 0, cs.maxMarks));
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.examSubject.deleteMany({ where: { examId, subjectId: { in: removed.map((r) => r.subjectId) } } });
      for (const s of subjectIds) {
        await tx.examSubject.upsert({
          where: { examId_subjectId: { examId, subjectId: s.subjectId } },
          update: { maxMarks: s.maxMarks ?? defaultMax.get(s.subjectId) ?? 100 },
          create: {
            examId,
            subjectId: s.subjectId,
            maxMarks: s.maxMarks ?? defaultMax.get(s.subjectId) ?? 100,
            createdById: actor.id,
          },
        });
      }
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'EXAM_SUBJECTS_UPDATED',
      entityType: 'Exam',
      entityId: examId,
      after: { subjects: subjectIds.map((s) => s.subjectId) },
    });
    return this.serializeExam(await this.examOr404(examId));
  }

  /**
   * Exam lifecycle: DRAFT → OPEN → LOCKED → PUBLISHED, with an audited
   * unlock (LOCKED/PUBLISHED → OPEN) for Admins. Publishing recomputes
   * every result for the exam and marks them PUBLISHED; unlocking returns
   * results to DRAFT so students and parents stop seeing them.
   */
  async transitionExam(
    actor: AuthenticatedUser,
    id: string,
    target: 'OPEN' | 'LOCKED' | 'PUBLISHED',
    reason?: string,
  ): Promise<PublicExam> {
    const exam = await this.examOr404(id);
    const allowed: Record<ExamStatus, ('OPEN' | 'LOCKED' | 'PUBLISHED')[]> = {
      DRAFT: ['OPEN'],
      OPEN: ['LOCKED', 'PUBLISHED'],
      LOCKED: ['OPEN', 'PUBLISHED'],
      PUBLISHED: ['OPEN'],
    };
    if (!allowed[exam.status].includes(target)) {
      throw new BadRequestException(`Cannot move an exam from ${exam.status} to ${target}`);
    }
    if (target === 'OPEN' && (exam.status === 'LOCKED' || exam.status === 'PUBLISHED')) {
      if (!reason || reason.trim().length < 3) {
        throw new BadRequestException('A reason is required to unlock an exam');
      }
    }
    if (target === 'PUBLISHED') {
      const subjectCount = await this.prisma.examSubject.count({ where: { examId: id } });
      if (subjectCount === 0) {
        throw new BadRequestException('Add at least one subject before publishing an exam');
      }
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      if (target === 'PUBLISHED') {
        await this.recomputeExamResults(tx, id);
      }
      const next = await tx.exam.update({
        where: { id },
        data: { status: target },
        include: {
          academicYear: true,
          term: true,
          subjects: { include: { subject: true }, orderBy: { subject: { code: 'asc' } } },
        },
      });
      if (target === 'PUBLISHED') {
        await tx.result.updateMany({ where: { examId: id }, data: { status: 'PUBLISHED' } });
      }
      if (target === 'OPEN' && exam.status === 'PUBLISHED') {
        await tx.result.updateMany({ where: { examId: id }, data: { status: 'DRAFT' } });
      }
      return next;
    });
    const action =
      target === 'OPEN' && (exam.status === 'LOCKED' || exam.status === 'PUBLISHED')
        ? 'EXAM_UNLOCKED'
        : `EXAM_${target}`;
    await this.audit.write({
      actorId: actor.id,
      action,
      entityType: 'Exam',
      entityId: id,
      before: { status: exam.status },
      after: { status: target },
      reason: reason?.trim() || null,
    });
    return this.serializeExam(updated);
  }

  // ── Results engine (service side) ─────────────────────────────────────

  /**
   * Recompute Result rows for the given enrolments of one exam (or all
   * enrolments with marks when none are given) and re-rank the affected
   * classes. Runs inside the caller's transaction. A changed total clears
   * the stored report-card PDF link so the next download regenerates.
   */
  private async recomputeExamResults(
    tx: Prisma.TransactionClient,
    examId: string,
    enrollmentIds?: string[],
  ): Promise<void> {
    const bands = await this.gradeBands();
    const exam = await tx.exam.findUniqueOrThrow({
      where: { id: examId },
      include: { subjects: { include: { subject: true } } },
    });
    const marks = await tx.mark.findMany({
      where: { examId, ...(enrollmentIds ? { enrollmentId: { in: enrollmentIds } } : {}) },
      include: { enrollment: { include: { class: true, section: true } } },
    });
    const enrolmentIds = [...new Set(marks.map((m) => m.enrollmentId))];
    if (enrolmentIds.length === 0) return;

    const affectedClasses = new Set<string>();
    for (const enrollmentId of enrolmentIds) {
      const enrolmentMarks = marks.filter((m) => m.enrollmentId === enrollmentId);
      const firstMark = enrolmentMarks[0];
      if (!firstMark) continue;
      const classId = firstMark.classId;
      affectedClasses.add(classId);
      let totalObtained = 0;
      let totalMax = 0;
      for (const subject of exam.subjects) {
        const mark = enrolmentMarks.find((m) => m.subjectId === subject.subjectId);
        totalMax += subject.maxMarks;
        if (mark) totalObtained += Number(mark.marksObtained);
      }
      const percent = percentOf(totalObtained, totalMax);
      const grade = gradeFor(percent, bands) ?? 'F';
      const existing = await tx.result.findUnique({
        where: { examId_enrollmentId: { examId, enrollmentId } },
      });
      const totalsChanged =
        !existing ||
        Number(existing.totalObtained) !== totalObtained ||
        Number(existing.totalMax) !== totalMax;
      await tx.result.upsert({
        where: { examId_enrollmentId: { examId, enrollmentId } },
        update: {
          totalObtained,
          totalMax,
          percent,
          grade,
          ...(totalsChanged && existing?.reportCardFileId ? { reportCardFileId: null } : {}),
        },
        create: {
          examId,
          enrollmentId,
          totalObtained,
          totalMax,
          percent,
          grade,
          status: exam.status === 'PUBLISHED' ? 'PUBLISHED' : 'DRAFT',
        },
      });
    }
    // Re-rank every affected class (positions are per class and per section).
    for (const classId of affectedClasses) {
      const results = await tx.result.findMany({
        where: { examId, enrollment: { classId } },
        include: { enrollment: true },
      });
      const resultMarks = await tx.mark.findMany({
        where: { examId, enrollmentId: { in: results.map((r) => r.enrollmentId) } },
        include: { classSubject: { include: { subject: true } } },
      });
      // Admission number is the deterministic tie-break — load it once.
      const students = await tx.enrollment.findMany({
        where: { id: { in: results.map((r) => r.enrollmentId) } },
        include: { student: { select: { admissionNo: true } } },
      });
      const admissionByEnrollment = new Map(
        students.map((s) => [s.id, s.student.admissionNo]),
      );
      const inputs: RankingInput[] = results.map((r) => ({
        enrollmentId: r.enrollmentId,
        sectionId: r.enrollment.sectionId,
        admissionNo: admissionByEnrollment.get(r.enrollmentId) ?? r.enrollmentId,
        totalObtained: Number(r.totalObtained),
        coreObtained: resultMarks
          .filter((m) => m.enrollmentId === r.enrollmentId && m.classSubject.subject.isCore)
          .reduce((sum, m) => sum + Number(m.marksObtained), 0),
      }));
      const positions = assignPositions(inputs);
      for (const position of positions) {
        const result = results.find((r) => r.enrollmentId === position.enrollmentId);
        if (!result) continue;
        await tx.result.update({
          where: { id: result.id },
          data: {
            positionInClass: position.positionInClass,
            positionInSection: position.positionInSection,
          },
        });
      }
    }
  }

  /** Subject breakdown for one enrolment in one exam (marks + derived grade). */
  private async resultSubjectRows(
    examId: string,
    enrollmentId: string,
    classId: string,
    bands: GradeBandInput[],
  ): Promise<ResultSubjectRow[]> {
    const exam = await this.prisma.exam.findUniqueOrThrow({
      where: { id: examId },
      include: { subjects: { include: { subject: true } } },
    });
    const [marks, classSubjects] = await Promise.all([
      this.prisma.mark.findMany({ where: { examId, enrollmentId } }),
      this.prisma.classSubject.findMany({
        where: { classId, subjectId: { in: exam.subjects.map((s) => s.subjectId) } },
      }),
    ]);
    const passBySubject = new Map(
      classSubjects.map((cs) => [cs.subjectId, cs.maxMarks > 0 ? (cs.passMarks / cs.maxMarks) * 100 : 0]),
    );
    return exam.subjects.map((es) => {
      const mark = marks.find((m) => m.subjectId === es.subjectId);
      const obtained = mark ? Number(mark.marksObtained) : null;
      const percent = obtained === null ? null : percentOf(obtained, es.maxMarks);
      const grade = percent === null ? null : gradeFor(percent, bands);
      const threshold = passBySubject.get(es.subjectId) ?? 0;
      return {
        subjectId: es.subjectId,
        subjectCode: es.subject.code,
        subjectName: es.subject.name,
        isCore: es.subject.isCore,
        maxMarks: es.maxMarks,
        marksObtained: obtained,
        isAbsent: mark?.isAbsent ?? false,
        percent,
        grade,
        passed: percent === null ? null : percent >= threshold,
      };
    });
  }

  private serializeResult(
    result: ResultRow,
    subjects: ResultSubjectRow[],
    includePositions: boolean,
  ): PublicResult {
    const e = result.enrollment;
    return {
      id: result.id,
      examId: result.examId,
      examName: result.exam.name,
      examType: result.exam.type,
      studentId: e.studentId,
      admissionNo: e.student.admissionNo,
      firstName: e.student.firstName,
      lastName: e.student.lastName,
      className: e.class.name,
      sectionName: e.section.name,
      rollNo: e.rollNo,
      totalObtained: Number(result.totalObtained),
      totalMax: Number(result.totalMax),
      percent: Number(result.percent),
      grade: result.grade,
      positionInClass: includePositions ? result.positionInClass : null,
      positionInSection: includePositions ? result.positionInSection : null,
      status: result.status,
      hasReportCard: result.reportCardFileId !== null,
      subjects,
    };
  }

  // ── Mark entry ────────────────────────────────────────────────────────

  async getMarkGrid(
    actor: AuthenticatedUser,
    examId: string,
    query: MarkGridQueryDto,
  ): Promise<{ exam: PublicExam; rows: MarkGridRow[] }> {
    const exam = await this.examOr404(examId);
    const examSubject = exam.subjects.find((s) => s.subjectId === query.subjectId);
    if (!examSubject) {
      throw new BadRequestException('This subject is not part of the exam');
    }
    const classRow = await this.prisma.class.findFirst({
      where: { id: query.classId, academicYearId: exam.academicYearId, deletedAt: null },
    });
    if (!classRow) throw new NotFoundException('Class not found for this exam');
    if (query.sectionId) {
      const section = await this.prisma.section.findFirst({
        where: { id: query.sectionId, classId: query.classId, deletedAt: null },
      });
      if (!section) throw new NotFoundException('Section not found');
    }
    if (actor.role === 'TEACHER') {
      await this.assertCanMark(actor, query.classId, query.sectionId ?? null, query.subjectId);
    }
    const enrolments = await this.prisma.enrollment.findMany({
      where: {
        academicYearId: exam.academicYearId,
        classId: query.classId,
        ...(query.sectionId ? { sectionId: query.sectionId } : {}),
        status: 'ACTIVE',
      },
      include: { student: true, section: true },
      orderBy: [{ section: { name: 'asc' } }, { rollNo: 'asc' }, { student: { admissionNo: 'asc' } }],
    });
    const marks = await this.prisma.mark.findMany({
      where: {
        examId,
        classId: query.classId,
        subjectId: query.subjectId,
        enrollmentId: { in: enrolments.map((e) => e.id) },
      },
      include: { enteredBy: true },
    });
    const bands = await this.gradeBands();
    const rows: MarkGridRow[] = enrolments.map((e) => {
      const mark = marks.find((m) => m.enrollmentId === e.id);
      const obtained = mark ? Number(mark.marksObtained) : null;
      const percent = obtained === null ? null : percentOf(obtained, examSubject.maxMarks);
      const publicMark: PublicMark | null = mark
        ? {
            id: mark.id,
            examId: mark.examId,
            enrollmentId: mark.enrollmentId,
            classId: mark.classId,
            subjectId: mark.subjectId,
            marksObtained: obtained,
            maxMarks: examSubject.maxMarks,
            isAbsent: mark.isAbsent,
            grade: percent === null ? null : gradeFor(percent, bands),
            percent,
            enteredByName: `${mark.enteredBy.firstName} ${mark.enteredBy.lastName}`,
            updatedAt: mark.updatedAt.toISOString(),
          }
        : null;
      return {
        enrollmentId: e.id,
        studentId: e.studentId,
        admissionNo: e.student.admissionNo,
        firstName: e.student.firstName,
        lastName: e.student.lastName,
        rollNo: e.rollNo,
        sectionName: e.section.name,
        mark: publicMark,
      };
    });
    return { exam: this.serializeExam(exam), rows };
  }

  /**
   * Bulk mark entry (grid save). Valid rows are upserted in one
   * transaction and their results recomputed; invalid rows are reported
   * per row and do not block the valid ones.
   */
  async enterMarksBulk(
    actor: AuthenticatedUser,
    examId: string,
    dto: BulkMarkEntryDto,
  ): Promise<BulkMarkResult> {
    const exam = await this.examOr404(examId);
    if (exam.status !== 'OPEN') {
      throw new BadRequestException('Marks can only be entered while the exam is open');
    }
    const examSubject = exam.subjects.find((s) => s.subjectId === dto.subjectId);
    if (!examSubject) {
      throw new BadRequestException('This subject is not part of the exam');
    }
    const classRow = await this.prisma.class.findFirst({
      where: { id: dto.classId, academicYearId: exam.academicYearId, deletedAt: null },
    });
    if (!classRow) throw new NotFoundException('Class not found for this exam');
    await this.assertCanMark(actor, dto.classId, null, dto.subjectId);

    const errors: BulkMarkResult['errors'] = [];
    const valid: { enrollmentId: string; marksObtained: number; isAbsent: boolean }[] = [];
    const seen = new Set<string>();
    const enrolments = await this.prisma.enrollment.findMany({
      where: {
        id: { in: dto.entries.map((e) => e.enrollmentId) },
        academicYearId: exam.academicYearId,
        classId: dto.classId,
        status: 'ACTIVE',
      },
      select: { id: true, sectionId: true },
    });
    const enrolmentById = new Map(enrolments.map((e) => [e.id, e]));
    // A teacher who is not the subject teacher may only enter marks for
    // sections they are class teacher of — load those sections once.
    let subjectTeacherId: string | null | undefined;
    let ownSectionIds: Set<string> | null = null;
    if (actor.role === 'TEACHER') {
      const subjectTeacher = await this.prisma.classSubject.findUnique({
        where: { classId_subjectId: { classId: dto.classId, subjectId: dto.subjectId } },
        select: { teacherId: true },
      });
      subjectTeacherId = subjectTeacher?.teacherId;
      if (subjectTeacherId !== actor.id) {
        const sections = await this.prisma.section.findMany({
          where: { classId: dto.classId, classTeacherId: actor.id, deletedAt: null },
          select: { id: true },
        });
        ownSectionIds = new Set(sections.map((s) => s.id));
      }
    }

    for (const entry of dto.entries) {
      if (seen.has(entry.enrollmentId)) {
        errors.push({ enrollmentId: entry.enrollmentId, message: 'Duplicate row for this student' });
        continue;
      }
      seen.add(entry.enrollmentId);
      const enrolment = enrolmentById.get(entry.enrollmentId);
      if (!enrolment) {
        errors.push({
          enrollmentId: entry.enrollmentId,
          message: 'Student is not enrolled in this class for this academic year',
        });
        continue;
      }
      const isAbsent = entry.isAbsent ?? false;
      if (isAbsent && entry.marksObtained !== 0) {
        errors.push({
          enrollmentId: entry.enrollmentId,
          message: 'An absent student must have 0 marks',
        });
        continue;
      }
      if (entry.marksObtained > examSubject.maxMarks) {
        errors.push({
          enrollmentId: entry.enrollmentId,
          message: `Marks cannot exceed the max of ${examSubject.maxMarks}`,
        });
        continue;
      }
      // A teacher may only enter marks for sections they own (class
      // teacher) or subjects they teach — the section check applies per
      // row when the teacher is not the subject teacher.
      if (actor.role === 'TEACHER' && subjectTeacherId !== actor.id) {
        if (!ownSectionIds?.has(enrolment.sectionId)) {
          errors.push({
            enrollmentId: entry.enrollmentId,
            message: 'You can only enter marks for your own sections',
          });
          continue;
        }
      }
      valid.push({ enrollmentId: entry.enrollmentId, marksObtained: entry.marksObtained, isAbsent });
    }

    let created = 0;
    let updated = 0;
    const auditEntries: { markId: string; action: string; before: unknown; after: unknown }[] = [];
    if (valid.length > 0) {
      const existing = await this.prisma.mark.findMany({
        where: {
          examId,
          classId: dto.classId,
          subjectId: dto.subjectId,
          enrollmentId: { in: valid.map((v) => v.enrollmentId) },
        },
      });
      const existingById = new Map(existing.map((m) => [m.enrollmentId, m]));
      await this.prisma.$transaction(async (tx) => {
        for (const row of valid) {
          const before = existingById.get(row.enrollmentId);
          const mark = await tx.mark.upsert({
            where: {
              examId_enrollmentId_classId_subjectId: {
                examId,
                enrollmentId: row.enrollmentId,
                classId: dto.classId,
                subjectId: dto.subjectId,
              },
            },
            update: { marksObtained: row.marksObtained, isAbsent: row.isAbsent, enteredById: actor.id },
            create: {
              examId,
              enrollmentId: row.enrollmentId,
              classId: dto.classId,
              subjectId: dto.subjectId,
              marksObtained: row.marksObtained,
              isAbsent: row.isAbsent,
              enteredById: actor.id,
              createdById: actor.id,
            },
          });
          if (before) {
            updated += 1;
            auditEntries.push({
              markId: mark.id,
              action: 'MARK_UPDATED',
              before: { marksObtained: Number(before.marksObtained), isAbsent: before.isAbsent },
              after: { marksObtained: row.marksObtained, isAbsent: row.isAbsent },
            });
          } else {
            created += 1;
            auditEntries.push({
              markId: mark.id,
              action: 'MARK_ENTERED',
              before: null,
              after: { marksObtained: row.marksObtained, isAbsent: row.isAbsent },
            });
          }
        }
        await this.recomputeExamResults(tx, examId, valid.map((v) => v.enrollmentId));
      });
    }
    for (const entry of auditEntries) {
      await this.audit.write({
        actorId: actor.id,
        action: entry.action,
        entityType: 'Mark',
        entityId: entry.markId,
        before: (entry.before ?? undefined) as Prisma.InputJsonValue | undefined,
        after: entry.after as Prisma.InputJsonValue,
      });
    }
    return { created, updated, errors };
  }

  async enterMarkSingle(
    actor: AuthenticatedUser,
    examId: string,
    dto: SingleMarkEntryDto,
  ): Promise<PublicMark> {
    const result = await this.enterMarksBulk(actor, examId, {
      classId: dto.classId,
      subjectId: dto.subjectId,
      entries: [
        { enrollmentId: dto.enrollmentId, marksObtained: dto.marksObtained, isAbsent: dto.isAbsent },
      ],
    });
    if (result.errors.length > 0) {
      throw new BadRequestException(result.errors[0]?.message ?? 'Mark could not be entered');
    }
    const mark = await this.prisma.mark.findUniqueOrThrow({
      where: {
        examId_enrollmentId_classId_subjectId: {
          examId,
          enrollmentId: dto.enrollmentId,
          classId: dto.classId,
          subjectId: dto.subjectId,
        },
      },
      include: { enteredBy: true },
    });
    const exam = await this.examOr404(examId);
    const examSubject = exam.subjects.find((s) => s.subjectId === dto.subjectId)!;
    const bands = await this.gradeBands();
    const obtained = Number(mark.marksObtained);
    const percent = percentOf(obtained, examSubject.maxMarks);
    return {
      id: mark.id,
      examId: mark.examId,
      enrollmentId: mark.enrollmentId,
      classId: mark.classId,
      subjectId: mark.subjectId,
      marksObtained: obtained,
      maxMarks: examSubject.maxMarks,
      isAbsent: mark.isAbsent,
      grade: gradeFor(percent, bands),
      percent,
      enteredByName: `${mark.enteredBy.firstName} ${mark.enteredBy.lastName}`,
      updatedAt: mark.updatedAt.toISOString(),
    };
  }

  /** Correct one mark (audit-logged, reason required). Only while OPEN. */
  async correctMark(actor: AuthenticatedUser, markId: string, dto: CorrectMarkDto): Promise<PublicMark> {
    const mark = await this.prisma.mark.findUnique({
      where: { id: markId },
      include: { enteredBy: true, exam: { include: { subjects: { include: { subject: true } } } } },
    });
    if (!mark) throw new NotFoundException('Mark not found');
    if (mark.exam.status !== 'OPEN') {
      throw new BadRequestException('Marks can only be corrected while the exam is open');
    }
    const examSubject = mark.exam.subjects.find((s) => s.subjectId === mark.subjectId);
    if (!examSubject) throw new BadRequestException('This subject is no longer part of the exam');
    const enrolment = await this.prisma.enrollment.findUniqueOrThrow({
      where: { id: mark.enrollmentId },
      select: { sectionId: true },
    });
    await this.assertCanMark(actor, mark.classId, enrolment.sectionId, mark.subjectId);
    const newObtained = dto.marksObtained ?? Number(mark.marksObtained);
    const newAbsent = dto.isAbsent ?? mark.isAbsent;
    if (newAbsent && newObtained !== 0) {
      throw new BadRequestException('An absent student must have 0 marks');
    }
    if (newObtained > examSubject.maxMarks) {
      throw new BadRequestException(`Marks cannot exceed the max of ${examSubject.maxMarks}`);
    }
    if (newObtained === Number(mark.marksObtained) && newAbsent === mark.isAbsent) {
      throw new BadRequestException('Nothing changed — the mark already has these values');
    }
    const before = { marksObtained: Number(mark.marksObtained), isAbsent: mark.isAbsent };
    const updated = await this.prisma.$transaction(async (tx) => {
      const next = await tx.mark.update({
        where: { id: markId },
        data: { marksObtained: newObtained, isAbsent: newAbsent, enteredById: actor.id },
        include: { enteredBy: true },
      });
      await this.recomputeExamResults(tx, mark.examId, [mark.enrollmentId]);
      return next;
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'MARK_CORRECTED',
      entityType: 'Mark',
      entityId: markId,
      before,
      after: { marksObtained: newObtained, isAbsent: newAbsent },
      reason: dto.reason.trim(),
    });
    const bands = await this.gradeBands();
    const percent = percentOf(newObtained, examSubject.maxMarks);
    return {
      id: updated.id,
      examId: updated.examId,
      enrollmentId: updated.enrollmentId,
      classId: updated.classId,
      subjectId: updated.subjectId,
      marksObtained: newObtained,
      maxMarks: examSubject.maxMarks,
      isAbsent: newAbsent,
      grade: gradeFor(percent, bands),
      percent,
      enteredByName: `${updated.enteredBy.firstName} ${updated.enteredBy.lastName}`,
      updatedAt: updated.updatedAt.toISOString(),
    };
  }

  // ── Results & report cards ────────────────────────────────────────────

  async getStudentResults(
    actor: AuthenticatedUser,
    studentId: string,
    examId?: string,
  ): Promise<PublicResult[]> {
    const student = await this.prisma.student.findFirst({
      where: { id: studentId, deletedAt: null },
    });
    if (!student) throw new NotFoundException('Student not found');
    const enrolments = await this.prisma.enrollment.findMany({
      where: { studentId },
      orderBy: { academicYear: { startDate: 'desc' } },
    });
    if (enrolments.length === 0) return [];
    const yearIds = [...new Set(enrolments.map((e) => e.academicYearId))];
    await this.assertCanReadStudent(actor, studentId, yearIds);
    const isStaff = STAFF.includes(actor.role as (typeof STAFF)[number]);
    const results = await this.prisma.result.findMany({
      where: {
        enrollmentId: { in: enrolments.map((e) => e.id) },
        ...(examId ? { examId } : {}),
        ...(isStaff ? {} : { exam: { status: 'PUBLISHED' } }),
      },
      include: {
        enrollment: { include: { student: true, class: true, section: true } },
        exam: true,
      },
      orderBy: { exam: { startDate: 'desc' } },
    });
    const bands = await this.gradeBands();
    const out: PublicResult[] = [];
    for (const result of results) {
      const subjects = await this.resultSubjectRows(
        result.examId,
        result.enrollmentId,
        result.enrollment.classId,
        bands,
      );
      out.push(this.serializeResult(result, subjects, isStaff));
    }
    return out;
  }

  async getClassResults(
    actor: AuthenticatedUser,
    examId: string,
    query: ClassResultsQueryDto,
  ): Promise<ClassResults> {
    const exam = await this.examOr404(examId);
    const classRow = await this.prisma.class.findFirst({
      where: { id: query.classId, academicYearId: exam.academicYearId, deletedAt: null },
    });
    if (!classRow) throw new NotFoundException('Class not found for this exam');
    if (actor.role === 'TEACHER') {
      const classIds = await this.teacherClassIds(actor.id);
      if (!classIds.includes(query.classId)) {
        throw new NotFoundException('Class not found');
      }
    }
    const results = await this.prisma.result.findMany({
      where: {
        examId,
        enrollment: {
          classId: query.classId,
          ...(query.sectionId ? { sectionId: query.sectionId } : {}),
        },
      },
      include: {
        enrollment: { include: { student: true, class: true, section: true } },
        exam: true,
      },
      orderBy: [{ positionInClass: 'asc' }, { enrollment: { student: { admissionNo: 'asc' } } }],
    });
    const bands = await this.gradeBands();
    const serialized: PublicResult[] = [];
    for (const result of results) {
      const subjects = await this.resultSubjectRows(
        examId,
        result.enrollmentId,
        result.enrollment.classId,
        bands,
      );
      serialized.push(this.serializeResult(result, subjects, true));
    }
    const percents = serialized.map((r) => r.percent);
    const averagePercent =
      percents.length > 0
        ? Number((percents.reduce((a, b) => a + b, 0) / percents.length).toFixed(2))
        : null;
    const passMark = this.passPercent();
    return {
      examId: exam.id,
      examName: exam.name,
      examType: exam.type,
      classId: classRow.id,
      className: classRow.name,
      results: serialized,
      averagePercent,
      passCount: serialized.filter((r) => Number(r.percent) >= passMark).length,
      failCount: serialized.filter((r) => Number(r.percent) < passMark).length,
    };
  }

  /** Build the report-card data for one enrolment in one exam. */
  private async buildReportCardData(
    exam: ExamRow,
    enrollmentId: string,
    includePositions: boolean,
  ): Promise<ReportCardData> {
    const result = await this.prisma.result.findUnique({
      where: { examId_enrollmentId: { examId: exam.id, enrollmentId } },
      include: { enrollment: { include: { student: true, class: true, section: true } } },
    });
    if (!result) throw new NotFoundException('No result for this student in this exam');
    const bands = await this.gradeBands();
    const subjects = await this.resultSubjectRows(
      exam.id,
      enrollmentId,
      result.enrollment.classId,
      bands,
    );
    const settings = await this.prisma.schoolSettings.findFirst();
    const gradeBands = bands
      .slice()
      .sort((a, b) => b.minPercent - a.minPercent)
      .map((b) => ({ grade: b.grade, minPercent: b.minPercent, maxPercent: b.maxPercent }));
    const classSize = await this.prisma.result.count({
      where: { examId: exam.id, enrollment: { classId: result.enrollment.classId } },
    });
    let attendance: ReportCardData['attendance'] = null;
    if (exam.term) {
      const summary = await attendanceSummaryForEnrollment(
        this.prisma,
        exam.academicYearId,
        enrollmentId,
        toDateString(exam.term.startDate),
        toDateString(exam.term.endDate),
      );
      attendance = summary;
    }
    // ── Previous term (Phase 8) ─────────────────────────────────────────
    // A compact summary of the student's result in the previous term of
    // the same academic year, shown on the term result card. Non-staff
    // only ever see published exams (includePositions is the staff flag).
    let previousTerm: ReportCardData['previousTerm'] = null;
    if (exam.term) {
      const prevTerm = await this.prisma.term.findFirst({
        where: { academicYearId: exam.academicYearId, sequence: exam.term.sequence - 1 },
      });
      if (prevTerm) {
        const prevResult = await this.prisma.result.findFirst({
          where: {
            enrollmentId,
            exam: {
              termId: prevTerm.id,
              ...(includePositions ? {} : { status: 'PUBLISHED' }),
            },
          },
          include: { exam: true },
          orderBy: { exam: { startDate: 'desc' } },
        });
        if (prevResult) {
          previousTerm = {
            termName: prevTerm.name,
            examName: prevResult.exam.name,
            totalObtained: Number(prevResult.totalObtained),
            totalMax: Number(prevResult.totalMax),
            percent: Number(prevResult.percent),
            grade: prevResult.grade,
          };
        }
      }
    }
    return {
      schoolName: settings?.schoolName ?? '[School Name]',
      examName: exam.name,
      examType: exam.type,
      termName: exam.term?.name ?? null,
      academicYearName: exam.academicYear.name,
      student: {
        admissionNo: result.enrollment.student.admissionNo,
        firstName: result.enrollment.student.firstName,
        lastName: result.enrollment.student.lastName,
        className: result.enrollment.class.name,
        sectionName: result.enrollment.section.name,
        rollNo: result.enrollment.rollNo,
      },
      subjects,
      totalObtained: Number(result.totalObtained),
      totalMax: Number(result.totalMax),
      percent: Number(result.percent),
      grade: result.grade,
      positionInClass: includePositions ? result.positionInClass : null,
      positionInSection: includePositions ? result.positionInSection : null,
      classSize,
      attendance,
      gradeBands,
      previousTerm,
      generatedAt: new Date().toISOString(),
    };
  }

  async getReportCardData(
    actor: AuthenticatedUser,
    examId: string,
    studentId: string,
  ): Promise<ReportCardData> {
    const exam = await this.examOr404(examId);
    const enrolment = await this.prisma.enrollment.findFirst({
      where: { studentId, academicYearId: exam.academicYearId },
      orderBy: { createdAt: 'desc' },
    });
    if (!enrolment) throw new NotFoundException('Student not found');
    await this.assertCanReadStudent(actor, studentId, [exam.academicYearId]);
    const isStaff = STAFF.includes(actor.role as (typeof STAFF)[number]);
    if (!isStaff && exam.status !== 'PUBLISHED') {
      throw new NotFoundException('Report card not found');
    }
    return this.buildReportCardData(exam, enrolment.id, isStaff);
  }

  /**
   * Final (annual) Result card (Phase 8) — a read-only derived view, one
   * per student per academic year. Each term with a published result
   * contributes a row (obtained / max / % / grade); the overall % is the
   * aggregate of ALL the student's published marks in the year (total
   * obtained ÷ total max × 100), not an average of the term percentages.
   * Exams without a term count toward the overall only. Non-staff only
   * ever see published exams.
   */
  async getFinalResultCard(
    actor: AuthenticatedUser,
    studentId: string,
    academicYearId?: string,
  ): Promise<FinalResultCardData> {
    const student = await this.prisma.student.findFirst({
      where: { id: studentId, deletedAt: null },
    });
    if (!student) throw new NotFoundException('Student not found');
    const year = academicYearId
      ? await this.prisma.academicYear.findUnique({ where: { id: academicYearId } })
      : await this.prisma.academicYear.findFirst({ where: { isCurrent: true } });
    if (!year) throw new NotFoundException('Academic year not found');
    const enrolments = await this.prisma.enrollment.findMany({
      where: { studentId, academicYearId: year.id },
      include: { class: true, section: true },
      orderBy: { createdAt: 'desc' },
    });
    if (enrolments.length === 0) throw new NotFoundException('Student not found');
    await this.assertCanReadStudent(actor, studentId, [year.id]);
    const isStaff = STAFF.includes(actor.role as (typeof STAFF)[number]);
    const enrolment = enrolments[0]!;
    const results = await this.prisma.result.findMany({
      where: {
        enrollmentId: { in: enrolments.map((e) => e.id) },
        ...(isStaff ? {} : { exam: { status: 'PUBLISHED' } }),
      },
      include: { exam: { include: { term: true } } },
      orderBy: { exam: { startDate: 'asc' } },
    });
    const bands = await this.gradeBands();
    const byTerm = new Map<
      string,
      { termId: string; termName: string; sequence: number; obtained: number; max: number; count: number }
    >();
    let overallObtained = 0;
    let overallMax = 0;
    for (const r of results) {
      overallObtained += Number(r.totalObtained);
      overallMax += Number(r.totalMax);
      const term = r.exam.term;
      if (!term) continue;
      const entry = byTerm.get(term.id) ?? {
        termId: term.id,
        termName: term.name,
        sequence: term.sequence,
        obtained: 0,
        max: 0,
        count: 0,
      };
      entry.obtained += Number(r.totalObtained);
      entry.max += Number(r.totalMax);
      entry.count += 1;
      byTerm.set(term.id, entry);
    }
    const terms = [...byTerm.values()]
      .sort((a, b) => a.sequence - b.sequence)
      .map((e) => {
        const percent = percentOf(e.obtained, e.max);
        return {
          termId: e.termId,
          termName: e.termName,
          sequence: e.sequence,
          examCount: e.count,
          totalObtained: e.obtained,
          totalMax: e.max,
          percent,
          grade: gradeFor(percent, bands) ?? 'F',
        };
      });
    const overallPercent = percentOf(overallObtained, overallMax);
    const settings = await this.prisma.schoolSettings.findFirst();
    return {
      schoolName: settings?.schoolName ?? '[School Name]',
      academicYearName: year.name,
      student: {
        admissionNo: student.admissionNo,
        firstName: student.firstName,
        lastName: student.lastName,
        className: enrolment.class.name,
        sectionName: enrolment.section.name,
        rollNo: enrolment.rollNo,
      },
      terms,
      overall: {
        totalObtained: overallObtained,
        totalMax: overallMax,
        percent: overallPercent,
        grade: gradeFor(overallPercent, bands) ?? 'F',
      },
      generatedAt: new Date().toISOString(),
    };
  }

  /**
   * Download the report-card PDF. A stored PDF is reused; otherwise one
   * is generated, stored as a FileObject and linked to the Result.
   */
  async downloadReportCard(
    actor: AuthenticatedUser,
    examId: string,
    studentId: string,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const exam = await this.examOr404(examId);
    const enrolment = await this.prisma.enrollment.findFirst({
      where: { studentId, academicYearId: exam.academicYearId },
      orderBy: { createdAt: 'desc' },
    });
    if (!enrolment) throw new NotFoundException('Student not found');
    await this.assertCanReadStudent(actor, studentId, [exam.academicYearId]);
    const isStaff = STAFF.includes(actor.role as (typeof STAFF)[number]);
    if (!isStaff && exam.status !== 'PUBLISHED') {
      throw new NotFoundException('Report card not found');
    }
    const result = await this.prisma.result.findUnique({
      where: { examId_enrollmentId: { examId, enrollmentId: enrolment.id } },
      include: { reportCardFile: true, enrollment: { include: { student: true } } },
    });
    if (!result) throw new NotFoundException('No result for this student in this exam');
    const data = await this.buildReportCardData(exam, enrolment.id, isStaff);
    const filename = `Report Card - ${data.student.firstName} ${data.student.lastName} - ${exam.name}.pdf`;

    if (result.reportCardFile) {
      const stored = await this.reportCardPdf.readFile(result.reportCardFile.storageKey);
      if (stored) return { buffer: stored, filename };
    }
    const buffer = await this.reportCardPdf.generate(data);
    const fileId = await this.reportCardPdf.store(
      result.id,
      `${data.student.firstName} ${data.student.lastName}`,
      buffer,
      actor.id,
    );
    await this.prisma.result.update({
      where: { id: result.id },
      data: { reportCardFileId: fileId },
    });
    return { buffer, filename };
  }

  /** Grade bands for the web report-card view (shared with the PDF). */
  async getGradeBands(): Promise<GradeBandInput[]> {
    return this.gradeBands();
  }

  /** Pass mark used by the class-results summary (40% by default). */
  passPercent(): number {
    return 40;
  }
}
