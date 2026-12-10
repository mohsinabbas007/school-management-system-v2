import { ForbiddenException, Injectable } from '@nestjs/common';
import type {
  AttendanceSummary,
  AttendanceTrendDay,
  DashboardActivityItem,
  DashboardChildCard,
  DashboardFinance,
  DashboardNotification,
  DashboardQuickAction,
  DashboardRecentPayment,
  DashboardResultsDistribution,
  DashboardStudentOverview,
  DashboardSummary,
  DashboardTeacherClass,
  DashboardTopClass,
  DashboardUpcomingDateSheetRow,
  DashboardUpcomingTest,
  IncomeVsExpensesChart,
  Role,
  TodaySummary,
} from '@sms/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import {
  attendancePercentage,
  AttendanceService,
  parseDateString,
  todayInTimezone,
  toDateString,
} from '../attendance/attendance.service';
import { outstandingBalance, sumPostedPayments } from '../fees/fees.money';
import { isReportable } from '../expenses/expenses.reports';
import { deriveStocks, isLowStock } from '../inventory/inventory.stock';
import { StudentsService } from '../students/students.service';
import { StaffAttendanceService } from '../teachers/staff-attendance.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import {
  averagePercent,
  buildIncomeExpenseSeries,
  distributionBands,
  PASS_PERCENT,
  passFailCounts,
  trendPercentage,
  workingDayMap,
} from './dashboard.math';
import type {
  DashboardSummaryQueryDto,
  IncomeVsExpensesQueryDto,
} from './dto/dashboard.dto';

const DEFAULT_TIMEZONE = 'Asia/Riyadh';
const ACTIVITY_LIMIT = 10;
/** Entity types that count as "fee entries" for the accountant's activity feed (architecture §12). */
const FEE_ENTITY_TYPES = ['Invoice', 'Payment', 'Receipt', 'FeeStructure', 'Discount', 'LateFineRule'];

const ADMIN_QUICK_ACTIONS: DashboardQuickAction[] = [
  { label: 'Admit student', href: '/students/new' },
  { label: 'Record payment', href: '/fees' },
  { label: 'Mark attendance', href: '/attendance' },
  { label: 'Generate invoices', href: '/fees' },
  { label: 'New expense', href: '/expenses/new' },
  { label: 'New test', href: '/tests/new' },
];

const ACCOUNTANT_QUICK_ACTIONS: DashboardQuickAction[] = [
  { label: 'Record payment', href: '/fees' },
  { label: 'Generate invoices', href: '/fees' },
  { label: 'New expense', href: '/expenses/new' },
  { label: 'Payroll', href: '/teachers/payroll' },
  { label: 'Expenses', href: '/expenses' },
];

const TEACHER_QUICK_ACTIONS: DashboardQuickAction[] = [
  { label: 'Mark attendance', href: '/attendance' },
  { label: 'Enter marks', href: '/results' },
  { label: 'My leave', href: '/teachers/leave' },
  { label: 'Syllabus', href: '/syllabus' },
];

const STUDENT_QUICK_ACTIONS: DashboardQuickAction[] = [
  { label: 'My results', href: '/results' },
  { label: 'Take a test', href: '/tests' },
  { label: 'My fees', href: '/fees' },
];

const PARENT_QUICK_ACTIONS: DashboardQuickAction[] = [
  { label: 'My children', href: '/students' },
  { label: 'Fees', href: '/fees' },
  { label: 'Results', href: '/results' },
  { label: 'Attendance', href: '/attendance/reports' },
];

function quickActionsFor(role: Role): DashboardQuickAction[] {
  switch (role) {
    case 'SUPER_ADMIN':
    case 'ADMIN':
      return ADMIN_QUICK_ACTIONS;
    case 'ACCOUNTANT':
      return ACCOUNTANT_QUICK_ACTIONS;
    case 'TEACHER':
      return TEACHER_QUICK_ACTIONS;
    case 'STUDENT':
      return STUDENT_QUICK_ACTIONS;
    case 'PARENT':
      return PARENT_QUICK_ACTIONS;
  }
}

