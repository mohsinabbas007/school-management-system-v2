/**
 * Unit tests for Module 10 — Online Tests (service rules, mocked Prisma).
 * Pure timing/marking maths is tested directly in tests.marking.spec.ts;
 * full flows against a real database live in test/online-tests.e2e-spec.ts.
 */
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import { OnlineTestsService } from './online-tests.service';

describe('OnlineTestsService (mocked Prisma)', () => {
  let service: OnlineTestsService;
  let prisma: any;
  let tx: any;
  let audit: any;

  const admin = { id: 'admin-1', email: 'admin@school.local', role: 'ADMIN' as const, firstName: 'School', lastName: 'Admin' };
  const teacher = { ...admin, id: 'teacher-1', email: 'teacher@school.local', role: 'TEACHER' as const };
  const otherTeacher = { ...admin, id: 'teacher-2', email: 'other@school.local', role: 'TEACHER' as const };
  const studentUser = { ...admin, id: 'student-user-1', email: 'ayesha@student.local', role: 'STUDENT' as const };
  const parent = { ...admin, id: 'parent-1', email: 'parent@school.local', role: 'PARENT' as const };

  const yearRow = { id: 'year-1', name: '2026-27' };
  const classRow = { id: 'class-1', name: 'Class-1', academicYearId: 'year-1' };
  const subjectRow = { id: 'subject-1', name: 'English', code: 'ENG' };
  const otherSubjectRow = { id: 'subject-2', name: 'Maths', code: 'MATH' };
  const termRow = { id: 'term-1', name: 'Term 2', academicYearId: 'year-1' };

  // Time-relative helpers: the suite runs against the real clock, so windows
  // are built around "now" instead of fixed dates.
  const now = () => new Date();
  const minutesFromNow = (m: number) => new Date(Date.now() + m * 60_000);
  const openWindow = () => ({ opensAt: minutesFromNow(-60), closesAt: minutesFromNow(120) });
  const futureWindow = () => ({ opensAt: minutesFromNow(60), closesAt: minutesFromNow(120) });

  function questionFixture(overrides: Record<string, unknown> = {}) {
    return {
      id: 'q-1',
      subjectId: 'subject-1',
      subject: subjectRow,
      classId: 'class-1',
      class: classRow,
      type: 'MCQ',
      prompt: 'What is 7 × 8?',
      options: ['54', '56', '58'],
      correctAnswer: '56',
      marks: 2,
      difficulty: 'MEDIUM',
      topic: 'Multiplication',
      deletedAt: null,
      createdAt: new Date('2026-12-01'),
      updatedAt: new Date('2026-12-01'),
      createdById: 'admin-1',
      _count: { testQuestions: 0 },
      ...overrides,
    };
  }

  function testFixture(overrides: Record<string, unknown> = {}) {
    const question = questionFixture();
    return {
      id: 'test-1',
      title: 'Class-1 English — Weekly Quiz',
      instructions: null,
      classId: 'class-1',
      class: classRow,
      subjectId: 'subject-1',
      subject: subjectRow,
      academicYearId: 'year-1',
      academicYear: yearRow,
      termId: 'term-1',
      term: termRow,
      durationMinutes: 30,
      opensAt: new Date('2026-12-08T08:00:00.000Z'),
      closesAt: new Date('2026-12-08T10:00:00.000Z'),
      shuffleQuestions: false,
      status: 'DRAFT',
      publishedAt: null,
      publishedById: null,
      closedAt: null,
      closedById: null,
      deletedAt: null,
      createdAt: new Date('2026-12-01'),
      updatedAt: new Date('2026-12-01'),
      createdById: 'admin-1',
      questions: [{ questionId: 'q-1', sequence: 1, question }],
      _count: { attempts: 0 },
      ...overrides,
    };
  }

  function attemptFixture(overrides: Record<string, unknown> = {}) {
    const test = testFixture({ status: 'ACTIVE' });
    return {
      id: 'attempt-1',
      testId: 'test-1',
      studentId: 'student-1',
      startedAt: new Date('2026-12-08T09:00:00.000Z'),
      expiresAt: new Date('2026-12-08T09:30:00.000Z'),
      submittedAt: null,
      status: 'IN_PROGRESS',
      submitKind: null,
      score: 0,
      maxScore: 2,
      questionOrder: ['q-1'],
      createdAt: new Date('2026-12-08T09:00:00.000Z'),
      updatedAt: new Date('2026-12-08T09:00:00.000Z'),
      test,
      student: { id: 'student-1', firstName: 'Ayesha', lastName: 'Khan', admissionNo: 'ADM-2026-0001', userId: 'student-user-1' },
      answers: [
        {
          id: 'ans-1',
          attemptId: 'attempt-1',
          questionId: 'q-1',
          answer: '56',
          isCorrect: null,
          marksAwarded: null,
          markedById: null,
          markedAt: null,
          question: questionFixture(),
        },
      ],
      ...overrides,
    };
  }

  function delegate() {
    return {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      deleteMany: jest.fn(),
      upsert: jest.fn(),
      aggregate: jest.fn(),
    };
  }

  beforeEach(async () => {
    tx = {
      onlineQuestion: delegate(),
      onlineTest: delegate(),
      onlineTestQuestion: delegate(),
      onlineTestAttempt: delegate(),
      onlineTestAnswer: delegate(),
    };
    prisma = {
      academicYear: delegate(),
      section: delegate(),
      classSubject: delegate(),
      student: delegate(),
      studentGuardian: delegate(),
      enrollment: delegate(),
      onlineQuestion: delegate(),
      onlineTest: delegate(),
      onlineTestQuestion: delegate(),
      onlineTestAttempt: delegate(),
      onlineTestAnswer: delegate(),
      class: delegate(),
      subject: delegate(),
      term: delegate(),
      $transaction: jest.fn(async (cb: any) => cb(tx)),
    };
    audit = { write: jest.fn().mockResolvedValue(undefined) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OnlineTestsService,
        { provide: PrismaService, useValue: prisma },
        { provide: AuditService, useValue: audit },
      ],
    }).compile();
    service = module.get<OnlineTestsService>(OnlineTestsService);

    // Defaults shared by most tests.
    prisma.academicYear.findFirst.mockResolvedValue(yearRow);
    prisma.classSubject.findUnique.mockResolvedValue({ teacherId: 'teacher-1' });
    prisma.section.findFirst.mockResolvedValue(null);
    prisma.section.findMany.mockResolvedValue([]);
    prisma.classSubject.findMany.mockResolvedValue([{ classId: 'class-1', subjectId: 'subject-1' }]);
  });

  // ── Question bank ───────────────────────────────────────────────────────

  describe('createQuestion', () => {
    it('creates an MCQ and normalises TRUE_FALSE options', async () => {
      prisma.subject.findFirst.mockResolvedValue(subjectRow);
      prisma.class.findFirst.mockResolvedValue(classRow);
      prisma.onlineQuestion.create.mockResolvedValue(questionFixture());

      const created = await service.createQuestion(admin, {
        subjectId: 'subject-1',
        classId: 'class-1',
        type: 'MCQ',
        prompt: 'What is 7 × 8?',
        options: ['54', '56', '58'],
        correctAnswer: '56',
        marks: 2,
      });
      expect(created.prompt).toBe('What is 7 × 8?');
      expect(prisma.onlineQuestion.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ type: 'MCQ', marks: 2 }) }),
      );
      expect(audit.write).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'ONLINE_QUESTION_CREATED' }),
      );
    });

    it('rejects a question for a subject not assigned to the class', async () => {
      prisma.subject.findFirst.mockResolvedValue(subjectRow);
      prisma.class.findFirst.mockResolvedValue(classRow);
      prisma.classSubject.findUnique.mockResolvedValue(null); // also drives canWrite for teachers; admin skips canWrite
      await expect(
        service.createQuestion(admin, {
          subjectId: 'subject-1',
          classId: 'class-1',
          type: 'MCQ',
          prompt: 'Q?',
          options: ['A', 'B'],
          correctAnswer: 'A',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects invalid MCQ content', async () => {
      prisma.subject.findFirst.mockResolvedValue(subjectRow);
      prisma.class.findFirst.mockResolvedValue(classRow);
      await expect(
        service.createQuestion(admin, {
          subjectId: 'subject-1',
          classId: 'class-1',
          type: 'MCQ',
          prompt: 'Q?',
          options: ['A', 'B'],
          correctAnswer: 'C',
        }),
      ).rejects.toThrow(/must be one of the options/);
    });

    it('refuses a teacher outside their class-subjects', async () => {
      prisma.classSubject.findUnique.mockResolvedValue({ teacherId: 'teacher-9' });
      await expect(
        service.createQuestion(otherTeacher, {
          subjectId: 'subject-1',
          classId: 'class-1',
          type: 'MCQ',
          prompt: 'Q?',
          options: ['A', 'B'],
          correctAnswer: 'A',
        }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('updateQuestion / removeQuestion', () => {
    it('refuses to edit a question frozen on a published test', async () => {
      prisma.onlineQuestion.findFirst.mockResolvedValue(questionFixture());
      prisma.onlineTestQuestion.findMany.mockResolvedValue([
        { test: { id: 'test-1', title: 'Weekly Quiz' } },
      ]);
      await expect(service.updateQuestion(admin, 'q-1', { marks: 5 })).rejects.toThrow(
        /frozen/,
      );
    });

    it('soft-deletes a question and removes it from draft tests', async () => {
      prisma.onlineQuestion.findFirst.mockResolvedValue(questionFixture());
      prisma.onlineTestQuestion.findMany
        .mockResolvedValueOnce([]) // publishedTestsUsing: not on any published test
        .mockResolvedValue([{ testId: 'test-1' }]); // draft links to resequence
      tx.onlineTestQuestion.findMany.mockResolvedValue([]);
      await service.removeQuestion(admin, 'q-1');
      expect(tx.onlineQuestion.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ deletedAt: expect.any(Date) }) }),
      );
      expect(audit.write).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'ONLINE_QUESTION_DELETED' }),
      );
    });
  });

  // ── Tests ───────────────────────────────────────────────────────────────

  describe('createTest', () => {
    it('rejects a window that closes before it opens', async () => {
      prisma.class.findFirst.mockResolvedValue(classRow);
      prisma.subject.findFirst.mockResolvedValue(subjectRow);
      await expect(
        service.createTest(admin, {
          title: 'Quiz',
          classId: 'class-1',
          subjectId: 'subject-1',
          durationMinutes: 30,
          opensAt: '2026-12-08T10:00:00.000Z',
          closesAt: '2026-12-08T08:00:00.000Z',
        }),
      ).rejects.toThrow(/closesAt must be after opensAt/);
    });

    it('creates a draft test', async () => {
      prisma.class.findFirst.mockResolvedValue(classRow);
      prisma.subject.findFirst.mockResolvedValue(subjectRow);
      const created = testFixture();
      prisma.onlineTest.create.mockResolvedValue(created);
      const window = futureWindow();
      const result = await service.createTest(admin, {
        title: 'Class-1 English — Weekly Quiz',
        classId: 'class-1',
        subjectId: 'subject-1',
        durationMinutes: 30,
        opensAt: window.opensAt.toISOString(),
        closesAt: window.closesAt.toISOString(),
      });
      expect(result.status).toBe('DRAFT');
      expect(result.effectiveStatus).toBe('DRAFT');
      expect(result.totalMarks).toBe(2);
    });
  });

  describe('setQuestions', () => {
    it('refuses to change the questions of a published test', async () => {
      prisma.onlineTest.findFirst.mockResolvedValue(testFixture({ status: 'ACTIVE' }));
      await expect(service.setQuestions(admin, 'test-1', { questionIds: ['q-1'] })).rejects.toThrow(
        /frozen/,
      );
    });

    it('rejects duplicate question ids and wrong-scope questions', async () => {
      prisma.onlineTest.findFirst.mockResolvedValue(testFixture());
      await expect(
        service.setQuestions(admin, 'test-1', { questionIds: ['q-1', 'q-1'] }),
      ).rejects.toThrow(/only once/);
      prisma.onlineQuestion.findMany.mockResolvedValue([
        questionFixture({ id: 'q-1' }),
        questionFixture({ id: 'q-2', classId: 'class-2' }),
      ]);
      await expect(
        service.setQuestions(admin, 'test-1', { questionIds: ['q-1', 'q-2'] }),
      ).rejects.toThrow(/same class and subject/);
    });
  });

  describe('publishTest', () => {
    it('refuses to publish a test with no questions', async () => {
      prisma.onlineTest.findFirst.mockResolvedValue(testFixture({ questions: [] }));
      await expect(service.publishTest(admin, 'test-1')).rejects.toThrow(/at least one question/);
    });

    it('publishes as SCHEDULED before the window and ACTIVE inside it', async () => {
      const future = testFixture({ ...futureWindow() });
      prisma.onlineTest.findFirst.mockResolvedValue(future);
      prisma.onlineTest.update.mockResolvedValue(testFixture({ status: 'SCHEDULED', ...futureWindow() }));
      const scheduled = await service.publishTest(admin, 'test-1');
      expect(scheduled.status).toBe('SCHEDULED');

      const open = testFixture({ ...openWindow() });
      prisma.onlineTest.findFirst.mockResolvedValue(open);
      prisma.onlineTest.update.mockResolvedValue(testFixture({ status: 'ACTIVE', ...openWindow() }));
      const active = await service.publishTest(admin, 'test-1');
      expect(active.status).toBe('ACTIVE');
    });
  });

  // ── Attempts ────────────────────────────────────────────────────────────

  function mockStudentAttemptStart() {
    prisma.onlineTest.findFirst.mockResolvedValue(testFixture({ status: 'ACTIVE', ...openWindow() }));
    prisma.student.findFirst.mockResolvedValue({
      id: 'student-1',
      firstName: 'Ayesha',
      lastName: 'Khan',
      admissionNo: 'ADM-2026-0001',
      userId: 'student-user-1',
    });
    prisma.enrollment.findMany.mockResolvedValue([{ classId: 'class-1' }]);
    prisma.enrollment.findFirst.mockResolvedValue({ id: 'enr-1' });
    prisma.onlineTestAttempt.findUnique.mockResolvedValue(null);
    prisma.onlineTestAttempt.create.mockImplementation(async ({ data }: any) => ({
      ...attemptFixture(),
      ...data,
      test: testFixture({ status: 'ACTIVE' }),
      student: { id: 'student-1', firstName: 'Ayesha', lastName: 'Khan', admissionNo: 'ADM-2026-0001', userId: 'student-user-1' },
      answers: [],
    }));
  }

  describe('startAttempt', () => {
    it('creates an attempt with a server-computed deadline', async () => {
      mockStudentAttemptStart();
      const take = await service.startAttempt(studentUser, 'test-1');
      expect(take.attemptId).toBe('attempt-1');
      expect(take.questions).toHaveLength(1);
      expect(take.questions[0]!.prompt).toBe('What is 7 × 8?');
      expect(take.remainingSeconds).toBeGreaterThan(0);
      const createCall = prisma.onlineTestAttempt.create.mock.calls[0][0];
      expect(createCall.data.maxScore).toBe(2);
      // 30-minute duration from now, well inside the 2-hour window.
      const expected = new Date(createCall.data.startedAt.getTime() + 30 * 60_000);
      expect(createCall.data.expiresAt).toEqual(expected);
    });

    it('rejects a second attempt for the same test', async () => {
      mockStudentAttemptStart();
      prisma.onlineTestAttempt.findUnique.mockResolvedValue(attemptFixture());
      await expect(service.startAttempt(studentUser, 'test-1')).rejects.toThrow(/already attempted/);
    });

    it('rejects starting a test that is not open', async () => {
      prisma.onlineTest.findFirst.mockResolvedValue(testFixture({ status: 'SCHEDULED', ...futureWindow() }));
      prisma.student.findFirst.mockResolvedValue({ id: 'student-1' });
      prisma.enrollment.findMany.mockResolvedValue([{ classId: 'class-1' }]);
      await expect(service.startAttempt(studentUser, 'test-1')).rejects.toThrow(/not open/);
    });

    it('a draft test is invisible to students (404, not 400)', async () => {
      prisma.onlineTest.findFirst.mockResolvedValue(testFixture({ status: 'DRAFT' }));
      await expect(service.startAttempt(studentUser, 'test-1')).rejects.toThrow(NotFoundException);
    });
  });

  describe('saveAnswer', () => {
    it('rejects an option that is not on the question', async () => {
      prisma.student.findFirst.mockResolvedValue({ id: 'student-1' });
      prisma.onlineTestAttempt.findFirst.mockResolvedValue(
        attemptFixture({ startedAt: minutesFromNow(-10), expiresAt: minutesFromNow(20) }),
      );
      await expect(
        service.saveAnswer(studentUser, 'attempt-1', { questionId: 'q-1', answer: 'Not an option' }),
      ).rejects.toThrow(/one of the options/);
    });

    it('saves a valid answer and clears with null', async () => {
      prisma.student.findFirst.mockResolvedValue({ id: 'student-1' });
      prisma.onlineTestAttempt.findFirst.mockResolvedValue(
        attemptFixture({ startedAt: minutesFromNow(-10), expiresAt: minutesFromNow(20) }),
      );
      const saved = await service.saveAnswer(studentUser, 'attempt-1', { questionId: 'q-1', answer: '54' });
      expect(saved).toEqual({ questionId: 'q-1', answer: '54' });
      expect(prisma.onlineTestAnswer.upsert).toHaveBeenCalled();

      await service.saveAnswer(studentUser, 'attempt-1', { questionId: 'q-1', answer: null });
      expect(prisma.onlineTestAnswer.deleteMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { attemptId: 'attempt-1', questionId: 'q-1' } }),
      );
    });
  });

  describe('submitAttempt', () => {
    it('auto-marks objective answers and returns the score', async () => {
      prisma.student.findFirst.mockResolvedValue({ id: 'student-1' });
      const live = attemptFixture({
        startedAt: minutesFromNow(-10),
        expiresAt: minutesFromNow(20),
        test: testFixture({ status: 'ACTIVE', ...openWindow() }),
      });
      prisma.onlineTestAttempt.findFirst.mockResolvedValue(live);
      prisma.onlineTestAnswer.update.mockResolvedValue({});
      prisma.onlineTestAttempt.update.mockImplementation(async ({ data }: any) => ({
        ...live,
        ...data,
        status: 'SUBMITTED',
        submitKind: 'MANUAL',
        submittedAt: now(),
      }));
      const submitted = await service.submitAttempt(studentUser, 'attempt-1');
      expect(submitted.status).toBe('SUBMITTED');
      expect(submitted.score).toBe(2);
      expect(submitted.percent).toBe(100);
      // The student sees their score but not the correct answer before the test closes.
      expect(submitted.showCorrectAnswers).toBe(false);
      expect(submitted.answers[0]!.correctAnswer).toBeNull();
      expect(submitted.answers[0]!.isCorrect).toBe(true);
    });

    it('auto-submits an overdue attempt as EXPIRED at the deadline', async () => {
      prisma.student.findFirst.mockResolvedValue({ id: 'student-1' });
      const overdue = attemptFixture({
        startedAt: minutesFromNow(-40),
        expiresAt: minutesFromNow(-10),
        test: testFixture({ status: 'ACTIVE', ...openWindow() }),
      });
      prisma.onlineTestAttempt.findFirst.mockResolvedValue(overdue);
      prisma.onlineTestAnswer.update.mockResolvedValue({});
      prisma.onlineTestAttempt.update.mockImplementation(async ({ data }: any) => ({
        ...overdue,
        ...data,
        status: 'EXPIRED',
        submitKind: 'AUTO',
        submittedAt: overdue.expiresAt,
      }));
      const result = await service.submitAttempt(studentUser, 'attempt-1');
      expect(result.status).toBe('EXPIRED');
      expect(result.submitKind).toBe('AUTO');
      expect(result.submittedAt).toBe(overdue.expiresAt.toISOString());
    });
  });

  describe('markAnswer', () => {
    function submittedShortAttempt() {
      const short = questionFixture({ id: 'q-9', type: 'SHORT', prompt: 'Why does the moon shine?', options: [], correctAnswer: 'It reflects sunlight.', marks: 3 });
      const test = testFixture({
        status: 'CLOSED',
        questions: [{ questionId: 'q-9', sequence: 1, question: short }],
      });
      return attemptFixture({
        status: 'SUBMITTED',
        test,
        questionOrder: ['q-9'],
        answers: [
          {
            id: 'ans-9',
            attemptId: 'attempt-1',
            questionId: 'q-9',
            answer: 'It reflects the sun.',
            isCorrect: null,
            marksAwarded: null,
            markedById: null,
            markedAt: null,
            question: short,
          },
        ],
      });
    }

    it('marks a short answer and recomputes the attempt score', async () => {
      const attempt = submittedShortAttempt();
      const markedAttempt = {
        ...attempt,
        answers: [{ ...attempt.answers[0]!, marksAwarded: 2, isCorrect: false, markedAt: now() }],
      };
      prisma.onlineTestAttempt.findFirst
        .mockResolvedValueOnce(attempt) // requireReadableAttempt
        .mockResolvedValue(markedAttempt); // re-read after marking
      prisma.onlineTestAnswer.update.mockResolvedValue({});
      prisma.onlineTestAttempt.update.mockImplementation(async ({ data }: any) => ({
        ...attempt,
        score: 2,
      }));
      const marked = await service.markAnswer(teacher, 'attempt-1', 'q-9', { marksAwarded: 2 });
      expect(marked.score).toBe(2);
      expect(marked.answers[0]!.marksAwarded).toBe(2);
      expect(marked.answers[0]!.isCorrect).toBe(false); // 2 of 3 marks is not full marks
      expect(audit.write).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'ONLINE_TEST_ANSWER_MARKED' }),
      );
    });

    it('refuses to hand-mark an objective question and marks above the maximum', async () => {
      const attempt = attemptFixture({ status: 'SUBMITTED' });
      prisma.onlineTestAttempt.findFirst.mockResolvedValue(attempt);
      await expect(
        service.markAnswer(teacher, 'attempt-1', 'q-1', { marksAwarded: 1 }),
      ).rejects.toThrow(/Only short-answer questions are marked by hand/);
      const short = submittedShortAttempt();
      prisma.onlineTestAttempt.findFirst.mockResolvedValue(short);
      await expect(
        service.markAnswer(teacher, 'attempt-1', 'q-9', { marksAwarded: 4 }),
      ).rejects.toThrow(/cannot exceed/);
    });
  });

  describe('reports', () => {
    it('builds a class report with distribution and a per-student table', async () => {
      prisma.onlineTest.findFirst.mockResolvedValue(testFixture({ status: 'CLOSED' }));
      prisma.onlineTestAttempt.findMany.mockResolvedValue([
        {
          id: 'a-1',
          testId: 'test-1',
          studentId: 'student-1',
          status: 'SUBMITTED',
          score: 2,
          maxScore: 2,
          submittedAt: new Date('2026-12-08T09:10:00.000Z'),
          student: { firstName: 'Ayesha', lastName: 'Khan', admissionNo: 'ADM-2026-0001' },
        },
        {
          id: 'a-2',
          testId: 'test-1',
          studentId: 'student-2',
          status: 'EXPIRED',
          score: 0,
          maxScore: 2,
          submittedAt: new Date('2026-12-08T09:30:00.000Z'),
          student: { firstName: 'Bilal', lastName: 'Ahmed', admissionNo: 'ADM-2026-0002' },
        },
      ]);
      const report = await service.classReport(admin, 'test-1');
      expect(report.participants).toBe(2);
      expect(report.averagePercent).toBe(50);
      expect(report.distribution).toEqual([
        { band: '0–39', count: 1 },
        { band: '40–59', count: 0 },
        { band: '60–79', count: 0 },
        { band: '80–100', count: 1 },
      ]);
      expect(report.students).toHaveLength(2);
    });

    it('refuses class reports to students and parents', async () => {
      await expect(service.classReport(studentUser, 'test-1')).rejects.toThrow(ForbiddenException);
      await expect(service.classReport(parent, 'test-1')).rejects.toThrow(ForbiddenException);
    });

    it('builds a question report with the most-missed first', async () => {
      prisma.onlineTest.findFirst.mockResolvedValue(testFixture({ status: 'CLOSED' }));
      prisma.onlineTestAnswer.findMany.mockResolvedValue([
        { questionId: 'q-1', isCorrect: true, marksAwarded: 2, question: questionFixture() },
        { questionId: 'q-1', isCorrect: false, marksAwarded: 0, question: questionFixture() },
      ]);
      const report = await service.questionReport(admin, 'test-1');
      expect(report.questions).toHaveLength(1);
      expect(report.questions[0]!.answered).toBe(2);
      expect(report.questions[0]!.percentCorrect).toBe(50);
      expect(report.mostMissed).toHaveLength(1);
    });
  });

  describe('scoping', () => {
    it('a student sees a test of another class as 404, not 403', async () => {
      prisma.onlineTest.findFirst.mockResolvedValue(testFixture({ status: 'ACTIVE' }));
      prisma.student.findFirst.mockResolvedValue({ id: 'student-1' });
      prisma.enrollment.findMany.mockResolvedValue([]); // enrolled in no class of this year
      await expect(service.getTest(studentUser, 'test-1')).rejects.toThrow(NotFoundException);
    });

    it('a teacher outside the class cannot read a question', async () => {
      prisma.onlineQuestion.findFirst.mockResolvedValue(questionFixture());
      prisma.classSubject.findUnique.mockResolvedValue({ teacherId: 'teacher-9' });
      await expect(service.getQuestion(otherTeacher, 'q-1')).rejects.toThrow(NotFoundException);
    });
  });
});
