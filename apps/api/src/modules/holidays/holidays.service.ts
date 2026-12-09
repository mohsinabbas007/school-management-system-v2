import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Holiday, Prisma } from '@prisma/client';
import type { PublicHoliday } from '@sms/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import type {
  CreateHolidayDto,
  HolidayQueryDto,
  UpdateHolidayDto,
} from './dto/holidays.dto';

/**
 * Holidays (Phase 2 Step 4, design doc §4).
 *
 * A holiday is a named date range in an academic year. Creating,
 * updating or deleting one syncs the days in its range to non-working
 * SchoolDays (`isWorkingDay = false`, note = holiday name) — and the
 * attendance percentages already count working SchoolDays, so holidays
 * are excluded from every percentage automatically. No holidays are
 * seeded: Pakistan public holidays are entered by Mohsin.
 *
 * Overlap is allowed (a school break can contain a public holiday).
 * Removing a holiday restores a day to working only when no other
 * holiday still covers it and the day's note is still this holiday's
 * name (a day an admin edited by hand is never clobbered).
 */

function parseDate(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new BadRequestException('Date must be in YYYY-MM-DD format');
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new BadRequestException('Date is not a real calendar date');
  }
  return date;
}

function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addDays(date: Date, days: number): Date {
  const copy = new Date(date);
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
}

type Tx = Prisma.TransactionClient;

