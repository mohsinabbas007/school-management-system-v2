import { ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { AuditService } from '../audit/audit.service';
import { RefreshTokenService } from '../auth/refresh-token.service';
import { PrismaService } from '../../prisma/prisma.service';
import { StudentsService } from './students.service';

jest.mock('node:fs/promises', () => ({
  mkdir: jest.fn().mockResolvedValue(undefined),
  writeFile: jest.fn().mockResolvedValue(undefined),
  unlink: jest.fn().mockResolvedValue(undefined),
  access: jest.fn().mockResolvedValue(undefined),
}));

/**
 * Unit tests for StudentsService with a mocked Prisma layer — RBAC
 * scoping, admission-number generation and soft delete.
 * (Full flows against a real database live in test/students.e2e-spec.ts.)
 */
describe('StudentsService', () => {
  let service: StudentsService;

  interface MockPrisma {
    student: {
      findFirst: jest.Mock;
      findUnique: jest.Mock;
      findUniqueOrThrow: jest.Mock;
      findMany: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
      count: jest.Mock;
    };
    guardian: { findFirst: jest.Mock; findUnique: jest.Mock; create: jest.Mock; update: jest.Mock };
    studentGuardian: {
      findMany: jest.Mock;
      findUnique: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
      delete: jest.Mock;
    };
    enrollment: {
      findFirst: jest.Mock;
      findUnique: jest.Mock;
      findMany: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
      count: jest.Mock;
    };
    academicYear: { findFirst: jest.Mock; findUnique: jest.Mock };
    class: { findFirst: jest.Mock };
    section: { findFirst: jest.Mock; findMany: jest.Mock };
    classSubject: { findMany: jest.Mock };
    fileObject: { create: jest.Mock };
    user: { findUnique: jest.Mock; create: jest.Mock };
    $transaction: jest.Mock;
    $queryRaw: jest.Mock;
  }

  let prisma: MockPrisma;
  let audit: { write: jest.Mock };
  let refreshTokens: { revokeAllForUser: jest.Mock };

  const admin = {
    id: 'admin-1',
    email: 'admin@school.local',
    role: 'SUPER_ADMIN' as const,
    firstName: 'Super',
    lastName: 'Admin',
  };
  const year = {
    id: 'year-1',
    name: '2026-27',
    startDate: new Date('2026-08-01'),
    endDate: new Date('2027-06-30'),
    isCurrent: true,
    status: 'ACTIVE',
    createdAt: new Date(),
    updatedAt: new Date(),
    createdById: null,
  };
  const classRow = {
    id: 'class-1',
    name: 'Class-1',
    level: 1,
    academicYearId: 'year-1',
    deletedAt: null,
    deletedById: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    createdById: 'admin-1',
  };
  const sectionRow = {
    id: 'section-1',
    name: 'A',
    capacity: 30,
    classId: 'class-1',
    classTeacherId: null,
    deletedAt: null,
    deletedById: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    createdById: 'admin-1',
  };

  function buildPrisma(): MockPrisma {
    return {
      student: {
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        findUniqueOrThrow: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        count: jest.fn(),
      },
      guardian: { findFirst: jest.fn(), findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
      studentGuardian: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        delete: jest.fn(),
      },
      enrollment: {
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        count: jest.fn(),
      },
      academicYear: { findFirst: jest.fn(), findUnique: jest.fn() },
      class: { findFirst: jest.fn() },
      section: { findFirst: jest.fn(), findMany: jest.fn() },
      classSubject: { findMany: jest.fn() },
      fileObject: { create: jest.fn() },
      user: { findUnique: jest.fn(), create: jest.fn() },
      $transaction: jest.fn(),
      $queryRaw: jest.fn(),
    };
  }

  beforeEach(async () => {
    prisma = buildPrisma();
    audit = { write: jest.fn().mockResolvedValue(undefined) };
    refreshTokens = { revokeAllForUser: jest.fn().mockResolvedValue(undefined) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        StudentsService,
        { provide: PrismaService, useValue: prisma },
        { provide: AuditService, useValue: audit },
        { provide: RefreshTokenService, useValue: refreshTokens },
        { provide: ConfigService, useValue: { get: jest.fn().mockReturnValue('uploads') } },
      ],
    }).compile();

    service = module.get<StudentsService>(StudentsService);
  });

  function mockCurrentYear(): void {
    prisma.academicYear.findFirst.mockResolvedValue(year);
  }

  describe('list() RBAC scoping', () => {
    it('scopes a teacher to students in their own classes', async () => {
      mockCurrentYear();
      const teacher = { ...admin, id: 'teacher-1', role: 'TEACHER' as const };
      jest.spyOn(service, 'teacherClassIds').mockResolvedValue(['class-1']);
      prisma.$transaction.mockResolvedValue([[], 0]);

      const result = await service.list(teacher, { page: 1, pageSize: 20 });
      expect(result).toEqual({ data: [], meta: { total: 0, page: 1, pageSize: 20 } });
      const where = prisma.student.findMany.mock.calls[0][0].where as Record<string, unknown>;
      expect(where).toMatchObject({
        enrollments: { some: { classId: { in: ['class-1'] }, academicYearId: 'year-1' } },
      });
    });

    it('scopes a parent to their linked children', async () => {
      mockCurrentYear();
      const parent = { ...admin, id: 'parent-1', role: 'PARENT' as const };
      prisma.guardian.findFirst.mockResolvedValue({ id: 'guardian-1' });
      prisma.studentGuardian.findMany.mockResolvedValue([
        { studentId: 'stu-1' },
        { studentId: 'stu-2' },
      ]);
      prisma.$transaction.mockResolvedValue([[], 0]);

      await service.list(parent, { page: 1, pageSize: 20 });
      const where = prisma.student.findMany.mock.calls[0][0].where as Record<string, unknown>;
      expect(where).toMatchObject({ id: { in: ['stu-1', 'stu-2'] } });
    });

    it('returns an empty page for a student with no linked record', async () => {
      mockCurrentYear();
      const student = { ...admin, id: 'student-user-1', role: 'STUDENT' as const };
      prisma.student.findFirst.mockResolvedValue(null);
      prisma.$transaction.mockResolvedValue([[], 0]);

      const result = await service.list(student, { page: 1, pageSize: 20 });
      expect(result.data).toEqual([]);
      expect(result.meta.total).toBe(0);
    });

    it('does not scope an admin', async () => {
      mockCurrentYear();
      prisma.$transaction.mockResolvedValue([[], 0]);

      await service.list(admin, { page: 1, pageSize: 20, search: 'Khan' });
      const where = prisma.student.findMany.mock.calls[0][0].where as Record<string, unknown>;
      expect(where).not.toHaveProperty('enrollments');
      expect(where).toHaveProperty('OR');
    });
  });

  describe('create()', () => {
    const dto = {
      firstName: 'Ayesha',
      lastName: 'Khan',
      dateOfBirth: '2019-03-12',
      gender: 'FEMALE' as const,
      enrollment: { classId: 'class-1', sectionId: 'section-1' },
      guardians: [],
    };

    function mockClassAndSection(): void {
      prisma.class.findFirst.mockResolvedValue(classRow);
      prisma.section.findFirst.mockResolvedValue(sectionRow);
    }

    it('rejects an admission number that is already in use', async () => {
      mockCurrentYear();
      mockClassAndSection();
      prisma.student.findUnique.mockResolvedValue({ admissionNo: 'ADM-2026-0001' });

      await expect(service.create(admin, { ...dto, admissionNo: 'ADM-2026-0001' })).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('generates the next sequential admission number under the advisory lock', async () => {
      mockCurrentYear();
      mockClassAndSection();
      const createdStudent = {
        id: 'stu-1',
        admissionNo: 'ADM-2026-0008',
        firstName: 'Ayesha',
        lastName: 'Khan',
        dateOfBirth: new Date('2019-03-12'),
        gender: 'FEMALE',
        bloodGroup: null,
        email: null,
        phone: null,
        address: null,
        admissionDate: new Date('2026-08-15'),
        status: 'ACTIVE',
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      const detailRow = {
        ...createdStudent,
        userId: null,
        photoFileId: null,
        deletedAt: null,
        deletedById: null,
        createdById: 'admin-1',
        enrollments: [
          {
            id: 'enr-1',
            studentId: 'stu-1',
            academicYearId: 'year-1',
            academicYear: year,
            classId: 'class-1',
            class: classRow,
            sectionId: 'section-1',
            section: sectionRow,
            rollNo: 1,
            status: 'ACTIVE',
            createdAt: new Date(),
            updatedAt: new Date(),
            createdById: 'admin-1',
          },
        ],
        guardians: [],
        documents: [],
      };
      const tx = {
        $executeRaw: jest.fn().mockResolvedValue(1),
        student: {
          findMany: jest.fn().mockResolvedValue([{ admissionNo: 'ADM-2026-0007' }]),
          create: jest.fn().mockResolvedValue(createdStudent),
        },
        enrollment: {
          count: jest.fn().mockResolvedValue(0),
          findMany: jest.fn().mockResolvedValue([]),
          create: jest.fn().mockResolvedValue({ id: 'enr-1' }),
        },
      };
      prisma.$transaction.mockImplementation((cb: (t: unknown) => unknown) => cb(tx));
      // No admissionNo was supplied, so the clash check is skipped and the
      // only findUnique call is loadDetail after the transaction.
      prisma.student.findUnique.mockResolvedValue(detailRow);

      const result = await service.create(admin, dto);
      expect(tx.$executeRaw).toHaveBeenCalled();
      expect(tx.student.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ admissionNo: 'ADM-2026-0008' }) }),
      );
      expect(tx.enrollment.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ rollNo: 1 }) }),
      );
      expect(audit.write).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'STUDENT_CREATED', entityId: 'stu-1' }),
      );
      expect(result.admissionNo).toBe('ADM-2026-0008');
      expect(result.capacityWarning).toBe(false);
    });
  });

  describe('deactivate() / softDelete()', () => {
    const studentRow = {
      id: 'stu-1',
      userId: 'user-1',
      admissionNo: 'ADM-2026-0001',
      firstName: 'Ayesha',
      lastName: 'Khan',
      status: 'ACTIVE',
    };

    it('soft-deletes the student and audits it', async () => {
      prisma.student.findFirst.mockResolvedValue(studentRow);
      prisma.student.update.mockResolvedValue({ ...studentRow, deletedAt: new Date() });

      await service.softDelete(admin, 'stu-1');
      const updateArg = prisma.student.update.mock.calls[0][0] as {
        data: { deletedAt: Date; status: string };
      };
      expect(updateArg.data.deletedAt).toBeInstanceOf(Date);
      expect(updateArg.data.status).toBe('LEFT');
      expect(audit.write).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'STUDENT_DELETED', entityId: 'stu-1' }),
      );
    });

    it('revokes the student login on deactivation', async () => {
      mockCurrentYear();
      prisma.student.findFirst.mockResolvedValue(studentRow);
      prisma.student.update.mockResolvedValue({
        ...studentRow,
        dateOfBirth: new Date('2019-03-12'),
        gender: 'FEMALE',
        bloodGroup: null,
        email: null,
        phone: null,
        address: null,
        admissionDate: new Date('2026-08-15'),
        enrollments: [],
        createdAt: new Date(),
        updatedAt: new Date(),
        status: 'LEFT',
      });

      await service.deactivate(admin, 'stu-1');
      expect(refreshTokens.revokeAllForUser).toHaveBeenCalledWith('user-1');
      expect(audit.write).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'STUDENT_DEACTIVATED', entityId: 'stu-1' }),
      );
    });
  });

  describe('profile photo (Phase 2 Step 5)', () => {
    const fullRow = (photoFileId: string | null) => ({
      id: 'stu-1',
      admissionNo: 'ADM-2026-0001',
      firstName: 'Ayesha',
      lastName: 'Khan',
      dateOfBirth: new Date('2019-03-12'),
      gender: 'FEMALE',
      bloodGroup: null,
      email: null,
      phone: null,
      address: null,
      admissionDate: new Date('2026-08-15'),
      status: 'ACTIVE',
      photoFileId,
      enrollments: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const photoFile = {
      originalname: 'photo.jpg',
      mimetype: 'image/jpeg',
      size: 1234,
      buffer: Buffer.from('fake-jpg'),
    } as unknown as Express.Multer.File;

    it('uploads a photo, links it and audits the upload', async () => {
      mockCurrentYear();
      prisma.student.findFirst.mockResolvedValue({ ...fullRow(null) });
      const tx = {
        fileObject: {
          create: jest.fn().mockResolvedValue({ id: 'file-1', originalName: 'photo.jpg', sizeBytes: 1234 }),
        },
        student: { update: jest.fn().mockResolvedValue({}) },
      };
      prisma.$transaction.mockImplementation((cb: (t: unknown) => unknown) => cb(tx));
      prisma.student.findUniqueOrThrow.mockResolvedValue(fullRow('file-1'));

      const result = await service.uploadPhoto(admin, 'stu-1', photoFile);
      expect(result.hasPhoto).toBe(true);
      expect(tx.fileObject.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ storageKey: expect.stringContaining('photos/students/') }) }),
      );
      expect(audit.write).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'STUDENT_PHOTO_UPLOADED', entityId: 'stu-1' }),
      );
    });

    it('rejects a non-image upload before touching the database', async () => {
      await expect(
        service.uploadPhoto(admin, 'stu-1', { ...photoFile, mimetype: 'application/pdf' }),
      ).rejects.toThrow('JPG or PNG');
      expect(prisma.student.findFirst).not.toHaveBeenCalled();
    });

    it('returns the photo file for a reader in scope', async () => {
      prisma.student.findFirst.mockResolvedValue({
        ...fullRow('file-1'),
        photoFile: {
          storageKey: 'photos/students/x.jpg',
          originalName: 'photo.jpg',
          mimeType: 'image/jpeg',
          sizeBytes: 1234,
        },
      });
      const file = await service.getPhoto(admin, 'stu-1');
      expect(file.fileName).toBe('photo.jpg');
      expect(file.mimeType).toBe('image/jpeg');
    });

    it('removes the photo, unlinks it and audits the removal', async () => {
      mockCurrentYear();
      prisma.student.findFirst.mockResolvedValue({ ...fullRow('file-1') });
      prisma.student.update.mockResolvedValue({ ...fullRow(null) });
      prisma.student.findUniqueOrThrow.mockResolvedValue(fullRow(null));

      const result = await service.deletePhoto(admin, 'stu-1');
      expect(result.hasPhoto).toBe(false);
      expect(prisma.student.update).toHaveBeenCalledWith({
        where: { id: 'stu-1' },
        data: { photoFileId: null },
      });
      expect(audit.write).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'STUDENT_PHOTO_REMOVED', entityId: 'stu-1' }),
      );
    });
  });
});
