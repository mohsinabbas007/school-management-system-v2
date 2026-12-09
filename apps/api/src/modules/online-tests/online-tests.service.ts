import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import type {
  OnlineTestStatus,
  PublicAttemptQuestion,
  PublicAttemptTake,
  PublicOnlineQuestion,
  PublicOnlineTest,
  PublicOnlineTestAnswer,
  PublicOnlineTestAttempt,
  PublicOnlineTestAttemptSummary,
  PublicOnlineTestQuestion,
  QuestionAnalysis,
  QuestionType,
  StudentTestSummary,
  SubjectTestReport,
  TestClassReport,
  TestQuestionReport,
} from '@sms/shared';
import {
  analyzeQuestion,
  computeDeadline,
  effectiveTestStatus,
  isTestOpenNow,
  markObjectiveAnswer,
  normalizeOptions,
  percentOf,
  remainingSeconds,
  scoreAttempt,
  shuffleIds,
  validateAnswer,
  validateQuestionContent,
  distribution,
} from './tests.marking';
import type {
  CreateOnlineQuestionDto,
  CreateOnlineTestDto,
  MarkTestAnswerDto,
  OnlineQuestionQueryDto,
  OnlineTestAttemptQueryDto,
  OnlineTestQueryDto,
  SaveTestAnswerDto,
  SetOnlineTestQuestionsDto,
  SubjectTestReportQueryDto,
  UpdateOnlineQuestionDto,
  UpdateOnlineTestDto,
} from './dto/online-tests.dto';

const STAFF_ADMINS = ['SUPER_ADMIN', 'ADMIN'] as const;

const QUESTION_INCLUDE = {
  subject: true,
  class: true,
  _count: { select: { testQuestions: { where: { test: { deletedAt: null } } } } },
} satisfies Prisma.OnlineQuestionInclude;

type QuestionRow = Prisma.OnlineQuestionGetPayload<{ include: typeof QUESTION_INCLUDE }>;

const TEST_LIST_INCLUDE = {
  class: true,
  subject: true,
  academicYear: true,
  term: true,
  questions: { orderBy: { sequence: 'asc' as const }, select: { question: { select: { marks: true } } } },
  _count: { select: { attempts: true } },
} satisfies Prisma.OnlineTestInclude;

type TestListRow = Prisma.OnlineTestGetPayload<{ include: typeof TEST_LIST_INCLUDE }>;

const TEST_DETAIL_INCLUDE = {
  class: true,
  subject: true,
  academicYear: true,
  term: true,
  questions: { orderBy: { sequence: 'asc' as const }, include: { question: true } },
  _count: { select: { attempts: true } },
} satisfies Prisma.OnlineTestInclude;

type TestDetailRow = Prisma.OnlineTestGetPayload<{ include: typeof TEST_DETAIL_INCLUDE }>;

const ATTEMPT_INCLUDE = {
  test: {
    include: {
      class: true,
      subject: true,
      questions: { orderBy: { sequence: 'asc' as const }, include: { question: true } },
    },
  },
  student: true,
  answers: { include: { question: true }, orderBy: { createdAt: 'asc' as const } },
} satisfies Prisma.OnlineTestAttemptInclude;

type AttemptRow = Prisma.OnlineTestAttemptGetPayload<{ include: typeof ATTEMPT_INCLUDE }>;

const ATTEMPT_SUMMARY_INCLUDE = {
  test: { select: { title: true } },
  student: true,
} satisfies Prisma.OnlineTestAttemptInclude;

type AttemptSummaryRow = Prisma.OnlineTestAttemptGetPayload<{ include: typeof ATTEMPT_SUMMARY_INCLUDE }>;

/**
 * Online Tests (Module 10, architecture §10, §12): question bank, timed
 * tests with server-side timing, automatic marking of objective questions,
 * manual marking of SHORT answers, and reports by student, class, subject
 * and question.
 *
 * Access rules:
 * - Super Admin / Admin: everything (delete is admin-only).
 * - Teacher: create/edit questions and tests only for their own
 *   class-subjects (assigned subject teacher OR class teacher — the
 *   Module 5/9 `canWrite` rule); reads tests and reports for their own
 *   classes; marks SHORT answers on their own tests.
 * - Accountant: no access (matrix "—").
 * - Student: takes only tests assigned to their enrolled class, only
 *   inside the window; sees their own score immediately after submit,
 *   but the correct answers only after the test closes.
 * - Parent: read-only summaries for their own children.
 * Out-of-scope reads are 404, not 403, so existence is never leaked.
 * Correct answers are never sent to a student before submission — the
 * take view and the pre-close review carry none.
 */