function addDaysStr(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function nextMonthKey(yearMonth: string): string {
  const parts = yearMonth.split('-').map(Number);
  const y = parts[0] ?? 0;
  const m = parts[1] ?? 1;
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

/**
 * Module 11 — Dashboard. Every figure is derived live from its source
 * module's tables; nothing is cached or denormalised. Role scoping follows
 * the architecture §12 matrix and the per-module scoping rules: a teacher
 * sees only their classes, a parent only their children, a student only
 * themselves (404-not-403 for out-of-scope data — the summary simply
 * omits what the caller may not see, returning null sections instead).
 *
 * No new migration: the dashboard reads existing tables only.
 */
@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly students: StudentsService,
    private readonly attendance: AttendanceService,
    private readonly staffAttendance: StaffAttendanceService,
  ) {}

  // ── Public API ──────────────────────────────────────────────────────────

  async getSummary(
    actor: AuthenticatedUser,
    query: DashboardSummaryQueryDto,
  ): Promise<DashboardSummary> {
    const year = await this.students.currentAcademicYear();
    const timezone = await this.schoolTimezone();
    const today = todayInTimezone(timezone);
    const role = actor.role;
    const isAdmin = role === 'SUPER_ADMIN' || role === 'ADMIN';
    const isFinance = isAdmin || role === 'ACCOUNTANT';
    const days = query.days ?? 30;

    const teacherClassIds =
      role === 'TEACHER' ? await this.students.teacherClassIds(actor.id) : null;
    const ownStudentIds =
      role === 'STUDENT' || role === 'PARENT' ? await this.ownStudentIds(actor) : null;

    // Today's attendance comes from the modules that own it (already
    // role-scoped: teacher → own classes, student/parent → own records).
    const todayStudentAttendance = await this.attendance.getTodaySummary(actor);
    const todayTeacherAttendance =
      role === 'STUDENT' || role === 'PARENT'
        ? null
        : await this.staffAttendance.getTodaySummary(actor);

    // Finance figures (admin + accountant only) and the shared lookups
    // the notifications need.
    const [financeFigures, lowStockCount, pendingLeaves, pendingExpenseApprovals] =
      await Promise.all([
        isFinance ? this.financeFigures(year.id, today) : Promise.resolve(null),
        isFinance ? this.lowStockCount() : Promise.resolve(0),
        isAdmin
          ? this.prisma.leaveRequest.count({ where: { status: 'PENDING' } })
          : Promise.resolve(0),
        isAdmin
          ? this.prisma.expense.count({ where: { status: 'PENDING' } })
          : Promise.resolve(0),
      ]);

    const incomeVsExpenses = isFinance
      ? await this.incomeVsExpensesForYear(Number(today.slice(0, 4)))
      : null;
    const attendanceTrend = await this.attendanceTrend(
      actor,
      year.id,
      today,
      days,
      teacherClassIds,
      ownStudentIds,
    );
    const resultsDistribution =
      isAdmin || role === 'TEACHER'
        ? await this.resultsDistribution(year.id, teacherClassIds)
        : null;

    // Phase 10 widgets: top classes (same exam/scope as the distribution),
    // upcoming published exam sittings (every role, scoped inside), and
    // the latest fee payments (finance staff only).
    const [topClasses, upcomingDateSheet, recentPayments] = await Promise.all([
      isAdmin || role === 'TEACHER'
        ? this.topClasses(year.id, teacherClassIds)
        : Promise.resolve(null),
      this.upcomingDateSheet(actor, year.id, today, teacherClassIds, ownStudentIds),
      isFinance ? this.recentPayments() : Promise.resolve(null),
    ]);

    // Pending mark entry is computed once for teachers and shared by the
    // notifications and the my-classes section.
    const pendingEntries =
      role === 'TEACHER' ? await this.pendingMarkEntries(actor, year.id) : [];

    const activity = await this.recentActivity(actor);
    const notifications = await this.notifications(
      actor,
      year.id,
      today,
      {
        financeFigures,
        lowStockCount,
        pendingLeaves,
        pendingExpenseApprovals,
        todayStudentAttendance,
        teacherClassIds,
        ownStudentIds,
        pendingEntries,
      },
    );

    // Role-specific sections (null for every other role).
    const [myClasses, myOverview, children, finance] = await Promise.all([
      role === 'TEACHER'
        ? this.teacherClasses(
            actor,
            year.id,
            todayStudentAttendance,
            teacherClassIds ?? [],
            pendingEntries,
          )
        : Promise.resolve(null),
      role === 'STUDENT'
        ? this.studentOverview(actor, year.id, today)
        : Promise.resolve(null),
      role === 'PARENT'
        ? this.childrenOverviews(actor, year.id, today)
        : Promise.resolve(null),
      role === 'ACCOUNTANT'
        ? this.accountantFinance(year.id, today, financeFigures)
        : Promise.resolve(null),
    ]);

    return {
      date: today,
      academicYear: { id: year.id, name: year.name },
      role,
      totals: {
        students: isAdmin
          ? await this.prisma.student.count({ where: { deletedAt: null } })
          : null,
        teachers: isAdmin
          ? await this.prisma.staffProfile.count({ where: { deletedAt: null } })
          : null,
        classes: isAdmin
          ? await this.prisma.class.count({
              where: { academicYearId: year.id, deletedAt: null },
            })
          : null,
        subjects: isAdmin
          ? await this.prisma.subject.count({ where: { deletedAt: null } })
          : null,
        feesCollectedMonthMinor: financeFigures?.collectedMonthMinor ?? null,
        feesPendingMinor: financeFigures?.outstandingMinor ?? null,
        feesOverdueMinor: financeFigures?.overdueMinor ?? null,
        expensesMonthMinor: financeFigures?.expensesMonthMinor ?? null,
        defaulterCount: financeFigures?.defaulterCount ?? null,
      },
      todayStudentAttendance,
      todayTeacherAttendance,
      incomeVsExpenses,
      attendanceTrend,
      resultsDistribution,
      topClasses,
      upcomingDateSheet,
      recentPayments,
      activity,
      notifications,
      quickActions: quickActionsFor(role),
      myClasses,
      myOverview,
      children,
      finance,
    };
  }

  /**
   * Income-vs-expenses chart for one calendar year (architecture §13:
   * GET /dashboard/charts/income-vs-expenses). Staff with finance access
   * only — teachers, students and parents have no finance visibility.
   */
  async getIncomeVsExpenses(
    actor: AuthenticatedUser,
    query: IncomeVsExpensesQueryDto,
  ): Promise<IncomeVsExpensesChart> {
    if (
      actor.role !== 'SUPER_ADMIN' &&
      actor.role !== 'ADMIN' &&
      actor.role !== 'ACCOUNTANT'
    ) {
      throw new ForbiddenException('Only staff with finance access can view this chart');
    }
    const timezone = await this.schoolTimezone();
    const year = query.year ?? Number(todayInTimezone(timezone).slice(0, 4));
    return this.incomeVsExpensesForYear(year);
  }

  // ── Finance ─────────────────────────────────────────────────────────────

  private async financeFigures(
    academicYearId: string,
    today: string,
  ): Promise<{
    collectedMonthMinor: number;
    collectedTodayMinor: number;
    outstandingMinor: number;
    overdueMinor: number;
    defaulterCount: number;
    expensesMonthMinor: number;
    expensesPendingMinor: number;
  }> {
    const monthKey = today.slice(0, 7);
    const monthStart = new Date(`${monthKey}-01T00:00:00.000Z`);
    const monthEnd = new Date(`${nextMonthKey(monthKey)}-01T00:00:00.000Z`);
    const dayStart = new Date(`${today}T00:00:00.000Z`);
    const dayEnd = new Date(`${addDaysStr(today, 1)}T00:00:00.000Z`);

    const [monthPayments, todayPayments, invoices, monthExpenses, pendingExpenses] =
      await Promise.all([
        this.prisma.payment.findMany({
          where: { status: 'POSTED', paidAt: { gte: monthStart, lt: monthEnd } },
          select: { amountMinor: true },
        }),
        this.prisma.payment.findMany({
          where: { status: 'POSTED', paidAt: { gte: dayStart, lt: dayEnd } },
          select: { amountMinor: true },
        }),
        this.prisma.invoice.findMany({
          where: {
            enrollment: { academicYearId },
            status: { not: 'VOID' },
            deletedAt: null,
          },
          include: {
            payments: { select: { amountMinor: true, status: true } },
            enrollment: { select: { studentId: true } },
          },
        }),
        this.prisma.expense.findMany({
          where: { expenseDate: { gte: monthStart, lt: monthEnd } },
          select: { amountMinor: true, status: true },
        }),
        this.prisma.expense.findMany({
          where: { status: 'PENDING' },
          select: { amountMinor: true },
        }),
      ]);

    let outstandingMinor = 0;
    let overdueMinor = 0;
    // Defaulter count is per student, not per invoice.
    const defaulterStudentIds = new Set<string>();
    for (const inv of invoices) {
      const paid = sumPostedPayments(inv.payments);
      const out = outstandingBalance(inv.totalMinor, paid);
      outstandingMinor += out;
      if (out > 0 && toDateString(inv.dueDate) < today) {
        overdueMinor += out;
        defaulterStudentIds.add(inv.enrollment.studentId);
      }
    }

    return {
      collectedMonthMinor: monthPayments.reduce((s, p) => s + p.amountMinor, 0),
      collectedTodayMinor: todayPayments.reduce((s, p) => s + p.amountMinor, 0),
      outstandingMinor,
      overdueMinor,
      defaulterCount: defaulterStudentIds.size,
      expensesMonthMinor: monthExpenses
        .filter((e) => isReportable(e.status))
        .reduce((s, e) => s + e.amountMinor, 0),
      expensesPendingMinor: pendingExpenses.reduce((s, e) => s + e.amountMinor, 0),
    };
  }

  private async accountantFinance(
    academicYearId: string,
    today: string,
    figures: {
      collectedMonthMinor: number;
      collectedTodayMinor: number;
      outstandingMinor: number;
      overdueMinor: number;
      defaulterCount: number;
      expensesMonthMinor: number;
      expensesPendingMinor: number;
    } | null,
  ): Promise<DashboardFinance> {
    const f =
      figures ?? (await this.financeFigures(academicYearId, today));
    const run = await this.prisma.payrollRun.findFirst({
      orderBy: [{ year: 'desc' }, { month: 'desc' }],
      include: {
        payslips: {
          include: { payments: { where: { status: 'POSTED' }, select: { amountMinor: true } } },
        },
      },
    });
    let payroll: DashboardFinance['payroll'] = null;
    if (run) {
      let netMinor = 0;
      let paidMinor = 0;
      let unpaidSlips = 0;
      for (const slip of run.payslips) {
        netMinor += slip.netMinor;
        paidMinor += slip.payments.reduce((s, p) => s + p.amountMinor, 0);
        if (slip.status !== 'PAID') unpaidSlips += 1;
      }
      payroll = {
        runId: run.id,
        month: run.month,
        year: run.year,
        status: run.status,
        netMinor,
        paidMinor,
        outstandingMinor: netMinor - paidMinor,
        unpaidSlips,
      };
    }
    return {
      collectionsTodayMinor: f.collectedTodayMinor,
      collectionsMonthMinor: f.collectedMonthMinor,
      outstandingMinor: f.outstandingMinor,
      overdueMinor: f.overdueMinor,
      defaulterCount: f.defaulterCount,
      expensesMonthMinor: f.expensesMonthMinor,
      expensesPendingMinor: f.expensesPendingMinor,
      payroll,
    };
  }

  /** 12-month income-vs-expenses series for a calendar year. */
  private async incomeVsExpensesForYear(year: number): Promise<IncomeVsExpensesChart> {
    const from = new Date(`${year}-01-01T00:00:00.000Z`);
    const to = new Date(`${year + 1}-01-01T00:00:00.000Z`);
    const [payments, expenses] = await Promise.all([
      this.prisma.payment.findMany({
        where: { status: 'POSTED', paidAt: { gte: from, lt: to } },
        select: { paidAt: true, amountMinor: true },
      }),
      this.prisma.expense.findMany({
        where: { expenseDate: { gte: from, lt: to } },
        select: { expenseDate: true, amountMinor: true, status: true },
      }),
    ]);
    const series = buildIncomeExpenseSeries(
      year,
      payments,
      expenses.filter((e) => isReportable(e.status)),
    );
    return { year, ...series };
  }

  private async lowStockCount(): Promise<number> {
    const variants = await this.prisma.inventoryItemVariant.findMany({
      where: { isActive: true, item: { isActive: true } },
      select: { id: true, lowStockThreshold: true },
    });
    if (variants.length === 0) return 0;
    const movements = await this.prisma.stockMovement.findMany({
      where: { variantId: { in: variants.map((v) => v.id) } },
      select: { variantId: true, quantity: true },
    });
    const stocks = deriveStocks(movements);
    const byId = new Map(variants.map((v) => [v.id, v.lowStockThreshold]));
    let count = 0;
    for (const [variantId, stock] of stocks) {
      if (isLowStock(stock, byId.get(variantId) ?? 0)) count += 1;
    }
    // Variants with no movements at all hold 0 stock — low when threshold >= 0.
    for (const v of variants) {
      if (!stocks.has(v.id) && isLowStock(0, v.lowStockThreshold)) count += 1;
    }
    return count;
  }

  // ── Attendance trend ────────────────────────────────────────────────────

  /**
   * Working-day attendance trend over the last `days` days. Scoped the
   * same way as the today summary: whole school for staff, own classes
   * for a teacher, self / children for student / parent.
   */
  private async attendanceTrend(
    actor: AuthenticatedUser,
    academicYearId: string,
    today: string,
    days: number,
    teacherClassIds: string[] | null,
    ownStudentIds: string[] | null,
  ): Promise<AttendanceTrendDay[]> {
    const from = addDaysStr(today, -(days - 1));
    const fromDate = parseDateString(from);
    const toDate = parseDateString(today);

    const enrolmentWhere: Record<string, unknown> = {
      academicYearId,
      status: 'ACTIVE',
      student: { deletedAt: null },
    };
    if (teacherClassIds) enrolmentWhere.classId = { in: teacherClassIds };
    if (ownStudentIds) enrolmentWhere.studentId = { in: ownStudentIds };
    const enrolments = await this.prisma.enrollment.findMany({
      where: enrolmentWhere,
      select: { id: true },
    });
    const enrolmentIds = enrolments.map((e) => e.id);

    const [schoolDays, records] = await Promise.all([
      this.prisma.schoolDay.findMany({
        where: { academicYearId, date: { gte: fromDate, lte: toDate } },
        select: { date: true, isWorkingDay: true },
      }),
      enrolmentIds.length > 0
        ? this.prisma.studentAttendance.findMany({
            where: { enrollmentId: { in: enrolmentIds }, date: { gte: fromDate, lte: toDate } },
            select: { date: true, status: true },
          })
        : Promise.resolve([]),
    ]);

    const working = workingDayMap(schoolDays, from, today);
    const byDate = new Map<string, { present: number; absent: number; late: number; leave: number }>();
    for (const r of records) {
      const ds = toDateString(r.date);
      const entry = byDate.get(ds) ?? { present: 0, absent: 0, late: 0, leave: 0 };
      entry[r.status.toLowerCase() as 'present' | 'absent' | 'late' | 'leave'] += 1;
      byDate.set(ds, entry);
    }

    const total = enrolmentIds.length;
    const out: AttendanceTrendDay[] = [];
    for (const [ds, isWorking] of working) {
      if (!isWorking) continue;
      const counts = byDate.get(ds) ?? { present: 0, absent: 0, late: 0, leave: 0 };
      const marked = counts.present + counts.absent + counts.late + counts.leave;
      out.push({
        date: ds,
        ...counts,
        unmarked: Math.max(0, total - marked),
        total,
        percentage: trendPercentage(counts.present, counts.late, total),
      });
    }
    return out;
  }

  // ── Results distribution ────────────────────────────────────────────────

  /**
   * Grade-band distribution for the latest PUBLISHED exam in the year.
   * Teachers see only their own classes; the accountant sees none
   * (Module 5: no results access for the accountant at all).
   */
  private async resultsDistribution(
    academicYearId: string,
    teacherClassIds: string[] | null,
  ): Promise<DashboardResultsDistribution | null> {
    const exam = await this.prisma.exam.findFirst({
      where: { academicYearId, status: 'PUBLISHED' },
      orderBy: { createdAt: 'desc' },
      select: { id: true, name: true, type: true },
    });
    if (!exam) return null;
    const [results, bands] = await Promise.all([
      this.prisma.result.findMany({
        where: {
          examId: exam.id,
          ...(teacherClassIds
            ? { enrollment: { classId: { in: teacherClassIds } } }
            : {}),
        },
        select: { grade: true, percent: true },
      }),
      this.prisma.gradeBand.findMany({
        orderBy: { minPercent: 'desc' },
        select: { grade: true },
      }),
    ]);
    const parsed = results.map((r) => ({ grade: r.grade, percent: Number(r.percent) }));
    return {
      examId: exam.id,
      examName: exam.name,
      examType: exam.type,
      bands: distributionBands(
        parsed,
        [...new Set(bands.map((b) => b.grade))],
      ),
      averagePercent: averagePercent(parsed),
      ...passFailCounts(parsed, PASS_PERCENT),
      passPercent: PASS_PERCENT,
    };
  }

  // ── Phase 10 widgets ──────────────────────────────────────────────────

  /**
   * Top classes by average % in the latest published exam (top 5).
   * Same exam and scoping as resultsDistribution: whole school for
   * admins, own classes for teachers. A class appears only when it has
   * published results in that exam.
   */
  private async topClasses(
    academicYearId: string,
    teacherClassIds: string[] | null,
  ): Promise<DashboardTopClass[]> {
    const exam = await this.prisma.exam.findFirst({
      where: { academicYearId, status: 'PUBLISHED' },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    if (!exam) return [];
    const results = await this.prisma.result.findMany({
      where: {
        examId: exam.id,
        ...(teacherClassIds ? { enrollment: { classId: { in: teacherClassIds } } } : {}),
      },
      select: {
        percent: true,
        enrollment: { select: { class: { select: { id: true, name: true } } } },
      },
    });
    const byClass = new Map<
      string,
      { className: string; percents: { percent: number }[] }
    >();
    for (const r of results) {
      const cls = r.enrollment.class;
      const entry = byClass.get(cls.id) ?? { className: cls.name, percents: [] };
      entry.percents.push({ percent: Number(r.percent) });
      byClass.set(cls.id, entry);
    }
    return [...byClass.entries()]
      .map(([classId, entry]) => ({
        classId,
        className: entry.className,
        averagePercent: averagePercent(entry.percents) ?? 0,
        passCount: passFailCounts(entry.percents).passCount,
        studentCount: entry.percents.length,
      }))
      .sort((a, b) => b.averagePercent - a.averagePercent)
      .slice(0, 5);
  }

  /**
   * Next published exam sittings (today onwards, next 5, chronological).
   * Scoped per role: admins/accountant see the whole school, a teacher
   * sees their own classes plus rows they invigilate, a student/parent
   * sees only their (children's) class. Draft sheets never appear.
   */
  private async upcomingDateSheet(
    actor: AuthenticatedUser,
    academicYearId: string,
    today: string,
    teacherClassIds: string[] | null,
    ownStudentIds: string[] | null,
  ): Promise<DashboardUpcomingDateSheetRow[]> {
    let classIds: string[] | null = null;
    if (actor.role === 'TEACHER') {
      classIds = teacherClassIds ?? [];
    } else if (ownStudentIds !== null) {
      if (ownStudentIds.length === 0) return [];
      const enrolments = await this.prisma.enrollment.findMany({
        where: { studentId: { in: ownStudentIds }, academicYearId },
        select: { classId: true },
      });
      classIds = [...new Set(enrolments.map((e) => e.classId))];
      if (classIds.length === 0) return [];
    }
    const rows = await this.prisma.dateSheetRow.findMany({
      where: {
        date: { gte: new Date(`${today}T00:00:00.000Z`) },
        dateSheet: { status: 'PUBLISHED', exam: { academicYearId } },
        ...(actor.role === 'TEACHER'
          ? {
              OR: [
                { classId: { in: classIds ?? [] } },
                { invigilator: { userId: actor.id } },
              ],
            }
          : classIds !== null
            ? { classId: { in: classIds } }
            : {}),
      },
      orderBy: [{ date: 'asc' }, { startTime: 'asc' }],
      take: 5,
      include: {
        dateSheet: { include: { exam: { select: { id: true, name: true } } } },
        subject: { select: { name: true } },
        class: { select: { name: true } },
        invigilator: { include: { user: { select: { firstName: true, lastName: true } } } },
      },
    });
    return rows.map((row) => ({
      examId: row.dateSheet.exam.id,
      examName: row.dateSheet.exam.name,
      subjectName: row.subject.name,
      className: row.class.name,
      date: toDateString(row.date),
      startTime: row.startTime,
      endTime: row.endTime,
      room: row.room,
      invigilatorName: row.invigilator
        ? `${row.invigilator.user.firstName} ${row.invigilator.user.lastName}`.trim()
        : null,
    }));
  }

  /** Latest posted fee payments (finance staff only), newest first. */
  private async recentPayments(): Promise<DashboardRecentPayment[]> {
    const payments = await this.prisma.payment.findMany({
      where: { status: 'POSTED' },
      orderBy: { paidAt: 'desc' },
      take: 5,
      include: {
        invoice: {
          include: {
            enrollment: {
              include: {
                student: { select: { firstName: true, lastName: true } },
                class: { select: { name: true } },
              },
            },
          },
        },
      },
    });
    return payments.map((p) => ({
      paymentId: p.id,
      studentName: `${p.invoice.enrollment.student.firstName} ${p.invoice.enrollment.student.lastName}`,
      className: p.invoice.enrollment.class.name,
      amountMinor: p.amountMinor,
      method: p.method,
      paidAt: p.paidAt.toISOString(),
    }));
  }

  // ── Activity feed ───────────────────────────────────────────────────────

  private async recentActivity(actor: AuthenticatedUser): Promise<DashboardActivityItem[]> {
    if (actor.role === 'STUDENT' || actor.role === 'PARENT') return [];
    const entries = await this.audit.listRecent({
      limit: ACTIVITY_LIMIT,
      ...(actor.role === 'ACCOUNTANT' ? { entityTypes: FEE_ENTITY_TYPES } : {}),
      ...(actor.role === 'TEACHER' ? { actorId: actor.id } : {}),
    });
    return entries.map((e) => ({
      id: e.id,
      action: e.action,
      entityType: e.entityType,
      entityId: e.entityId,
      actorName: e.actorName,
      createdAt: e.createdAt.toISOString(),
    }));
  }

  // ── Notifications ───────────────────────────────────────────────────────

  private async notifications(
    actor: AuthenticatedUser,
    academicYearId: string,
    today: string,
    ctx: {
      financeFigures: {
        defaulterCount: number;
        outstandingMinor: number;
      } | null;
      lowStockCount: number;
      pendingLeaves: number;
      pendingExpenseApprovals: number;
      todayStudentAttendance: TodaySummary;
      teacherClassIds: string[] | null;
      ownStudentIds: string[] | null;
      pendingEntries: { examId: string }[];
    },
  ): Promise<DashboardNotification[]> {
    const role = actor.role;
    const out: DashboardNotification[] = [];

    if (role === 'SUPER_ADMIN' || role === 'ADMIN') {
      if (ctx.lowStockCount > 0) {
        out.push({
          kind: 'low-stock',
          title: 'Low stock',
          detail: `${ctx.lowStockCount} item variant${ctx.lowStockCount === 1 ? '' : 's'} at or below the low-stock threshold.`,
          href: '/inventory/low-stock',
          count: ctx.lowStockCount,
        });
      }
      const defaulters = ctx.financeFigures?.defaulterCount ?? 0;
      if (defaulters > 0) {
        out.push({
          kind: 'defaulters',
          title: 'Fee defaulters',
          detail: `${defaulters} student${defaulters === 1 ? '' : 's'} with overdue fees.`,
          href: '/fees/reports',
          count: defaulters,
        });
      }
      if (ctx.pendingLeaves > 0) {
        out.push({
          kind: 'leave',
          title: 'Leave requests',
          detail: `${ctx.pendingLeaves} leave request${ctx.pendingLeaves === 1 ? '' : 's'} awaiting a decision.`,
          href: '/teachers/leave',
          count: ctx.pendingLeaves,
        });
      }
      if (ctx.pendingExpenseApprovals > 0) {
        out.push({
          kind: 'expense-approval',
          title: 'Expenses awaiting approval',
          detail: `${ctx.pendingExpenseApprovals} expense${ctx.pendingExpenseApprovals === 1 ? '' : 's'} to review.`,
          href: '/expenses',
          count: ctx.pendingExpenseApprovals,
        });
      }
      const unpaidSlips = await this.unpaidPayslipCount();
      if (unpaidSlips > 0) {
        out.push({
          kind: 'payroll',
          title: 'Unpaid payslips',
          detail: `${unpaidSlips} payslip${unpaidSlips === 1 ? '' : 's'} still unpaid in the latest payroll run.`,
          href: '/teachers/payroll',
          count: unpaidSlips,
        });
      }
      const unmarkedClasses = ctx.todayStudentAttendance.byClass.filter(
        (c) => c.unmarked > 0,
      ).length;
      if (unmarkedClasses > 0) {
        out.push({
          kind: 'unmarked-attendance',
          title: 'Attendance to mark',
          detail: `${unmarkedClasses} class${unmarkedClasses === 1 ? '' : 'es'} still unmarked today.`,
          href: '/attendance',
          count: unmarkedClasses,
        });
      }
    }

    if (role === 'ACCOUNTANT') {
      const defaulters = ctx.financeFigures?.defaulterCount ?? 0;
      if (defaulters > 0) {
        out.push({
          kind: 'defaulters',
          title: 'Fee defaulters',
          detail: `${defaulters} student${defaulters === 1 ? '' : 's'} with overdue fees.`,
          href: '/fees/reports',
          count: defaulters,
        });
      }
      const awaitingPayment = await this.prisma.expense.count({
        where: { status: 'APPROVED' },
      });
      if (awaitingPayment > 0) {
        out.push({
          kind: 'expense-payment',
          title: 'Expenses awaiting payment',
          detail: `${awaitingPayment} approved expense${awaitingPayment === 1 ? '' : 's'} to pay.`,
          href: '/expenses',
          count: awaitingPayment,
        });
      }
      const unpaidSlips = await this.unpaidPayslipCount();
      if (unpaidSlips > 0) {
        out.push({
          kind: 'payroll',
          title: 'Unpaid payslips',
          detail: `${unpaidSlips} payslip${unpaidSlips === 1 ? '' : 's'} still unpaid in the latest payroll run.`,
          href: '/teachers/payroll',
          count: unpaidSlips,
        });
      }
      if (ctx.lowStockCount > 0) {
        out.push({
          kind: 'low-stock',
          title: 'Low stock',
          detail: `${ctx.lowStockCount} item variant${ctx.lowStockCount === 1 ? '' : 's'} at or below the low-stock threshold.`,
          href: '/inventory/low-stock',
          count: ctx.lowStockCount,
        });
      }
    }

    if (role === 'TEACHER') {
      const unmarkedClasses = ctx.todayStudentAttendance.byClass.filter(
        (c) => c.unmarked > 0,
      ).length;
      if (unmarkedClasses > 0) {
        out.push({
          kind: 'unmarked-attendance',
          title: 'Registers to complete',
          detail: `${unmarkedClasses} of your class${unmarkedClasses === 1 ? '' : 'es'} still unmarked today.`,
          href: '/attendance',
          count: unmarkedClasses,
        });
      }
      const pendingMarking = ctx.pendingEntries.length;
      if (pendingMarking > 0) {
        out.push({
          kind: 'pending-marking',
          title: 'Marks to enter',
          detail: `${pendingMarking} exam subject${pendingMarking === 1 ? '' : 's'} with marks still to enter.`,
          href: '/results',
          count: pendingMarking,
        });
      }
      const manualMarking = await this.pendingManualMarkingCount(ctx.teacherClassIds ?? []);
      if (manualMarking > 0) {
        out.push({
          kind: 'manual-marking',
          title: 'Short answers to mark',
          detail: `${manualMarking} short answer${manualMarking === 1 ? '' : 's'} awaiting marking.`,
          href: '/tests',
          count: manualMarking,
        });
      }
      const ownPendingLeave = await this.prisma.leaveRequest.count({
        where: {
          status: 'PENDING',
          staffProfile: { userId: actor.id },
        },
      });
      if (ownPendingLeave > 0) {
        out.push({
          kind: 'leave',
          title: 'Your leave requests',
          detail: `${ownPendingLeave} leave request${ownPendingLeave === 1 ? '' : 's'} awaiting a decision.`,
          href: '/teachers/leave',
          count: ownPendingLeave,
        });
      }
    }

    if (role === 'STUDENT' || role === 'PARENT') {
      const studentIds = ctx.ownStudentIds ?? [];
      if (studentIds.length > 0) {
        const feesDue = await this.outstandingForStudents(studentIds, academicYearId);
        if (feesDue > 0) {
          out.push({
            kind: 'fees-due',
            title: 'Fees due',
            detail:
              role === 'STUDENT'
                ? 'You have outstanding fees.'
                : 'One or more of your children has outstanding fees.',
            href: '/fees',
            count: studentIds.length,
          });
        }
        const upcoming = await this.upcomingTestsForStudents(studentIds, academicYearId);
        const notStarted = upcoming.filter((t) => t.attemptStatus === null).length;
        if (notStarted > 0) {
          out.push({
            kind: 'upcoming-test',
            title: 'Upcoming tests',
            detail: `${notStarted} test${notStarted === 1 ? '' : 's'} to take.`,
            href: '/tests',
            count: notStarted,
          });
        }
      }
    }

    return out;
  }

  private async unpaidPayslipCount(): Promise<number> {
    const run = await this.prisma.payrollRun.findFirst({
      orderBy: [{ year: 'desc' }, { month: 'desc' }],
      select: { id: true },
    });
    if (!run) return 0;
    return this.prisma.payslip.count({
      where: { runId: run.id, status: { not: 'PAID' } },
    });
  }

  /** OPEN exams in the teacher's subjects with marks still to enter. */
  private async pendingMarkEntries(
    actor: AuthenticatedUser,
    academicYearId: string,
  ): Promise<
    {
      examId: string;
      examName: string;
      classId: string;
      subjectName: string;
      markedCount: number;
      totalCount: number;
    }[]
  > {
    const ownPairs = await this.teacherSubjectPairs(actor.id);
    if (ownPairs.length === 0) return [];
    const openExams = await this.prisma.exam.findMany({
      where: { academicYearId, status: 'OPEN' },
      include: { subjects: { include: { subject: { select: { id: true, name: true } } } } },
      orderBy: { startDate: 'desc' },
    });
    const out: {
      examId: string;
      examName: string;
      classId: string;
      subjectName: string;
      markedCount: number;
      totalCount: number;
    }[] = [];
    for (const exam of openExams) {
      for (const pair of ownPairs) {
        const examSubject = exam.subjects.find((s) => s.subjectId === pair.subjectId);
        if (!examSubject) continue;
        const totalCount = await this.prisma.enrollment.count({
          where: { academicYearId, classId: pair.classId, status: 'ACTIVE' },
        });
        if (totalCount === 0) continue;
        const markedCount = await this.prisma.mark.count({
          where: { examId: exam.id, classId: pair.classId, subjectId: pair.subjectId },
        });
        if (markedCount < totalCount) {
          out.push({
            examId: exam.id,
            examName: exam.name,
            classId: pair.classId,
            subjectName: examSubject.subject.name,
            markedCount,
            totalCount,
          });
        }
      }
    }
    return out.slice(0, 5);
  }

  /**
   * (classId, subjectId) pairs the teacher may mark: assigned subject
   * teacher, or class teacher of a section of the class (Module 5
   * precedent — a class teacher may mark any subject in their class).
   */
  private async teacherSubjectPairs(
    teacherUserId: string,
  ): Promise<{ classId: string; subjectId: string }[]> {
    const [assigned, classTeacherSections] = await Promise.all([
      this.prisma.classSubject.findMany({
        where: { teacherId: teacherUserId },
        select: { classId: true, subjectId: true },
      }),
      this.prisma.section.findMany({
        where: { classTeacherId: teacherUserId, deletedAt: null },
        select: { classId: true },
      }),
    ]);
    const pairs = new Map<string, { classId: string; subjectId: string }>();
    for (const p of assigned) pairs.set(`${p.classId}:${p.subjectId}`, p);
    const classTeacherClassIds = [...new Set(classTeacherSections.map((s) => s.classId))];
    if (classTeacherClassIds.length > 0) {
      const subjects = await this.prisma.classSubject.findMany({
        where: { classId: { in: classTeacherClassIds } },
        select: { classId: true, subjectId: true },
      });
      for (const p of subjects) pairs.set(`${p.classId}:${p.subjectId}`, p);
    }
    return [...pairs.values()];
  }

  /**
   * Unmarked SHORT answers on finished attempts in the teacher's classes.
   * Same rule as the online-tests module's own pending-manual count
   * (marksAwarded null, SHORT question, SUBMITTED or EXPIRED attempt).
   */
  private async pendingManualMarkingCount(teacherClassIds: string[]): Promise<number> {
    if (teacherClassIds.length === 0) return 0;
    return this.prisma.onlineTestAnswer.count({
      where: {
        marksAwarded: null,
        question: { type: 'SHORT' },
        attempt: {
          status: { in: ['SUBMITTED', 'EXPIRED'] },
          test: { classId: { in: teacherClassIds }, deletedAt: null },
        },
      },
    });
  }

  // ── Teacher section ─────────────────────────────────────────────────────

  private async teacherClasses(
    actor: AuthenticatedUser,
    academicYearId: string,
    todaySummary: TodaySummary,
    teacherClassIds: string[],
    pendingEntries: {
      examId: string;
      examName: string;
      classId: string;
      subjectName: string;
      markedCount: number;
      totalCount: number;
    }[],
  ): Promise<DashboardTeacherClass[]> {
    // Sections the teacher is class teacher of, plus sections of classes
    // they teach a subject in.
    const [classTeacherSections, taughtClassIds] = await Promise.all([
      this.prisma.section.findMany({
        where: { classTeacherId: actor.id, deletedAt: null },
        include: { class: { select: { id: true, name: true } } },
      }),
      teacherClassIds.length > 0
        ? this.prisma.section.findMany({
            where: { classId: { in: teacherClassIds }, deletedAt: null },
            include: { class: { select: { id: true, name: true } } },
          })
        : Promise.resolve([]),
    ]);
    const sections = new Map<string, { id: string; name: string; classId: string; className: string }>();
    for (const s of [...classTeacherSections, ...taughtClassIds]) {
      sections.set(s.id, { id: s.id, name: s.name, classId: s.classId, className: s.class.name });
    }
    const out: DashboardTeacherClass[] = [];
    for (const section of [...sections.values()].sort((a, b) =>
      a.className.localeCompare(b.className) || a.name.localeCompare(b.name),
    )) {
      const studentCount = await this.prisma.enrollment.count({
        where: {
          academicYearId,
          classId: section.classId,
          sectionId: section.id,
          status: 'ACTIVE',
          student: { deletedAt: null },
        },
      });
      const syllabusProgress = await this.classSyllabusProgress(
        academicYearId,
        section.classId,
      );
      out.push({
        classId: section.classId,
        className: section.className,
        sectionId: section.id,
        sectionName: section.name,
        studentCount,
        todayAttendance:
          todaySummary.byClass.find(
            (c) => c.classId === section.classId && c.sectionId === section.id,
          ) ?? null,
        syllabusProgressPercent: syllabusProgress,
        pendingMarkEntry: pendingEntries
          .filter((e) => e.classId === section.classId)
          .map(({ classId: _classId, ...entry }) => entry),
      });
    }
    return out;
  }

  /**
   * Syllabus completion % for a class (all its syllabi in the year,
   * derived from topics). Null when the class has no syllabus yet.
   */
  private async classSyllabusProgress(
    academicYearId: string,
    classId: string,
  ): Promise<number | null> {
    // The year is reached through the term — Syllabus has no academicYearId of its own.
    const syllabi = await this.prisma.syllabus.findMany({
      where: { classId, term: { academicYearId }, deletedAt: null },
      include: { topics: { select: { status: true } } },
    });
    let done = 0;
    let total = 0;
    for (const s of syllabi) {
      for (const t of s.topics) {
        total += 1;
        if (t.status === 'DONE') done += 1;
      }
    }
    if (total === 0) return null;
    return Math.round((done / total) * 1000) / 10;
  }

  // ── Student / parent sections ───────────────────────────────────────────

  private async studentOverview(
    actor: AuthenticatedUser,
    academicYearId: string,
    today: string,
  ): Promise<DashboardStudentOverview | null> {
    const studentIds = await this.ownStudentIds(actor);
    const firstStudentId = studentIds[0];
    if (!firstStudentId) return null;
    const card = await this.childCard(firstStudentId, academicYearId, today);
    if (!card) return null;
    return {
      studentId: card.studentId,
      studentName: card.studentName,
      admissionNo: card.admissionNo,
      className: card.className,
      sectionName: card.sectionName,
      attendance: card.attendance,
      feesDueMinor: card.feesDueMinor,
      latestResult: card.latestResult,
      upcomingTests: card.upcomingTests,
    };
  }

  private async childrenOverviews(
    actor: AuthenticatedUser,
    academicYearId: string,
    today: string,
  ): Promise<DashboardChildCard[]> {
    const studentIds = await this.ownStudentIds(actor);
    const cards: DashboardChildCard[] = [];
    for (const id of studentIds) {
      const card = await this.childCard(id, academicYearId, today);
      if (card) cards.push(card);
    }
    return cards;
  }

  /** One child/student card: current-month attendance, fees due, latest published result, upcoming tests. */
  private async childCard(
    studentId: string,
    academicYearId: string,
    today: string,
  ): Promise<DashboardChildCard | null> {
    const enrolment = await this.prisma.enrollment.findFirst({
      where: { studentId, academicYearId, status: 'ACTIVE' },
      include: {
        student: { select: { id: true, firstName: true, lastName: true, admissionNo: true } },
        class: { select: { name: true } },
        section: { select: { name: true } },
      },
    });
    if (!enrolment) return null;
    const [attendance, feesDueMinor, latestResult, upcomingTests] = await Promise.all([
      this.monthlyAttendanceSummary([enrolment.id], academicYearId, today),
      this.outstandingForStudents([studentId], academicYearId),
      this.latestPublishedResult(enrolment.id),
      this.upcomingTestsForStudents([studentId], academicYearId),
    ]);
    return {
      studentId,
      studentName: `${enrolment.student.firstName} ${enrolment.student.lastName}`,
      admissionNo: enrolment.student.admissionNo,
      className: enrolment.class.name,
      sectionName: enrolment.section.name,
      attendance,
      feesDueMinor,
      latestResult,
      upcomingTests,
    };
  }

  /**
   * Attendance summary for the current calendar month (1st → today).
   * Same rule as Module 3: percentage counts present + late on working
   * days only; unmarked counts working days with no record.
   */
  private async monthlyAttendanceSummary(
    enrolmentIds: string[],
    academicYearId: string,
    today: string,
  ): Promise<AttendanceSummary> {
    const from = `${today.slice(0, 7)}-01`;
    const fromDate = parseDateString(from);
    const toDate = parseDateString(today);
    const [schoolDays, records] = await Promise.all([
      this.prisma.schoolDay.findMany({
        where: { academicYearId, date: { gte: fromDate, lte: toDate } },
        select: { date: true, isWorkingDay: true },
      }),
      this.prisma.studentAttendance.findMany({
        where: { enrollmentId: { in: enrolmentIds }, date: { gte: fromDate, lte: toDate } },
        select: { date: true, status: true },
      }),
    ]);
    const working = workingDayMap(schoolDays, from, today);
    const workingDays = [...working.values()].filter(Boolean).length;
    const counts = { present: 0, absent: 0, late: 0, leave: 0 };
    let presentOnWorking = 0;
    let lateOnWorking = 0;
    const markedWorkingDays = new Set<string>();
    for (const r of records) {
      counts[r.status.toLowerCase() as 'present' | 'absent' | 'late' | 'leave'] += 1;
      const ds = toDateString(r.date);
      if (working.get(ds)) {
        markedWorkingDays.add(ds);
        if (r.status === 'PRESENT') presentOnWorking += 1;
        if (r.status === 'LATE') lateOnWorking += 1;
      }
    }
    return {
      ...counts,
      unmarked: Math.max(0, workingDays - markedWorkingDays.size),
      total: records.length,
      workingDays,
      percentage: attendancePercentage(presentOnWorking, lateOnWorking, workingDays),
    };
  }

  /** Outstanding fees across all non-void invoices for the given students. */
  private async outstandingForStudents(
    studentIds: string[],
    academicYearId: string,
  ): Promise<number> {
    if (studentIds.length === 0) return 0;
    const invoices = await this.prisma.invoice.findMany({
      where: {
        enrollment: { academicYearId, studentId: { in: studentIds } },
        status: { not: 'VOID' },
        deletedAt: null,
      },
      include: { payments: { select: { amountMinor: true, status: true } } },
    });
    let total = 0;
    for (const inv of invoices) {
      total += outstandingBalance(inv.totalMinor, sumPostedPayments(inv.payments));
    }
    return total;
  }

  /** Latest PUBLISHED exam result for one enrolment, null when none exists. */
  private async latestPublishedResult(
    enrolmentId: string,
  ): Promise<DashboardStudentOverview['latestResult']> {
    const result = await this.prisma.result.findFirst({
      where: { enrollmentId: enrolmentId, exam: { status: 'PUBLISHED' } },
      include: { exam: { select: { id: true, name: true } } },
      orderBy: { exam: { createdAt: 'desc' } },
    });
    if (!result) return null;
    return {
      examId: result.exam.id,
      examName: result.exam.name,
      percent: Number(result.percent),
      grade: result.grade,
    };
  }

  /** Published tests assigned to the students' classes, closing in the future, with attempt state. */
  private async upcomingTestsForStudents(
    studentIds: string[],
    academicYearId: string,
  ): Promise<DashboardUpcomingTest[]> {
    if (studentIds.length === 0) return [];
    const enrolments = await this.prisma.enrollment.findMany({
      where: { studentId: { in: studentIds }, academicYearId, status: 'ACTIVE' },
      select: { studentId: true, classId: true },
    });
    const classIds = [...new Set(enrolments.map((e) => e.classId))];
    if (classIds.length === 0) return [];
    const now = new Date();
    const tests = await this.prisma.onlineTest.findMany({
      where: {
        classId: { in: classIds },
        academicYearId,
        status: { in: ['SCHEDULED', 'ACTIVE'] },
        closesAt: { gt: now },
        deletedAt: null,
      },
      include: {
        subject: { select: { name: true } },
        class: { select: { name: true } },
      },
      orderBy: { opensAt: 'asc' },
    });
    const attempts = await this.prisma.onlineTestAttempt.findMany({
      where: {
        studentId: { in: studentIds },
        testId: { in: tests.map((t) => t.id) },
      },
      select: { testId: true, studentId: true, status: true, score: true, maxScore: true },
    });
    // A test belongs to one class; a parent's children may share it — one
    // row per test, with the first child's attempt state.
    const byTest = new Map(attempts.map((a) => [a.testId, a]));
    return tests.map((t) => {
      const attempt = byTest.get(t.id);
      return {
        testId: t.id,
        testTitle: t.title,
        subjectName: t.subject.name,
        className: t.class.name,
        opensAt: t.opensAt.toISOString(),
        closesAt: t.closesAt.toISOString(),
        attemptStatus: attempt?.status ?? null,
        score: attempt?.score ?? null,
        maxScore: attempt?.maxScore ?? null,
      };
    });
  }

  // ── Scoping helpers ─────────────────────────────────────────────────────

  /** Student ids the actor may see as themselves (STUDENT: self; PARENT: their children). */
  private async ownStudentIds(actor: AuthenticatedUser): Promise<string[]> {
    if (actor.role === 'STUDENT') {
      const user = await this.prisma.user.findUnique({
        where: { id: actor.id },
        select: { student: { select: { id: true } } },
      });
      return user?.student ? [user.student.id] : [];
    }
    if (actor.role === 'PARENT') {
      const guardians = await this.prisma.guardian.findMany({
        where: { userId: actor.id },
        include: { students: { select: { studentId: true } } },
      });
      return [...new Set(guardians.flatMap((g) => g.students.map((sg) => sg.studentId)))];
    }
    return [];
  }

  private async schoolTimezone(): Promise<string> {
    const settings = await this.prisma.schoolSettings.findFirst();
    return settings?.timezone ?? DEFAULT_TIMEZONE;
  }
}
