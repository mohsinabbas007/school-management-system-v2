/**
 * Unit tests for the Holidays service (Phase 2 Step 4) with a mocked
 * Prisma layer — range validation, SchoolDay sync/unsync (incl. the
 * overlapping-holiday case), and audit logging. Full flows against a
 * real database live in test/holidays.e2e-spec.ts.
 */
import { BadRequestException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import { HolidaysService } from './holidays.service';

describe('HolidaysService', () => {
  let service: HolidaysService;

  const year = {
    id: 'year-1',
    name: '2026-27',
    startDate: new Date('2026-04-01'),
    endDate: new Date('2027-03-31'),
    isCurrent: true,
    status: 'ACTIVE',
    createdAt: new Date(),
    updatedAt: new Date(),
    createdById: null,
  };
  const admin = {
    id: 'admin-1',
    email: 'admin@school.local',
    role: 'SUPER_ADMIN' as const,
    firstName: 'Super',
    lastName: 'Admin',
  };

  let tx: {
    holiday: {
      create: jest.Mock;
      update: jest.Mock;
      delete: jest.Mock;
      findFirst: jest.Mock;
    };
    schoolDay: { upsert: jest.Mock; findUnique: jest.Mock; update: jest.Mock };
  };
  let prisma: {
    academicYear: { findUnique: jest.Mock; findFirst: jest.Mock; findMany: jest.Mock };
    holiday: {
      create: jest.Mock;
      update: jest.Mock;
      delete: jest.Mock;
      findUnique: jest.Mock;
      findFirst: jest.Mock;
      findMany: jest.Mock;
    };
    schoolDay: { upsert: jest.Mock; findUnique: jest.Mock; update: jest.Mock };
    $transaction: jest.Mock;
  };
  let audit: { write: jest.Mock };

  const holidayRow = (overrides: Record<string, unknown> = {}) => ({
    id: 'hol-1',
    academicYearId: 'year-1',
    name: 'Eid-ul-Fitr',
    type: 'PUBLIC',
    startDate: new Date('2027-03-28'),
    endDate: new Date('2027-03-30'),
    createdById: 'admin-1',
    createdAt: new Date('2026-12-09'),
    updatedAt: new Date('2026-12-09'),
    academicYear: { name: '2026-27' },
    ...overrides,
  });

  beforeEach(async () => {
    tx = {
      holiday: {
        create: jest.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
          ...holidayRow(),
          ...data,
          academicYear: { name: '2026-27' },
        })),
        update: jest.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
          ...holidayRow(),
          ...data,
          academicYear: { name: '2026-27' },
        })),
        delete: jest.fn().mockResolvedValue(holidayRow()),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      schoolDay: {
        upsert: jest.fn().mockResolvedValue({}),
        findUnique: jest.fn().mockResolvedValue({ date: new Date('2027-03-28'), isWorkingDay: false, note: 'Eid-ul-Fitr' }),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    prisma = {
      academicYear: {
        findUnique: jest.fn().mockResolvedValue(year),
        findFirst: jest.fn().mockResolvedValue(year),
        findMany: jest.fn().mockResolvedValue([year]),
      },
      holiday: {
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
        findUnique: jest.fn().mockResolvedValue(holidayRow()),
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([holidayRow()]),
      },
      schoolDay: { upsert: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
      $transaction: jest.fn((cb: (t: typeof tx) => Promise<unknown>) => cb(tx)),
    };
    audit = { write: jest.fn().mockResolvedValue(undefined) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HolidaysService,
        { provide: PrismaService, useValue: prisma },
        { provide: AuditService, useValue: audit },
      ],
    }).compile();
    service = module.get<HolidaysService>(HolidaysService);
  });

  it('creates a holiday and syncs each day to a non-working SchoolDay', async () => {
    const created = await service.create(admin, {
      name: 'Eid-ul-Fitr',
      type: 'PUBLIC',
      startDate: '2027-03-28',
      endDate: '2027-03-30',
    });
    expect(created.name).toBe('Eid-ul-Fitr');
    expect(created.startDate).toBe('2027-03-28');
    // 3 days in the range, each upserted as non-working with the holiday name.
    expect(tx.schoolDay.upsert).toHaveBeenCalledTimes(3);
    expect(tx.schoolDay.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: { academicYearId: 'year-1', isWorkingDay: false, note: 'Eid-ul-Fitr' },
      }),
    );
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'HOLIDAY_CREATED', entityType: 'Holiday' }),
    );
  });

  it('rejects a range that ends before it starts or falls outside the year', async () => {
    await expect(
      service.create(admin, {
        name: 'Bad',
        type: 'PUBLIC',
        startDate: '2027-04-01',
        endDate: '2027-03-30',
      }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.create(admin, {
        name: 'Outside',
        type: 'PUBLIC',
        startDate: '2027-04-01',
        endDate: '2027-04-02',
      }),
    ).rejects.toThrow('inside the academic year');
  });

  it('deleting a holiday restores its days to working days', async () => {
    await service.remove(admin, 'hol-1');
    expect(tx.holiday.delete).toHaveBeenCalledWith({ where: { id: 'hol-1' } });
    // 3 days in the old range, each restored (note still the holiday name).
    expect(tx.schoolDay.update).toHaveBeenCalledTimes(3);
    expect(tx.schoolDay.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { isWorkingDay: true, note: null } }),
    );
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'HOLIDAY_DELETED' }),
    );
  });

  it('deleting a holiday keeps a day non-working when another holiday still covers it', async () => {
    tx.holiday.findFirst.mockResolvedValue({ name: 'Pakistan Day' });
    await service.remove(admin, 'hol-1');
    expect(tx.schoolDay.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { note: 'Pakistan Day' } }),
    );
    expect(tx.schoolDay.update).not.toHaveBeenCalledWith(
      expect.objectContaining({ data: { isWorkingDay: true, note: null } }),
    );
  });

  it('lists holidays mapped to the public shape', async () => {
    const list = await service.list({});
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      id: 'hol-1',
      name: 'Eid-ul-Fitr',
      type: 'PUBLIC',
      academicYearName: '2026-27',
    });
  });

  it('findCovering returns null when no holiday covers the date', async () => {
    await expect(service.findCovering('year-1', new Date('2026-12-09'))).resolves.toBeNull();
  });
});
