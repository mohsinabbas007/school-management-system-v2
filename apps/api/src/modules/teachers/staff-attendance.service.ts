import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  AttendanceStatus,
  AttendanceSummary,
  PublicStaffAttendanceRecord,
  StaffAttendanceRoster,
} from '@sms/shared';
import type { Prisma, StaffAttendance } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { StudentsService } from '../students/students.service';
import { SettingsService } from '../settings/settings.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import {
  attendancePercentage,
  isWeekdayWorking,
  parseDateString,
  toDateString,
  todayInTimezone,
} from '../attendance/attendance.service';
import { TeachersService } from './teachers.service';
import type {
  CorrectStaffAttendanceDto,
  MarkStaffAttendanceDto,
  StaffAttendanceHistoryQueryDto,
  StaffAttendanceQueryDto,
} from './dto/teachers.dto';

function addDays(date: Date, days: number): Date {
  const copy = new Date(date);
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
}

interface StaffAttendanceAuditEntry {
  action: 'STAFF_ATTENDANCE_MARKED' | 'STAFF_ATTENDANCE_CORRECTED';
  entityId: string;
  before?: Prisma.InputJsonValue | null;
  after: Prisma.InputJsonValue;
  reason?: string;
}

export interface MarkStaffAttendanceResult {
  date: string;
  isWorkingDay: boolean;
  created: number;
  updated: number;
  unchanged: number;
}

export interface StaffTodaySummary {
  date: string;
  present: number;
  absent: number;
  late: number;
  leave: number;
  unmarked: number;
  total: number;
  teachers: {
    staffProfileId: string;
    employeeNo: string;
    firstName: string;
    lastName: string;
    designation: string;
    status: AttendanceStatus | null;
  }[];
}

/**
 * Staff attendance (Module 6, architecture §10): one record per teacher
 * per day, parallel to student attendance but keyed on the staff profile.
 * Admins mark the whole roster; a teacher marks only their own record,
 * and only for today (same rule as Module 3). A day covered by an
 * APPROVED leave request is locked to LEAVE — it cannot be marked
 * present, and approving leave overwrites any earlier marking for those
 * days (see LeaveService).
 */
