import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { AuthService } from './auth.service';
import { RefreshTokenService } from './refresh-token.service';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import { UnauthorizedException } from '@nestjs/common';

/**
 * Unit tests for AuthService with a mocked Prisma layer.
 * (E2E coverage against a real database lives in test/auth.e2e-spec.ts.)
 */
describe('AuthService', () => {
  let service: AuthService;
  let prisma: {
    user: { findUnique: jest.Mock; update: jest.Mock };
    refreshToken: { findUnique: jest.Mock; create: jest.Mock; update: jest.Mock };
    passwordResetToken: { findUnique: jest.Mock; create: jest.Mock; updateMany: jest.Mock };
    $transaction: jest.Mock;
  };

  const configValues: Record<string, string | number> = {
    JWT_ACCESS_SECRET: 'test-access-secret-at-least-32-chars-long',
    JWT_REFRESH_SECRET: 'test-refresh-secret-at-least-32-chars-long',
    JWT_ACCESS_TTL_SECONDS: 900,
    JWT_REFRESH_TTL_SECONDS: 2592000,
  };

  beforeEach(async () => {
    prisma = {
      user: { findUnique: jest.fn(), update: jest.fn() },
      refreshToken: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
      passwordResetToken: { findUnique: jest.fn(), create: jest.fn(), updateMany: jest.fn() },
      $transaction: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: PrismaService, useValue: prisma },
        {
          provide: JwtService,
          useValue: { sign: jest.fn().mockReturnValue('signed-access-token') },
        },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string, fallback?: unknown) => configValues[key] ?? fallback),
            getOrThrow: jest.fn((key: string) => {
              const value = configValues[key];
              if (value === undefined) throw new Error(`Missing ${key}`);
              return value;
            }),
          },
        },
        {
          provide: RefreshTokenService,
          useValue: {
            issue: jest.fn().mockResolvedValue({ raw: 'new-refresh-raw', familyId: 'fam-1', expiresAt: new Date() }),
            rotate: jest.fn(),
            revokeAllForUser: jest.fn(),
            revokePresented: jest.fn(),
          },
        },
        { provide: AuditService, useValue: { write: jest.fn() } },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  const activeUser = {
    id: 'user-1',
    email: 'teacher@school.local',
    passwordHash: '$argon2id$v=19$m=65536,t=3,p=4$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    role: 'TEACHER',
    firstName: 'Ada',
    lastName: 'Teacher',
    isActive: true,
    mustChangePassword: false,
    deletedAt: null,
  };

  describe('login', () => {
    it('rejects an unknown email with a generic message (no enumeration)', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      await expect(service.login({ email: 'nope@school.local', password: 'x' }, {})).rejects.toThrow(
        UnauthorizedException,
      );
      await expect(service.login({ email: 'nope@school.local', password: 'x' }, {})).rejects.toThrow(
        'Invalid email or password',
      );
    });

    it('rejects a deactivated account', async () => {
      prisma.user.findUnique.mockResolvedValue({ ...activeUser, isActive: false });
      await expect(service.login({ email: activeUser.email, password: 'x' }, {})).rejects.toThrow(
        'This account has been deactivated',
      );
    });

    it('rejects a wrong password with the same generic message', async () => {
      prisma.user.findUnique.mockResolvedValue(activeUser);
      // The stored hash is a dummy; argon2 verify will fail safely.
      await expect(service.login({ email: activeUser.email, password: 'WrongPass@123' }, {})).rejects.toThrow(
        'Invalid email or password',
      );
    });
  });

  describe('forgotPassword', () => {
    it('returns silently for an unknown email (no enumeration)', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      await expect(service.forgotPassword({ email: 'ghost@school.local' })).resolves.toBeUndefined();
      expect(prisma.passwordResetToken.create).not.toHaveBeenCalled();
    });

    it('creates a reset token for a known active user', async () => {
      prisma.user.findUnique.mockResolvedValue(activeUser);
      prisma.passwordResetToken.updateMany.mockResolvedValue({ count: 0 });
      prisma.passwordResetToken.create.mockResolvedValue({ id: 'reset-1' });
      await service.forgotPassword({ email: activeUser.email });
      expect(prisma.passwordResetToken.create).toHaveBeenCalledTimes(1);
      const args = prisma.passwordResetToken.create.mock.calls[0][0] as {
        data: { expiresAt: Date };
      };
      expect(args.data.expiresAt.getTime()).toBeGreaterThan(Date.now());
    });
  });

  describe('resetPassword', () => {
    it('rejects an unknown or expired token', async () => {
      prisma.passwordResetToken.findUnique.mockResolvedValue(null);
      await expect(service.resetPassword({ token: 'bad', password: 'NewPass@123456' })).rejects.toThrow(
        'Reset link is invalid or has expired',
      );
    });

    it('rejects an already-used token', async () => {
      prisma.passwordResetToken.findUnique.mockResolvedValue({
        id: 'reset-1',
        usedAt: new Date(),
        expiresAt: new Date(Date.now() + 1000),
        user: activeUser,
      });
      await expect(service.resetPassword({ token: 'used', password: 'NewPass@123456' })).rejects.toThrow(
        'Reset link is invalid or has expired',
      );
    });
  });
});
