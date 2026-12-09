/**
 * Unit tests for Module 6 — TeachersService rules, with a mocked Prisma
 * layer. Full flows against a real database live in
 * test/teachers.e2e-spec.ts.
 */
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { StudentsService } from '../students/students.service';
import { TeachersService } from './teachers.service';

const ADMIN = { id: 'admin-1', email: 'admin@school.local', role: 'SUPER_ADMIN' as const, firstName: 'Super', lastName: 'Admin' };
const TEACHER_USER = { id: 'teacher-user-1', email: 't@school.local', role: 'TEACHER' as const, firstName: 'Fatima', lastName: 'Teacher' };

function mockPrisma() {
  return {
    user: { findUnique: jest.fn(), create: jest.fn() },
    staffProfile: { findUnique: jest.fn(), findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn(), create: jest.fn(), update: jest.fn() },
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

  beforeEach(async () => {
    prisma = mockPrisma();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TeachersService,
        { provide: PrismaService, useValue: prisma },
        { provide: AuditService, useValue: { write: jest.fn() } },
        { provide: StudentsService, useValue: { currentAcademicYear: jest.fn() } },
        { provide: SettingsService, useValue: { getFull: jest.fn().mockResolvedValue({ timezone: 'Asia/Riyadh' }) } },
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
});