@Injectable()
export class OnlineTestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ── Scoping helpers ─────────────────────────────────────────────────────

  private async currentAcademicYear() {
    const year = await this.prisma.academicYear.findFirst({ where: { isCurrent: true } });
    if (!year) throw new BadRequestException('No current academic year is configured');
    return year;
  }

  /** Classes a teacher may read: sections they are class teacher of + subjects they teach. */
  private async teacherClassIds(teacherUserId: string): Promise<string[]> {
    const [sections, subjects] = await Promise.all([
      this.prisma.section.findMany({
        where: { classTeacherId: teacherUserId, deletedAt: null },
        select: { classId: true },
      }),
      this.prisma.classSubject.findMany({ where: { teacherId: teacherUserId }, select: { classId: true } }),
    ]);
    return [...new Set([...sections.map((s) => s.classId), ...subjects.map((s) => s.classId)])];
  }

  /** Class-subject pairs a teacher may write to (teaches the subject, or is class teacher). */
  private async teacherWritablePairs(
    teacherUserId: string,
  ): Promise<{ classIds: string[]; pairs: { classId: string; subjectId: string }[] }> {
    const [taught, classTeacherSections] = await Promise.all([
      this.prisma.classSubject.findMany({
        where: { teacherId: teacherUserId },
        select: { classId: true, subjectId: true },
      }),
      this.prisma.section.findMany({
        where: { classTeacherId: teacherUserId, deletedAt: null },
        select: { classId: true },
      }),
    ]);
    return {
      classIds: [...new Set(classTeacherSections.map((s) => s.classId))],
      pairs: taught.map((t) => ({ classId: t.classId, subjectId: t.subjectId })),
    };
  }

  /** May the actor write to content for this class + subject? */
  private async canWrite(actor: AuthenticatedUser, classId: string, subjectId: string): Promise<boolean> {
    if ((STAFF_ADMINS as readonly string[]).includes(actor.role)) return true;
    if (actor.role !== 'TEACHER') return false;
    const [assigned, classTeacher] = await Promise.all([
      this.prisma.classSubject.findUnique({
        where: { classId_subjectId: { classId, subjectId } },
        select: { teacherId: true },
      }),
      this.prisma.section.findFirst({
        where: { classId, classTeacherId: actor.id, deletedAt: null },
        select: { id: true },
      }),
    ]);
    return assigned?.teacherId === actor.id || classTeacher !== null;
  }

  /** Student ids for the caller: their own (STUDENT) or their children's (PARENT). */
  private async ownStudentIds(actor: AuthenticatedUser): Promise<string[]> {
    if (actor.role === 'STUDENT') {
      const row = await this.prisma.student.findFirst({
        where: { userId: actor.id, deletedAt: null },
        select: { id: true },
      });
      return row ? [row.id] : [];
    }
    const links = await this.prisma.studentGuardian.findMany({
      where: { guardian: { userId: actor.id }, student: { deletedAt: null } },
      select: { studentId: true },
    });
    return links.map((l) => l.studentId);
  }

  /** Classes the caller is enrolled in (current year, ACTIVE enrolments). */
  private async ownClassIds(actor: AuthenticatedUser): Promise<string[]> {
    const studentIds = await this.ownStudentIds(actor);
    if (studentIds.length === 0) return [];
    const year = await this.currentAcademicYear();
    const enrollments = await this.prisma.enrollment.findMany({
      where: { studentId: { in: studentIds }, academicYearId: year.id, status: 'ACTIVE' },
      select: { classId: true },
    });
    return [...new Set(enrollments.map((e) => e.classId))];
  }

  private assertCanRead(actor: AuthenticatedUser): void {
    if (actor.role === 'ACCOUNTANT') {
      throw new ForbiddenException('Accountants do not have access to online tests');
    }
  }

  private async assertCanWrite(actor: AuthenticatedUser): Promise<void> {
    if (!(STAFF_ADMINS as readonly string[]).includes(actor.role) && actor.role !== 'TEACHER') {
      throw new ForbiddenException('Only staff may manage the question bank and tests');
    }
  }

  /** Extra where-clause for test lists, from the caller's role. */
  private async testScopeWhere(actor: AuthenticatedUser): Promise<Prisma.OnlineTestWhereInput> {
    if (actor.role === 'TEACHER') {
      return { classId: { in: await this.teacherClassIds(actor.id) } };
    }
    if (actor.role === 'STUDENT' || actor.role === 'PARENT') {
      // Students/parents never see DRAFT tests.
      return {
        classId: { in: await this.ownClassIds(actor) },
        status: { in: ['SCHEDULED', 'ACTIVE', 'CLOSED'] },
      };
    }
    return {};
  }

  /** Load a test the caller may read, or 404. */
  private async requireReadableTest(actor: AuthenticatedUser, id: string): Promise<TestDetailRow> {
    this.assertCanRead(actor);
    const test = await this.prisma.onlineTest.findFirst({
      where: { id, deletedAt: null },
      include: TEST_DETAIL_INCLUDE,
    });
    if (!test) throw new NotFoundException('Test not found');
    if ((STAFF_ADMINS as readonly string[]).includes(actor.role)) return test;
    if (actor.role === 'TEACHER') {
      const classIds = await this.teacherClassIds(actor.id);
      if (!classIds.includes(test.classId)) throw new NotFoundException('Test not found');
      return test;
    }
    // STUDENT / PARENT: own classes only, and never DRAFT.
    const classIds = await this.ownClassIds(actor);
    if (!classIds.includes(test.classId) || test.status === 'DRAFT') {
      throw new NotFoundException('Test not found');
    }
    return test;
  }

  /** Load a test the caller may write to, or 403/404. */
  private async requireWritableTest(actor: AuthenticatedUser, id: string): Promise<TestDetailRow> {
    const test = await this.requireReadableTest(actor, id);
    if (!(await this.canWrite(actor, test.classId, test.subjectId))) {
      throw new ForbiddenException('You can only manage tests for your own class-subjects');
    }
    return test;
  }

  /** Load a question the caller may read (bank is staff-only), or 404. */
  private async requireReadableQuestion(actor: AuthenticatedUser, id: string): Promise<QuestionRow> {
    this.assertCanRead(actor);
    if (actor.role === 'STUDENT' || actor.role === 'PARENT') {
      throw new ForbiddenException('The question bank is for staff only');
    }
    const question = await this.prisma.onlineQuestion.findFirst({
      where: { id, deletedAt: null },
      include: QUESTION_INCLUDE,
    });
    if (!question) throw new NotFoundException('Question not found');
    if ((STAFF_ADMINS as readonly string[]).includes(actor.role)) return question;
    if (!(await this.canWrite(actor, question.classId, question.subjectId))) {
      throw new NotFoundException('Question not found');
    }
    return question;
  }

  /** Load a question the caller may write to, or 403/404. */
  private async requireWritableQuestion(actor: AuthenticatedUser, id: string): Promise<QuestionRow> {
    const question = await this.requireReadableQuestion(actor, id);
    if (!(await this.canWrite(actor, question.classId, question.subjectId))) {
      throw new ForbiddenException('You can only manage questions for your own class-subjects');
    }
    return question;
  }

  /** Tests (not deleted) that use this question and are already published — their questions are frozen. */
  private async publishedTestsUsing(questionId: string): Promise<{ id: string; title: string }[]> {
    const links = await this.prisma.onlineTestQuestion.findMany({
      where: {
        questionId,
        test: { deletedAt: null, status: { in: ['SCHEDULED', 'ACTIVE', 'CLOSED'] } },
      },
      include: { test: { select: { id: true, title: true } } },
    });
    return links.map((l) => l.test);
  }

  /** Parse an ISO date-time string into a real Date, or 400. */
  private parseDateTime(value: string, field: string): Date {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException(`${field} must be a valid date-time`);
    }
    return date;
  }

  // ── Mapping ─────────────────────────────────────────────────────────────

  private toPublicQuestion(row: QuestionRow): PublicOnlineQuestion {
    return {
      id: row.id,
      subjectId: row.subjectId,
      subjectName: row.subject.name,
      subjectCode: row.subject.code,
      classId: row.classId,
      className: row.class.name,
      type: row.type as QuestionType,
      prompt: row.prompt,
      options: Array.isArray(row.options) ? (row.options as string[]) : [],
      correctAnswer: row.correctAnswer,
      marks: row.marks,
      difficulty: row.difficulty,
      topic: row.topic,
      usedInTests: row._count.testQuestions,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private toPublicTestQuestion(
    link: TestDetailRow['questions'][number],
  ): PublicOnlineTestQuestion {
    return {
      questionId: link.questionId,
      sequence: link.sequence,
      type: link.question.type as QuestionType,
      prompt: link.question.prompt,
      marks: link.question.marks,
      difficulty: link.question.difficulty,
      topic: link.question.topic,
    };
  }

  private async pendingManualCounts(testIds: string[]): Promise<Record<string, number>> {
    if (testIds.length === 0) return {};
    const rows = await this.prisma.onlineTestAnswer.findMany({
      where: {
        marksAwarded: null,
        question: { type: 'SHORT' },
        attempt: { testId: { in: testIds }, status: { in: ['SUBMITTED', 'EXPIRED'] } },
      },
      select: { attempt: { select: { testId: true } } },
    });
    const counts: Record<string, number> = {};
    for (const row of rows) counts[row.attempt.testId] = (counts[row.attempt.testId] ?? 0) + 1;
    return counts;
  }

  private toPublicTest(
    row: TestListRow | TestDetailRow,
    now: Date,
    pendingManualCount: number,
    myAttempt: PublicOnlineTestAttemptSummary | null,
    includeQuestions = true,
  ): PublicOnlineTest {
    // List rows carry only question marks (enough for totalMarks); detail
    // rows carry the full question rows for the questions list.
    const totalMarks = (row.questions as { question: { marks: number } }[]).reduce(
      (s, q) => s + q.question.marks,
      0,
    );
    const questions = includeQuestions
      ? (row.questions as TestDetailRow['questions']).map((q) => this.toPublicTestQuestion(q))
      : [];
    const effective = effectiveTestStatus(row.status, row.opensAt, row.closesAt, now);
    return {
      id: row.id,
      title: row.title,
      instructions: row.instructions,
      classId: row.classId,
      className: row.class.name,
      subjectId: row.subjectId,
      subjectName: row.subject.name,
      subjectCode: row.subject.code,
      academicYearId: row.academicYearId,
      academicYearName: row.academicYear.name,
      termId: row.termId,
      termName: row.term?.name ?? null,
      durationMinutes: row.durationMinutes,
      opensAt: row.opensAt.toISOString(),
      closesAt: row.closesAt.toISOString(),
      shuffleQuestions: row.shuffleQuestions,
      status: row.status,
      effectiveStatus: effective,
      isOpenNow: effective === 'ACTIVE',
      totalMarks,
      questionCount: row.questions.length,
      attemptCount: row._count.attempts,
      pendingManualCount,
      questions,
      myAttempt,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private studentName(student: { firstName: string; lastName: string }): string {
    return `${student.firstName} ${student.lastName}`;
  }

  private toAttemptSummary(row: AttemptSummaryRow): PublicOnlineTestAttemptSummary {
    return {
      id: row.id,
      testId: row.testId,
      testTitle: row.test.title,
      studentId: row.studentId,
      studentName: this.studentName(row.student),
      admissionNo: row.student.admissionNo,
      status: row.status,
      submitKind: row.submitKind,
      score: row.score,
      maxScore: row.maxScore,
      percent: percentOf(row.score, row.maxScore),
      pendingManualCount: 0,
      startedAt: row.startedAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
      submittedAt: row.submittedAt ? row.submittedAt.toISOString() : null,
    };
  }

  /** Full attempt view. `showCorrect` gates the correct answers (staff, or after the test closes). */
  private toPublicAttempt(row: AttemptRow, showCorrect: boolean): PublicOnlineTestAttempt {
    const sequenceByQuestion = new Map(
      row.test.questions.map((q) => [q.questionId, q.sequence] as const),
    );
    const questionById = new Map(row.test.questions.map((q) => [q.questionId, q.question] as const));
    const answerByQuestion = new Map(row.answers.map((a) => [a.questionId, a] as const));
    const order = Array.isArray(row.questionOrder) ? (row.questionOrder as string[]) : [];
    const orderedIds = order.length > 0 ? order : row.test.questions.map((q) => q.questionId);
    const answers: PublicOnlineTestAnswer[] = orderedIds
      .map((questionId): PublicOnlineTestAnswer | null => {
        const question = questionById.get(questionId);
        if (!question) return null;
        const saved = answerByQuestion.get(questionId);
        return {
          questionId,
          sequence: sequenceByQuestion.get(questionId) ?? 0,
          type: question.type as QuestionType,
          prompt: question.prompt,
          options: normalizeOptions(question.type as QuestionType, question.options),
          marks: question.marks,
          answer: saved ? saved.answer : null,
          correctAnswer: showCorrect ? question.correctAnswer : null,
          isCorrect: saved ? saved.isCorrect : null,
          marksAwarded: saved ? saved.marksAwarded : null,
          markedByName: null,
          markedAt: saved?.markedAt ? saved.markedAt.toISOString() : null,
        };
      })
      .filter((a): a is PublicOnlineTestAnswer => a !== null);
    const pendingManualCount = row.answers.filter(
      (a) => a.question.type === 'SHORT' && a.marksAwarded === null,
    ).length;
    return {
      ...this.toAttemptSummary({
        ...row,
        test: { title: row.test.title },
      } as unknown as AttemptSummaryRow),
      pendingManualCount,
      answers,
      showCorrectAnswers: showCorrect,
    };
  }

  // ── Question bank ───────────────────────────────────────────────────────

  async createQuestion(actor: AuthenticatedUser, dto: CreateOnlineQuestionDto): Promise<PublicOnlineQuestion> {
    await this.assertCanWrite(actor);
    if (!(await this.canWrite(actor, dto.classId, dto.subjectId))) {
      throw new ForbiddenException('You can only create questions for your own class-subjects');
    }
    const [subject, cls, assigned] = await Promise.all([
      this.prisma.subject.findFirst({ where: { id: dto.subjectId, deletedAt: null } }),
      this.prisma.class.findFirst({ where: { id: dto.classId, deletedAt: null } }),
      this.prisma.classSubject.findUnique({
        where: { classId_subjectId: { classId: dto.classId, subjectId: dto.subjectId } },
      }),
    ]);
    if (!subject) throw new BadRequestException('Subject not found');
    if (!cls) throw new BadRequestException('Class not found');
    if (!assigned) {
      throw new BadRequestException('The subject must be assigned to the class before questions can be added for it');
    }
    const contentError = validateQuestionContent(dto.type, dto.options ?? [], dto.correctAnswer);
    if (contentError) throw new BadRequestException(contentError);
    const row = await this.prisma.onlineQuestion.create({
      data: {
        subjectId: dto.subjectId,
        classId: dto.classId,
        type: dto.type,
        prompt: dto.prompt,
        options: normalizeOptions(dto.type, dto.options ?? []),
        correctAnswer: dto.correctAnswer as Prisma.InputJsonValue,
        marks: dto.marks ?? 1,
        difficulty: dto.difficulty ?? 'MEDIUM',
        topic: dto.topic ?? null,
        createdById: actor.id,
      },
      include: QUESTION_INCLUDE,
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'ONLINE_QUESTION_CREATED',
      entityType: 'OnlineQuestion',
      entityId: row.id,
      after: { type: dto.type, classId: dto.classId, subjectId: dto.subjectId, marks: row.marks },
    });
    return this.toPublicQuestion(row);
  }

  async listQuestions(actor: AuthenticatedUser, query: OnlineQuestionQueryDto) {
    this.assertCanRead(actor);
    if (actor.role === 'STUDENT' || actor.role === 'PARENT') {
      throw new ForbiddenException('The question bank is for staff only');
    }
    let scopeWhere: Prisma.OnlineQuestionWhereInput = {};
    if (actor.role === 'TEACHER') {
      const { classIds, pairs } = await this.teacherWritablePairs(actor.id);
      const or: Prisma.OnlineQuestionWhereInput[] = [
        ...pairs.map((p) => ({ classId: p.classId, subjectId: p.subjectId })),
        ...classIds.map((classId) => ({ classId })),
      ];
      if (or.length === 0) return { data: [], meta: { total: 0, page: query.page, pageSize: query.pageSize } };
      scopeWhere = { OR: or };
    }
    const where: Prisma.OnlineQuestionWhereInput = {
      AND: [
        scopeWhere,
        { deletedAt: null },
        query.classId ? { classId: query.classId } : {},
        query.subjectId ? { subjectId: query.subjectId } : {},
        query.type ? { type: query.type } : {},
        query.difficulty ? { difficulty: query.difficulty } : {},
        query.search
          ? { prompt: { contains: query.search, mode: 'insensitive' } }
          : {},
      ],
    };
    const [total, rows] = await Promise.all([
      this.prisma.onlineQuestion.count({ where }),
      this.prisma.onlineQuestion.findMany({
        where,
        include: QUESTION_INCLUDE,
        orderBy: { [query.sort]: query.order },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return {
      data: rows.map((r) => this.toPublicQuestion(r)),
      meta: { total, page: query.page, pageSize: query.pageSize },
    };
  }

  async getQuestion(actor: AuthenticatedUser, id: string): Promise<PublicOnlineQuestion> {
    return this.toPublicQuestion(await this.requireReadableQuestion(actor, id));
  }

  async updateQuestion(
    actor: AuthenticatedUser,
    id: string,
    dto: UpdateOnlineQuestionDto,
  ): Promise<PublicOnlineQuestion> {
    const question = await this.requireWritableQuestion(actor, id);
    const frozen = await this.publishedTestsUsing(id);
    if (frozen.length > 0) {
      throw new ConflictException(
        `This question is frozen — it is used by the published test "${frozen[0]!.title}". Remove it from the test first.`,
      );
    }
    const mergedOptions = dto.options !== undefined ? dto.options : (question.options as string[]);
    const mergedCorrect = dto.correctAnswer !== undefined ? dto.correctAnswer : question.correctAnswer;
    const contentError = validateQuestionContent(
      question.type as QuestionType,
      mergedOptions,
      mergedCorrect,
    );
    if (contentError) throw new BadRequestException(contentError);
    const updated = await this.prisma.onlineQuestion.update({
      where: { id },
      data: {
        prompt: dto.prompt,
        options:
          dto.options !== undefined
            ? normalizeOptions(question.type as QuestionType, dto.options)
            : undefined,
        correctAnswer:
          dto.correctAnswer !== undefined ? (dto.correctAnswer as Prisma.InputJsonValue) : undefined,
        marks: dto.marks,
        difficulty: dto.difficulty,
        topic: dto.topic,
      },
      include: QUESTION_INCLUDE,
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'ONLINE_QUESTION_UPDATED',
      entityType: 'OnlineQuestion',
      entityId: id,
      before: { prompt: question.prompt, marks: question.marks },
      after: { prompt: updated.prompt, marks: updated.marks },
    });
    return this.toPublicQuestion(updated);
  }

  async removeQuestion(actor: AuthenticatedUser, id: string): Promise<void> {
    const question = await this.requireWritableQuestion(actor, id);
    const frozen = await this.publishedTestsUsing(id);
    if (frozen.length > 0) {
      throw new ConflictException(
        `This question is frozen — it is used by the published test "${frozen[0]!.title}". Remove it from the test first.`,
      );
    }
    // Remove it from DRAFT tests (their question lists are editable) and
    // resequence what remains, so no test is left with a gap.
    const draftLinks = await this.prisma.onlineTestQuestion.findMany({
      where: { questionId: id, test: { status: 'DRAFT', deletedAt: null } },
      select: { testId: true },
    });
    await this.prisma.$transaction(async (tx) => {
      await tx.onlineQuestion.update({ where: { id }, data: { deletedAt: new Date(), deletedById: actor.id } });
      await tx.onlineTestQuestion.deleteMany({ where: { questionId: id, test: { status: 'DRAFT' } } });
      for (const { testId } of draftLinks) {
        const remaining = await tx.onlineTestQuestion.findMany({
          where: { testId },
          orderBy: { sequence: 'asc' },
        });
        for (let i = 0; i < remaining.length; i++) {
          await tx.onlineTestQuestion.update({
            where: { testId_questionId: { testId, questionId: remaining[i]!.questionId } },
            data: { sequence: i + 1 },
          });
        }
      }
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'ONLINE_QUESTION_DELETED',
      entityType: 'OnlineQuestion',
      entityId: id,
      before: { prompt: question.prompt },
    });
  }

  // ── Tests ───────────────────────────────────────────────────────────────

  async createTest(actor: AuthenticatedUser, dto: CreateOnlineTestDto): Promise<PublicOnlineTest> {
    await this.assertCanWrite(actor);
    if (!(await this.canWrite(actor, dto.classId, dto.subjectId))) {
      throw new ForbiddenException('You can only create tests for your own class-subjects');
    }
    const [cls, subject, assigned] = await Promise.all([
      this.prisma.class.findFirst({ where: { id: dto.classId, deletedAt: null } }),
      this.prisma.subject.findFirst({ where: { id: dto.subjectId, deletedAt: null } }),
      this.prisma.classSubject.findUnique({
        where: { classId_subjectId: { classId: dto.classId, subjectId: dto.subjectId } },
      }),
    ]);
    if (!cls) throw new BadRequestException('Class not found');
    if (!subject) throw new BadRequestException('Subject not found');
    if (!assigned) {
      throw new BadRequestException('The subject must be assigned to the class before a test can be created for it');
    }
    let term: { academicYearId: string } | null = null;
    if (dto.termId) {
      term = await this.prisma.term.findFirst({ where: { id: dto.termId } });
      if (!term) throw new BadRequestException('Term not found');
      if (term.academicYearId !== cls.academicYearId) {
        throw new BadRequestException('The term must belong to the class academic year');
      }
    }
    const opensAt = this.parseDateTime(dto.opensAt, 'opensAt');
    const closesAt = this.parseDateTime(dto.closesAt, 'closesAt');
    if (closesAt <= opensAt) throw new BadRequestException('closesAt must be after opensAt');
    if (closesAt <= new Date()) throw new BadRequestException('closesAt must be in the future');
    const row = await this.prisma.onlineTest.create({
      data: {
        title: dto.title,
        instructions: dto.instructions ?? null,
        classId: dto.classId,
        subjectId: dto.subjectId,
        academicYearId: cls.academicYearId,
        termId: dto.termId ?? null,
        durationMinutes: dto.durationMinutes,
        opensAt,
        closesAt,
        shuffleQuestions: dto.shuffleQuestions ?? false,
        createdById: actor.id,
      },
      include: TEST_DETAIL_INCLUDE,
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'ONLINE_TEST_CREATED',
      entityType: 'OnlineTest',
      entityId: row.id,
      after: { title: dto.title, classId: dto.classId, subjectId: dto.subjectId, durationMinutes: dto.durationMinutes },
    });
    return this.toPublicTest(row, new Date(), 0, null);
  }

  async listTests(actor: AuthenticatedUser, query: OnlineTestQueryDto) {
    this.assertCanRead(actor);
    const where: Prisma.OnlineTestWhereInput = {
      AND: [
        await this.testScopeWhere(actor),
        { deletedAt: null },
        query.classId ? { classId: query.classId } : {},
        query.subjectId ? { subjectId: query.subjectId } : {},
        query.termId ? { termId: query.termId } : {},
        query.status ? { status: query.status } : {},
        query.search ? { title: { contains: query.search, mode: 'insensitive' } } : {},
      ],
    };
    const [total, rows] = await Promise.all([
      this.prisma.onlineTest.count({ where }),
      this.prisma.onlineTest.findMany({
        where,
        include: TEST_LIST_INCLUDE,
        orderBy: { [query.sort]: query.order },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    const now = new Date();
    const pending = await this.pendingManualCounts(rows.map((r) => r.id));
    let myAttempts: Record<string, PublicOnlineTestAttemptSummary> = {};
    if (actor.role === 'STUDENT') {
      const studentIds = await this.ownStudentIds(actor);
      if (studentIds.length > 0) {
        const attempts = await this.prisma.onlineTestAttempt.findMany({
          where: { studentId: { in: studentIds }, testId: { in: rows.map((r) => r.id) } },
          include: ATTEMPT_SUMMARY_INCLUDE,
        });
        myAttempts = Object.fromEntries(attempts.map((a) => [a.testId, this.toAttemptSummary(a)]));
      }
    }
    return {
      data: rows.map((r) =>
        this.toPublicTest(r, now, pending[r.id] ?? 0, myAttempts[r.id] ?? null, false),
      ),
      meta: { total, page: query.page, pageSize: query.pageSize },
    };
  }

  async getTest(actor: AuthenticatedUser, id: string): Promise<PublicOnlineTest> {
    const test = await this.requireReadableTest(actor, id);
    const now = new Date();
    const pending = await this.pendingManualCounts([test.id]);
    let myAttempt: PublicOnlineTestAttemptSummary | null = null;
    if (actor.role === 'STUDENT') {
      const studentIds = await this.ownStudentIds(actor);
      if (studentIds.length > 0) {
        const attempt = await this.prisma.onlineTestAttempt.findFirst({
          where: { testId: id, studentId: { in: studentIds } },
          include: ATTEMPT_SUMMARY_INCLUDE,
        });
        if (attempt) myAttempt = this.toAttemptSummary(attempt);
      }
    }
    return this.toPublicTest(test, now, pending[test.id] ?? 0, myAttempt);
  }

  async updateTest(
    actor: AuthenticatedUser,
    id: string,
    dto: UpdateOnlineTestDto,
  ): Promise<PublicOnlineTest> {
    const test = await this.requireWritableTest(actor, id);
    const now = new Date();
    const effective = effectiveTestStatus(test.status, test.opensAt, test.closesAt, now);
    if (effective === 'ACTIVE' || effective === 'CLOSED') {
      throw new ConflictException(`An ${effective.toLowerCase()} test cannot be edited`);
    }
    const opensAt = dto.opensAt !== undefined ? this.parseDateTime(dto.opensAt, 'opensAt') : test.opensAt;
    const closesAt = dto.closesAt !== undefined ? this.parseDateTime(dto.closesAt, 'closesAt') : test.closesAt;
    if (closesAt <= opensAt) throw new BadRequestException('closesAt must be after opensAt');
    if (closesAt <= now) throw new BadRequestException('closesAt must be in the future');
    const updated = await this.prisma.onlineTest.update({
      where: { id },
      data: {
        title: dto.title,
        instructions: dto.instructions,
        durationMinutes: dto.durationMinutes,
        opensAt,
        closesAt,
        shuffleQuestions: dto.shuffleQuestions,
      },
      include: TEST_DETAIL_INCLUDE,
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'ONLINE_TEST_UPDATED',
      entityType: 'OnlineTest',
      entityId: id,
      before: { title: test.title, durationMinutes: test.durationMinutes },
      after: { title: updated.title, durationMinutes: updated.durationMinutes },
    });
    const pending = await this.pendingManualCounts([id]);
    return this.toPublicTest(updated, now, pending[id] ?? 0, null);
  }

  async setQuestions(
    actor: AuthenticatedUser,
    id: string,
    dto: SetOnlineTestQuestionsDto,
  ): Promise<PublicOnlineTest> {
    const test = await this.requireWritableTest(actor, id);
    if (test.status !== 'DRAFT') {
      throw new ConflictException('Questions can only be changed while a test is a draft — a published test is frozen');
    }
    if (new Set(dto.questionIds).size !== dto.questionIds.length) {
      throw new BadRequestException('Each question may appear only once in a test');
    }
    const questions = await this.prisma.onlineQuestion.findMany({
      where: { id: { in: dto.questionIds }, deletedAt: null },
    });
    if (questions.length !== dto.questionIds.length) {
      throw new BadRequestException('One or more questions were not found');
    }
    const wrongScope = questions.find((q) => q.classId !== test.classId || q.subjectId !== test.subjectId);
    if (wrongScope) {
      throw new BadRequestException('Every question must belong to the same class and subject as the test');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.onlineTestQuestion.deleteMany({ where: { testId: id } });
      for (let i = 0; i < dto.questionIds.length; i++) {
        await tx.onlineTestQuestion.create({
          data: { testId: id, questionId: dto.questionIds[i]!, sequence: i + 1, createdById: actor.id },
        });
      }
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'ONLINE_TEST_QUESTIONS_SET',
      entityType: 'OnlineTest',
      entityId: id,
      after: { questionCount: dto.questionIds.length },
    });
    const updated = await this.prisma.onlineTest.findFirstOrThrow({
      where: { id },
      include: TEST_DETAIL_INCLUDE,
    });
    return this.toPublicTest(updated, new Date(), 0, null);
  }

  async publishTest(actor: AuthenticatedUser, id: string): Promise<PublicOnlineTest> {
    const test = await this.requireWritableTest(actor, id);
    if (test.status !== 'DRAFT') {
      throw new ConflictException('Only a draft test can be published');
    }
    if (test.questions.length === 0) {
      throw new BadRequestException('A test needs at least one question before it can be published');
    }
    const now = new Date();
    if (test.closesAt <= now) {
      throw new BadRequestException('The test window has already closed — extend closesAt first');
    }
    const status: OnlineTestStatus = now >= test.opensAt ? 'ACTIVE' : 'SCHEDULED';
    const updated = await this.prisma.onlineTest.update({
      where: { id },
      data: { status, publishedAt: now, publishedById: actor.id },
      include: TEST_DETAIL_INCLUDE,
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'ONLINE_TEST_PUBLISHED',
      entityType: 'OnlineTest',
      entityId: id,
      after: { status, questionCount: test.questions.length },
    });
    return this.toPublicTest(updated, now, 0, null);
  }

  async closeTest(actor: AuthenticatedUser, id: string): Promise<PublicOnlineTest> {
    const test = await this.requireWritableTest(actor, id);
    const now = new Date();
    const effective = effectiveTestStatus(test.status, test.opensAt, test.closesAt, now);
    if (effective === 'CLOSED') {
      throw new ConflictException('This test is already closed');
    }
    if (effective === 'DRAFT') {
      throw new ConflictException('A draft test cannot be closed — delete it instead');
    }
    // Closing auto-submits anyone still taking the test, so no work is lost.
    const inProgress = await this.prisma.onlineTestAttempt.findMany({
      where: { testId: id, status: 'IN_PROGRESS' },
      include: ATTEMPT_INCLUDE,
    });
    for (const attempt of inProgress) {
      await this.autoSubmit(attempt, 'AUTO', now);
    }
    const updated = await this.prisma.onlineTest.update({
      where: { id },
      data: { status: 'CLOSED', closedAt: now, closedById: actor.id },
      include: TEST_DETAIL_INCLUDE,
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'ONLINE_TEST_CLOSED',
      entityType: 'OnlineTest',
      entityId: id,
      before: { status: test.status },
      after: { status: 'CLOSED', autoSubmittedAttempts: inProgress.length },
    });
    const pending = await this.pendingManualCounts([id]);
    return this.toPublicTest(updated, now, pending[id] ?? 0, null);
  }

  async removeTest(actor: AuthenticatedUser, id: string): Promise<void> {
    if (!(STAFF_ADMINS as readonly string[]).includes(actor.role)) {
      throw new ForbiddenException('Only admins may delete a test');
    }
    const test = await this.requireReadableTest(actor, id);
    if (test.status !== 'DRAFT') {
      throw new ConflictException('Only a draft test can be deleted — published tests keep their history');
    }
    if (test._count.attempts > 0) {
      throw new ConflictException('This test already has attempts and cannot be deleted');
    }
    await this.prisma.onlineTest.update({
      where: { id },
      data: { deletedAt: new Date(), deletedById: actor.id },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'ONLINE_TEST_DELETED',
      entityType: 'OnlineTest',
      entityId: id,
      before: { title: test.title },
    });
  }

  // ── Attempts ────────────────────────────────────────────────────────────

  /** Load an attempt with its test + answers, or 404. */
  private async requireAttempt(id: string): Promise<AttemptRow> {
    const attempt = await this.prisma.onlineTestAttempt.findFirst({
      where: { id },
      include: ATTEMPT_INCLUDE,
    });
    if (!attempt) throw new NotFoundException('Attempt not found');
    return attempt;
  }

  /** Load an attempt the caller may read (own, own child's, own class's, or admin's), or 404. */
  private async requireReadableAttempt(actor: AuthenticatedUser, id: string): Promise<AttemptRow> {
    this.assertCanRead(actor);
    const attempt = await this.requireAttempt(id);
    if ((STAFF_ADMINS as readonly string[]).includes(actor.role)) return attempt;
    if (actor.role === 'TEACHER') {
      const classIds = await this.teacherClassIds(actor.id);
      if (!classIds.includes(attempt.test.classId)) throw new NotFoundException('Attempt not found');
      return attempt;
    }
    const studentIds = await this.ownStudentIds(actor);
    if (!studentIds.includes(attempt.studentId)) throw new NotFoundException('Attempt not found');
    return attempt;
  }

  /** The student record for a STUDENT actor, or 404 when they have none. */
  private async ownStudent(actor: AuthenticatedUser) {
    const student = await this.prisma.student.findFirst({
      where: { userId: actor.id, deletedAt: null },
    });
    if (!student) throw new NotFoundException('No student record is linked to this account');
    return student;
  }

  /**
   * Auto-mark the objective answers of an attempt and return its new score.
   * Already-marked answers (including teacher-marked SHORT answers) are
   * never overwritten.
   */
  private async markObjectives(attempt: AttemptRow): Promise<number> {
    for (const answer of attempt.answers) {
      if (answer.marksAwarded !== null) continue;
      const marked = markObjectiveAnswer(
        answer.question.type as QuestionType,
        answer.answer,
        answer.question.correctAnswer,
        answer.question.marks,
      );
      if (!marked) continue;
      await this.prisma.onlineTestAnswer.update({
        where: { id: answer.id },
        data: { isCorrect: marked.isCorrect, marksAwarded: marked.marksAwarded },
      });
      answer.isCorrect = marked.isCorrect;
      answer.marksAwarded = marked.marksAwarded;
    }
    return scoreAttempt(attempt.answers);
  }

  /**
   * Finish an in-progress attempt at `submittedAt` with the given kind.
   * Objective answers are auto-marked; SHORT answers stay unmarked for a
   * teacher. The stored score is recomputed from the answers by the same
   * pure function used everywhere else.
   */
  private async autoSubmit(
    attempt: AttemptRow,
    kind: 'MANUAL' | 'AUTO',
    submittedAt: Date,
  ): Promise<AttemptRow> {
    const score = await this.markObjectives(attempt);
    const updated = await this.prisma.onlineTestAttempt.update({
      where: { id: attempt.id },
      data: {
        status: kind === 'AUTO' ? 'EXPIRED' : 'SUBMITTED',
        submitKind: kind,
        submittedAt,
        score,
      },
      include: ATTEMPT_INCLUDE,
    });
    await this.audit.write({
      actorId: attempt.student.userId ?? undefined,
      action: kind === 'AUTO' ? 'ONLINE_TEST_ATTEMPT_EXPIRED' : 'ONLINE_TEST_ATTEMPT_SUBMITTED',
      entityType: 'OnlineTestAttempt',
      entityId: attempt.id,
      after: { testId: attempt.testId, status: updated.status, score, maxScore: attempt.maxScore },
    });
    return updated;
  }

  /**
   * If an in-progress attempt is past its server deadline, auto-submit it
   * as EXPIRED (submitted at the deadline, with whatever answers were
   * saved) and return the finished attempt. Otherwise return it unchanged.
   */
  private async expireAttemptIfOverdue(attempt: AttemptRow, now: Date = new Date()): Promise<AttemptRow> {
    if (attempt.status !== 'IN_PROGRESS') return attempt;
    if (now <= attempt.expiresAt) return attempt;
    return this.autoSubmit(attempt, 'AUTO', attempt.expiresAt);
  }

  async startAttempt(actor: AuthenticatedUser, testId: string): Promise<PublicAttemptTake> {
    if (actor.role !== 'STUDENT') {
      throw new ForbiddenException('Only students take tests');
    }
    const test = await this.requireReadableTest(actor, testId);
    const now = new Date();
    if (!isTestOpenNow(test.status, test.opensAt, test.closesAt, now)) {
      throw new BadRequestException('This test is not open for attempts right now');
    }
    const student = await this.ownStudent(actor);
    const year = await this.currentAcademicYear();
    const enrollment = await this.prisma.enrollment.findFirst({
      where: { studentId: student.id, classId: test.classId, academicYearId: year.id, status: 'ACTIVE' },
    });
    if (!enrollment) {
      throw new ForbiddenException('You are not enrolled in this test class');
    }
    const existing = await this.prisma.onlineTestAttempt.findUnique({
      where: { testId_studentId: { testId, studentId: student.id } },
      include: ATTEMPT_INCLUDE,
    });
    if (existing) {
      throw new ConflictException('You have already attempted this test — re-attempts are not allowed');
    }
    const questionIds = test.questions.map((q) => q.questionId);
    const order = test.shuffleQuestions ? shuffleIds(questionIds) : questionIds;
    const maxScore = test.questions.reduce((s, q) => s + q.question.marks, 0);
    const expiresAt = computeDeadline(now, test.durationMinutes, test.closesAt);
    const attempt = await this.prisma.onlineTestAttempt.create({
      data: {
        testId,
        studentId: student.id,
        startedAt: now,
        expiresAt,
        maxScore,
        questionOrder: order,
        createdById: actor.id,
      },
      include: ATTEMPT_INCLUDE,
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'ONLINE_TEST_ATTEMPT_STARTED',
      entityType: 'OnlineTestAttempt',
      entityId: attempt.id,
      after: { testId, studentId: student.id, expiresAt: expiresAt.toISOString() },
    });
    return this.toTakeView(attempt, now);
  }

  /** The take view: questions in the frozen per-attempt order, no correct answers, ever. */
  private toTakeView(attempt: AttemptRow, now: Date): PublicAttemptTake {
    const order = Array.isArray(attempt.questionOrder) ? (attempt.questionOrder as string[]) : [];
    const questionById = new Map(attempt.test.questions.map((q) => [q.questionId, q.question] as const));
    const sequenceById = new Map(attempt.test.questions.map((q) => [q.questionId, q.sequence] as const));
    const answerById = new Map(attempt.answers.map((a) => [a.questionId, a.answer] as const));
    const questions: PublicAttemptQuestion[] = order
      .map((questionId): PublicAttemptQuestion | null => {
        const question = questionById.get(questionId);
        if (!question) return null;
        return {
          questionId,
          sequence: sequenceById.get(questionId) ?? 0,
          type: question.type as QuestionType,
          prompt: question.prompt,
          options: normalizeOptions(question.type as QuestionType, question.options),
          marks: question.marks,
          difficulty: question.difficulty,
          topic: question.topic,
          answer: answerById.get(questionId) ?? null,
        };
      })
      .filter((q): q is PublicAttemptQuestion => q !== null);
    return {
      attemptId: attempt.id,
      testId: attempt.testId,
      testTitle: attempt.test.title,
      durationMinutes: attempt.test.durationMinutes,
      startedAt: attempt.startedAt.toISOString(),
      expiresAt: attempt.expiresAt.toISOString(),
      remainingSeconds: remainingSeconds(attempt.expiresAt, now),
      questions,
    };
  }

  async getTake(actor: AuthenticatedUser, attemptId: string): Promise<PublicAttemptTake> {
    if (actor.role !== 'STUDENT') {
      throw new ForbiddenException('Only students take tests');
    }
    const attempt = await this.requireReadableAttempt(actor, attemptId);
    if (attempt.student.userId !== actor.id) {
      throw new NotFoundException('Attempt not found');
    }
    const finished = await this.expireAttemptIfOverdue(attempt);
    if (finished.status !== 'IN_PROGRESS') {
      throw new ConflictException('This attempt has expired and was auto-submitted — see your result instead');
    }
    return this.toTakeView(finished, new Date());
  }

  async saveAnswer(
    actor: AuthenticatedUser,
    attemptId: string,
    dto: SaveTestAnswerDto,
  ): Promise<{ questionId: string; answer: unknown }> {
    if (actor.role !== 'STUDENT') {
      throw new ForbiddenException('Only students take tests');
    }
    const attempt = await this.requireReadableAttempt(actor, attemptId);
    if (attempt.student.userId !== actor.id) {
      throw new NotFoundException('Attempt not found');
    }
    const finished = await this.expireAttemptIfOverdue(attempt);
    if (finished.status !== 'IN_PROGRESS') {
      throw new ConflictException('This attempt is already finished — answers can no longer be changed');
    }
    if (dto.answer === undefined) {
      throw new BadRequestException('answer is required (send null to clear the answer)');
    }
    const link = finished.test.questions.find((q) => q.questionId === dto.questionId);
    if (!link) throw new NotFoundException('Question is not part of this test');
    const question = link.question;
    const options = normalizeOptions(question.type as QuestionType, question.options);
    const error = validateAnswer(question.type as QuestionType, options, dto.answer);
    if (error) throw new BadRequestException(error);
    if (dto.answer === null || dto.answer === undefined) {
      await this.prisma.onlineTestAnswer.deleteMany({
        where: { attemptId, questionId: dto.questionId },
      });
      return { questionId: dto.questionId, answer: null };
    }
    await this.prisma.onlineTestAnswer.upsert({
      where: { attemptId_questionId: { attemptId, questionId: dto.questionId } },
      update: { answer: dto.answer as Prisma.InputJsonValue },
      create: {
        attemptId,
        questionId: dto.questionId,
        answer: dto.answer as Prisma.InputJsonValue,
      },
    });
    return { questionId: dto.questionId, answer: dto.answer };
  }

  async submitAttempt(actor: AuthenticatedUser, attemptId: string): Promise<PublicOnlineTestAttempt> {
    if (actor.role !== 'STUDENT') {
      throw new ForbiddenException('Only students take tests');
    }
    const attempt = await this.requireReadableAttempt(actor, attemptId);
    if (attempt.student.userId !== actor.id) {
      throw new NotFoundException('Attempt not found');
    }
    const now = new Date();
    const finished = await this.expireAttemptIfOverdue(attempt, now);
    if (finished.status !== 'IN_PROGRESS') {
      // Already finished (expired at the deadline, or submitted) — return
      // the finished attempt rather than erroring on a double submit.
      return this.toPublicAttempt(finished, this.maySeeCorrectAnswers(actor, finished));
    }
    const submitted = await this.autoSubmit(finished, 'MANUAL', now);
    return this.toPublicAttempt(submitted, this.maySeeCorrectAnswers(actor, submitted));
  }

  /** Staff always see correct answers; students/parents only after the test closes. */
  private maySeeCorrectAnswers(actor: AuthenticatedUser, attempt: AttemptRow): boolean {
    if ((STAFF_ADMINS as readonly string[]).includes(actor.role) || actor.role === 'TEACHER') return true;
    const effective = effectiveTestStatus(
      attempt.test.status,
      attempt.test.opensAt,
      attempt.test.closesAt,
      new Date(),
    );
    return effective === 'CLOSED';
  }

  async getAttempt(actor: AuthenticatedUser, attemptId: string): Promise<PublicOnlineTestAttempt> {
    const attempt = await this.requireReadableAttempt(actor, attemptId);
    const finished = await this.expireAttemptIfOverdue(attempt);
    return this.toPublicAttempt(finished, this.maySeeCorrectAnswers(actor, finished));
  }

  async listAttempts(actor: AuthenticatedUser, query: OnlineTestAttemptQueryDto) {
    this.assertCanRead(actor);
    let where: Prisma.OnlineTestAttemptWhereInput = {};
    if (actor.role === 'TEACHER') {
      where = { test: { classId: { in: await this.teacherClassIds(actor.id) } } };
    } else if (actor.role === 'STUDENT' || actor.role === 'PARENT') {
      where = { studentId: { in: await this.ownStudentIds(actor) } };
    }
    const scoped: Prisma.OnlineTestAttemptWhereInput = {
      AND: [
        where,
        query.testId ? { testId: query.testId } : {},
        query.studentId ? { studentId: query.studentId } : {},
        query.status ? { status: query.status } : {},
      ],
    };
    const [total, rows] = await Promise.all([
      this.prisma.onlineTestAttempt.count({ where: scoped }),
      this.prisma.onlineTestAttempt.findMany({
        where: scoped,
        include: ATTEMPT_SUMMARY_INCLUDE,
        orderBy: { startedAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return {
      data: rows.map((r) => this.toAttemptSummary(r)),
      meta: { total, page: query.page, pageSize: query.pageSize },
    };
  }

  async markAnswer(
    actor: AuthenticatedUser,
    attemptId: string,
    questionId: string,
    dto: MarkTestAnswerDto,
  ): Promise<PublicOnlineTestAttempt> {
    const attempt = await this.requireReadableAttempt(actor, attemptId);
    if (!(await this.canWrite(actor, attempt.test.classId, attempt.test.subjectId))) {
      throw new ForbiddenException('You can only mark answers for your own class-subjects');
    }
    if (attempt.status === 'IN_PROGRESS') {
      throw new ConflictException('This attempt is still in progress — it can only be marked after submission');
    }
    const link = attempt.test.questions.find((q) => q.questionId === questionId);
    if (!link) throw new NotFoundException('Question is not part of this test');
    const question = link.question;
    if (question.type !== 'SHORT') {
      throw new BadRequestException('Only short-answer questions are marked by hand — objective questions are auto-marked');
    }
    if (dto.marksAwarded > question.marks) {
      throw new BadRequestException(`Marks awarded cannot exceed the question's ${question.marks} marks`);
    }
    const saved = attempt.answers.find((a) => a.questionId === questionId);
    if (!saved) throw new NotFoundException('The student did not answer this question');
    const isCorrect = dto.isCorrect ?? dto.marksAwarded === question.marks;
    await this.prisma.onlineTestAnswer.update({
      where: { id: saved.id },
      data: { marksAwarded: dto.marksAwarded, isCorrect, markedById: actor.id, markedAt: new Date() },
    });
    const refreshed = await this.requireAttempt(attemptId);
    const score = scoreAttempt(refreshed.answers);
    await this.prisma.onlineTestAttempt.update({ where: { id: attemptId }, data: { score } });
    refreshed.score = score;
    await this.audit.write({
      actorId: actor.id,
      action: 'ONLINE_TEST_ANSWER_MARKED',
      entityType: 'OnlineTestAnswer',
      entityId: saved.id,
      before: { marksAwarded: saved.marksAwarded, isCorrect: saved.isCorrect },
      after: { marksAwarded: dto.marksAwarded, isCorrect },
    });
    return this.toPublicAttempt(refreshed, true);
  }

  // ── Reports ─────────────────────────────────────────────────────────────

  async classReport(actor: AuthenticatedUser, testId: string): Promise<TestClassReport> {
    this.assertCanRead(actor);
    if (actor.role === 'STUDENT' || actor.role === 'PARENT') {
      throw new ForbiddenException('Class reports are for staff only');
    }
    const test = await this.requireReadableTest(actor, testId);
    // Reports are for "own tests" (matrix §12): a teacher sees them only
    // for tests of their own class-subjects, not every test in their class.
    if (actor.role === 'TEACHER' && !(await this.canWrite(actor, test.classId, test.subjectId))) {
      throw new NotFoundException('Test not found');
    }
    const attempts = await this.prisma.onlineTestAttempt.findMany({
      where: { testId },
      include: ATTEMPT_SUMMARY_INCLUDE,
      orderBy: { startedAt: 'asc' },
    });
    const finished = attempts.filter((a) => a.status !== 'IN_PROGRESS');
    const inProgress = attempts.length - finished.length;
    const percents = finished.map((a) => percentOf(a.score, a.maxScore));
    const scores = finished.map((a) => a.score);
    return {
      testId: test.id,
      testTitle: test.title,
      totalMarks: test.questions.reduce((s, q) => s + q.question.marks, 0),
      participants: finished.length,
      submitted: attempts.filter((a) => a.status === 'SUBMITTED').length,
      expired: attempts.filter((a) => a.status === 'EXPIRED').length,
      inProgress,
      averageScore: scores.length > 0 ? Number((scores.reduce((s, v) => s + v, 0) / scores.length).toFixed(2)) : 0,
      averagePercent: percents.length > 0 ? Number((percents.reduce((s, v) => s + v, 0) / percents.length).toFixed(2)) : 0,
      highestScore: scores.length > 0 ? Math.max(...scores) : 0,
      lowestScore: scores.length > 0 ? Math.min(...scores) : 0,
      distribution: distribution(percents),
      students: attempts.map((a) => ({
        studentId: a.studentId,
        studentName: this.studentName(a.student),
        admissionNo: a.student.admissionNo,
        status: a.status,
        score: a.score,
        maxScore: a.maxScore,
        percent: percentOf(a.score, a.maxScore),
        submittedAt: a.submittedAt ? a.submittedAt.toISOString() : null,
      })),
    };
  }

  async questionReport(actor: AuthenticatedUser, testId: string): Promise<TestQuestionReport> {
    this.assertCanRead(actor);
    if (actor.role === 'STUDENT' || actor.role === 'PARENT') {
      throw new ForbiddenException('Question reports are for staff only');
    }
    const test = await this.requireReadableTest(actor, testId);
    // Same "own tests" rule as the class report (see classReport).
    if (actor.role === 'TEACHER' && !(await this.canWrite(actor, test.classId, test.subjectId))) {
      throw new NotFoundException('Test not found');
    }
    const answers = await this.prisma.onlineTestAnswer.findMany({
      where: { attempt: { testId, status: { in: ['SUBMITTED', 'EXPIRED'] } } },
      include: { question: true },
    });
    const byQuestion = new Map<string, { isCorrect: boolean | null; marksAwarded: number | null }[]>();
    for (const a of answers) {
      const list = byQuestion.get(a.questionId) ?? [];
      list.push({ isCorrect: a.isCorrect, marksAwarded: a.marksAwarded });
      byQuestion.set(a.questionId, list);
    }
    const questions: QuestionAnalysis[] = test.questions.map((link) => {
      const analysis = analyzeQuestion({
        type: link.question.type as QuestionType,
        answers: byQuestion.get(link.questionId) ?? [],
      });
      return {
        questionId: link.questionId,
        sequence: link.sequence,
        type: link.question.type as QuestionType,
        prompt: link.question.prompt,
        marks: link.question.marks,
        ...analysis,
      };
    });
    const mostMissed = questions
      .filter((q) => q.type !== 'SHORT' && q.answered > 0)
      .sort((a, b) => (a.percentCorrect ?? 0) - (b.percentCorrect ?? 0));
    return { testId: test.id, testTitle: test.title, questions, mostMissed };
  }

  async studentReport(actor: AuthenticatedUser, studentId: string): Promise<StudentTestSummary> {
    this.assertCanRead(actor);
    const student = await this.prisma.student.findFirst({
      where: { id: studentId, deletedAt: null },
    });
    if (!student) throw new NotFoundException('Student not found');
    if (actor.role === 'STUDENT' || actor.role === 'PARENT') {
      const own = await this.ownStudentIds(actor);
      if (!own.includes(studentId)) throw new NotFoundException('Student not found');
    } else if (actor.role === 'TEACHER') {
      const classIds = await this.teacherClassIds(actor.id);
      const year = await this.currentAcademicYear();
      const enrolled = await this.prisma.enrollment.findFirst({
        where: { studentId, academicYearId: year.id, status: 'ACTIVE', classId: { in: classIds } },
      });
      if (!enrolled) throw new NotFoundException('Student not found');
    }
    const attempts = await this.prisma.onlineTestAttempt.findMany({
      where: { studentId },
      include: { test: { select: { title: true, subject: { select: { name: true } } } } },
      orderBy: { startedAt: 'desc' },
    });
    const finished = attempts.filter((a) => a.status !== 'IN_PROGRESS');
    const percents = finished.map((a) => percentOf(a.score, a.maxScore));
    return {
      studentId: student.id,
      studentName: this.studentName(student),
      admissionNo: student.admissionNo,
      attempts: attempts.map((a) => ({
        testId: a.testId,
        testTitle: a.test.title,
        subjectName: a.test.subject.name,
        status: a.status,
        score: a.score,
        maxScore: a.maxScore,
        percent: percentOf(a.score, a.maxScore),
        submittedAt: a.submittedAt ? a.submittedAt.toISOString() : null,
      })),
      averagePercent:
        percents.length > 0 ? Number((percents.reduce((s, v) => s + v, 0) / percents.length).toFixed(2)) : null,
      totalAttempts: attempts.length,
    };
  }

  async subjectReport(actor: AuthenticatedUser, query: SubjectTestReportQueryDto): Promise<SubjectTestReport> {
    this.assertCanRead(actor);
    if (actor.role === 'STUDENT' || actor.role === 'PARENT') {
      throw new ForbiddenException('Subject reports are for staff only');
    }
    const subject = await this.prisma.subject.findFirst({
      where: { id: query.subjectId, deletedAt: null },
    });
    if (!subject) throw new NotFoundException('Subject not found');
    if (actor.role === 'TEACHER') {
      const teaches = await this.prisma.classSubject.findFirst({
        where: { subjectId: query.subjectId, teacherId: actor.id },
      });
      if (!teaches) throw new NotFoundException('Subject not found');
    }
    const year = query.academicYearId
      ? await this.prisma.academicYear.findFirst({ where: { id: query.academicYearId } })
      : await this.currentAcademicYear();
    if (!year) throw new BadRequestException('Academic year not found');
    const tests = await this.prisma.onlineTest.findMany({
      where: {
        subjectId: query.subjectId,
        academicYearId: year.id,
        termId: query.termId ?? undefined,
        deletedAt: null,
        status: { in: ['SCHEDULED', 'ACTIVE', 'CLOSED'] },
      },
      include: { _count: { select: { attempts: true } } },
      orderBy: { opensAt: 'asc' },
    });
    const attempts = await this.prisma.onlineTestAttempt.findMany({
      where: { testId: { in: tests.map((t) => t.id) }, status: { in: ['SUBMITTED', 'EXPIRED'] } },
      select: { testId: true, score: true, maxScore: true },
    });
    const byTest = tests.map((t) => {
      const rows = attempts.filter((a) => a.testId === t.id);
      const percents = rows.map((a) => percentOf(a.score, a.maxScore));
      return {
        testId: t.id,
        testTitle: t.title,
        attempts: rows.length,
        averagePercent:
          percents.length > 0 ? Number((percents.reduce((s, v) => s + v, 0) / percents.length).toFixed(2)) : null,
      };
    });
    const allPercents = attempts.map((a) => percentOf(a.score, a.maxScore));
    return {
      subjectId: subject.id,
      subjectName: subject.name,
      subjectCode: subject.code,
      tests: tests.length,
      attempts: attempts.length,
      averagePercent:
        allPercents.length > 0
          ? Number((allPercents.reduce((s, v) => s + v, 0) / allPercents.length).toFixed(2))
          : null,
      byTest,
    };
  }
}
