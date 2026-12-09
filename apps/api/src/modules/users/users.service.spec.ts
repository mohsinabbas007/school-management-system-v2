import { Test, type TestingModule } from '@nestjs/testing';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { UsersService } from './users.service';
import { AuditService } from '../audit/audit.service';
import { RefreshTokenService } from '../auth/refresh-token.service';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthenticatedUser } from '../auth/auth.types';

/**
 * Unit tests for user administration rules (architecture §11):
 * - Admins cannot manage Super Admin accounts.
 * - The last Super Admin cannot be deactivated.
 * - Users cannot deactivate themselves.
 * - Non-admin roles cannot manage users at all.
 */
describe('UsersService', () => {
  let service: UsersService;
  let prisma: {
    user: { findUnique: jest.Mock; findFirst: jest.Mock; create: jest.Mock; update: jest.Mock; count: jest.Mock };
  };

  const superAdmin: AuthenticatedUser = {
    id: 'sa-1',
    email: 'admin@school.local',
    role: 'SUPER_ADMIN',
    firstName: 'Super',
    lastName: 'Admin',
  };
  const admin: AuthenticatedUser = {
    id: 'ad-1',
    email: 'principal@school.local',
    role: 'ADMIN',
    firstName: 'Priya',
    lastName: 'Principal',
  };
  const teacher: AuthenticatedUser = {
    id: 'te-1',
    email: 'teacher@school.local',
    role: 'TEACHER',
    firstName: 'Ada',
    lastName: 'Teacher',
  };

  const otherSuperAdmin: AuthenticatedUser = {
    id: 'sa-2',
    email: 'admin2@school.local',
    role: 'SUPER_ADMIN',
    firstName: 'Second',
    lastName: 'Admin',
  };

  const superAdminRow = {
    id: 'sa-1',
    email: 'admin@school.local',
    role: 'SUPER_ADMIN',
    firstName: 'Super',
    lastName: 'Admin',
    isActive: true,
    deletedAt: null,
  };

  beforeEach(async () => {
    prisma = {
      user: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        count: jest.fn(),
      },
    };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: PrismaService, useValue: prisma },
        { provide: AuditService, useValue: { write: jest.fn() } },
        { provide: RefreshTokenService, useValue: { revokeAllForUser: jest.fn() } },
      ],
    }).compile();
    service = module.get<UsersService>(UsersService);
  });

  describe('create', () => {
    it('forbids an Admin from creating a Super Admin', async () => {
      await expect(
        service.create(admin, {
          email: 'evil@school.local',
          password: 'Strong@123456',
          role: 'SUPER_ADMIN',
          firstName: 'Eve',
          lastName: 'Hacker',
        }),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.user.create).not.toHaveBeenCalled();
    });

    it('forbids a Teacher from creating any user', async () => {
      await expect(
        service.create(teacher, {
          email: 'x@school.local',
          password: 'Strong@123456',
          role: 'STUDENT',
          firstName: 'X',
          lastName: 'Y',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('allows a Super Admin to create an Admin', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.user.create.mockResolvedValue({ id: 'new-1', email: 'principal@school.local', role: 'ADMIN' });
      const created = await service.create(superAdmin, {
        email: 'principal@school.local',
        password: 'Strong@123456',
        role: 'ADMIN',
        firstName: 'Priya',
        lastName: 'Principal',
      });
      expect(created.id).toBe('new-1');
    });
  });

  describe('deactivate', () => {
    it('refuses to deactivate the last Super Admin', async () => {
      prisma.user.findFirst.mockResolvedValue(superAdminRow);
      prisma.user.count.mockResolvedValue(0); // no other active Super Admin
      await expect(service.deactivate(otherSuperAdmin, 'sa-1')).rejects.toThrow(
        'The last Super Admin cannot be deactivated',
      );
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('refuses self-deactivation', async () => {
      prisma.user.findFirst.mockResolvedValue({ ...superAdminRow, id: 'sa-1' });
      await expect(service.deactivate(superAdmin, 'sa-1')).rejects.toThrow(BadRequestException);
    });

    it('allows deactivating a Super Admin when another one exists', async () => {
      prisma.user.findFirst.mockResolvedValue(superAdminRow);
      prisma.user.count.mockResolvedValue(1);
      prisma.user.update.mockResolvedValue({ ...superAdminRow, isActive: false });
      const updated = await service.deactivate(otherSuperAdmin, 'sa-1');
      expect(updated.isActive).toBe(false);
    });

    it('forbids an Admin from deactivating a Super Admin', async () => {
      prisma.user.findFirst.mockResolvedValue(superAdminRow);
      await expect(service.deactivate(admin, 'sa-1')).rejects.toThrow(ForbiddenException);
    });
  });
});
