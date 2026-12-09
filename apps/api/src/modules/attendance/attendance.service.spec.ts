import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { AuditService } from '../audit/audit.service';
import { HolidaysService } from '../holidays/holidays.service';
import { PrismaService } from '../../prisma/prisma.service';
import { StudentsService } from '../students/students.service';
import {
  AttendanceService,
  attendancePercentage,
  parseDateString,
  toDateString,
  todayInTimezone,
} from './attendance.service';

/**
 * Unit tests for AttendanceService with a mocked Prisma layer — date rules,
 * enrolment rules, one-record-per-day, correction audits, percentage math.
 * (Full flows against a real database live in test/attendance.e2e-spec.ts.)
 */
describe('AttendanceService', () => {
  let service: AttendanceService;

  interface MockPrisma {
    schoolSettings: { findFirst: jest.Mock };
    academicYear: { findFirst: jest.Mock; findUnique: jest.Mock };
    section: { findFirst: jest.Mock; findMany: jest.Mock };
    enrollment: { findMany: jest.Mock };
    studentAttendance: { findMany: jest.Mock; findUnique: jest.Mock; update: jest.Mock };
    schoolDay: { findUnique: jest.Mock; findMany: jest.Mock; upsert: jest.Mock };
    user: { findUnique: jest.Mock };
    guardian: { findMany: jest.Mock };
    $transaction: jest.Mock;
  }

  let prisma: MockPrisma;
  let audit: { write: jest.Mock };
  let holidays: { findCovering: jest.Mock };
  let students: { currentAcademicYear: jest.Mock; teacherClassIds: jest.Mock; assertCanReadStudent: jest.Mock };
  let tx: { studentAttendance: { create: jest.Mock; update: jest.Mock } };

  const admin = {
    id: 'admin-1',
    email: 'admin@school.local',
    role: 'SUPER_ADMIN' as const,
    firstName: 'Super',
    lastName: 'Admin',
  };
  const teacher = {
    id: 'teacher-1',
    email: 'teacher@school.local',
    role: 'TEACHER' as const,
    firstName: 'Class',
    lastName: 'Teacher',
  };
  const year = {
    id: 'year-1',
    name: '2026-27',
    startDate: new Date('2026-08-01'),
    endDate: new Date('2027-06-30'),
    isCurrent: true,
    status: 'ACTIVE',
    createdAt: new Date(),
    updatedAt: new Date(),
    createdById: null,
  };
  const sectionRow = { id: 'section-1', classId: 'class-1', name: 'A' };
  const enrolments = [
    {
      id: 'enr-1',
      studentId: 'student-1',
      rollNo: 1,
      student: { admissionNo: 'ADM-2026-0001', firstName: 'Ayesha', lastName: 'Khan' },
    },
    {
      id: 'enr-2',
      studentId: 'student-2',
      rollNo: 2,
      student: { admissionNo: 'ADM-2026-0002', firstName: 'Bilal', lastName: 'Ahmed' },
    },
  ];

  /** Today in the school timezone (Asia/Riyadh), so tests are stable near midnight UTC. */
  const today = todayInTimezone('Asia/Riyadh');
  const yesterday = toDateString(new Date(parseDateString(today).getTime() - 24 * 60 * 60 * 1000));

  beforeEach(async () => {
    tx = {
      studentAttendance: {
        create: jest.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
          id: 'att-new',
          ...data,
          createdAt: new Date(),
          updatedAt: new Date(),
        })),
        update: jest.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
          id: 'att-1',
          ...data,
          createdAt: new Date(),
          updatedAt: new Date(),
        })),
      },
    };
    prisma = {
      schoolSettings: { findFirst: jest.fn().mockResolvedValue({ timezone: 'Asia/Riyadh' }) },
      academicYear: { findFirst: jest.fn().mockResolvedValue(year), findUnique: jest.fn().mockResolvedValue(year) },
      section: { findFirst: jest.fn().mockResolvedValue(sectionRow), findMany: jest.fn().mockResolvedValue([]) },
      enrollment: { findMany: jest.fn().mockResolvedValue(enrolments) },
      studentAttendance: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn().mockResolvedValue(null),
        update: jest.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
          id: 'att-1',
          enrollmentId: 'enr-1',
          date: parseDateString(today),
          status: data.status,
          note: data.note ?? null,
          markedById: 'admin-1',
          createdAt: new Date(),
          updatedAt: new Date(),
          enrollment: { studentId: 'student-1' },
          markedBy: { firstName: 'Super', lastName: 'Admin' },
        })),
      },
      schoolDay: { findUnique: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]), upsert: jest.fn() },
      user: { findUnique: jest.fn().mockResolvedValue(null) },
      guardian: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn((cb: (t: typeof tx) => Promise<unknown>) => cb(tx)),
    };
    audit = { write: jest.fn().mockResolvedValue(undefined) };
    holidays = { findCovering: jest.fn().mockResolvedValue(null) };
    students = {
      currentAcademicYear: jest.fn().mockResolvedValue(year),
      teacherClassIds: jest.fn().mockResolvedValue(['class-1']),
      assertCanReadStudent: jest.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AttendanceService,
        { provide: PrismaService, useValue: prisma },
        { provide: AuditService, useValue: audit },
        { provide: HolidaysService, useValue: holidays },
        { provide: StudentsService, useValue: students },
      ],
    }).compile();
    service = module.get<AttendanceService>(AttendanceService);
  });

  const markDto = (overrides: Record<string, unknown> = {}) => ({
    classId: 'class-1',
    sectionId: 'section-1',
    date: today,
    entries: [
      { studentId: 'student-1', status: 'PRESENT' as const },
      { studentId: 'student-2', status: 'ABSENT' as const },
    ],
    ...overrides,
  });

  describe('pure date / percentage helpers', () => {
    it('parses a real date and rejects a bad one', () => {
      expect(toDateString(parseDateString('2026-12-08'))).toBe('2026-12-08');
      expect(() => parseDateString('2026-02-30')).toThrow(BadRequestException);
      expect(() => parseDateString('08/12/2026')).toThrow(BadRequestException);
    });

    it('computes the attendance percentage with one decimal', () => {
      expect(attendancePercentage(4, 1, 5)).toBe(100);
      expect(attendancePercentage(2, 1, 4)).toBe(75);
      expect(attendancePercentage(1, 0, 3)).toBe(33.3);
      expect(attendancePercentage(0, 0, 0)).toBe(0);
      expect(attendancePercentage(0, 0, 10)).toBe(0);
    });
  });

  describe('markBulk', () => {
    it('creates one record per student and audits each creation', async () => {
      const result = await service.markBulk(admin, markDto());
      expect(result.created).toBe(2);
      expect(result.updated).toBe(0);
      expect(result.unchanged).toBe(0);
      expect(result.isWorkingDay).toBe(true);
      expect(tx.studentAttendance.create).toHaveBeenCalledTimes(2);
      expect(audit.write).toHaveBeenCalledTimes(2);
      expect(audit.write).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'ATTENDANCE_MARKED', entityType: 'StudentAttendance' }),
      );
    });

    it('rejects a future date', async () => {
      await expect(service.markBulk(admin, markDto({ date: '2999-01-01' }))).rejects.toThrow(
        BadRequestException,
      );
      expect(tx.studentAttendance.create).not.toHaveBeenCalled();
    });

    it('rejects a student who is not enrolled in the class/section', async () => {
      await expect(
        service.markBulk(
          admin,
          markDto({ entries: [{ studentId: 'student-99', status: 'PRESENT' as const }] }),
        ),
      ).rejects.toThrow(/not enrolled/);
      expect(tx.studentAttendance.create).not.toHaveBeenCalled();
    });

    it('rejects a duplicate student in one payload', async () => {
      await expect(
        service.markBulk(
          admin,
          markDto({
            entries: [
              { studentId: 'student-1', status: 'PRESENT' as const },
              { studentId: 'student-1', status: 'LATE' as const },
            ],
          }),
        ),
      ).rejects.toThrow(/only once/);
    });

    it('re-marking with the same status is a no-op (one record per day)', async () => {
      const existing = {
        id: 'att-1',
        enrollmentId: 'enr-1',
        date: parseDateString(today),
        status: 'PRESENT',
        note: null,
        markedById: 'admin-1',
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      prisma.studentAttendance.findMany.mockResolvedValue([existing]);
      const result = await service.markBulk(
        admin,
        markDto({ entries: [{ studentId: 'student-1', status: 'PRESENT' as const }] }),
      );
      expect(result).toEqual(
        expect.objectContaining({ created: 0, updated: 0, unchanged: 1 }),
      );
      expect(tx.studentAttendance.create).not.toHaveBeenCalled();
      expect(tx.studentAttendance.update).not.toHaveBeenCalled();
      expect(audit.write).not.toHaveBeenCalled();
    });

    it('re-marking with a different status needs a reason, then audits the correction', async () => {
      const existing = {
        id: 'att-1',
        enrollmentId: 'enr-1',
        date: parseDateString(today),
        status: 'PRESENT',
        note: null,
        markedById: 'admin-1',
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      prisma.studentAttendance.findMany.mockResolvedValue([existing]);
      await expect(
        service.markBulk(
          admin,
          markDto({ entries: [{ studentId: 'student-1', status: 'ABSENT' as const }] }),
        ),
      ).rejects.toThrow(/reason is required/);
      expect(tx.studentAttendance.update).not.toHaveBeenCalled();

      const result = await service.markBulk(
        admin,
        markDto({
          entries: [{ studentId: 'student-1', status: 'ABSENT' as const }],
          reason: 'Left early, marked wrong',
        }),
      );
      expect(result).toEqual(expect.objectContaining({ created: 0, updated: 1, unchanged: 0 }));
      expect(tx.studentAttendance.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'att-1' } }),
      );
      expect(audit.write).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'ATTENDANCE_CORRECTED',
          entityId: 'att-1',
          before: expect.objectContaining({ status: 'PRESENT' }),
          after: expect.objectContaining({ status: 'ABSENT' }),
          reason: 'Left early, marked wrong',
        }),
      );
    });

    it('a teacher may mark their own class today but not another class or a past date', async () => {
      await expect(service.markBulk(teacher, markDto())).resolves.toMatchObject({ created: 2 });

      students.teacherClassIds.mockResolvedValue([]);
      await expect(service.markBulk(teacher, markDto())).rejects.toThrow(ForbiddenException);

      students.teacherClassIds.mockResolvedValue(['class-1']);
      await expect(service.markBulk(teacher, markDto({ date: yesterday }))).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('blocks marking on a holiday, naming the holiday (Phase 2 Step 4)', async () => {
      holidays.findCovering.mockResolvedValue({
        id: 'hol-1',
        name: 'Eid-ul-Fitr',
        type: 'PUBLIC',
        startDate: today,
        endDate: today,
        academicYearId: 'year-1',
        academicYearName: '2026-27',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      await expect(service.markBulk(admin, markDto())).rejects.toThrow(
        'Cannot mark attendance on Eid-ul-Fitr',
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('markAllPresent', () => {
    it('marks every enrolled student present', async () => {
      const result = await service.markAllPresent(admin, {
        classId: 'class-1',
        sectionId: 'section-1',
        date: today,
      });
      expect(result.created).toBe(2);
      expect(tx.studentAttendance.create).toHaveBeenCalledTimes(2);
      expect(tx.studentAttendance.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ status: 'PRESENT' }) }),
      );
    });
  });

  describe('correctRecord', () => {
    it('updates the record and audits before/after with the reason', async () => {
      const existing = {
        id: 'att-1',
        enrollmentId: 'enr-1',
        date: parseDateString(today),
        status: 'PRESENT',
        note: null,
        markedById: 'admin-1',
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      prisma.studentAttendance.findUnique.mockResolvedValue({
        ...existing,
        enrollment: { classId: 'class-1', studentId: 'student-1' },
        markedBy: { firstName: 'Super', lastName: 'Admin' },
      });
      const result = await service.correctRecord(admin, 'att-1', {
        status: 'LATE',
        reason: 'Arrived 20 minutes late',
      });
      expect(result.status).toBe('LATE');
      expect(result.studentId).toBe('student-1');
      expect(audit.write).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'ATTENDANCE_CORRECTED',
          before: expect.objectContaining({ status: 'PRESENT' }),
          after: expect.objectContaining({ status: 'LATE' }),
          reason: 'Arrived 20 minutes late',
        }),
      );
    });

    it('returns the record unchanged when nothing changed', async () => {
      prisma.studentAttendance.findUnique.mockResolvedValue({
        id: 'att-1',
        enrollmentId: 'enr-1',
        date: parseDateString(today),
        status: 'PRESENT',
        note: null,
        markedById: 'admin-1',
        createdAt: new Date(),
        updatedAt: new Date(),
        enrollment: { classId: 'class-1', studentId: 'student-1' },
        markedBy: { firstName: 'Super', lastName: 'Admin' },
      });
      const result = await service.correctRecord(admin, 'att-1', {
        status: 'PRESENT',
        reason: 'No change, checking',
      });
      expect(result.status).toBe('PRESENT');
      expect(prisma.studentAttendance.update).not.toHaveBeenCalled();
      expect(audit.write).not.toHaveBeenCalled();
    });
  });

  describe('getStudentHistory', () => {
    it('counts statuses and computes the percentage over working days', async () => {
      // 2026-12-07 is a Monday, 2026-12-08 a Tuesday: two working days.
      prisma.enrollment.findMany.mockResolvedValue([
        {
          id: 'enr-1',
          studentId: 'student-1',
          student: { admissionNo: 'ADM-2026-0001', firstName: 'Ayesha', lastName: 'Khan' },
        },
      ]);
      prisma.studentAttendance.findMany.mockResolvedValue([
        {
          id: 'att-1',
          enrollmentId: 'enr-1',
          date: parseDateString('2026-12-07'),
          status: 'PRESENT',
          note: null,
          markedBy: { firstName: 'Super', lastName: 'Admin' },
          createdAt: new Date(),
          updatedAt: new Date(),
          enrollment: { studentId: 'student-1' },
        },
        {
          id: 'att-2',
          enrollmentId: 'enr-1',
          date: parseDateString('2026-12-08'),
          status: 'LATE',
          note: null,
          markedBy: { firstName: 'Super', lastName: 'Admin' },
          createdAt: new Date(),
          updatedAt: new Date(),
          enrollment: { studentId: 'student-1' },
        },
      ]);
      const history = await service.getStudentHistory(admin, 'student-1', {
        from: '2026-12-07',
        to: '2026-12-08',
      });
      expect(history.summary).toEqual(
        expect.objectContaining({
          present: 1,
          late: 1,
          absent: 0,
          leave: 0,
          unmarked: 0,
          workingDays: 2,
          percentage: 100,
        }),
      );
      expect(history.records).toHaveLength(2);
      expect(history.records[0]!.studentId).toBe('student-1');
    });

    it('counts unmarked working days and a partial percentage', async () => {
      prisma.enrollment.findMany.mockResolvedValue([
        {
          id: 'enr-1',
          studentId: 'student-1',
          student: { admissionNo: 'ADM-2026-0001', firstName: 'Ayesha', lastName: 'Khan' },
        },
      ]);
      prisma.studentAttendance.findMany.mockResolvedValue([
        {
          id: 'att-1',
          enrollmentId: 'enr-1',
          date: parseDateString('2026-12-07'),
          status: 'PRESENT',
          note: null,
          markedBy: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          enrollment: { studentId: 'student-1' },
        },
      ]);
      const history = await service.getStudentHistory(admin, 'student-1', {
        from: '2026-12-07',
        to: '2026-12-08',
      });
      expect(history.summary).toEqual(
        expect.objectContaining({ present: 1, unmarked: 1, workingDays: 2, percentage: 50 }),
      );
    });
  });

  describe('school days', () => {
    it('sets a holiday and audits it', async () => {
      prisma.schoolDay.upsert.mockResolvedValue({
        date: parseDateString('2026-12-25'),
        academicYearId: 'year-1',
        isWorkingDay: false,
        note: 'Christmas holiday',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const day = await service.setSchoolDay(admin, {
        date: '2026-12-25',
        isWorkingDay: false,
        note: 'Christmas holiday',
      });
      expect(day).toEqual(
        expect.objectContaining({ date: '2026-12-25', isWorkingDay: false, note: 'Christmas holiday' }),
      );
      expect(audit.write).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'SCHOOL_DAY_UPDATED', entityType: 'SchoolDay' }),
      );
    });
  });
});
