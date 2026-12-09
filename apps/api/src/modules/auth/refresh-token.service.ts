import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestContext } from './auth.types';

export interface IssuedRefreshToken {
  /** Raw token — only ever sent to the client inside the httpOnly cookie. */
  raw: string;
  familyId: string;
  expiresAt: Date;
}

/**
 * Rotating refresh tokens with reuse detection (architecture §13).
 *
 * - Only the SHA-256 hash of a token is stored.
 * - Every successful refresh rotates: the old token is revoked and linked
 *   to its replacement.
 * - Presenting an already-rotated (or otherwise revoked) token is treated
 *   as theft: the whole token family is revoked and the user must log in
 *   again.
 */
@Injectable()
export class RefreshTokenService {
  private readonly logger = new Logger(RefreshTokenService.name);

  constructor(private readonly prisma: PrismaService) {}

  async issue(userId: string, ctx: RequestContext, ttlSeconds: number): Promise<IssuedRefreshToken> {
    const raw = randomBytes(64).toString('hex');
    const familyId = randomUUID();
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
    await this.prisma.refreshToken.create({
      data: {
        userId,
        tokenHash: hashToken(raw),
        familyId,
        expiresAt,
        ipAddress: ctx.ip,
        userAgent: ctx.userAgent,
      },
    });
    return { raw, familyId, expiresAt };
  }

  /**
   * Rotate a presented refresh token. Returns the replacement token.
   * @throws UnauthorizedException on unknown, expired or reused tokens.
   */
  async rotate(presentedRaw: string, ctx: RequestContext, ttlSeconds: number): Promise<IssuedRefreshToken> {
    const presentedHash = hashToken(presentedRaw);
    const stored = await this.prisma.refreshToken.findUnique({ where: { tokenHash: presentedHash } });

    if (!stored) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    if (stored.revokedAt !== null || stored.replacedById !== null) {
      // Reuse detected: a token that was already rotated is presented again.
      // Revoke the entire family — the token may have been stolen.
      await this.revokeFamily(stored.familyId);
      this.logger.warn(
        `Refresh-token reuse detected for user ${stored.userId} (family ${stored.familyId}); family revoked.`,
      );
      throw new UnauthorizedException('Refresh token reuse detected. Please log in again.');
    }

    if (stored.expiresAt.getTime() <= Date.now()) {
      await this.prisma.refreshToken.update({
        where: { id: stored.id },
        data: { revokedAt: new Date() },
      });
      throw new UnauthorizedException('Refresh token expired');
    }

    const raw = randomBytes(64).toString('hex');
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
    const replacement = await this.prisma.refreshToken.create({
      data: {
        userId: stored.userId,
        tokenHash: hashToken(raw),
        familyId: stored.familyId,
        expiresAt,
        ipAddress: ctx.ip,
        userAgent: ctx.userAgent,
      },
    });
    await this.prisma.refreshToken.update({
      where: { id: stored.id },
      data: { revokedAt: new Date(), replacedById: replacement.id },
    });
    return { raw, familyId: stored.familyId, expiresAt };
  }

  /** Revoke every token in a family (used on reuse detection and logout). */
  async revokeFamily(familyId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /** Revoke all refresh tokens for a user (password change, reset, deactivation). */
  async revokeAllForUser(userId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /** Revoke the single family a presented token belongs to (logout). */
  async revokePresented(presentedRaw: string): Promise<void> {
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(presentedRaw) },
      select: { familyId: true },
    });
    if (stored) await this.revokeFamily(stored.familyId);
  }
}

export function hashToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}