@Injectable()
export class HolidaysService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ── Public API ──────────────────────────────────────────────────────────

  async list(query: HolidayQueryDto): Promise<PublicHoliday[]> {
    const year = await this.resolveYear(query.academicYearId);
    const from = query.from ? parseDate(query.from) : null;
    const to = query.to ? parseDate(query.to) : null;
    if (from && to && to < from) {
      throw new BadRequestException('to must be on or after from');
    }
    const holidays = await this.prisma.holiday.findMany({
      where: {
        academicYearId: year.id,
        ...(from || to
          ? {
              startDate: to ? { lte: to } : undefined,
              endDate: from ? { gte: from } : undefined,
            }
          : {}),
      },
      include: { academicYear: { select: { name: true } } },
      orderBy: [{ startDate: 'asc' }, { name: 'asc' }],
    });
    return holidays.map((h) => this.toPublic(h, h.academicYear.name));
  }

  async listYears(): Promise<
    { id: string; name: string; isCurrent: boolean; startDate: string; endDate: string }[]
  > {
    const years = await this.prisma.academicYear.findMany({ orderBy: { startDate: 'desc' } });
    return years.map((y) => ({
      id: y.id,
      name: y.name,
      isCurrent: y.isCurrent,
      startDate: formatDate(y.startDate),
      endDate: formatDate(y.endDate),
    }));
  }

  /** The holiday covering a date in a year, if any (earliest start wins). */
  async findCovering(
    academicYearId: string,
    date: Date,
  ): Promise<PublicHoliday | null> {
    const holiday = await this.prisma.holiday.findFirst({
      where: { academicYearId, startDate: { lte: date }, endDate: { gte: date } },
      include: { academicYear: { select: { name: true } } },
      orderBy: { startDate: 'asc' },
    });
    return holiday ? this.toPublic(holiday, holiday.academicYear.name) : null;
  }

  async create(actor: AuthenticatedUser, dto: CreateHolidayDto): Promise<PublicHoliday> {
    const year = await this.resolveYear(dto.academicYearId);
    const start = parseDate(dto.startDate);
    const end = parseDate(dto.endDate);
    this.validateRange(year, start, end);
    const name = dto.name.trim();
    const created = await this.prisma.$transaction(async (tx) => {
      const holiday = await tx.holiday.create({
        data: {
          academicYearId: year.id,
          name,
          type: dto.type,
          startDate: start,
          endDate: end,
          createdById: actor.id,
        },
        include: { academicYear: { select: { name: true } } },
      });
      await this.syncRange(tx, year.id, start, end, name);
      return holiday;
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'HOLIDAY_CREATED',
      entityType: 'Holiday',
      entityId: created.id,
      after: { name, type: dto.type, startDate: dto.startDate, endDate: dto.endDate },
    });
    return this.toPublic(created, created.academicYear.name);
  }

  async update(
    actor: AuthenticatedUser,
    id: string,
    dto: UpdateHolidayDto,
  ): Promise<PublicHoliday> {
    const existing = await this.prisma.holiday.findUnique({
      where: { id },
      include: { academicYear: true },
    });
    if (!existing) throw new NotFoundException('Holiday not found');
    const name = dto.name?.trim() ?? existing.name;
    const type = dto.type ?? existing.type;
    const start = dto.startDate ? parseDate(dto.startDate) : existing.startDate;
    const end = dto.endDate ? parseDate(dto.endDate) : existing.endDate;
    this.validateRange(existing.academicYear, start, end);
    const updated = await this.prisma.$transaction(async (tx) => {
      await this.unsyncRange(tx, existing.academicYearId, existing.startDate, existing.endDate, existing.name, existing.id);
      const holiday = await tx.holiday.update({
        where: { id },
        data: { name, type, startDate: start, endDate: end },
        include: { academicYear: { select: { name: true } } },
      });
      await this.syncRange(tx, existing.academicYearId, start, end, name);
      return holiday;
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'HOLIDAY_UPDATED',
      entityType: 'Holiday',
      entityId: id,
      before: {
        name: existing.name,
        type: existing.type,
        startDate: formatDate(existing.startDate),
        endDate: formatDate(existing.endDate),
      },
      after: { name, type, startDate: formatDate(start), endDate: formatDate(end) },
    });
    return this.toPublic(updated, updated.academicYear.name);
  }

  async remove(actor: AuthenticatedUser, id: string): Promise<void> {
    const existing = await this.prisma.holiday.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Holiday not found');
    await this.prisma.$transaction(async (tx) => {
      await tx.holiday.delete({ where: { id } });
      await this.unsyncRange(tx, existing.academicYearId, existing.startDate, existing.endDate, existing.name, existing.id);
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'HOLIDAY_DELETED',
      entityType: 'Holiday',
      entityId: id,
      before: {
        name: existing.name,
        type: existing.type,
        startDate: formatDate(existing.startDate),
        endDate: formatDate(existing.endDate),
      },
    });
  }

  // ── Internals ───────────────────────────────────────────────────────────

  private toPublic(
    holiday: Holiday & { academicYear: { name: string } },
    academicYearName: string,
  ): PublicHoliday {
    return {
      id: holiday.id,
      academicYearId: holiday.academicYearId,
      academicYearName,
      name: holiday.name,
      type: holiday.type,
      startDate: formatDate(holiday.startDate),
      endDate: formatDate(holiday.endDate),
      createdAt: holiday.createdAt.toISOString(),
      updatedAt: holiday.updatedAt.toISOString(),
    };
  }

  private async resolveYear(academicYearId?: string) {
    if (academicYearId) {
      const year = await this.prisma.academicYear.findUnique({ where: { id: academicYearId } });
      if (!year) throw new NotFoundException('Academic year not found');
      return year;
    }
    const year = await this.prisma.academicYear.findFirst({ where: { isCurrent: true } });
    if (!year) throw new NotFoundException('No current academic year');
    return year;
  }

  private validateRange(
    year: { startDate: Date; endDate: Date },
    start: Date,
    end: Date,
  ): void {
    if (end < start) {
      throw new BadRequestException('endDate must be on or after startDate');
    }
    if (start < year.startDate || end > year.endDate) {
      throw new BadRequestException('Holiday dates must fall inside the academic year');
    }
  }

  /** Mark every day in the range a non-working SchoolDay named after the holiday. */
  private async syncRange(
    tx: Tx,
    academicYearId: string,
    start: Date,
    end: Date,
    name: string,
  ): Promise<void> {
    for (let d = start; d <= end; d = addDays(d, 1)) {
      await tx.schoolDay.upsert({
        where: { date: d },
        update: { academicYearId, isWorkingDay: false, note: name },
        create: { date: d, academicYearId, isWorkingDay: false, note: name },
      });
    }
  }

  /**
   * Undo a sync: restore days whose note is still this holiday's name,
   * unless another holiday still covers the day (then it keeps that
   * holiday's name and stays non-working).
   */
  private async unsyncRange(
    tx: Tx,
    academicYearId: string,
    start: Date,
    end: Date,
    name: string,
    excludeHolidayId: string,
  ): Promise<void> {
    for (let d = start; d <= end; d = addDays(d, 1)) {
      const day = await tx.schoolDay.findUnique({ where: { date: d } });
      if (!day || day.note !== name || day.isWorkingDay) continue;
      const other = await tx.holiday.findFirst({
        where: {
          id: { not: excludeHolidayId },
          academicYearId,
          startDate: { lte: d },
          endDate: { gte: d },
        },
        orderBy: { startDate: 'asc' },
        select: { name: true },
      });
      if (other) {
        await tx.schoolDay.update({ where: { date: d }, data: { note: other.name } });
      } else {
        await tx.schoolDay.update({ where: { date: d }, data: { isWorkingDay: true, note: null } });
      }
    }
  }
}