@Injectable()
export class StaffAttendanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly students: StudentsService,
    private readonly settings: SettingsService,
    private readonly teachers: TeachersService,
  ) {}

  // ── Marking ─────────────────────────────────────────────────────────────

  async markBulk(
    actor: AuthenticatedUser,
    dto: MarkStaffAttendanceDto,
  ): Promise<MarkStaffAttendanceResult> {
    const date = parseDateString(dto.date);
    const settings = await this.settings.getFull();
    const today = todayInTimezone(settings.timezone);
    if (dto.date > today) {
      throw new BadRequestException('Cannot mark attendance for a future date');
    }
    await this.assertCanMark(actor, dto.entries.map((e) => e.staffProfileId), dto.date);

    const profiles = await this.prisma.staffProfile.findMany({
      where: { id: { in: dto.entries.map((e) => e.staffProfileId) }, deletedAt: null },
      select: { id: true, status: true },
    });
    const byId = new Map(profiles.map((p) => [p.id, p]));
    const seen = new Set<string>();
    for (const entry of dto.entries) {
      if (seen.has(entry.staffProfileId)) {
        throw new BadRequestException('Each teacher may appear only once');
      }
      seen.add(entry.staffProfileId);
      const profile = byId.get(entry.staffProfileId);
      if (!profile) throw new BadRequestException(`Teacher ${entry.staffProfileId} not found`);
      if (profile.status === 'LEFT') {
        throw new BadRequestException('Cannot mark attendance for a teacher who has left');
      }
    }

    // Leave-lock: a day covered by an approved leave request can only be LEAVE.
    for (const entry of dto.entries) {
      if (entry.status !== 'LEAVE' && (await this.hasApprovedLeave(entry.staffProfileId, date))) {
        throw new BadRequestException(
          'This teacher has approved leave on that date, so the day can only be marked as leave',
        );
      }
    }

    const existing = await this.prisma.staffAttendance.findMany({
      where: { staffProfileId: { in: dto.entries.map((e) => e.staffProfileId) }, date },
    });
    const existingByProfile = new Map(existing.map((r) => [r.staffProfileId, r]));

    const hasChange = dto.entries.some((entry) => {
      const record = existingByProfile.get(entry.staffProfileId);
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
    const auditEntries: StaffAttendanceAuditEntry[] = [];
    await this.prisma.$transaction(async (tx) => {
      for (const entry of dto.entries) {
        const record = existingByProfile.get(entry.staffProfileId);
        const note = entry.note ?? null;
        if (!record) {
          const createdRecord = await tx.staffAttendance.create({
            data: {
              staffProfileId: entry.staffProfileId,
              date,
              status: entry.status,
              note,
              markedById: actor.id,
              createdById: actor.id,
            },
          });
          created += 1;
          auditEntries.push({
            action: 'STAFF_ATTENDANCE_MARKED',
            entityId: createdRecord.id,
            after: { status: entry.status, note, date: dto.date },
          });
        } else if (record.status !== entry.status || (record.note ?? null) !== note) {
          await tx.staffAttendance.update({
            where: { id: record.id },
            data: { status: entry.status, note, markedById: actor.id },
          });
          updated += 1;
          auditEntries.push({
            action: 'STAFF_ATTENDANCE_CORRECTED',
            entityId: record.id,
            before: { status: record.status, note: record.note, date: dto.date },
            after: { status: entry.status, note, date: dto.date },
            reason: dto.reason!.trim(),
          });
        }
      }
    });

    for (const entry of auditEntries) {
      await this.audit.write({
        actorId: actor.id,
        action: entry.action,
        entityType: 'StaffAttendance',
        entityId: entry.entityId,
        before: entry.before,
        after: entry.after,
        reason: entry.reason,
      });
    }

    return { date: dto.date, isWorkingDay, created, updated, unchanged: dto.entries.length - created - updated };
  }

  async markAllPresent(
    actor: AuthenticatedUser,
    dateStr: string,
  ): Promise<MarkStaffAttendanceResult> {
    const profiles = await this.activeProfiles();
    const entries = profiles
      .filter((p) => p.status !== 'LEFT')
      .map((p) => ({ staffProfileId: p.id, status: 'PRESENT' as const }));
    return this.markBulk(actor, { date: dateStr, entries });
  }

  async correctRecord(
    actor: AuthenticatedUser,
    id: string,
    dto: CorrectStaffAttendanceDto,
  ): Promise<PublicStaffAttendanceRecord> {
    const record = await this.prisma.staffAttendance.findUnique({
      where: { id },
      include: { markedBy: { select: { firstName: true, lastName: true } } },
    });
    if (!record) throw new NotFoundException('Attendance record not found');
    await this.assertCanMark(actor, [record.staffProfileId], toDateString(record.date));

    const newStatus = dto.status ?? record.status;
    const newNote = dto.note === undefined ? record.note : dto.note;
    if (newStatus === record.status && (newNote ?? null) === (record.note ?? null)) {
      return this.toPublic(record);
    }
    if (newStatus !== 'LEAVE' && (await this.hasApprovedLeave(record.staffProfileId, record.date))) {
      throw new BadRequestException(
        'This teacher has approved leave on that date, so the day can only be marked as leave',
      );
    }
    const updated = await this.prisma.staffAttendance.update({
      where: { id },
      data: { status: newStatus, note: newNote, markedById: actor.id },
      include: { markedBy: { select: { firstName: true, lastName: true } } },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'STAFF_ATTENDANCE_CORRECTED',
      entityType: 'StaffAttendance',
      entityId: record.id,
      before: { status: record.status, note: record.note, date: toDateString(record.date) },
      after: { status: newStatus, note: newNote, date: toDateString(record.date) },
      reason: dto.reason.trim(),
    });
    return this.toPublic(updated);
  }

  // ── Reads ───────────────────────────────────────────────────────────────

  async getRoster(
    actor: AuthenticatedUser,
    query: StaffAttendanceQueryDto,
  ): Promise<StaffAttendanceRoster> {
    const date = parseDateString(query.date);
    let profiles = await this.activeProfiles();
    if (actor.role === 'TEACHER') {
      const ownId = await this.teachers.ownProfileId(actor);
      profiles = profiles.filter((p) => p.id === ownId);
    }
    const records = await this.prisma.staffAttendance.findMany({
      where: { staffProfileId: { in: profiles.map((p) => p.id) }, date },
      include: { markedBy: { select: { firstName: true, lastName: true } } },
    });
    const byProfile = new Map(records.map((r) => [r.staffProfileId, r]));
    const leaves = await this.prisma.leaveRequest.findMany({
      where: {
        staffProfileId: { in: profiles.map((p) => p.id) },
        status: 'APPROVED',
        fromDate: { lte: date },
        toDate: { gte: date },
      },
      select: { staffProfileId: true },
    });
    const onLeave = new Set(leaves.map((l) => l.staffProfileId));
    const day = await this.prisma.schoolDay.findUnique({ where: { date } });

    return {
      date: query.date,
      isWorkingDay: day?.isWorkingDay ?? isWeekdayWorking(date),
      workingDayNote: day?.note ?? null,
      roster: profiles.map((p) => {
        const record = byProfile.get(p.id);
        return {
          staffProfileId: p.id,
          employeeNo: p.employeeNo,
          firstName: p.user.firstName,
          lastName: p.user.lastName,
          designation: p.designation,
          recordId: record?.id ?? null,
          status: record?.status ?? null,
          note: record?.note ?? null,
          markedByName: record?.markedBy
            ? `${record.markedBy.firstName} ${record.markedBy.lastName}`
            : null,
          onApprovedLeave: onLeave.has(p.id),
        };
      }),
    };
  }

  async getHistory(
    actor: AuthenticatedUser,
    profileId: string,
    query: StaffAttendanceHistoryQueryDto,
  ): Promise<{
    staffProfileId: string;
    employeeNo: string;
    firstName: string;
    lastName: string;
    from: string;
    to: string;
    summary: AttendanceSummary;
    records: PublicStaffAttendanceRecord[];
  }> {
    const profile = await this.teachers.assertCanReadTeacher(actor, profileId);
    const settings = await this.settings.getFull();
    const today = todayInTimezone(settings.timezone);
    const from = query.from ?? `${today.slice(0, 7)}-01`;
    const to = query.to ?? today;
    const fromDate = parseDateString(from);
    const toDate = parseDateString(to);
    if (fromDate > toDate) {
      throw new BadRequestException('"from" must be on or before "to"');
    }
    const year = await this.students.currentAcademicYear();
    const working = await this.workingDayDates(year.id, from, to);
    const workingDays = [...working.values()].filter(Boolean).length;
    const records = await this.prisma.staffAttendance.findMany({
      where: { staffProfileId: profile.id, date: { gte: fromDate, lte: toDate } },
      include: { markedBy: { select: { firstName: true, lastName: true } } },
      orderBy: { date: 'desc' },
    });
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
    const withUser = await this.prisma.staffProfile.findUniqueOrThrow({
      where: { id: profile.id },
      include: { user: { select: { firstName: true, lastName: true } } },
    });
    return {
      staffProfileId: profile.id,
      employeeNo: profile.employeeNo,
      firstName: withUser.user.firstName,
      lastName: withUser.user.lastName,
      from,
      to,
      summary: {
        ...counts,
        unmarked: Math.max(0, workingDays - markedWorkingDays.size),
        total: records.length,
        workingDays,
        percentage: attendancePercentage(presentOnWorking, lateOnWorking, workingDays),
      },
      records: records.map((r) => this.toPublic(r)),
    };
  }

  /** Today's staff summary, for the Module 11 dashboard (and the roster page). */
  async getTodaySummary(actor: AuthenticatedUser): Promise<StaffTodaySummary> {
    const settings = await this.settings.getFull();
    const today = todayInTimezone(settings.timezone);
    const date = parseDateString(today);
    let profiles = await this.activeProfiles();
    if (actor.role === 'TEACHER') {
      const ownId = await this.teachers.ownProfileId(actor);
      profiles = profiles.filter((p) => p.id === ownId);
    }
    const records = await this.prisma.staffAttendance.findMany({
      where: { staffProfileId: { in: profiles.map((p) => p.id) }, date },
    });
    const byProfile = new Map(records.map((r) => [r.staffProfileId, r]));
    const summary: StaffTodaySummary = {
      date: today,
      present: 0,
      absent: 0,
      late: 0,
      leave: 0,
      unmarked: profiles.length,
      total: profiles.length,
      teachers: [],
    };
    for (const profile of profiles) {
      const record = byProfile.get(profile.id);
      if (record) {
        summary.unmarked -= 1;
        summary[record.status.toLowerCase() as 'present' | 'absent' | 'late' | 'leave'] += 1;
      }
      summary.teachers.push({
        staffProfileId: profile.id,
        employeeNo: profile.employeeNo,
        firstName: profile.user.firstName,
        lastName: profile.user.lastName,
        designation: profile.designation,
        status: record?.status ?? null,
      });
    }
    return summary;
  }

  // ── Helpers ─────────────────────────────────────────────────────────────

  /** An approved leave request covering this date (leave-lock). */
  async hasApprovedLeave(staffProfileId: string, date: Date): Promise<boolean> {
    const leave = await this.prisma.leaveRequest.findFirst({
      where: {
        staffProfileId,
        status: 'APPROVED',
        fromDate: { lte: date },
        toDate: { gte: date },
      },
      select: { id: true },
    });
    return leave !== null;
  }

  /** Working-day flag per date in a range — same rule as Module 3. */
  async workingDayDates(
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

  private async activeProfiles() {
    return this.prisma.staffProfile.findMany({
      where: { deletedAt: null },
      include: { user: { select: { firstName: true, lastName: true } } },
      orderBy: [{ user: { lastName: 'asc' } }, { user: { firstName: 'asc' } }],
    });
  }

  private async assertCanMark(actor: AuthenticatedUser, profileIds: string[], dateStr: string) {
    if (actor.role === 'SUPER_ADMIN' || actor.role === 'ADMIN') return;
    if (actor.role === 'TEACHER') {
      const ownId = await this.teachers.ownProfileId(actor);
      if (!ownId || profileIds.some((id) => id !== ownId)) {
        throw new ForbiddenException('You can only mark your own attendance');
      }
      const settings = await this.settings.getFull();
      if (dateStr !== todayInTimezone(settings.timezone)) {
        throw new ForbiddenException(
          'Teachers can only mark attendance for today; corrections to past dates need an Admin',
        );
      }
      return;
    }
    throw new ForbiddenException('Only staff can mark attendance');
  }

  private toPublic(
    record: StaffAttendance & {
      markedBy?: { firstName: string; lastName: string } | null;
    },
  ): PublicStaffAttendanceRecord {
    return {
      id: record.id,
      staffProfileId: record.staffProfileId,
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
}
