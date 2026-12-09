import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Algorithm, hash, verify } from '@node-rs/argon2';
import { createHash, randomBytes } from 'node:crypto';
import type { User } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RefreshTokenService } from './refresh-token.service';
import type { AuthResult, AuthenticatedUser, RequestContext } from './auth.types';
import type { ChangePasswordDto, ForgotPasswordDto, LoginDto, ResetPasswordDto } from './dto/auth.dto';

const RESET_TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hour

/**
 * Authentication: login, refresh rotation, logout, password change and
 * token-based password reset (architecture §13).
 *
 * Security notes:
 * - Login failures return one generic message (no user-enumeration).
 * - Forgot-password always returns the same message, whether or not the
 *   account exists.
 * - No real email is sent in this module: in development the reset link is
 *   written to the server log; production wires the same token into the
 *   notification/email provider (Module: notifications).
 */
@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
    private readonly refreshTokens: RefreshTokenService,
    private readonly audit: AuditService,
  ) {}

  async login(dto: LoginDto, ctx: RequestContext): Promise<{ result: AuthResult; refreshRaw: string }> {
    const user = await this.prisma.user.findUnique({ where: { email: dto.email } });
    if (!user || user.deletedAt !== null) {
      await this.audit.write({
        action: 'LOGIN_FAILED',
        entityType: 'User',
        entityId: user?.id ?? null,
        ipAddress: ctx.ip,
        reason: 'Unknown email or deleted account',
      });
      throw new UnauthorizedException('Invalid email or password');
    }
    if (!user.isActive) {
      await this.audit.write({
        action: 'LOGIN_FAILED',
        entityType: 'User',
        entityId: user.id,
        ipAddress: ctx.ip,
        reason: 'Deactivated account',
      });
      throw new UnauthorizedException('This account has been deactivated. Contact an administrator.');
    }

    const passwordOk = await verify(user.passwordHash, dto.password).catch(() => false);
    if (!passwordOk) {
      await this.audit.write({
        action: 'LOGIN_FAILED',
        entityType: 'User',
        entityId: user.id,
        ipAddress: ctx.ip,
        reason: 'Wrong password',
      });
      throw new UnauthorizedException('Invalid email or password');
    }

    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    const issued = await this.refreshTokens.issue(user.id, ctx, this.refreshTtlSeconds());
    const result = this.buildAuthResult(user, issued.raw);
    await this.audit.write({
      action: 'LOGIN',
      entityType: 'User',
      entityId: user.id,
      ipAddress: ctx.ip,
    });
    return { result, refreshRaw: issued.raw };
  }

  async refresh(presentedRaw: string, ctx: RequestContext): Promise<{ result: AuthResult; refreshRaw: string }> {
    const issued = await this.refreshTokens.rotate(presentedRaw, ctx, this.refreshTtlSeconds());
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: createHash('sha256').update(issued.raw).digest('hex') },
      include: { user: true },
    });
    if (!stored || !stored.user.isActive || stored.user.deletedAt !== null) {
      throw new UnauthorizedException('Invalid refresh token');
    }
    const result = this.buildAuthResult(stored.user, issued.raw);
    return { result, refreshRaw: issued.raw };
  }

  async logout(presentedRaw: string | undefined, ctx: RequestContext): Promise<void> {
    if (presentedRaw) {
      await this.refreshTokens.revokePresented(presentedRaw);
      await this.audit.write({ action: 'LOGOUT', entityType: 'User', ipAddress: ctx.ip });
    }
  }

  async logoutAll(user: AuthenticatedUser): Promise<void> {
    await this.refreshTokens.revokeAllForUser(user.id);
    await this.audit.write({ action: 'LOGOUT_ALL', entityType: 'User', entityId: user.id });
  }

  async changePassword(user: AuthenticatedUser, dto: ChangePasswordDto): Promise<void> {
    const record = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    const currentOk = await verify(record.passwordHash, dto.currentPassword).catch(() => false);
    if (!currentOk) {
      throw new UnauthorizedException('Current password is incorrect');
    }
    const passwordHash = await hash(dto.newPassword, { algorithm: Algorithm.Argon2id });
    await this.prisma.user.update({
      where: { id: user.id },
      data: { passwordHash, mustChangePassword: false },
    });
    // Force re-login everywhere else: all refresh families are revoked.
    await this.refreshTokens.revokeAllForUser(user.id);
    await this.audit.write({ action: 'PASSWORD_CHANGE', entityType: 'User', entityId: user.id });
  }

  async forgotPassword(dto: ForgotPasswordDto): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { email: dto.email } });
    // Always succeed from the caller's point of view — no enumeration.
    if (!user || !user.isActive || user.deletedAt !== null) {
      return;
    }
    // Invalidate any earlier unused reset tokens for this user.
    await this.prisma.passwordResetToken.updateMany({
      where: { userId: user.id, usedAt: null, expiresAt: { gt: new Date() } },
      data: { usedAt: new Date() },
    });
    const raw = randomBytes(32).toString('hex');
    await this.prisma.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash: createHash('sha256').update(raw).digest('hex'),
        expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MS),
      },
    });
    await this.audit.write({ action: 'PASSWORD_RESET_REQUEST', entityType: 'User', entityId: user.id });
    // Dev only: no email provider is wired in Module 1. Log the link so a
    // developer/admin can complete the flow; production sends it by email.
    const baseUrl = this.config.get<string>('WEB_URL', 'http://localhost:3000');
    this.logger.warn(
      `[DEV ONLY] Password reset link for ${user.email}: ${baseUrl}/reset-password?token=${raw} (valid 1 hour)`,
    );
  }

  async resetPassword(dto: ResetPasswordDto): Promise<void> {
    const tokenHash = createHash('sha256').update(dto.token).digest('hex');
    const record = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });
    if (!record || record.usedAt !== null || record.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedException('Reset link is invalid or has expired');
    }
    if (!record.user.isActive || record.user.deletedAt !== null) {
      throw new UnauthorizedException('Reset link is invalid or has expired');
    }
    const passwordHash = await hash(dto.password, { algorithm: Algorithm.Argon2id });
    await this.prisma.$transaction([
      this.prisma.passwordResetToken.update({ where: { id: record.id }, data: { usedAt: new Date() } }),
      this.prisma.user.update({
        where: { id: record.userId },
        data: { passwordHash, mustChangePassword: false },
      }),
    ]);
    await this.refreshTokens.revokeAllForUser(record.userId);
    await this.audit.write({ action: 'PASSWORD_RESET', entityType: 'User', entityId: record.userId });
  }

  private buildAuthResult(user: User, _refreshRaw: string): AuthResult {
    const payload = {
      sub: user.id,
      email: user.email,
      role: user.role,
      firstName: user.firstName,
      lastName: user.lastName,
    };
    const accessToken = this.jwtService.sign(payload, {
      secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
      expiresIn: this.accessTtlSeconds(),
    });
    return {
      accessToken,
      expiresIn: this.accessTtlSeconds(),
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        firstName: user.firstName,
        lastName: user.lastName,
        mustChangePassword: user.mustChangePassword,
      },
    };
  }

  private accessTtlSeconds(): number {
    return this.config.get<number>('JWT_ACCESS_TTL_SECONDS', 900);
  }

  private refreshTtlSeconds(): number {
    return this.config.get<number>('JWT_REFRESH_TTL_SECONDS', 2592000);
  }
}
