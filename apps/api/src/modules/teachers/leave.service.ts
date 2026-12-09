import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PublicLeaveRequest } from '@sms/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { StudentsService } from '../students/students.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import { parseDateString, toDateString } from '../attendance/attendance.service';
import { TeachersService } from './teachers.service';
import { StaffAttendanceService } from './staff-attendance.service';
import type {
  CancelLeaveDto,
  CreateLeaveDto,
  DecideLeaveDto,
  LeaveQueryDto,
} from './dto/teachers.dto';

/**
 * Leave requests (Module 6, architecture §10).
 *
 * The architecture defines no leave-entitlement scheme, so there is no
 * balance tracking — this is request / approval only. Approving a
 * request auto-marks staff attendance as LEAVE for the working days in
 * the range (the calendar decides which days count; non-working days are
 * skipped). A day covered by approved leave is then locked to LEAVE by
 * StaffAttendanceService.
 *
 * Cancelling is only for PENDING requests. Once a leave is approved it
 * stands; if it must be undone, an Admin corrects the attendance records
 * directly (the same correction-with-reason flow as Module 3).
 */
@Injectable()
export class LeaveService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly students: StudentsService,
    private readonly teachers: TeachersService,
    private readonly staffAttendance: StaffAttendanceService,
  ) {}

  async createLeave(
    actor: AuthenticatedUser,
    dto: CreateLeaveDto,
  ): Promise<PublicLeaveRequest> {
    const fromDate = parseDateString(dto.fromDate);
    const toDate = parseDateString(dto.toDate);
    if (fromDate > toDate) {
      throw new BadRequestException('"fromDate" must be on or before "toDate"');
    }
    let profileId: string;
    if (actor.role === 'TEACHER') {
      const ownId = await this.teachers.ownProfileId(actor);
      if (!ownId) throw new NotFoundException('Teacher profile not found');
      if (dto.staffProfileId && dto.staffProfileId !== ownId) {
        throw new ForbiddenException('You can only request leave for yourself');
      }
      profileId = ownId;
    } else if (actor.role === 'SUPER_ADMIN' || actor.role === 'ADMIN') {
      if (!dto.staffProfileId) {
        throw new BadRequestException('staffProfileId is required when filing leave for a teacher');
      }
      const profile = await this.teachers.assertCanReadTeacher(actor, dto.staffProfileId);
      profileId = profile.id;
    } else {
      throw new ForbiddenException('Only teachers and admins can file leave requests');
    }

    // No overlapping open request for the same teacher.
    const overlap = await this.prisma.leaveRequest.findFirst({
      where: {
        staffProfileId: profileId,
        status: { in: ['PENDING', 'APPROVED'] },
        fromDate: { lte: toDate },
        toDate: { gte: fromDate },
      },
      select: { id: true, status: true, fromDate: true, toDate: true },
    });
    if (overlap) {
      throw new BadRequestException(
        `An overlapping ${overlap.status.toLowerCase()} leave request already exists for this teacher`,
      );
    }

    const created = await this.prisma.leaveRequest.create({
      data: {
        staffProfileId: profileId,
        type: dto.type,
        fromDate,
        toDate,
        reason: dto.reason.trim(),
        createdById: actor.id,
      },
      include: {
        staffProfile: { include: { user: { select: { firstName: true, lastName: true } } } },
        decidedBy: { select: { firstName: true, lastName: true } },
      },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'LEAVE_REQUESTED',
      entityType: 'LeaveRequest',
      entityId: created.id,
      after: { staffProfileId: profileId, type: dto.type, fromDate: dto.fromDate, toDate: dto.toDate },
    });
    return this.toPublic(created);
  }

  async listLeaves(
    actor: AuthenticatedUser,
    query: LeaveQueryDto,
  ): Promise<{ data: PublicLeaveRequest[]; meta: { total: number; page: number; pageSize: number } }> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const where: {
      staffProfileId?: string;
      status?: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
    } = {};
    if (actor.role === 'TEACHER') {
      // A teacher with no profile sees nothing (Module 2 lesson: a
      // sentinel id like '__none__' is not a UUID and Prisma throws
      // P2023, so return the empty list directly).
      const ownId = await this.teachers.ownProfileId(actor);
      if (!ownId) {
        return { data: [], meta: { total: 0, page, pageSize } };
      }
      where.staffProfileId = ownId;
    } else if (query.staffProfileId) {
      where.staffProfileId = query.staffProfileId;
    }
    if (query.status) where.status = query.status;

    const [rows, total] = await Promise.all([
      this.prisma.leaveRequest.findMany({
        where,
        include: {
          staffProfile: { include: { user: { select: { firstName: true, lastName: true } } } },
          decidedBy: { select: { firstName: true, lastName: true } },
        },
        orderBy: { fromDate: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.leaveRequest.count({ where }),
    ]);
    const data = await Promise.all(rows.map((r) => this.toPublic(r)));
    return { data, meta: { total, page, pageSize } };
  }

  async getLeave(actor: AuthenticatedUser, id: string): Promise<PublicLeaveRequest> {
    const row = await this.loadLeave(id);
    if (actor.role === 'TEACHER') {
      const ownId = await this.teachers.ownProfileId(actor);
      if (row.staffProfileId !== ownId) throw new NotFoundException('Leave request not found');
    }
    return this.toPublic(row);
  }

  async approveLeave(
    actor: AuthenticatedUser,
    id: string,
    dto: DecideLeaveDto,
  ): Promise<PublicLeaveRequest> {
    return this.decide(actor, id, 'APPROVED', dto.decisionNote);
  }

  async rejectLeave(
    actor: AuthenticatedUser,
    id: string,
    dto: DecideLeaveDto,
  ): Promise<PublicLeaveRequest> {
    return this.decide(actor, id, 'REJECTED', dto.decisionNote);
  }

  async cancelLeave(
    actor: AuthenticatedUser,
    id: string,
    dto: CancelLeaveDto,
  ): Promise<PublicLeaveRequest> {
    const row = await this.loadLeave(id);
    if (actor.role === 'TEACHER') {
      const ownId = await this.teachers.ownProfileId(actor);
      if (row.staffProfileId !== ownId) throw new NotFoundException('Leave request not found');
    } else if (actor.role !== 'SUPER_ADMIN' && actor.role !== 'ADMIN') {
      throw new ForbiddenException('Only the teacher or an Admin can cancel a leave request');
    }
    if (row.status !== 'PENDING') {
      throw new BadRequestException(
        `Only a pending leave request can be cancelled (status is ${row.status})`,
      );
    }
    const updated = await this.prisma.leaveRequest.update({
      where: { id },
      data: { status: 'CANCELLED', decidedById: actor.id, decidedAt: new Date(), decisionNote: dto.reason ?? null },
      include: {
        staffProfile: { include: { user: { select: { firstName: true, lastName: true } } } },
        decidedBy: { select: { firstName: true, lastName: true } },
      },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'LEAVE_CANCELLED',
      entityType: 'LeaveRequest',
      entityId: id,
      before: { status: 'PENDING' },
      after: { status: 'CANCELLED' },
      reason: dto.reason ?? null,
    });
    return this.toPublic(updated);
  }

  // ── Helpers ─────────────────────────────────────────────────────────────

  private async decide(
    actor: AuthenticatedUser,
    id: string,
    status: 'APPROVED' | 'REJECTED',
    decisionNote?: string,
  ): Promise<PublicLeaveRequest> {
    if (actor.role !== 'SUPER_ADMIN' && actor.role !== 'ADMIN') {
      throw new ForbiddenException('Only Super Admin and Admin decide leave requests');
    }
    const row = await this.loadLeave(id);
    if (row.status !== 'PENDING') {
      throw new BadRequestException(
        `Only a pending leave request can be decided (status is ${row.status})`,
      );
    }
    const updated = await this.prisma.leaveRequest.update({
      where: { id },
      data: {
        status,
        decidedById: actor.id,
        decidedAt: new Date(),
        decisionNote: decisionNote?.trim() || null,
      },
      include: {
        staffProfile: { include: { user: { select: { firstName: true, lastName: true } } } },
        decidedBy: { select: { firstName: true, lastName: true } },
      },
    });
    await this.audit.write({
      actorId: actor.id,
      action: status === 'APPROVED' ? 'LEAVE_APPROVED' : 'LEAVE_REJECTED',
      entityType: 'LeaveRequest',
      entityId: id,
      before: { status: 'PENDING' },
      after: { status, decisionNote: decisionNote ?? null },
      reason: decisionNote ?? null,
    });
    if (status === 'APPROVED') {
      await this.markLeaveDays(updated.staffProfileId, updated.fromDate, updated.toDate, actor.id);
    }
    return this.toPublic(updated);
  }

  /**
   * Auto-mark staff attendance as LEAVE for the working days in the
   * range. Existing non-LEAVE markings are overwritten (audit-logged as
   * corrections); existing LEAVE markings are left alone.
   */
  private async markLeaveDays(
    staffProfileId: string,
    fromDate: Date,
    toDate: Date,
    actorId: string,
  ): Promise<void> {
    const year = await this.prisma.academicYear.findFirst({
      where: { startDate: { lte: fromDate }, endDate: { gte: fromDate } },
    });
    const yearId = year?.id ?? (await this.students.currentAcademicYear()).id;
    const working = await this.staffAttendance.workingDayDates(
      yearId,
      toDateString(fromDate),
      toDateString(toDate),
    );
    const workingDates = [...working.entries()]
      .filter(([, isWorking]) => isWorking)
      .map(([ds]) => parseDateString(ds));
    if (workingDates.length === 0) return;

    const existing = await this.prisma.staffAttendance.findMany({
      where: { staffProfileId, date: { in: workingDates } },
    });
    const byDate = new Map(existing.map((r) => [toDateString(r.date), r]));
    const reason = `Approved leave ${toDateString(fromDate)} – ${toDateString(toDate)}`;
    for (const date of workingDates) {
      const record = byDate.get(toDateString(date));
      if (!record) {
        const created = await this.prisma.staffAttendance.create({
          data: {
            staffProfileId,
            date,
            status: 'LEAVE',
            note: reason,
            markedById: actorId,
            createdById: actorId,
          },
        });
        await this.audit.write({
          actorId,
          action: 'STAFF_ATTENDANCE_MARKED',
          entityType: 'StaffAttendance',
          entityId: created.id,
          after: { status: 'LEAVE', date: toDateString(date) },
          reason,
        });
      } else if (record.status !== 'LEAVE') {
        await this.prisma.staffAttendance.update({
          where: { id: record.id },
          data: { status: 'LEAVE', note: reason, markedById: actorId },
        });
        await this.audit.write({
          actorId,
          action: 'STAFF_ATTENDANCE_CORRECTED',
          entityType: 'StaffAttendance',
          entityId: record.id,
          before: { status: record.status, date: toDateString(date) },
          after: { status: 'LEAVE', date: toDateString(date) },
          reason,
        });
      }
    }
  }

  private async loadLeave(id: string) {
    const row = await this.prisma.leaveRequest.findUnique({
      where: { id },
      include: {
        staffProfile: { include: { user: { select: { firstName: true, lastName: true } } } },
        decidedBy: { select: { firstName: true, lastName: true } },
      },
    });
    if (!row) throw new NotFoundException('Leave request not found');
    return row;
  }

  private async toPublic(
    row: Awaited<ReturnType<LeaveService['loadLeave']>>,
  ): Promise<PublicLeaveRequest> {
    const year = await this.prisma.academicYear.findFirst({
      where: { startDate: { lte: row.fromDate }, endDate: { gte: row.fromDate } },
    });
    const yearId = year?.id ?? (await this.students.currentAcademicYear()).id;
    const working = await this.staffAttendance.workingDayDates(
      yearId,
      toDateString(row.fromDate),
      toDateString(row.toDate),
    );
    const workingDays = [...working.values()].filter(Boolean).length;
    return this.teachers.toPublicLeave(
      {
        id: row.id,
        staffProfileId: row.staffProfileId,
        type: row.type,
        fromDate: row.fromDate,
        toDate: row.toDate,
        reason: row.reason,
        status: row.status,
        decidedAt: row.decidedAt,
        decisionNote: row.decisionNote,
        createdAt: row.createdAt,
        staffProfile: row.staffProfile,
        decidedBy: row.decidedBy,
      },
      workingDays,
    );
  }
}
