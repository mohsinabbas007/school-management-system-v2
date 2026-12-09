import { Test, type TestingModule } from '@nestjs/testing';
import { UnauthorizedException } from '@nestjs/common';
import { RefreshTokenService } from './refresh-token.service';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * Unit tests for refresh-token rotation and reuse detection.
 * The Prisma layer is mocked; the full flow is covered e2e in
 * test/auth.e2e-spec.ts against a real database.
 */
describe('RefreshTokenService', () => {
  let service: RefreshTokenService;
  let prisma: {
    refreshToken: {
      create: jest.Mock;
      findUnique: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
    };
  };

  beforeEach(async () => {
    prisma = {
      refreshToken: { create: jest.fn(), findUnique: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
    };
    const module: TestingModule = await Test.createTestingModule({
      providers: [RefreshTokenService, { provide: PrismaService, useValue: prisma }],
    }).compile();
    service = module.get<RefreshTokenService>(RefreshTokenService);
  });

  const storedToken = {
    id: 'tok-1',
    userId: 'user-1',
    tokenHash: 'hash-1',
    familyId: 'fam-1',
    expiresAt: new Date(Date.now() + 3_600_000),
    revokedAt: null,
    replacedById: null,
  };

  describe('rotate', () => {
    it('rejects an unknown token', async () => {
      prisma.refreshToken.findUnique.mockResolvedValue(null);
      await expect(service.rotate('unknown-raw', {}, 2592000)).rejects.toThrow(UnauthorizedException);
    });

    it('rotates a valid token and links the replacement', async () => {
      prisma.refreshToken.findUnique.mockResolvedValue(storedToken);
      prisma.refreshToken.create.mockResolvedValue({ id: 'tok-2', familyId: 'fam-1' });
      prisma.refreshToken.update.mockResolvedValue({});

      const issued = await service.rotate('valid-raw', {}, 2592000);

      expect(issued.familyId).toBe('fam-1');
      expect(issued.raw).not.toBe('valid-raw');
      expect(prisma.refreshToken.update).toHaveBeenCalledWith({
        where: { id: 'tok-1' },
        data: { revokedAt: expect.any(Date), replacedById: 'tok-2' },
      });
    });

    it('revokes the whole family when a rotated token is reused', async () => {
      const rotated = { ...storedToken, revokedAt: new Date(), replacedById: 'tok-2' };
      prisma.refreshToken.findUnique.mockResolvedValue(rotated);
      prisma.refreshToken.updateMany.mockResolvedValue({ count: 2 });

      await expect(service.rotate('old-raw', {}, 2592000)).rejects.toThrow(
        'Refresh token reuse detected. Please log in again.',
      );
      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { familyId: 'fam-1', revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
      expect(prisma.refreshToken.create).not.toHaveBeenCalled();
    });

    it('rejects an expired token and revokes it', async () => {
      prisma.refreshToken.findUnique.mockResolvedValue({
        ...storedToken,
        expiresAt: new Date(Date.now() - 1000),
      });
      await expect(service.rotate('expired-raw', {}, 2592000)).rejects.toThrow('Refresh token expired');
      expect(prisma.refreshToken.update).toHaveBeenCalledWith({
        where: { id: 'tok-1' },
        data: { revokedAt: expect.any(Date) },
      });
    });
  });

  describe('issue', () => {
    it('stores only the hash, never the raw token', async () => {
      prisma.refreshToken.create.mockResolvedValue({});
      const issued = await service.issue('user-1', {}, 2592000);
      const stored = prisma.refreshToken.create.mock.calls[0][0].data as { tokenHash: string };
      expect(stored.tokenHash).not.toContain(issued.raw);
      expect(stored.tokenHash).toHaveLength(64); // SHA-256 hex
      expect(issued.raw).toHaveLength(128); // 64 random bytes, hex
    });
  });
});
