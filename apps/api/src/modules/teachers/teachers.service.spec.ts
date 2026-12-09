/**
 * Unit tests for Module 6 — TeachersService rules, with a mocked Prisma
 * layer. Full flows against a real database live in
 * test/teachers.e2e-spec.ts.
 */
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { StudentsService } from '../students/students.service';
import { TeachersService } from './teachers.service';

jest.mock('node:fs/promises', () => ({
  mkdir: jest.fn().mockResolvedValue(undefined),
  writeFile: jest.fn().mockResolvedValue(undefined),
  unlink: jest.fn().mockResolvedValue(undefined),
  access: jest.fn().mockResolvedValue(undefined),
}));

const ADMIN = { id: 'admin-1', email: 'admin@school.local', role: 'SUPER_ADMIN' as const, firstName: 'Super', lastName: 'Admin' };
const TEACHER_USER = { id: 'teacher-user-1', email: 't@school.local', role: 'TEACHER' as const, firstName: 'Fatima', lastName: 'Teacher' };

function mockPrisma() {
  return {
    user: { findUnique: jest.fn(), create: jest.fn() },
    staffProfile: { findUnique: jest.fn(), findUniqueOrThrow: jest.fn(), findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn(), create: jest.fn(), update: jest.fn() },
    fileObject: { create: jest.fn() },
    section: { findMany: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
    classSubject: { findMany: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
    salaryStructure: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn(), update: jest.fn() },
    salaryAdvance: { findMany: jest.fn(), findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
    leaveRequest: { findMany: jest.fn() },
    payslip: { findMany: jest.fn() },
    schoolDay: { findMany: jest.fn() },
    staffAttendance: { findMany: jest.fn() },
    academicYear: { findFirst: jest.fn() },
    $transaction: jest.fn(),
    $executeRaw: jest.fn(),
  };
}

describe('TeachersService', () => {
  let service: TeachersService;
  let prisma: ReturnType<typeof mockPrisma>;
  let audit: { write: jest.Mock };

  beforeEach(async () => {
    prisma = mockPrisma();
    audit = { write: jest.fn() };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TeachersService,
        { provide: PrismaService, useValue: prisma },
        { provide: AuditService, useValue: audit },
        { provide: StudentsService, useValue: { currentAcademicYear: jest.fn() } },
        { provide: SettingsService, useValue: { getFull: jest.fn().mockResolvedValue({ timezone: 'Asia/Riyadh' }) } },
        { provide: ConfigService, useValue: { get: jest.fn().mockReturnValue('uploads') } },
      ],
    }).compile();
    service = module.get<TeachersService>(TeachersService);
  });

  describe('createTeacher', () => {
    it('refuses a profile for a user who is not a teacher', async () => {
      prisma.user.findUnique.mockResolvedValue({ ...ADMIN, role: 'ACCOUNTANT', deletedAt: null });
      await expect(
        service.createTeacher(ADMIN, {
          userId: 'some-user',
          designation: 'Teacher',
          qualifications: [],
          dateOfJoining: '2026-08-01',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses a second profile for the same user', async () => {
      prisma.user.findUnique.mockResolvedValue({ ...TEACHER_USER, deletedAt: null, isActive: true });
      prisma.staffProfile.findUnique.mockResolvedValue({ id: 'profile-1', userId: TEACHER_USER.id });
      await expect(
        service.createTeacher(ADMIN, {
          userId: TEACHER_USER.id,
          designation: 'Teacher',
          qualifications: [],
          dateOfJoining: '2026-08-01',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('refuses when neither userId nor createLogin is given', async () => {
      await expect(
        service.createTeacher(ADMIN, {
          designation: 'Teacher',
          qualifications: [],
          dateOfJoining: '2026-08-01',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses when both userId and createLogin are given', async () => {
      await expect(
        service.createTeacher(ADMIN, {
          userId: 'user-1',
          createLogin: { email: 'a@b.co', firstName: 'A', lastName: 'B' },
          designation: 'Teacher',
          qualifications: [],
          dateOfJoining: '2026-08-01',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses a login whose email is already taken', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'other', email: 't@school.local', deletedAt: null });
      await expect(
        service.createTeacher(ADMIN, {
          createLogin: { email: 't@school.local', firstName: 'A', lastName: 'B' },
          designation: 'Teacher',
          qualifications: [],
          dateOfJoining: '2026-08-01',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('assertCanReadTeacher', () => {
    it('returns 404 when a teacher reads another teacher', async () => {
      prisma.staffProfile.findFirst.mockResolvedValue({
        id: 'profile-2',
        userId: 'other-teacher',
        deletedAt: null,
      });
      await expect(
        service.assertCanReadTeacher(TEACHER_USER, 'profile-2'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('lets a teacher read their own profile', async () => {
      prisma.staffProfile.findFirst.mockResolvedValue({
        id: 'profile-1',
        userId: TEACHER_USER.id,
        deletedAt: null,
      });
      const profile = await service.assertCanReadTeacher(TEACHER_USER, 'profile-1');
      expect(profile.id).toBe('profile-1');
    });
  });

  describe('createSalaryStructure', () => {
    const profile = { id: 'profile-1', userId: TEACHER_USER.id, deletedAt: null };

    it('refuses a component with both amount and percent', async () => {
      prisma.staffProfile.findFirst.mockResolvedValue(profile);
      await expect(
        service.createSalaryStructure(ADMIN, 'profile-1', {
          baseMinor: 150000,
          effectiveFrom: '2026-08-01',
          components: [
            { name: 'HRA', type: 'ALLOWANCE', amountMinor: 10000, percentOfBase: 20, sortOrder: 0 },
          ],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses a component with neither amount nor percent', async () => {
      prisma.staffProfile.findFirst.mockResolvedValue(profile);
      await expect(
        service.createSalaryStructure(ADMIN, 'profile-1', {
          baseMinor: 150000,
          effectiveFrom: '2026-08-01',
          components: [{ name: 'HRA', type: 'ALLOWANCE', sortOrder: 0 }],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses a structure dated on or before the latest one', async () => {
      prisma.staffProfile.findFirst.mockResolvedValue(profile);
      prisma.salaryStructure.findFirst.mockResolvedValue({
        id: 's1',
        effectiveFrom: new Date('2026-08-01'),
      });
      await expect(
        service.createSalaryStructure(ADMIN, 'profile-1', {
          baseMinor: 160000,
          effectiveFrom: '2026-08-01',
          components: [],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('createAdvance', () => {
    const profile = { id: 'profile-1', userId: TEACHER_USER.id, deletedAt: null };
    const structure = {
      id: 's1',
      baseMinor: 150000,
      components: [],
      effectiveFrom: new Date('2026-08-01'),
      effectiveTo: null,
    };

    it('refuses a monthly recovery above the advance amount', async () => {
      prisma.staffProfile.findFirst.mockResolvedValue(profile);
      await expect(
        service.createAdvance(ADMIN, 'profile-1', { amountMinor: 10000, recoveryPerMonthMinor: 20000 }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses an advance above the current base salary', async () => {
      prisma.staffProfile.findFirst.mockResolvedValue(profile);
      prisma.salaryStructure.findFirst.mockResolvedValue(structure);
      await expect(
        service.createAdvance(ADMIN, 'profile-1', { amountMinor: 200000, recoveryPerMonthMinor: 10000 }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses an advance when the teacher has no salary structure', async () => {
      prisma.staffProfile.findFirst.mockResolvedValue(profile);
      prisma.salaryStructure.findFirst.mockResolvedValue(null);
      await expect(
        service.createAdvance(ADMIN, 'profile-1', { amountMinor: 10000, recoveryPerMonthMinor: 5000 }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('unassignTeacher', () => {
    it('refuses to unassign a subject the teacher does not teach', async () => {
      prisma.staffProfile.findFirst.mockResolvedValue({
        id: 'profile-1',
        userId: TEACHER_USER.id,
        deletedAt: null,
      });
      prisma.classSubject.findUnique.mockResolvedValue({
        classId: 'class-1',
        subjectId: 'subj-1',
        teacherId: 'someone-else',
      });
      await expect(
        service.unassignTeacher(ADMIN, 'profile-1', { classId: 'class-1', subjectId: 'subj-1' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('profile photo (Phase 2 Step 5)', () => {
    const profileRow = (photoFileId: string | null) => ({
      id: 'profile-1',
      userId: 'teacher-user-1',
      employeeNo: 'EMP-0001',
      designation: 'Teacher',
      qualifications: [],
      dateOfJoining: new Date('2026-04-01'),
      bankDetails: null,
      photoFileId,
      status: 'ACTIVE',
      deletedAt: null,
      deletedById: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      createdById: null,
      user: { firstName: 'Fatima', lastName: 'Teacher', email: 't@school.local', phone: null },
    });
    const photoFile = {
      originalname: 'photo.png',
      mimetype: 'image/png',
      size: 2048,
      buffer: Buffer.from('fake-png'),
    } as unknown as Express.Multer.File;

    beforeEach(() => {
      prisma.classSubject.findMany.mockResolvedValue([]);
      prisma.section.findMany.mockResolvedValue([]);
    });

    it('uploads a photo, links it and audits the upload', async () => {
      prisma.staffProfile.findFirst.mockResolvedValue(profileRow(null));
      const tx = {
        fileObject: {
          create: jest.fn().mockResolvedValue({ id: 'file-1', originalName: 'photo.png', sizeBytes: 2048 }),
        },
        staffProfile: { update: jest.fn().mockResolvedValue({}) },
      };
      prisma.$transaction.mockImplementation((cb: (t: unknown) => unknown) => cb(tx));
      prisma.staffProfile.findUniqueOrThrow.mockResolvedValue(profileRow('file-1'));

      const result = await service.uploadPhoto(ADMIN, 'profile-1', photoFile);
      expect(result.hasPhoto).toBe(true);
      expect(tx.fileObject.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ storageKey: expect.stringContaining('photos/teachers/') }) }),
      );
      expect(audit.write).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'TEACHER_PHOTO_UPLOADED', entityId: 'profile-1' }),
      );
    });

    it('rejects a non-image upload before touching the database', async () => {
      await expect(
        service.uploadPhoto(ADMIN, 'profile-1', { ...photoFile, mimetype: 'image/gif' }),
      ).rejects.toThrow('JPG or PNG');
      expect(prisma.staffProfile.findFirst).not.toHaveBeenCalled();
    });

    it('returns the photo file for a reader in scope', async () => {
      prisma.staffProfile.findFirst.mockResolvedValue(profileRow('file-1'));
      prisma.staffProfile.findUnique.mockResolvedValue({
        ...profileRow('file-1'),
        photoFile: {
          storageKey: 'photos/teachers/x.png',
          originalName: 'photo.png',
          mimeType: 'image/png',
          sizeBytes: 2048,
        },
      });
      const file = await service.getPhoto(ADMIN, 'profile-1');
      expect(file.fileName).toBe('photo.png');
      expect(file.mimeType).toBe('image/png');
    });

    it('removes the photo, unlinks it and audits the removal', async () => {
      prisma.staffProfile.findFirst.mockResolvedValue(profileRow('file-1'));
      prisma.staffProfile.update.mockResolvedValue({ ...profileRow(null) });
      prisma.staffProfile.findUniqueOrThrow.mockResolvedValue(profileRow(null));

      const result = await service.deletePhoto(ADMIN, 'profile-1');
      expect(result.hasPhoto).toBe(false);
      expect(prisma.staffProfile.update).toHaveBeenCalledWith({
        where: { id: 'profile-1' },
        data: { photoFileId: null },
      });
      expect(audit.write).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'TEACHER_PHOTO_REMOVED', entityId: 'profile-1' }),
      );
    });
  });
});
