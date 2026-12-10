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
    this.setRefreshCookie(res, refreshRaw, dto.rememberMe !== false);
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
    const { result, refreshRaw } = await this.authService.refresh(presented.value, requestContext(req));
    this.setRefreshCookie(res, refreshRaw, presented.rememberMe);
    return result;
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Log out this device (revokes the refresh-token family)' })
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.authService.logout(this.readRefreshCookie(req)?.value, requestContext(req));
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
  // httpOnly + Secure (prod) + path-scoped to the auth endpoints, so the
  // browser only sends it to /api/v1/auth/* (architecture §15).
  //
  // Phase 10 — the refresh bug. The cookie used to be SameSite=Lax, which
  // is only ever sent with same-site requests and top-level navigations.
  // The web app and the API run on different origins — on Render they are
  // different sites (sms-mohsin-school-web.onrender.com vs
  // sms-mohsin-school-api.onrender.com; onrender.com is on the Public
  // Suffix List) — so a Lax cookie was never sent with the cross-site
  // fetch to POST /auth/refresh, and was not even stored by the browser
  // in that context. Every page reload therefore looked logged-out and
  // the user landed back on the login page. Locally the bug never showed:
  // localhost:3000 → localhost:3001 is same-site, so Lax worked there.
  // Fix: in production the cookie is SameSite=None; Secure (a None cookie
  // is only accepted with Secure, and Render is HTTPS). In development
  // the default stays Lax + non-secure, which is correct for same-site
  // localhost. Both knobs are env-overridable so a cross-site local
  // setup (or a Playwright proof) can force the production behaviour:
  // REFRESH_COOKIE_SAMESITE=none|lax, REFRESH_COOKIE_SECURE=true|false.
  // No render.yaml change is needed — NODE_ENV=production already
  // selects the cross-site behaviour on Render.
  //
  // Phase 10 — "Remember me". A remembered session keeps the persistent
  // cookie (30 days, Max-Age set); an unremembered session keeps a
  // browser-session cookie (no Max-Age) that dies when the browser
  // closes. The choice is encoded in the cookie NAME, so a refresh
  // re-sets the same kind it read — no schema change is needed, and
  // logging in with the other choice clears the stale cookie.

  private refreshCookieBaseName(): string {
    return this.config.get<string>('REFRESH_COOKIE_NAME', 'sms_refresh_token');
  }

  private refreshCookieName(rememberMe: boolean): string {
    return rememberMe ? this.refreshCookieBaseName() : `${this.refreshCookieBaseName()}_session`;
  }

  private refreshCookieOptions(rememberMe: boolean): {
    httpOnly: boolean;
    secure: boolean;
    sameSite: 'lax' | 'none';
    path: string;
    maxAge?: number;
  } {
    const prefix = this.config.get<string>('API_PREFIX', '/api/v1');
    const isProd = this.config.get<string>('NODE_ENV') === 'production';
    const sameSiteRaw = this.config.get<string>('REFRESH_COOKIE_SAMESITE', isProd ? 'none' : 'lax');
    const sameSite = sameSiteRaw === 'none' ? 'none' : 'lax';
    const secureRaw = this.config.get<string>(
      'REFRESH_COOKIE_SECURE',
      isProd ? 'true' : 'false',
    );
    const secure = secureRaw === 'true';
    const options: {
      httpOnly: boolean;
      secure: boolean;
      sameSite: 'lax' | 'none';
      path: string;
      maxAge?: number;
    } = {
      httpOnly: true,
      secure,
      sameSite,
      path: `${prefix}/auth`,
    };
    // Persistent cookie only for remembered sessions; without maxAge
    // Express sets a browser-session cookie.
    if (rememberMe) {
      options.maxAge = this.config.get<number>('JWT_REFRESH_TTL_SECONDS', 2592000) * 1000;
    }
    return options;
  }

  private setRefreshCookie(res: Response, raw: string, rememberMe: boolean): void {
    res.cookie(this.refreshCookieName(rememberMe), raw, this.refreshCookieOptions(rememberMe));
    // Never leave the other kind lying around: the reader prefers the
    // persistent cookie, so a stale one would win over the fresh choice.
    res.clearCookie(this.refreshCookieName(!rememberMe), {
      ...this.refreshCookieOptions(!rememberMe),
      maxAge: 0,
    });
  }

  private clearRefreshCookie(res: Response): void {
    for (const rememberMe of [true, false]) {
      res.clearCookie(this.refreshCookieName(rememberMe), {
        ...this.refreshCookieOptions(rememberMe),
        maxAge: 0,
      });
    }
  }

  private readRefreshCookie(req: Request): { value: string; rememberMe: boolean } | undefined {
    const cookies = (req as Request & { cookies?: Record<string, string> }).cookies;
    for (const rememberMe of [true, false]) {
      const value = cookies?.[this.refreshCookieName(rememberMe)];
      if (typeof value === 'string' && value.length > 0) return { value, rememberMe };
    }
    return undefined;
  }
}

function requestContext(req: Request): RequestContext {
  const forwarded = req.headers['x-forwarded-for'];
  const ip = Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(',')[0]?.trim() ?? req.ip;
  return { ip, userAgent: req.headers['user-agent'] };
}
