import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { AuthService } from './auth.service';
import type { AuthenticatedUser, RequestContext } from './auth.types';
import { ChangePasswordDto, ForgotPasswordDto, LoginDto, ResetPasswordDto } from './dto/auth.dto';
import { ConfigService } from '@nestjs/config';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly config: ConfigService,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 900_000 } }) // 5 attempts / 15 min per IP (arch. §13)
  @ApiOperation({ summary: 'Log in with email + password' })
  @ApiResponse({ status: 200, description: 'Access token + user; refresh token set as httpOnly cookie' })
  @ApiResponse({ status: 401, description: 'Invalid credentials or deactivated account' })
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { result, refreshRaw } = await this.authService.login(dto, requestContext(req));
    this.setRefreshCookie(res, refreshRaw);
    return result;
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 900_000 } })
  @ApiCookieAuth('refresh-cookie')
  @ApiOperation({ summary: 'Rotate the refresh token and issue a new access token' })
  @ApiResponse({ status: 200, description: 'New access token; rotated refresh token set as cookie' })
  @ApiResponse({ status: 401, description: 'Invalid, expired or reused refresh token' })
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const presented = this.readRefreshCookie(req);
    if (!presented) throw new UnauthorizedException('Missing refresh token');
    const { result, refreshRaw } = await this.authService.refresh(presented, requestContext(req));
    this.setRefreshCookie(res, refreshRaw);
    return result;
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Log out this device (revokes the refresh-token family)' })
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.authService.logout(this.readRefreshCookie(req), requestContext(req));
    this.clearRefreshCookie(res);
    return { message: 'Logged out' };
  }

  @Post('logout-all')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Log out everywhere (revokes all refresh tokens for the user)' })
  async logoutAll(@CurrentUser() user: AuthenticatedUser, @Res({ passthrough: true }) res: Response) {
    await this.authService.logoutAll(user);
    this.clearRefreshCookie(res);
    return { message: 'Logged out from all devices' };
  }

  @Post('change-password')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Change password (forces re-login on all other devices)' })
  async changePassword(@CurrentUser() user: AuthenticatedUser, @Body() dto: ChangePasswordDto) {
    await this.authService.changePassword(user, dto);
    return { message: 'Password changed. Please log in again on other devices.' };
  }

  @Public()
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 900_000 } })
  @ApiOperation({ summary: 'Request a password-reset link (always returns success)' })
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    await this.authService.forgotPassword(dto);
    return { message: 'If an account exists for that email, a reset link has been sent.' };
  }

  @Public()
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 900_000 } })
  @ApiOperation({ summary: 'Reset password with a single-use token from the reset link' })
  async resetPassword(@Body() dto: ResetPasswordDto) {
    await this.authService.resetPassword(dto);
    return { message: 'Password reset. You can now log in with your new password.' };
  }

  @Get('me')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Current authenticated user' })
  me(@CurrentUser() user: AuthenticatedUser) {
    return user;
  }

  // ── Refresh cookie ────────────────────────────────────────────────────────
  // httpOnly + Secure (prod) + SameSite=Lax, scoped to the auth path so the
  // browser only sends it to auth endpoints (architecture §15).

  private refreshCookieName(): string {
    return this.config.get<string>('REFRESH_COOKIE_NAME', 'sms_refresh_token');
  }

  private refreshCookieOptions(): { httpOnly: boolean; secure: boolean; sameSite: 'lax'; path: string; maxAge: number } {
    const prefix = this.config.get<string>('API_PREFIX', '/api/v1');
    return {
      httpOnly: true,
      secure: this.config.get<string>('NODE_ENV') === 'production',
      sameSite: 'lax',
      path: `${prefix}/auth`,
      maxAge: this.config.get<number>('JWT_REFRESH_TTL_SECONDS', 2592000) * 1000,
    };
  }

  private setRefreshCookie(res: Response, raw: string): void {
    res.cookie(this.refreshCookieName(), raw, this.refreshCookieOptions());
  }

  private clearRefreshCookie(res: Response): void {
    res.clearCookie(this.refreshCookieName(), { ...this.refreshCookieOptions(), maxAge: 0 });
  }

  private readRefreshCookie(req: Request): string | undefined {
    const cookies = (req as Request & { cookies?: Record<string, string> }).cookies;
    const value = cookies?.[this.refreshCookieName()];
    return typeof value === 'string' && value.length > 0 ? value : undefined;
  }
}

function requestContext(req: Request): RequestContext {
  const forwarded = req.headers['x-forwarded-for'];
  const ip = Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(',')[0]?.trim() ?? req.ip;
  return { ip, userAgent: req.headers['user-agent'] };
}
