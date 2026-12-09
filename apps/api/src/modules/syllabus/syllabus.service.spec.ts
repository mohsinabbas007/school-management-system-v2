/**
 * Unit tests for Module 9 — Syllabus (service rules, mocked Prisma).
 * Pure completion maths is tested directly in syllabus.progress.spec.ts;
 * full flows against a real database live in test/syllabus.e2e-spec.ts.
 */
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import { SyllabusService } from './syllabus.service';

describe('SyllabusService (mocked Prisma)', () => {
  let service: SyllabusService;
  let prisma: any;
  let tx: any;

  const admin = { id: 'admin-1', email: 'admin@school.local', role: 'ADMIN' as const, firstName: 'School', lastName: 'Admin' };
  const teacher = { ...admin, id: 'teacher-1', email: 'teacher@school.local', role: 'TEACHER' as const };
  const otherTeacher = { ...admin, id: 'teacher-2', email: 'other@school.local', role: 'TEACHER' as const };
  const parent = { ...admin, id: 'parent-1', email: 'parent@school.local', role: 'PARENT' as const };

  const classRow = { id: 'class-1', name: 'Grade 1' };
  const subjectRow = { id: 'subject-1', name: 'English', code: 'ENG' };
  const termRow = {
    id: 'term-1',
    name: 'Term 2',
    academicYearId: 'year-1',
    academicYear: { id: 'year-1', name: '2026-27' },
  };

  function topicFixture(overrides: Record<string, unknown> = {}) {
    return {
      id: 'topic-1',
      syllabusId: 'syl-1',
      title: 'Nouns and Pronouns',
      description: null,
      sequence: 1,
      status: 'NOT_STARTED',
      plannedStartDate: null,
      plannedEndDate: null,
      completedAt: null,
      completedById: null,
      completedBy: null,
      createdAt: new Date('2026-12-01'),
      updatedAt: new Date('2026-12-01'),
      createdById: 'admin-1',
      ...overrides,
    };
  }

  function syllabusFixture(overrides: Record<string, unknown> = {}) {
    return {
      id: 'syl-1',
      classId: 'class-1',
      class: classRow,
      subjectId: 'subject-1',
      subject: subjectRow,
      termId: 'term-1',
      term: termRow,
      title: 'English — Term 2',
      description: null,
      objectives: null,
      deletedAt: null,
      createdAt: new Date('2026-12-01'),
      updatedAt: new Date('2026-12-01'),
      createdById: 'admin-1',
      topics: [topicFixture()],
      attachments: [],
      ...overrides,
    };
  }

  beforeEach(async () => {
    tx = {
      syllabusTopic: {
        aggregate: jest.fn(),
        updateMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
        findMany: jest.fn(),
      },
      fileObject: { create: jest.fn() },
      syllabusAttachment: { create: jest.fn() },
    };
    prisma = {
      $transaction: jest.fn((cb: (t: any) => unknown) => cb(tx)),
      syllabus: { findFirst: jest.fn(), create: jest.fn(), count: jest.fn(), findMany: jest.fn(), update: jest.fn() },
      syllabusTopic: {
        aggregate: jest.fn(),
        updateMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
        findMany: jest.fn(),
      },
      syllabusAttachment: { create: jest.fn(), findFirst: jest.fn(), delete: jest.fn() },
      fileObject: { create: jest.fn() },
      class: { findFirst: jest.fn(), findMany: jest.fn() },
      subject: { findFirst: jest.fn() },
      term: { findUnique: jest.fn(), findMany: jest.fn() },
      academicYear: { findFirst: jest.fn(), findUnique: jest.fn() },
      classSubject: { findUnique: jest.fn(), findMany: jest.fn() },
      section: { findMany: jest.fn(), findFirst: jest.fn() },
      enrollment: { findMany: jest.fn() },
      studentGuardian: { findMany: jest.fn() },
      student: { findFirst: jest.fn() },
    };
    const config = { get: jest.fn((key: string, fallback: unknown) => fallback) };
    const audit = { write: jest.fn().mockResolvedValue(undefined) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SyllabusService,
        { provide: PrismaService, useValue: prisma },
        { provide: AuditService, useValue: audit },
        { provide: ConfigService, useValue: config },
      ],
    }).compile();
    service = module.get<SyllabusService>(SyllabusService);
  });

  // ── Create ──────────────────────────────────────────────────────────────

  describe('create', () => {
    const dto = { classId: 'class-1', subjectId: 'subject-1', termId: 'term-1', title: 'English — Term 2' };

    beforeEach(() => {
      prisma.class.findFirst.mockResolvedValue(classRow);
      prisma.subject.findFirst.mockResolvedValue(subjectRow);
      prisma.term.findUnique.mockResolvedValue(termRow);
      prisma.classSubject.findUnique.mockResolvedValue({ teacherId: 'teacher-1' });
      prisma.syllabus.findFirst.mockResolvedValue(null);
      prisma.syllabus.create.mockResolvedValue(syllabusFixture());
    });

    it('creates a syllabus for an admin when the subject is assigned to the class', async () => {
      const created = await service.create(admin as any, dto);
      expect(created.title).toBe('English — Term 2');
      expect(created.progress).toEqual({ totalTopics: 1, completedTopics: 0, inProgressTopics: 0, percent: 0 });
      expect(prisma.syllabus.create).toHaveBeenCalled();
    });

    it('rejects a second syllabus for the same class + subject + term (409)', async () => {
      prisma.syllabus.findFirst.mockResolvedValue({ id: 'syl-existing' });
      await expect(service.create(admin as any, dto)).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.syllabus.create).not.toHaveBeenCalled();
    });

    it('rejects a syllabus when the subject is not assigned to the class (400)', async () => {
      prisma.classSubject.findUnique.mockResolvedValue(null);
      await expect(service.create(admin as any, dto)).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects an unknown class (404)', async () => {
      prisma.class.findFirst.mockResolvedValue(null);
      await expect(service.create(admin as any, dto)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('lets the assigned teacher create, but not a teacher of another class-subject (403)', async () => {
      prisma.classSubject.findUnique.mockResolvedValue({ teacherId: 'teacher-1' });
      prisma.section.findFirst.mockResolvedValue(null);
      await expect(service.create(teacher as any, dto)).resolves.toBeDefined();
      // otherTeacher (teacher-2) is neither the assigned subject teacher nor a class teacher here.
      await expect(service.create(otherTeacher as any, dto)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('lets a class teacher create for a subject they do not teach themselves', async () => {
      prisma.classSubject.findUnique.mockResolvedValue({ teacherId: 'teacher-9' });
      prisma.section.findFirst.mockResolvedValue({ id: 'section-1' });
      await expect(service.create(teacher as any, dto)).resolves.toBeDefined();
    });
  });

  // ── List scoping ────────────────────────────────────────────────────────

  describe('list', () => {
    beforeEach(() => {
      prisma.syllabus.count.mockResolvedValue(0);
      prisma.syllabus.findMany.mockResolvedValue([]);
    });

    it('a teacher with no classes sees nothing', async () => {
      prisma.section.findMany.mockResolvedValue([]);
      prisma.classSubject.findMany.mockResolvedValue([]);
      const result = await service.list(teacher as any, { page: 1, pageSize: 20, sort: 'createdAt', order: 'desc' });
      expect(result).toEqual({ data: [], meta: { total: 0, page: 1, pageSize: 20 } });
      expect(prisma.syllabus.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ classId: { in: [] } }) }),
      );
    });

    it('a teacher asking for a class outside their scope gets an empty list, not their own classes', async () => {
      prisma.section.findMany.mockResolvedValue([{ classId: 'class-1' }]);
      prisma.classSubject.findMany.mockResolvedValue([]);
      const result = await service.list(teacher as any, {
        classId: 'class-9',
        page: 1,
        pageSize: 20,
        sort: 'createdAt',
        order: 'desc',
      });
      expect(result.data).toEqual([]);
      expect(prisma.syllabus.findMany).not.toHaveBeenCalled();
    });

    it('a parent is scoped to their children’s current classes', async () => {
      prisma.studentGuardian.findMany.mockResolvedValue([{ studentId: 'student-1' }]);
      prisma.academicYear.findFirst.mockResolvedValue({ id: 'year-1' });
      prisma.enrollment.findMany.mockResolvedValue([{ classId: 'class-1' }]);
      await service.list(parent as any, { page: 1, pageSize: 20, sort: 'createdAt', order: 'desc' });
      expect(prisma.syllabus.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ classId: { in: ['class-1'] } }) }),
      );
    });
  });

  // ── Topics ──────────────────────────────────────────────────────────────

  describe('addTopic', () => {
    beforeEach(() => {
      prisma.syllabus.findFirst.mockResolvedValue(syllabusFixture());
      tx.syllabusTopic.aggregate.mockResolvedValue({ _max: { sequence: 1 } });
      tx.syllabusTopic.create.mockImplementation(async ({ data }: any) => topicFixture({ ...data, id: 'topic-2' }));
    });

    it('appends at the end when no sequence is given', async () => {
      const created = await service.addTopic(admin as any, 'syl-1', { title: 'Verbs' });
      expect(created.sequence).toBe(2);
      expect(tx.syllabusTopic.updateMany).not.toHaveBeenCalled();
    });

    it('shifts later topics up when inserting in the middle (two passes, no unique collision)', async () => {
      await service.addTopic(admin as any, 'syl-1', { title: 'Verbs', sequence: 1 });
      expect(tx.syllabusTopic.updateMany).toHaveBeenCalledTimes(2);
      expect(tx.syllabusTopic.updateMany).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          where: { syllabusId: 'syl-1', sequence: { gte: 1 } },
          data: { sequence: { increment: 1000 } },
        }),
      );
      expect(tx.syllabusTopic.updateMany).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          where: { syllabusId: 'syl-1', sequence: { gte: 1001 } },
          data: { sequence: { decrement: 999 } },
        }),
      );
    });

    it('rejects planned dates where start is after end (400)', async () => {
      await expect(
        service.addTopic(admin as any, 'syl-1', {
          title: 'Verbs',
          plannedStartDate: '2026-12-15',
          plannedEndDate: '2026-12-01',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('a teacher of another subject in the same class cannot add topics (403)', async () => {
      prisma.syllabus.findFirst.mockResolvedValue(syllabusFixture());
      // otherTeacher teaches a different subject in the same class, so the
      // syllabus is readable to them — but writing needs the syllabus's own
      // subject assignment, which belongs to teacher-1.
      prisma.section.findMany.mockResolvedValue([]);
      prisma.classSubject.findMany.mockResolvedValue([{ classId: 'class-1' }]);
      prisma.classSubject.findUnique.mockResolvedValue({ teacherId: 'teacher-1' });
      prisma.section.findFirst.mockResolvedValue(null);
      await expect(service.addTopic(otherTeacher as any, 'syl-1', { title: 'Verbs' })).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });
  });

  describe('setTopicStatus', () => {
    beforeEach(() => {
      prisma.syllabus.findFirst.mockResolvedValue(syllabusFixture());
    });

    it('DONE records who completed it and when', async () => {
      prisma.syllabusTopic.update.mockImplementation(async ({ data }: any) =>
        topicFixture({ status: 'DONE', completedById: 'admin-1', completedAt: new Date(), ...data }),
      );
      const updated = await service.setTopicStatus(admin as any, 'syl-1', 'topic-1', { status: 'DONE' });
      expect(updated.status).toBe('DONE');
      expect(updated.completedById).toBe('admin-1');
      expect(updated.completedAt).not.toBeNull();
      expect(prisma.syllabusTopic.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ status: 'DONE', completedById: 'admin-1' }) }),
      );
    });

    it('moving off DONE clears the completion record', async () => {
      prisma.syllabus.findFirst.mockResolvedValue(
        syllabusFixture({
          topics: [topicFixture({ status: 'DONE', completedById: 'admin-1', completedAt: new Date() })],
        }),
      );
      prisma.syllabusTopic.update.mockImplementation(async ({ data }: any) =>
        topicFixture({ status: 'IN_PROGRESS', completedById: null, completedAt: null, ...data }),
      );
      const updated = await service.setTopicStatus(admin as any, 'syl-1', 'topic-1', { status: 'IN_PROGRESS' });
      expect(updated.status).toBe('IN_PROGRESS');
      expect(updated.completedById).toBeNull();
      expect(updated.completedAt).toBeNull();
    });

    it('an unknown topic is 404', async () => {
      await expect(
        service.setTopicStatus(admin as any, 'syl-1', 'topic-9', { status: 'DONE' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('reorderTopics', () => {
    beforeEach(() => {
      prisma.syllabus.findFirst.mockResolvedValue(
        syllabusFixture({ topics: [topicFixture({ id: 'a' }), topicFixture({ id: 'b', sequence: 2 }), topicFixture({ id: 'c', sequence: 3 })] }),
      );
      tx.syllabusTopic.findMany.mockResolvedValue([]);
      prisma.syllabusTopic.findMany.mockResolvedValue([
        topicFixture({ id: 'c', sequence: 1 }),
        topicFixture({ id: 'a', sequence: 2 }),
        topicFixture({ id: 'b', sequence: 3 }),
      ]);
    });

    it('accepts a full permutation and returns the new order', async () => {
      const topics = await service.reorderTopics(admin as any, 'syl-1', { topicIds: ['c', 'a', 'b'] });
      expect(topics.map((t) => t.id)).toEqual(['c', 'a', 'b']);
    });

    it('rejects a reorder that drops a topic (400)', async () => {
      await expect(service.reorderTopics(admin as any, 'syl-1', { topicIds: ['c', 'a'] })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });
  });

  // ── Delete ──────────────────────────────────────────────────────────────

  describe('remove', () => {
    beforeEach(() => {
      prisma.syllabus.findFirst.mockResolvedValue(syllabusFixture());
      prisma.syllabus.update.mockResolvedValue(syllabusFixture());
    });

    it('soft-deletes for an admin', async () => {
      await service.remove(admin as any, 'syl-1');
      expect(prisma.syllabus.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ deletedById: 'admin-1' }) }),
      );
    });

    it('refuses a teacher (403) — deleting is admin-only', async () => {
      await expect(service.remove(teacher as any, 'syl-1')).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  // ── Progress overview ───────────────────────────────────────────────────

  describe('progressOverview', () => {
    beforeEach(() => {
      prisma.term.findMany.mockResolvedValue([{ id: 'term-1', name: 'Term 2' }]);
      prisma.academicYear.findFirst.mockResolvedValue({ id: 'year-1', name: '2026-27' });
    });

    it('shows class-subjects with no syllabus yet as 0-topic rows', async () => {
      prisma.class.findMany.mockResolvedValue([
        {
          id: 'class-1',
          name: 'Grade 1',
          classSubjects: [{ subjectId: 'subject-1', subject: subjectRow }],
          syllabi: [],
        },
      ]);
      const rows = await service.progressOverview(admin as any, { termId: 'term-1' });
      expect(rows).toEqual([
        {
          classId: 'class-1',
          className: 'Grade 1',
          subjectId: 'subject-1',
          subjectName: 'English',
          subjectCode: 'ENG',
          syllabusId: null,
          totalTopics: 0,
          completedTopics: 0,
          inProgressTopics: 0,
          percent: 0,
        },
      ]);
    });

    it('derives the percentage from the syllabus topics', async () => {
      prisma.class.findMany.mockResolvedValue([
        {
          id: 'class-1',
          name: 'Grade 1',
          classSubjects: [{ subjectId: 'subject-1', subject: subjectRow }],
          syllabi: [
            {
              id: 'syl-1',
              subjectId: 'subject-1',
              termId: 'term-1',
              topics: [{ status: 'DONE' }, { status: 'DONE' }, { status: 'NOT_STARTED' }, { status: 'IN_PROGRESS' }],
            },
          ],
        },
      ]);
      const rows = await service.progressOverview(admin as any, { termId: 'term-1' });
      expect(rows[0]).toEqual(
        expect.objectContaining({ syllabusId: 'syl-1', totalTopics: 4, completedTopics: 2, inProgressTopics: 1, percent: 50 }),
      );
    });
  });
});
