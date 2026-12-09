import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as XLSX from 'xlsx';
import {
  ATTENDANCE_STATUS_CODES,
  type AttendanceStatus,
  type AttendanceSummary,
  type ClassAttendance,
  type MonthlyReport,
  type PublicAttendanceRecord,
  type PublicSchoolDay,
  type StudentAttendanceHistory,
  type TodaySummary,
  type TodaySummaryClass,
} from '@sms/shared';
import type { Prisma, StudentAttendance } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { HolidaysService } from '../holidays/holidays.service';
import { StudentsService } from '../students/students.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import type {
  ClassAttendanceQueryDto,
  CorrectAttendanceDto,
  MarkAllPresentDto,
  MarkAttendanceDto,
  MonthlyReportQueryDto,
  SchoolDaysQueryDto,
  SetSchoolDayDto,
  StudentAttendanceQueryDto,
} from './dto/attendance.dto';

const DEFAULT_TIMEZONE = 'Asia/Riyadh';

/** Parse a YYYY-MM-DD string into a UTC-midnight Date (throws 400 on bad input). */
export function parseDateString(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new BadRequestException('Date must be in YYYY-MM-DD format');
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new BadRequestException('Date is not a real calendar date');
  }
  return date;
}

/** Format a Date as YYYY-MM-DD (UTC). */
export function toDateString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Today's date (YYYY-MM-DD) in the given IANA timezone. */
export function todayInTimezone(timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

/** A day is a working day when no SchoolDay row says otherwise and it is Mon–Sat. Sunday is the weekly holiday. */
export function isWeekdayWorking(date: Date): boolean {
  const day = date.getUTCDay();
  return day !== 0;
}

/**
 * Attendance percentage (architecture §7): (present + late on working days)
 * / working days, 0–100 with one decimal. Zero working days means 0, not
 * NaN — a month of holidays is not a 0% month.
 */
export function attendancePercentage(
  presentOnWorkingDays: number,
  lateOnWorkingDays: number,
  workingDays: number,
): number {
  if (workingDays <= 0) return 0;
  return Math.round(((presentOnWorkingDays + lateOnWorkingDays) / workingDays) * 1000) / 10;
}

function addDays(date: Date, days: number): Date {
  const copy = new Date(date);
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
}

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

interface EnrolmentWithStudent {
  id: string;
  studentId: string;
  rollNo: number | null;
  student: { admissionNo: string; firstName: string; lastName: string };
}

interface AttendanceAuditEntry {
  action: 'ATTENDANCE_MARKED' | 'ATTENDANCE_CORRECTED';
  entityId: string;
  before?: Prisma.InputJsonValue | null;
  after: Prisma.InputJsonValue;
  reason?: string;
}

export interface MarkAttendanceResult {
  date: string;
  classId: string;
  sectionId: string;
  academicYearId: string;
  isWorkingDay: boolean;
  created: number;
  updated: number;
  unchanged: number;
}

@Injectable()
export class AttendanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly holidays: HolidaysService,
    private readonly students: StudentsService,
  ) {}

  // ── Public API ──────────────────────────────────────────────────────────

  async markBulk(actor: AuthenticatedUser, dto: MarkAttendanceDto): Promise<MarkAttendanceResult> {
    const date = parseDateString(dto.date);
    const timezone = await this.schoolTimezone();
    const today = todayInTimezone(timezone);
    if (dto.date > today) {
      throw new BadRequestException('Cannot mark attendance for a future date');
    }
    const year = await this.resolveAcademicYear(dto.academicYearId);
    await this.requireClassSection(year.id, dto.classId, dto.sectionId);
    await this.assertCanMark(actor, dto.classId, dto.date);
    await this.assertNotHoliday(year.id, date);

    const enrolments = await this.activeEnrolments(year.id, dto.classId, dto.sectionId);
    const byStudent = new Map(enrolments.map((e) => [e.studentId, e]));
    const seen = new Set<string>();
    for (const entry of dto.entries) {
      if (seen.has(entry.studentId)) {
        throw new BadRequestException('Each student may appear only once');
      }
      seen.add(entry.studentId);
      if (!byStudent.has(entry.studentId)) {
        throw new BadRequestException(
          `Student ${entry.studentId} is not enrolled in this class/section`,
        );
      }
    }

    const existing = await this.prisma.studentAttendance.findMany({
      where: { enrollmentId: { in: enrolments.map((e) => e.id) }, date },
    });
    const existingByEnrolment = new Map(existing.map((r) => [r.enrollmentId, r]));

    // A re-mark that changes an existing record is a correction: it needs a
    // reason (architecture §7), checked before anything is written.
    const hasChange = dto.entries.some((entry) => {
      const record = existingByEnrolment.get(byStudent.get(entry.studentId)!.id);
      return (
        record &&
        (record.status !== entry.status || (record.note ?? null) !== (entry.note ?? null))
      );
    });
    if (hasChange && !dto.reason?.trim()) {
      throw new BadRequestException(
        'A reason is required when changing an existing attendance record',
      );
    }

    const day = await this.prisma.schoolDay.findUnique({ where: { date } });
    const isWorkingDay = day?.isWorkingDay ?? isWeekdayWorking(date);

    let created = 0;
    let updated = 0;
    const auditEntries: AttendanceAuditEntry[] = [];
    await this.prisma.$transaction(async (tx) => {
      for (const entry of dto.entries) {
        const enrolment = byStudent.get(entry.studentId)!;
        const record = existingByEnrolment.get(enrolment.id);
        const note = entry.note ?? null;
        if (!record) {
          const createdRecord = await tx.studentAttendance.create({
            data: {
              enrollmentId: enrolment.id,
              date,
              status: entry.status,
              note,
              markedById: actor.id,
              createdById: actor.id,
            },
          });
          created += 1;
          auditEntries.push({
            action: 'ATTENDANCE_MARKED',
            entityId: createdRecord.id,
            after: { status: entry.status, note, date: dto.date },
          });
        } else if (record.status !== entry.status || (record.note ?? null) !== note) {
          await tx.studentAttendance.update({
            where: { id: record.id },
            data: { status: entry.status, note, markedById: actor.id },
          });
          updated += 1;
          auditEntries.push({
            action: 'ATTENDANCE_CORRECTED',
            entityId: record.id,
            before: { status: record.status, note: record.note, date: dto.date },
            after: { status: entry.status, note, date: dto.date },
            reason: dto.reason!.trim(),
          });
        }
      }
    });

    // Audit after commit, like the students module (a failed audit write
    // must never roll back a marking that already happened).
    for (const entry of auditEntries) {
      await this.audit.write({
        actorId: actor.id,
        action: entry.action,
        entityType: 'StudentAttendance',
        entityId: entry.entityId,
        before: entry.before,
        after: entry.after,
        reason: entry.reason,
      });
    }

    return {
      date: dto.date,
      classId: dto.classId,
      sectionId: dto.sectionId,
      academicYearId: year.id,
      isWorkingDay,
      created,
      updated,
      unchanged: dto.entries.length - created - updated,
    };
  }

  async markAllPresent(
    actor: AuthenticatedUser,
    dto: MarkAllPresentDto,
  ): Promise<MarkAttendanceResult> {
    const year = await this.resolveAcademicYear(dto.academicYearId);
    const enrolments = await this.activeEnrolments(year.id, dto.classId, dto.sectionId);
    return this.markBulk(actor, {
      classId: dto.classId,
      sectionId: dto.sectionId,
      date: dto.date,
      academicYearId: year.id,
      reason: dto.reason,
      entries: enrolments.map((e) => ({ studentId: e.studentId, status: 'PRESENT' as const })),
    });
  }

  async correctRecord(
    actor: AuthenticatedUser,
    id: string,
    dto: CorrectAttendanceDto,
  ): Promise<PublicAttendanceRecord> {
    const record = await this.prisma.studentAttendance.findUnique({
      where: { id },
      include: {
        enrollment: { select: { classId: true, studentId: true, academicYearId: true } },
        markedBy: { select: { firstName: true, lastName: true } },
      },
    });
    if (!record) {
      throw new NotFoundException('Attendance record not found');
    }
    // Same rules as marking: a teacher may only correct their own class,
    // and only for today (past corrections need an Admin).
    await this.assertCanMark(actor, record.enrollment.classId, toDateString(record.date));
    await this.assertNotHoliday(record.enrollment.academicYearId, record.date);

    const newStatus = dto.status ?? record.status;
    const newNote = dto.note === undefined ? record.note : dto.note;
    if (newStatus === record.status && (newNote ?? null) === (record.note ?? null)) {
      return this.toPublic(record);
    }
    const updated = await this.prisma.studentAttendance.update({
      where: { id },
      data: { status: newStatus, note: newNote, markedById: actor.id },
      include: {
        enrollment: { select: { studentId: true } },
        markedBy: { select: { firstName: true, lastName: true } },
      },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'ATTENDANCE_CORRECTED',
      entityType: 'StudentAttendance',
      entityId: record.id,
      before: { status: record.status, note: record.note, date: toDateString(record.date) },
      after: { status: newStatus, note: newNote, date: toDateString(record.date) },
      reason: dto.reason.trim(),
    });
    return this.toPublic(updated);
  }

  async getClassAttendance(
    actor: AuthenticatedUser,
    query: ClassAttendanceQueryDto,
  ): Promise<ClassAttendance> {
    const date = parseDateString(query.date);
    const year = await this.resolveAcademicYear(query.academicYearId);
    await this.requireClassSection(year.id, query.classId, query.sectionId);
    await this.assertCanReadClass(actor, query.classId);

    const enrolments = await this.activeEnrolments(year.id, query.classId, query.sectionId);
    const records = await this.prisma.studentAttendance.findMany({
      where: { enrollmentId: { in: enrolments.map((e) => e.id) }, date },
      include: { markedBy: { select: { firstName: true, lastName: true } } },
    });
    const byEnrolment = new Map(records.map((r) => [r.enrollmentId, r]));
    const day = await this.prisma.schoolDay.findUnique({ where: { date } });

    return {
      date: query.date,
      classId: query.classId,
      sectionId: query.sectionId,
      academicYearId: year.id,
      isWorkingDay: day?.isWorkingDay ?? isWeekdayWorking(date),
      workingDayNote: day?.note ?? null,
      holiday: await this.holidays.findCovering(year.id, date),
      roster: enrolments.map((e) => {
        const record = byEnrolment.get(e.id);
        return {
          studentId: e.studentId,
          admissionNo: e.student.admissionNo,
          firstName: e.student.firstName,
          lastName: e.student.lastName,
          rollNo: e.rollNo,
          recordId: record?.id ?? null,
          status: record?.status ?? null,
          note: record?.note ?? null,
          markedByName: record?.markedBy
            ? `${record.markedBy.firstName} ${record.markedBy.lastName}`
            : null,
        };
      }),
    };
  }

  async getStudentHistory(
    actor: AuthenticatedUser,
    studentId: string,
    query: StudentAttendanceQueryDto,
  ): Promise<StudentAttendanceHistory> {
    // 404-not-403 for out-of-scope students (students module convention).
    await this.students.assertCanReadStudent(actor, studentId);
    const timezone = await this.schoolTimezone();
    const today = todayInTimezone(timezone);
    const year = await this.resolveAcademicYear(query.academicYearId);
    const from = query.from ?? `${today.slice(0, 7)}-01`;
    const to = query.to ?? today;
    const fromDate = parseDateString(from);
    const toDate = parseDateString(to);
    if (fromDate > toDate) {
      throw new BadRequestException('"from" must be on or before "to"');
    }

    const enrolments = await this.prisma.enrollment.findMany({
      where: { studentId, academicYearId: year.id },
      include: { student: { select: { admissionNo: true, firstName: true, lastName: true } } },
    });
    if (enrolments.length === 0) {
      throw new NotFoundException('Student is not enrolled in this academic year');
    }
    const records = await this.prisma.studentAttendance.findMany({
      where: {
        enrollmentId: { in: enrolments.map((e) => e.id) },
        date: { gte: fromDate, lte: toDate },
      },
      include: {
        enrollment: { select: { studentId: true } },
        markedBy: { select: { firstName: true, lastName: true } },
      },
      orderBy: { date: 'desc' },
    });
    const summary = await this.summarize(records, year.id, from, to);
    // Length was checked above, so [0] exists.
    const student = enrolments[0]!.student;
    return {
      student: { id: studentId, admissionNo: student.admissionNo, firstName: student.firstName, lastName: student.lastName },
      from,
      to,
      summary,
      records: records.map((r) => this.toPublic(r)),
    };
  }

  async getMonthlyReport(
    actor: AuthenticatedUser,
    query: MonthlyReportQueryDto,
  ): Promise<MonthlyReport> {
    const year = await this.resolveAcademicYear(query.academicYearId);
    await this.requireClassSection(year.id, query.classId, query.sectionId);
    await this.assertCanReadClass(actor, query.classId);

    const first = `${query.year}-${String(query.month).padStart(2, '0')}-01`;
    const last = `${query.year}-${String(query.month).padStart(2, '0')}-${lastDayOfMonth(query.year, query.month)}`;
    const enrolments = await this.activeEnrolments(year.id, query.classId, query.sectionId);
    const records = await this.prisma.studentAttendance.findMany({
      where: {
        enrollmentId: { in: enrolments.map((e) => e.id) },
        date: { gte: parseDateString(first), lte: parseDateString(last) },
      },
    });
    const working = await this.workingDayDates(year.id, first, last);
    const workingDays = [...working.entries()].filter(([, isWorking]) => isWorking).map(([d]) => d);
    const byEnrolment = new Map<string, StudentAttendance[]>();
    for (const record of records) {
      const list = byEnrolment.get(record.enrollmentId) ?? [];
      list.push(record);
      byEnrolment.set(record.enrollmentId, list);
    }

    return {
      year: query.year,
      month: query.month,
      classId: query.classId,
      sectionId: query.sectionId,
      academicYearId: year.id,
      workingDays,
      students: enrolments.map((e) => {
        const list = byEnrolment.get(e.id) ?? [];
        const counts = { present: 0, absent: 0, late: 0, leave: 0 };
        let presentOnWorking = 0;
        let lateOnWorking = 0;
        const days: Record<string, AttendanceStatus> = {};
        for (const record of list) {
          counts[record.status.toLowerCase() as 'present' | 'absent' | 'late' | 'leave'] += 1;
          const ds = toDateString(record.date);
          days[ds] = record.status;
          if (working.get(ds)) {
            if (record.status === 'PRESENT') presentOnWorking += 1;
            if (record.status === 'LATE') lateOnWorking += 1;
          }
        }
        return {
          studentId: e.studentId,
          admissionNo: e.student.admissionNo,
          firstName: e.student.firstName,
          lastName: e.student.lastName,
          rollNo: e.rollNo,
          ...counts,
          percentage: attendancePercentage(presentOnWorking, lateOnWorking, workingDays.length),
          days,
        };
      }),
    };
  }

  async exportMonthlyReport(
    actor: AuthenticatedUser,
    query: MonthlyReportQueryDto,
    format: string,
  ): Promise<{ filename: string; buffer: Buffer; contentType: string }> {
    const report = await this.getMonthlyReport(actor, query);
    const monthLabel = `${report.year}-${String(report.month).padStart(2, '0')}`;
    const daysInMonth = lastDayOfMonth(report.year, report.month);
    const header = ['Admission No', 'Student', 'Roll No'];
    for (let day = 1; day <= daysInMonth; day += 1) header.push(String(day).padStart(2, '0'));
    header.push('Present', 'Absent', 'Late', 'Leave', 'Attendance %');
    const rows: (string | number)[][] = [header];
    for (const student of report.students) {
      const row: (string | number)[] = [
        student.admissionNo,
        `${student.firstName} ${student.lastName}`,
        student.rollNo ?? '',
      ];
      for (let day = 1; day <= daysInMonth; day += 1) {
        const ds = `${monthLabel}-${String(day).padStart(2, '0')}`;
        row.push(student.days[ds] ? ATTENDANCE_STATUS_CODES[student.days[ds]] : '');
      }
      row.push(student.present, student.absent, student.late, student.leave, student.percentage);
      rows.push(row);
    }
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    XLSX.utils.book_append_sheet(workbook, sheet, `Attendance ${monthLabel}`);
    const normalized = format === 'csv' ? 'csv' : 'xlsx';
    const buffer = XLSX.write(workbook, {
      type: 'buffer',
      bookType: normalized,
    }) as Buffer;
    return {
      filename: `attendance-${monthLabel}.${normalized}`,
      buffer,
      contentType:
        normalized === 'csv'
          ? 'text/csv'
          : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }

  async getTodaySummary(actor: AuthenticatedUser): Promise<TodaySummary> {
    const timezone = await this.schoolTimezone();
    const today = todayInTimezone(timezone);
    const date = parseDateString(today);
    const year = await this.students.currentAcademicYear();
    const totals = { present: 0, absent: 0, late: 0, leave: 0, unmarked: 0, total: 0 };
    const byClass: TodaySummaryClass[] = [];

    if (actor.role === 'STUDENT' || actor.role === 'PARENT') {
      // Students and parents see only their own (children's) records.
      const studentIds = await this.ownStudentIds(actor);
      if (studentIds.length === 0) return { date: today, ...totals, byClass };
      const enrolments = await this.prisma.enrollment.findMany({
        where: { studentId: { in: studentIds }, academicYearId: year.id, status: 'ACTIVE' },
        include: {
          class: { select: { name: true } },
          section: { select: { name: true } },
        },
      });
      const records = await this.prisma.studentAttendance.findMany({
        where: { enrollmentId: { in: enrolments.map((e) => e.id) }, date },
      });
      const byRecord = new Map(records.map((r) => [r.enrollmentId, r]));
      const groups = new Map<string, TodaySummaryClass>();
      for (const enrolment of enrolments) {
        const key = `${enrolment.classId}:${enrolment.sectionId}`;
        let group = groups.get(key);
        if (!group) {
          group = {
            classId: enrolment.classId,
            className: enrolment.class.name,
            sectionId: enrolment.sectionId,
            sectionName: enrolment.section.name,
            present: 0,
            absent: 0,
            late: 0,
            leave: 0,
            unmarked: 0,
            total: 0,
          };
          groups.set(key, group);
        }
        const record = byRecord.get(enrolment.id);
        group.total += 1;
        if (!record) group.unmarked += 1;
        else group[record.status.toLowerCase() as 'present' | 'absent' | 'late' | 'leave'] += 1;
      }
      for (const group of groups.values()) {
        byClass.push(group);
        totals.present += group.present;
        totals.absent += group.absent;
        totals.late += group.late;
        totals.leave += group.leave;
        totals.unmarked += group.unmarked;
        totals.total += group.total;
      }
      return { date: today, ...totals, byClass };
    }

    // Staff: every class in the current year (a teacher only their own).
    const teacherClassIds =
      actor.role === 'TEACHER' ? await this.students.teacherClassIds(actor.id) : null;
    const sections = await this.prisma.section.findMany({
      where: {
        class: {
          academicYearId: year.id,
          ...(teacherClassIds ? { id: { in: teacherClassIds } } : {}),
        },
      },
      include: { class: { select: { name: true } } },
      orderBy: [{ class: { level: 'asc' } }, { name: 'asc' }],
    });
    for (const section of sections) {
      const enrolments = await this.activeEnrolments(year.id, section.classId, section.id);
      const records = await this.prisma.studentAttendance.findMany({
        where: { enrollmentId: { in: enrolments.map((e) => e.id) }, date },
      });
      const group: TodaySummaryClass = {
        classId: section.classId,
        className: section.class.name,
        sectionId: section.id,
        sectionName: section.name,
        present: 0,
        absent: 0,
        late: 0,
        leave: 0,
        unmarked: enrolments.length,
        total: enrolments.length,
      };
      for (const record of records) {
        group.unmarked -= 1;
        group[record.status.toLowerCase() as 'present' | 'absent' | 'late' | 'leave'] += 1;
      }
      byClass.push(group);
      totals.present += group.present;
      totals.absent += group.absent;
      totals.late += group.late;
      totals.leave += group.leave;
      totals.unmarked += group.unmarked;
      totals.total += group.total;
    }
    return { date: today, ...totals, byClass };
  }

  async listSchoolDays(
    actor: AuthenticatedUser,
    query: SchoolDaysQueryDto,
  ): Promise<PublicSchoolDay[]> {
    const timezone = await this.schoolTimezone();
    const today = todayInTimezone(timezone);
    const year = await this.resolveAcademicYear(query.academicYearId);
    const from = query.from ?? `${today.slice(0, 7)}-01`;
    const to =
      query.to ??
      `${today.slice(0, 7)}-${lastDayOfMonth(Number(today.slice(0, 4)), Number(today.slice(5, 7)))}`;
    const fromDate = parseDateString(from);
    const toDate = parseDateString(to);
    if (fromDate > toDate) {
      throw new BadRequestException('"from" must be on or before "to"');
    }
    const days = await this.prisma.schoolDay.findMany({
      where: { academicYearId: year.id, date: { gte: fromDate, lte: toDate } },
      orderBy: { date: 'asc' },
    });
    return days.map((d) => ({
      date: toDateString(d.date),
      academicYearId: d.academicYearId,
      isWorkingDay: d.isWorkingDay,
      note: d.note,
    }));
  }

  async setSchoolDay(actor: AuthenticatedUser, dto: SetSchoolDayDto): Promise<PublicSchoolDay> {
    const date = parseDateString(dto.date);
    const year = await this.prisma.academicYear.findFirst({
      where: { startDate: { lte: date }, endDate: { gte: date } },
    });
    if (!year) {
      throw new BadRequestException('Date does not fall in any academic year');
    }
    const existing = await this.prisma.schoolDay.findUnique({ where: { date } });
    const day = await this.prisma.schoolDay.upsert({
      where: { date },
      create: {
        date,
        academicYearId: year.id,
        isWorkingDay: dto.isWorkingDay,
        note: dto.note ?? null,
        createdById: actor.id,
      },
      update: { isWorkingDay: dto.isWorkingDay, note: dto.note ?? null },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'SCHOOL_DAY_UPDATED',
      entityType: 'SchoolDay',
      entityId: dto.date,
      before: existing ? { isWorkingDay: existing.isWorkingDay, note: existing.note } : null,
      after: { isWorkingDay: day.isWorkingDay, note: day.note },
    });
    return {
      date: dto.date,
      academicYearId: year.id,
      isWorkingDay: day.isWorkingDay,
      note: day.note,
    };
  }

  // ── Helpers ─────────────────────────────────────────────────────────────

  private toPublic(
    record: StudentAttendance & {
      markedBy?: { firstName: string; lastName: string } | null;
      enrollment?: { studentId: string };
    },
  ): PublicAttendanceRecord {
    return {
      id: record.id,
      enrollmentId: record.enrollmentId,
      // Callers always include enrollment.studentId (see correctRecord /
      // getStudentHistory); the fallback only guards the type.
      studentId: record.enrollment?.studentId ?? '',
      date: toDateString(record.date),
      status: record.status,
      note: record.note,
      markedByName: record.markedBy
        ? `${record.markedBy.firstName} ${record.markedBy.lastName}`
        : null,
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString(),
    };
  }

  /** Counts + percentage for a set of records over a date range. */
  private async summarize(
    records: (StudentAttendance & { markedBy?: { firstName: string; lastName: string } | null })[],
    academicYearId: string,
    from: string,
    to: string,
  ): Promise<AttendanceSummary> {
    const working = await this.workingDayDates(academicYearId, from, to);
    const workingDays = [...working.values()].filter(Boolean).length;
    const counts = { present: 0, absent: 0, late: 0, leave: 0 };
    let presentOnWorking = 0;
    let lateOnWorking = 0;
    const markedWorkingDays = new Set<string>();
    for (const record of records) {
      counts[record.status.toLowerCase() as 'present' | 'absent' | 'late' | 'leave'] += 1;
      const ds = toDateString(record.date);
      if (working.get(ds)) {
        markedWorkingDays.add(ds);
        if (record.status === 'PRESENT') presentOnWorking += 1;
        if (record.status === 'LATE') lateOnWorking += 1;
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

  /**
   * Working-day flag per date in a range. A SchoolDay row wins; dates
   * without a row fall back to the Mon–Fri rule (architecture §7 seeds
   * the calendar Mon–Fri per year, so this only fires for gaps).
   */
  private async workingDayDates(
    academicYearId: string,
    from: string,
    to: string,
  ): Promise<Map<string, boolean>> {
    const fromDate = parseDateString(from);
    const toDate = parseDateString(to);
    const rows = await this.prisma.schoolDay.findMany({
      where: { academicYearId, date: { gte: fromDate, lte: toDate } },
    });
    const byDate = new Map(rows.map((r) => [toDateString(r.date), r.isWorkingDay]));
    const out = new Map<string, boolean>();
    for (let d = fromDate; d <= toDate; d = addDays(d, 1)) {
      const ds = toDateString(d);
      out.set(ds, byDate.has(ds) ? byDate.get(ds)! : isWeekdayWorking(d));
    }
    return out;
  }

  private async schoolTimezone(): Promise<string> {
    const settings = await this.prisma.schoolSettings.findFirst();
    return settings?.timezone ?? DEFAULT_TIMEZONE;
  }

  /**
   * Phase 2 Step 4: attendance cannot be marked on a holiday. Weekends
   * keep the existing warn-and-allow behaviour (markBulk reports
   * isWorkingDay); a holiday is a hard block naming the holiday.
   */
  private async assertNotHoliday(academicYearId: string, date: Date): Promise<void> {
    const holiday = await this.holidays.findCovering(academicYearId, date);
    if (holiday) {
      throw new BadRequestException(
        `Cannot mark attendance on ${holiday.name} — ${toDateString(date)} is a holiday`,
      );
    }
  }

  private async resolveAcademicYear(academicYearId?: string) {
    if (academicYearId) {
      const year = await this.prisma.academicYear.findUnique({ where: { id: academicYearId } });
      if (!year) throw new NotFoundException('Academic year not found');
      return year;
    }
    return this.students.currentAcademicYear();
  }

  private async requireClassSection(academicYearId: string, classId: string, sectionId: string) {
    const section = await this.prisma.section.findFirst({
      where: { id: sectionId, classId, class: { academicYearId } },
    });
    if (!section) {
      throw new NotFoundException('Class or section not found');
    }
    return section;
  }

  /** ACTIVE enrolments (non-deleted students) for a class/section in a year. */
  private async activeEnrolments(
    academicYearId: string,
    classId: string,
    sectionId: string,
  ): Promise<EnrolmentWithStudent[]> {
    return this.prisma.enrollment.findMany({
      where: {
        academicYearId,
        classId,
        sectionId,
        status: 'ACTIVE',
        student: { deletedAt: null },
      },
      include: {
        student: { select: { admissionNo: true, firstName: true, lastName: true } },
      },
      orderBy: [{ rollNo: 'asc' }, { student: { lastName: 'asc' } }, { student: { firstName: 'asc' } }],
    });
  }

  /**
   * Who may mark/correct attendance for a class on a date. Teachers may
   * only mark their own classes, and only for today (architecture
   * permission matrix: same-day only, later edits need Admin).
   */
  private async assertCanMark(actor: AuthenticatedUser, classId: string, dateStr: string) {
    if (actor.role === 'SUPER_ADMIN' || actor.role === 'ADMIN') return;
    if (actor.role === 'TEACHER') {
      const classIds = await this.students.teacherClassIds(actor.id);
      if (!classIds.includes(classId)) {
        throw new ForbiddenException('You can only mark attendance for your own classes');
      }
      const timezone = await this.schoolTimezone();
      if (dateStr !== todayInTimezone(timezone)) {
        throw new ForbiddenException(
          'Teachers can only mark attendance for today; corrections to past dates need an Admin',
        );
      }
      return;
    }
    throw new ForbiddenException('Only staff can mark attendance');
  }

  /** Who may read a class roster / monthly report. Teachers: own classes only (404-not-403). */
  private async assertCanReadClass(actor: AuthenticatedUser, classId: string) {
    if (
      actor.role === 'SUPER_ADMIN' ||
      actor.role === 'ADMIN' ||
      actor.role === 'ACCOUNTANT'
    ) {
      return;
    }
    if (actor.role === 'TEACHER') {
      const classIds = await this.students.teacherClassIds(actor.id);
      if (!classIds.includes(classId)) {
        throw new NotFoundException('Class not found');
      }
      return;
    }
    throw new NotFoundException('Class not found');
  }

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
      return [
        ...new Set(guardians.flatMap((g) => g.students.map((sg) => sg.studentId))),
      ];
    }
    return [];
  }
}
