import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type Prisma } from '@prisma/client';
import type { DateSheetStatus, PublicDateSheet, PublicDateSheetRow } from '@sms/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import type {
  CreateDateSheetRowDto,
  DateSheetRowQueryDto,
  UpdateDateSheetRowDto,
} from './dto/date-sheet.dto';

/** Date sheet with the relations the serializer needs. */
type DateSheetRow = Prisma.DateSheetGetPayload<{
  include: {
    exam: { include: { academicYear: true; term: true } };
    rows: {
      include: { class: true; subject: true; invigilator: { include: { user: true } } };
    };
  };
}>;

type RowInput = {
  classId: string;
  subjectId: string;
  date: string;
  startTime: string;
  endTime: string;
  room?: string | null;
  invigilatorId?: string | null;
};

function toDateString(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function isValidDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** True when [startA, endA) overlaps [startB, endB) — HH:mm strings compare lexicographically. */
export function timesOverlap(startA: string, endA: string, startB: string, endB: string): boolean {
  return startA < endB && startB < endA;
}

/**
 * Exam Date Sheets (Phase 9): one timetable per exam, one row per class +
 * subject (date, start/end time, room, invigilator).
 *
 * Access rules (same patterns as Module 5 results):
 * - Super Admin / Admin: everything (create, edit, publish, delete).
 * - Teacher: read rows for their own classes (sections they are class
 *   teacher of, or subjects they teach) and rows they invigilate.
 * - Student / Parent: only a PUBLISHED sheet, only their own class's rows.
 *   A DRAFT sheet is 404 for them, not 403, so existence is not leaked.
 * - Accountant: no access to date sheets at all (same as results).
 *
 * Rows are planning data, so Admins may add, edit and delete them; every
 * change is audit-logged. A date sheet itself is never hard-deleted while
 * PUBLISHED — unpublish it first.
 */
@Injectable()
export class DateSheetService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ── Scoping helpers (same shapes as ResultsService) ────────────────────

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

  /** Classes a student/parent's children are enrolled in for an academic year. */
  private async ownClassIds(actor: AuthenticatedUser, academicYearId: string): Promise<string[]> {
    const studentIds = await this.ownStudentIds(actor);
    if (studentIds.length === 0) return [];
    const enrolments = await this.prisma.enrollment.findMany({
      where: { studentId: { in: studentIds }, academicYearId, status: 'ACTIVE' },
      select: { classId: true },
    });
    return [...new Set(enrolments.map((e) => e.classId))];
  }

  // ── Serializers ────────────────────────────────────────────────────────

  private serializeRow(row: DateSheetRow['rows'][number]): PublicDateSheetRow {
    return {
      id: row.id,
      dateSheetId: row.dateSheetId,
      classId: row.classId,
      className: row.class.name,
      subjectId: row.subjectId,
      subjectCode: row.subject.code,
      subjectName: row.subject.name,
      date: toDateString(row.date),
      startTime: row.startTime,
      endTime: row.endTime,
      room: row.room,
      invigilatorId: row.invigilatorId,
      invigilatorName: row.invigilator
        ? `${row.invigilator.user.firstName} ${row.invigilator.user.lastName}`.trim()
        : null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private serialize(sheet: DateSheetRow): PublicDateSheet {
    const rows = [...sheet.rows]
      .sort((a, b) =>
        a.date.getTime() !== b.date.getTime()
          ? a.date.getTime() - b.date.getTime()
          : a.startTime !== b.startTime
            ? a.startTime < b.startTime
              ? -1
              : 1
            : a.class.name.localeCompare(b.class.name),
      )
      .map((r) => this.serializeRow(r));
    return {
      id: sheet.id,
      examId: sheet.examId,
      examName: sheet.exam.name,
      examType: sheet.exam.type,
      termName: sheet.exam.term?.name ?? null,
      academicYearName: sheet.exam.academicYear.name,
      startDate: toDateString(sheet.exam.startDate),
      endDate: toDateString(sheet.exam.endDate),
      status: sheet.status as DateSheetStatus,
      rows,
      createdAt: sheet.createdAt.toISOString(),
      updatedAt: sheet.updatedAt.toISOString(),
    };
  }

  // ── Lookups ────────────────────────────────────────────────────────────

  private async sheetOr404(examId: string): Promise<DateSheetRow> {
    const sheet = await this.prisma.dateSheet.findUnique({
      where: { examId },
      include: {
        exam: { include: { academicYear: true, term: true } },
        rows: {
          include: { class: true, subject: true, invigilator: { include: { user: true } } },
        },
      },
    });
    if (!sheet) throw new NotFoundException('No date sheet for this exam yet');
    return sheet;
  }

  private async examOr404(examId: string) {
    const exam = await this.prisma.exam.findUnique({
      where: { id: examId },
      include: { subjects: { include: { subject: true } } },
    });
    if (!exam) throw new NotFoundException('Exam not found');
    return exam;
  }

  // ── Validation ─────────────────────────────────────────────────────────

  /**
   * Validates one row against the exam and the sheet's other rows.
   * Throws a 400 naming the problem; the caller turns Prisma unique
   * violations into the same friendly messages.
   */
  private async validateRow(
    exam: Awaited<ReturnType<typeof this.examOr404>>,
    sheetId: string,
    input: RowInput,
    excludeRowId?: string,
  ): Promise<void> {
    if (!isValidDate(input.date)) {
      throw new BadRequestException('date must be a real date (YYYY-MM-DD)');
    }
    if (input.date < toDateString(exam.startDate) || input.date > toDateString(exam.endDate)) {
      throw new BadRequestException(
        `date must fall inside the exam (${toDateString(exam.startDate)} to ${toDateString(exam.endDate)})`,
      );
    }
    if (input.endTime <= input.startTime) {
      throw new BadRequestException('endTime must be after startTime');
    }
    if (!exam.subjects.some((s) => s.subjectId === input.subjectId)) {
      throw new BadRequestException('subject is not part of this exam');
    }
    const classRow = await this.prisma.class.findFirst({
      where: { id: input.classId, academicYearId: exam.academicYearId, deletedAt: null },
      select: { id: true, name: true },
    });
    if (!classRow) {
      throw new BadRequestException('class is not part of this exam’s academic year');
    }
    if (input.invigilatorId) {
      const invigilator = await this.prisma.staffProfile.findFirst({
        where: { id: input.invigilatorId, deletedAt: null },
        select: { id: true },
      });
      if (!invigilator) throw new BadRequestException('invigilator not found');
    }
    const others = await this.prisma.dateSheetRow.findMany({
      where: { dateSheetId: sheetId, id: excludeRowId ? { not: excludeRowId } : undefined },
      include: { subject: true, class: true },
    });
    if (others.some((r) => r.classId === input.classId && r.subjectId === input.subjectId)) {
      throw new ConflictException('This class already has a row for this subject in this date sheet');
    }
    const clash = others.find(
      (r) =>
        r.classId === input.classId &&
        toDateString(r.date) === input.date &&
        timesOverlap(input.startTime, input.endTime, r.startTime, r.endTime),
    );
    if (clash) {
      throw new BadRequestException(
        `${classRow.name} already has ${clash.subject.name} on ${input.date} (${clash.startTime}–${clash.endTime}) — times overlap`,
      );
    }
  }

  // ── Reads ──────────────────────────────────────────────────────────────

  async getDateSheet(
    actor: AuthenticatedUser,
    examId: string,
    query: DateSheetRowQueryDto,
  ): Promise<PublicDateSheet> {
    const sheet = await this.sheetOr404(examId);
    if (actor.role === 'SUPER_ADMIN' || actor.role === 'ADMIN') {
      return this.serialize(this.filterRows(sheet, query.classId));
    }
    if (actor.role === 'TEACHER') {
      const classIds = await this.teacherClassIds(actor.id);
      const visible = sheet.rows.filter(
        (r) => classIds.includes(r.classId) || r.invigilator?.userId === actor.id,
      );
      if (visible.length === 0 && query.classId && !classIds.includes(query.classId)) {
        throw new NotFoundException('Date sheet not found');
      }
      return this.serialize({ ...sheet, rows: this.applyClassFilter(visible, query.classId) });
    }
    if (actor.role === 'STUDENT' || actor.role === 'PARENT') {
      // Draft sheets are invisible to students and parents (404, not 403).
      if (sheet.status !== 'PUBLISHED') throw new NotFoundException('Date sheet not found');
      const classIds = await this.ownClassIds(actor, sheet.exam.academicYearId);
      const visible = sheet.rows.filter((r) => classIds.includes(r.classId));
      if (visible.length === 0) throw new NotFoundException('Date sheet not found');
      return this.serialize({ ...sheet, rows: this.applyClassFilter(visible, query.classId) });
    }
    throw new NotFoundException('Date sheet not found');
  }

  private filterRows(sheet: DateSheetRow, classId?: string): DateSheetRow {
    return { ...sheet, rows: this.applyClassFilter(sheet.rows, classId) };
  }

  private applyClassFilter(
    rows: DateSheetRow['rows'],
    classId?: string,
  ): DateSheetRow['rows'] {
    return classId ? rows.filter((r) => r.classId === classId) : rows;
  }

  // ── Writes (Admin only — enforced by the controller roles) ────────────

  async createDateSheet(actor: AuthenticatedUser, examId: string): Promise<PublicDateSheet> {
    const exam = await this.examOr404(examId);
    const existing = await this.prisma.dateSheet.findUnique({ where: { examId } });
    if (existing) throw new ConflictException('This exam already has a date sheet');
    const sheet = await this.prisma.dateSheet.create({
      data: { examId, status: 'DRAFT', createdById: actor.id },
      include: {
        exam: { include: { academicYear: true, term: true } },
        rows: { include: { class: true, subject: true, invigilator: { include: { user: true } } } },
      },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'DATE_SHEET_CREATED',
      entityType: 'DateSheet',
      entityId: sheet.id,
      after: { examId, examName: exam.name },
    });
    return this.serialize(sheet);
  }

  async deleteDateSheet(actor: AuthenticatedUser, examId: string): Promise<void> {
    const sheet = await this.sheetOr404(examId);
    if (sheet.status !== 'DRAFT') {
      throw new BadRequestException('Unpublish the date sheet before deleting it');
    }
    await this.prisma.dateSheet.delete({ where: { id: sheet.id } });
    await this.audit.write({
      actorId: actor.id,
      action: 'DATE_SHEET_DELETED',
      entityType: 'DateSheet',
      entityId: sheet.id,
      before: { examId, examName: sheet.exam.name },
    });
  }

  async publishDateSheet(actor: AuthenticatedUser, examId: string): Promise<PublicDateSheet> {
    const sheet = await this.sheetOr404(examId);
    if (sheet.status === 'PUBLISHED') return this.serialize(sheet);
    if (sheet.rows.length === 0) {
      throw new BadRequestException('Add at least one row before publishing the date sheet');
    }
    const updated = await this.prisma.dateSheet.update({
      where: { id: sheet.id },
      data: { status: 'PUBLISHED' },
      include: {
        exam: { include: { academicYear: true, term: true } },
        rows: { include: { class: true, subject: true, invigilator: { include: { user: true } } } },
      },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'DATE_SHEET_PUBLISHED',
      entityType: 'DateSheet',
      entityId: sheet.id,
      after: { examId, rows: sheet.rows.length },
    });
    return this.serialize(updated);
  }

  async unpublishDateSheet(actor: AuthenticatedUser, examId: string): Promise<PublicDateSheet> {
    const sheet = await this.sheetOr404(examId);
    if (sheet.status === 'DRAFT') return this.serialize(sheet);
    const updated = await this.prisma.dateSheet.update({
      where: { id: sheet.id },
      data: { status: 'DRAFT' },
      include: {
        exam: { include: { academicYear: true, term: true } },
        rows: { include: { class: true, subject: true, invigilator: { include: { user: true } } } },
      },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'DATE_SHEET_UNPUBLISHED',
      entityType: 'DateSheet',
      entityId: sheet.id,
      after: { examId },
    });
    return this.serialize(updated);
  }

  async addRow(
    actor: AuthenticatedUser,
    examId: string,
    dto: CreateDateSheetRowDto,
  ): Promise<PublicDateSheet> {
    const exam = await this.examOr404(examId);
    const sheet = await this.sheetOr404(examId);
    await this.validateRow(exam, sheet.id, dto);
    const row = await this.prisma.dateSheetRow.create({
      data: {
        dateSheetId: sheet.id,
        classId: dto.classId,
        subjectId: dto.subjectId,
        date: new Date(`${dto.date}T00:00:00.000Z`),
        startTime: dto.startTime,
        endTime: dto.endTime,
        room: dto.room?.trim() ? dto.room.trim() : null,
        invigilatorId: dto.invigilatorId ?? null,
        createdById: actor.id,
      },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'DATE_SHEET_ROW_ADDED',
      entityType: 'DateSheetRow',
      entityId: row.id,
      after: { examId, classId: dto.classId, subjectId: dto.subjectId, date: dto.date },
    });
    return this.getDateSheet(actor, examId, {});
  }

  async updateRow(
    actor: AuthenticatedUser,
    examId: string,
    rowId: string,
    dto: UpdateDateSheetRowDto,
  ): Promise<PublicDateSheet> {
    const exam = await this.examOr404(examId);
    const sheet = await this.sheetOr404(examId);
    const row = await this.prisma.dateSheetRow.findFirst({
      where: { id: rowId, dateSheetId: sheet.id },
    });
    if (!row) throw new NotFoundException('Date sheet row not found');
    const next: RowInput = {
      classId: dto.classId ?? row.classId,
      subjectId: dto.subjectId ?? row.subjectId,
      date: dto.date ?? toDateString(row.date),
      startTime: dto.startTime ?? row.startTime,
      endTime: dto.endTime ?? row.endTime,
      room: dto.room !== undefined ? dto.room : row.room,
      invigilatorId: dto.invigilatorId !== undefined ? dto.invigilatorId : row.invigilatorId,
    };
    await this.validateRow(exam, sheet.id, next, rowId);
    await this.prisma.dateSheetRow.update({
      where: { id: rowId },
      data: {
        classId: next.classId,
        subjectId: next.subjectId,
        date: new Date(`${next.date}T00:00:00.000Z`),
        startTime: next.startTime,
        endTime: next.endTime,
        room: next.room?.trim() ? next.room.trim() : null,
        invigilatorId: next.invigilatorId ?? null,
      },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'DATE_SHEET_ROW_UPDATED',
      entityType: 'DateSheetRow',
      entityId: rowId,
      before: { classId: row.classId, subjectId: row.subjectId, date: toDateString(row.date) },
      after: { classId: next.classId, subjectId: next.subjectId, date: next.date },
    });
    return this.getDateSheet(actor, examId, {});
  }

  async deleteRow(actor: AuthenticatedUser, examId: string, rowId: string): Promise<PublicDateSheet> {
    const sheet = await this.sheetOr404(examId);
    const row = await this.prisma.dateSheetRow.findFirst({
      where: { id: rowId, dateSheetId: sheet.id },
    });
    if (!row) throw new NotFoundException('Date sheet row not found');
    await this.prisma.dateSheetRow.delete({ where: { id: rowId } });
    await this.audit.write({
      actorId: actor.id,
      action: 'DATE_SHEET_ROW_DELETED',
      entityType: 'DateSheetRow',
      entityId: rowId,
      before: { classId: row.classId, subjectId: row.subjectId, date: toDateString(row.date) },
    });
    return this.getDateSheet(actor, examId, {});
  }
}
