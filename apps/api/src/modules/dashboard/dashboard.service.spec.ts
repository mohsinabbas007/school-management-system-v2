/**
 * Unit tests for Module 11 — Dashboard (service rules, mocked Prisma).
 * Pure chart/trend/distribution maths is tested directly in
 * dashboard.math.spec.ts; full flows against a real database live in
 * test/dashboard.e2e-spec.ts.
 */
import { ForbiddenException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { AuditService } from '../audit/audit.service';
import { AttendanceService } from '../attendance/attendance.service';
import { PrismaService } from '../../prisma/prisma.service';
import { StudentsService } from '../students/students.service';
import { StaffAttendanceService } from '../teachers/staff-attendance.service';
import { DashboardService } from './dashboard.service';

describe('DashboardService (mocked Prisma)', () => {
  let service: DashboardService;
  let prisma: any;
  let audit: any;
  let students: any;
  let attendance: any;
  let staffAttendance: any;

  const admin = {
    id: 'admin-1',
    email: 'admin@school.local',
    role: 'SUPER_ADMIN' as const,
    firstName: 'School',
    lastName: 'Admin',
  };
  const teacher = { ...admin, id: 'teacher-1', email: 'teacher@school.local', role: 'TEACHER' as const };
  const accountant = { ...admin, id: 'acc-1', email: 'acc@school.local', role: 'ACCOUNTANT' as const };
  const studentUser = { ...admin, id: 'student-user-1', email: 'ayesha@student.local', role: 'STUDENT' as const };
  const parent = { ...admin, id: 'parent-1', email: 'parent@school.local', role: 'PARENT' as const };

  const todaySummary = {
    date: '2026-12-08',
    present: 2,
    absent: 0,
    late: 2,
    leave: 0,
    unmarked: 8,
    total: 12,
    byClass: [
      {
        classId: 'class-1',
        className: 'Class-1',
        sectionId: 'section-1a',
        sectionName: 'A',
        present: 2,
        absent: 0,
        late: 2,
        leave: 0,
        unmarked: 2,
        total: 6,
      },
    ],
  };
  const staffTodaySummary = {
    date: '2026-12-08',
    present: 3,
    absent: 0,
    late: 0,
    leave: 0,
    unmarked: 0,
    total: 3,
    teachers: [],
  };

  function createPrismaMock(): any {
    const findMany = jest.fn().mockResolvedValue([]);
    const findFirst = jest.fn().mockResolvedValue(null);
    const findUnique = jest.fn().mockResolvedValue(null);
    const count = jest.fn().mockResolvedValue(0);
    return {
      schoolSettings: { findFirst: jest.fn().mockResolvedValue({ timezone: 'Asia/Riyadh' }) },
      student: { count: jest.fn().mockResolvedValue(12) },
      staffProfile: { count: jest.fn().mockResolvedValue(3) },
      class: { count: jest.fn().mockResolvedValue(0) },
      subject: { count: jest.fn().mockResolvedValue(0) },
      dateSheetRow: { findMany: jest.fn().mockResolvedValue([]) },
      payment: { findMany: jest.fn().mockResolvedValue([]) },
      invoice: { findMany: jest.fn().mockResolvedValue([]) },
      expense: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
      leaveRequest: { count: jest.fn().mockResolvedValue(0) },
      inventoryItemVariant: { findMany: jest.fn().mockResolvedValue([]) },
      stockMovement: { findMany: jest.fn().mockResolvedValue([]) },
      enrollment: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0), findFirst: jest.fn().mockResolvedValue(null) },
      schoolDay: { findMany: jest.fn().mockResolvedValue([]) },
      studentAttendance: { findMany: jest.fn().mockResolvedValue([]) },
      exam: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null) },
      result: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null) },
      gradeBand: { findMany: jest.fn().mockResolvedValue([]) },
      payrollRun: { findFirst: jest.fn().mockResolvedValue(null) },
      payslip: { count: jest.fn().mockResolvedValue(0) },
      onlineTestAnswer: { count: jest.fn().mockResolvedValue(0) },
      section: { findMany: jest.fn().mockResolvedValue([]) },
      classSubject: { findMany: jest.fn().mockResolvedValue([]) },
      mark: { count: jest.fn().mockResolvedValue(0) },
      syllabus: { findMany: jest.fn().mockResolvedValue([]) },
      user: { findUnique: jest.fn().mockResolvedValue(null) },
      guardian: { findMany: jest.fn().mockResolvedValue([]) },
      onlineTest: { findMany: jest.fn().mockResolvedValue([]) },
      onlineTestAttempt: { findMany: jest.fn().mockResolvedValue([]) },
      // Keep references so tests can re-assign defaults if needed.
      __findMany: findMany,
      __findFirst: findFirst,
      __findUnique: findUnique,
      __count: count,
    };
  }

  beforeEach(async () => {
    prisma = createPrismaMock();
    audit = { listRecent: jest.fn().mockResolvedValue([]) };
    students = {
      currentAcademicYear: jest
        .fn()
        .mockResolvedValue({ id: 'year-1', name: '2026-27' }),
      teacherClassIds: jest.fn().mockResolvedValue(['class-1']),
    };
    attendance = { getTodaySummary: jest.fn().mockResolvedValue(todaySummary) };
    staffAttendance = { getTodaySummary: jest.fn().mockResolvedValue(staffTodaySummary) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DashboardService,
        { provide: PrismaService, useValue: prisma },
        { provide: AuditService, useValue: audit },
        { provide: StudentsService, useValue: students },
        { provide: AttendanceService, useValue: attendance },
        { provide: StaffAttendanceService, useValue: staffAttendance },
      ],
    }).compile();
    service = module.get<DashboardService>(DashboardService);
  });

  describe('getSummary — admin', () => {
    it('fills whole-school totals, charts, distribution and activity', async () => {
      prisma.exam.findFirst.mockResolvedValue({
        id: 'exam-1',
        name: 'Mid-Term Examination',
        type: 'MIDTERM',
      });
      prisma.result.findMany.mockResolvedValue([
        {
          grade: 'A+',
          percent: 91.83,
          enrollment: { class: { id: 'class-1', name: 'Class-1' } },
        },
        {
          grade: 'F',
          percent: 31.83,
          enrollment: { class: { id: 'class-1', name: 'Class-1' } },
        },
      ]);
      prisma.gradeBand.findMany.mockResolvedValue([
        { grade: 'A+' },
        { grade: 'A' },
        { grade: 'B' },
        { grade: 'F' },
      ]);
      audit.listRecent.mockResolvedValue([
        {
          id: 'a-1',
          action: 'ATTENDANCE_MARKED',
          entityType: 'StudentAttendance',
          entityId: 'x',
          actorName: 'Fatima Noor',
          createdAt: new Date('2026-12-08T08:00:00.000Z'),
        },
      ]);

      const summary = await service.getSummary(admin, {});

      expect(summary.role).toBe('SUPER_ADMIN');
      expect(summary.totals.students).toBe(12);
      expect(summary.totals.teachers).toBe(3);
      expect(summary.totals.feesCollectedMonthMinor).toBe(0);
      expect(summary.todayStudentAttendance?.present).toBe(2);
      expect(summary.todayTeacherAttendance?.present).toBe(3);
      expect(summary.incomeVsExpenses).not.toBeNull();
      expect(summary.incomeVsExpenses?.months).toHaveLength(12);
      expect(summary.resultsDistribution?.examName).toBe('Mid-Term Examination');
      expect(summary.resultsDistribution?.bands).toEqual([
        { grade: 'A+', count: 1 },
        { grade: 'F', count: 1 },
      ]);
      expect(summary.resultsDistribution?.passCount).toBe(1);
      expect(summary.resultsDistribution?.failCount).toBe(1);
      expect(summary.activity).toHaveLength(1);
      expect(summary.activity[0]!.action).toBe('ATTENDANCE_MARKED');
      expect(audit.listRecent).toHaveBeenCalledWith(
        expect.objectContaining({ limit: 10 }),
      );
      expect(summary.quickActions.some((a) => a.label === 'Admit student')).toBe(true);
      expect(summary.myClasses).toBeNull();
      expect(summary.myOverview).toBeNull();
      expect(summary.children).toBeNull();
      expect(summary.finance).toBeNull();
    });

    it('Phase 10 — admin gets class/subject totals, top classes, upcoming sittings and recent payments', async () => {
      prisma.class.count.mockResolvedValue(13);
      prisma.subject.count.mockResolvedValue(8);
      prisma.exam.findFirst.mockResolvedValue({
        id: 'exam-1',
        name: 'Mid-Term Examination',
        type: 'MIDTERM',
      });
      prisma.result.findMany.mockResolvedValue([
        {
          grade: 'A+',
          percent: 91.83,
          enrollment: { class: { id: 'class-1', name: 'Class-1' } },
        },
        {
          grade: 'F',
          percent: 31.83,
          enrollment: { class: { id: 'class-1', name: 'Class-1' } },
        },
        {
          grade: 'B',
          percent: 75,
          enrollment: { class: { id: 'class-2', name: 'Class-2' } },
        },
      ]);
      prisma.gradeBand.findMany.mockResolvedValue([
        { grade: 'A+' },
        { grade: 'B' },
        { grade: 'F' },
      ]);
      prisma.dateSheetRow.findMany.mockResolvedValue([
        {
          date: new Date('2027-01-15T00:00:00.000Z'),
          startTime: '09:00',
          endTime: '11:00',
          room: 'Room 1',
          dateSheet: { exam: { id: 'exam-1', name: 'Mid-Term Examination' } },
          subject: { name: 'English' },
          class: { name: 'Class-1' },
          invigilator: { user: { firstName: 'Fatima', lastName: 'Noor' } },
        },
      ]);
      prisma.payment.findMany.mockResolvedValue([
        {
          id: 'pay-1',
          amountMinor: 6000,
          method: 'CASH',
          paidAt: new Date('2026-12-08T12:00:00.000Z'),
          invoice: {
            enrollment: {
              student: { firstName: 'Ayesha', lastName: 'Khan' },
              class: { name: 'Class-1' },
            },
          },
        },
      ]);

      const summary = await service.getSummary(admin, {});

      expect(summary.totals.classes).toBe(13);
      expect(summary.totals.subjects).toBe(8);
      expect(summary.totals.feesCollectedMonthMinor).toBe(6000);
      expect(summary.totals.feesOverdueMinor).toBe(0);
      expect(summary.topClasses).toEqual([
        {
          classId: 'class-2',
          className: 'Class-2',
          averagePercent: 75,
          passCount: 1,
          studentCount: 1,
        },
        {
          classId: 'class-1',
          className: 'Class-1',
          averagePercent: 61.83,
          passCount: 1,
          studentCount: 2,
        },
      ]);
      expect(summary.upcomingDateSheet).toEqual([
        {
          examId: 'exam-1',
          examName: 'Mid-Term Examination',
          subjectName: 'English',
          className: 'Class-1',
          date: '2027-01-15',
          startTime: '09:00',
          endTime: '11:00',
          room: 'Room 1',
          invigilatorName: 'Fatima Noor',
        },
      ]);
      expect(summary.recentPayments).toEqual([
        {
          paymentId: 'pay-1',
          studentName: 'Ayesha Khan',
          className: 'Class-1',
          amountMinor: 6000,
          method: 'CASH',
          paidAt: '2026-12-08T12:00:00.000Z',
        },
      ]);
    });

    it('surfaces low-stock, defaulter, leave and expense notifications', async () => {
      prisma.inventoryItemVariant.findMany.mockResolvedValue([
        { id: 'v-1', lowStockThreshold: 5 },
      ]);
      prisma.stockMovement.findMany.mockResolvedValue([
        { variantId: 'v-1', quantity: 2 },
      ]);
      prisma.invoice.findMany.mockResolvedValue([
        {
          totalMinor: 15000,
          dueDate: new Date('2026-11-30T00:00:00.000Z'),
          payments: [{ amountMinor: 5000, status: 'POSTED' }],
          enrollment: { studentId: 'student-1' },
        },
      ]);
      prisma.leaveRequest.count.mockResolvedValue(1);
      prisma.expense.count.mockResolvedValue(3);

      const summary = await service.getSummary(admin, {});
      const kinds = summary.notifications.map((n) => n.kind);
      expect(kinds).toContain('low-stock');
      expect(kinds).toContain('defaulters');
      expect(kinds).toContain('leave');
      expect(kinds).toContain('expense-approval');
      expect(summary.totals.defaulterCount).toBe(1);
      expect(summary.totals.feesPendingMinor).toBe(10000);
    });
  });

  describe('getSummary — accountant', () => {
    it('sees finance totals and the finance section, but no student/teacher totals or results', async () => {
      const summary = await service.getSummary(accountant, {});
      expect(summary.totals.students).toBeNull();
      expect(summary.totals.teachers).toBeNull();
      expect(summary.totals.feesCollectedMonthMinor).toBe(0);
      expect(summary.totals.expensesMonthMinor).toBe(0);
      expect(summary.resultsDistribution).toBeNull();
      expect(summary.finance).not.toBeNull();
      expect(summary.finance?.collectionsMonthMinor).toBe(0);
      expect(summary.finance?.payroll).toBeNull();
      expect(audit.listRecent).toHaveBeenCalledWith(
        expect.objectContaining({
          entityTypes: ['Invoice', 'Payment', 'Receipt', 'FeeStructure', 'Discount', 'LateFineRule'],
        }),
      );
    });
  });

  describe('getSummary — teacher', () => {
    it('sees only their own classes, no totals and no finance chart', async () => {
      prisma.section.findMany.mockResolvedValue([
        {
          id: 'section-1a',
          name: 'A',
          classId: 'class-1',
          class: { id: 'class-1', name: 'Class-1' },
        },
      ]);
      prisma.syllabus.findMany.mockResolvedValue([
        { topics: [{ status: 'DONE' }, { status: 'NOT_STARTED' }] },
      ]);
      audit.listRecent.mockResolvedValue([
        {
          id: 'a-1',
          action: 'ATTENDANCE_MARKED',
          entityType: 'StudentAttendance',
          entityId: 'x',
          actorName: 'Fatima Noor',
          createdAt: new Date('2026-12-08T08:00:00.000Z'),
        },
      ]);

      const summary = await service.getSummary(teacher, {});
      expect(summary.totals.students).toBeNull();
      expect(summary.totals.feesCollectedMonthMinor).toBeNull();
      expect(summary.incomeVsExpenses).toBeNull();
      expect(summary.finance).toBeNull();
      expect(summary.myClasses).toHaveLength(1);
      expect(summary.myClasses?.[0]!.className).toBe('Class-1');
      expect(summary.myClasses?.[0]!.todayAttendance?.present).toBe(2);
      expect(summary.myClasses?.[0]!.syllabusProgressPercent).toBe(50);
      expect(summary.myClasses?.[0]!.pendingMarkEntry).toEqual([]);
      expect(summary.resultsDistribution).toBeNull(); // no published exam mocked
      // Teacher activity is their own actions only.
      expect(audit.listRecent).toHaveBeenCalledWith(
        expect.objectContaining({ actorId: 'teacher-1' }),
      );
      expect(summary.notifications.some((n) => n.kind === 'unmarked-attendance')).toBe(true);
    });

    it('Phase 10 — teacher sittings are scoped to own classes + invigilation, no finance lists', async () => {
      const summary = await service.getSummary(teacher, {});
      expect(summary.topClasses).toEqual([]); // no published exam mocked
      expect(summary.recentPayments).toBeNull();
      const call = prisma.dateSheetRow.findMany.mock.calls[0]?.[0] as {
        where: { OR?: unknown; dateSheet?: unknown };
      };
      expect(call.where.OR).toEqual([
        { classId: { in: ['class-1'] } },
        { invigilator: { userId: 'teacher-1' } },
      ]);
      expect(call.where.dateSheet).toEqual(
        expect.objectContaining({ status: 'PUBLISHED' }),
      );
    });
  });

  describe('getSummary — student', () => {
    it('sees only their own overview, no totals, finance or distribution', async () => {
      prisma.user.findUnique.mockResolvedValue({ student: { id: 'student-1' } });
      prisma.enrollment.findFirst.mockResolvedValue({
        id: 'enr-1',
        student: { id: 'student-1', firstName: 'Ayesha', lastName: 'Khan', admissionNo: 'ADM-2026-0001' },
        class: { name: 'Class-1' },
        section: { name: 'A' },
      });
      const summary = await service.getSummary(studentUser, {});
      expect(summary.totals.students).toBeNull();
      expect(summary.incomeVsExpenses).toBeNull();
      expect(summary.resultsDistribution).toBeNull();
      expect(summary.todayTeacherAttendance).toBeNull();
      expect(summary.activity).toEqual([]);
      expect(audit.listRecent).not.toHaveBeenCalled();
      expect(summary.myOverview?.studentName).toBe('Ayesha Khan');
      expect(summary.myOverview?.className).toBe('Class-1');
      expect(summary.myOverview?.feesDueMinor).toBe(0);
      expect(summary.myOverview?.attendance.workingDays).toBeGreaterThan(0);
      expect(summary.children).toBeNull();
      expect(summary.myClasses).toBeNull();
    });
  });

  describe('getSummary — parent', () => {
    it('sees one card per child and nothing else', async () => {
      prisma.guardian.findMany.mockResolvedValue([
        { students: [{ studentId: 'student-1' }, { studentId: 'student-2' }] },
      ]);
      prisma.enrollment.findFirst.mockImplementation((args: any) => {
        const id = args.where.studentId as string;
        return Promise.resolve({
          id: `enr-${id}`,
          student: {
            id,
            firstName: id === 'student-1' ? 'Ayesha' : 'Omar',
            lastName: 'Khan',
            admissionNo: id === 'student-1' ? 'ADM-2026-0001' : 'ADM-2026-0002',
          },
          class: { name: 'Class-1' },
          section: { name: 'A' },
        });
      });
      const summary = await service.getSummary(parent, {});
      expect(summary.children).toHaveLength(2);
      expect(summary.children?.map((c) => c.studentName)).toEqual(['Ayesha Khan', 'Omar Khan']);
      expect(summary.totals.students).toBeNull();
      expect(summary.incomeVsExpenses).toBeNull();
      expect(summary.resultsDistribution).toBeNull();
      expect(summary.myOverview).toBeNull();
    });
  });

  describe('getIncomeVsExpenses', () => {
    it('returns the 12-month series for staff with finance access', async () => {
      prisma.payment.findMany.mockResolvedValue([
        { paidAt: new Date('2026-12-05T10:00:00.000Z'), amountMinor: 10000 },
      ]);
      prisma.expense.findMany.mockResolvedValue([
        { expenseDate: new Date('2026-12-03T00:00:00.000Z'), amountMinor: 3000, status: 'PAID' },
        { expenseDate: new Date('2026-12-04T00:00:00.000Z'), amountMinor: 9999, status: 'PENDING' },
      ]);
      const chart = await service.getIncomeVsExpenses(accountant, { year: 2026 });
      expect(chart.year).toBe(2026);
      expect(chart.months[11]!.incomeMinor).toBe(10000);
      // PENDING expenses are not reportable and must not appear.
      expect(chart.months[11]!.expensesMinor).toBe(3000);
      expect(chart.totalIncomeMinor).toBe(10000);
    });

    it('refuses teachers, students and parents', async () => {
      await expect(service.getIncomeVsExpenses(teacher, {})).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await expect(service.getIncomeVsExpenses(studentUser, {})).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await expect(service.getIncomeVsExpenses(parent, {})).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });
  });
});
