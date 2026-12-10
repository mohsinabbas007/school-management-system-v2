/**
 * AuthController — refresh-cookie behaviour (Phase 10).
 *
 * The Phase 10 bug: the refresh cookie was SameSite=Lax, which a browser
 * never sends (or even stores) for a cross-site fetch. The web app and
 * the API run on different origins on Render, so every reload looked
 * logged-out. Production now defaults to SameSite=None; Secure, and
 * "Remember me" chooses between a persistent cookie and a session one.
 */
import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

describe('AuthController — refresh cookie (Phase 10)', () => {
  function configFor(values: Record<string, string | number>): ConfigService {
    return {
      get: jest.fn((key: string, fallback?: string | number) => values[key] ?? fallback),
    } as unknown as ConfigService;
  }

  function mockRes(): Response & { cookie: jest.Mock; clearCookie: jest.Mock } {
    return { cookie: jest.fn(), clearCookie: jest.fn() } as unknown as Response & {
      cookie: jest.Mock;
      clearCookie: jest.Mock;
    };
  }

  function mockReq(cookies: Record<string, string> = {}): Request {
    return { headers: {}, ip: '127.0.0.1', cookies } as unknown as Request;
  }

  const authResult = {
    result: {
      accessToken: 'access',
      expiresIn: 900,
      user: {
        id: 'u-1',
        email: 'admin@school.local',
        role: 'SUPER_ADMIN',
        firstName: 'Admin',
        lastName: 'User',
        mustChangePassword: false,
      },
    },
    refreshRaw: 'raw-refresh-token',
  };

  function controllerWith(configValues: Record<string, string | number>): {
    controller: AuthController;
    authService: jest.Mocked<AuthService>;
  } {
    const authService = {
      login: jest.fn().mockResolvedValue(authResult),
      refresh: jest.fn().mockResolvedValue(authResult),
      logout: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<AuthService>;
    const controller = new AuthController(authService, configFor(configValues));
    return { controller, authService };
  }

  it('sets SameSite=None; Secure in production (cross-site Render deploy)', async () => {
    const { controller } = controllerWith({ NODE_ENV: 'production', API_PREFIX: '/api/v1' });
    const res = mockRes();
    await controller.login(
      { email: 'admin@school.local', password: 'Admin@123456' },
      mockReq(),
      res,
    );
    expect(res.cookie).toHaveBeenCalledWith(
      'sms_refresh_token',
      'raw-refresh-token',
      expect.objectContaining({
        httpOnly: true,
        secure: true,
        sameSite: 'none',
        path: '/api/v1/auth',
        maxAge: 2592000 * 1000,
      }),
    );
    // The stale session cookie is cleared when a persistent one is set.
    expect(res.clearCookie).toHaveBeenCalledWith(
      'sms_refresh_token_session',
      expect.objectContaining({ path: '/api/v1/auth', maxAge: 0 }),
    );
  });

  it('keeps SameSite=Lax and non-secure in development (same-site localhost)', async () => {
    const { controller } = controllerWith({ NODE_ENV: 'development', API_PREFIX: '/api/v1' });
    const res = mockRes();
    await controller.login(
      { email: 'admin@school.local', password: 'Admin@123456' },
      mockReq(),
      res,
    );
    expect(res.cookie).toHaveBeenCalledWith(
      'sms_refresh_token',
      'raw-refresh-token',
      expect.objectContaining({ secure: false, sameSite: 'lax', maxAge: 2592000 * 1000 }),
    );
  });

  it('honours REFRESH_COOKIE_SAMESITE / REFRESH_COOKIE_SECURE overrides', async () => {
    const { controller } = controllerWith({
      NODE_ENV: 'development',
      API_PREFIX: '/api/v1',
      REFRESH_COOKIE_SAMESITE: 'none',
      REFRESH_COOKIE_SECURE: 'true',
    });
    const res = mockRes();
    await controller.login(
      { email: 'admin@school.local', password: 'Admin@123456' },
      mockReq(),
      res,
    );
    expect(res.cookie).toHaveBeenCalledWith(
      'sms_refresh_token',
      'raw-refresh-token',
      expect.objectContaining({ secure: true, sameSite: 'none' }),
    );
  });

  it('sets a session cookie (no Max-Age) when rememberMe is false', async () => {
    const { controller } = controllerWith({ NODE_ENV: 'development', API_PREFIX: '/api/v1' });
    const res = mockRes();
    await controller.login(
      { email: 'admin@school.local', password: 'Admin@123456', rememberMe: false },
      mockReq(),
      res,
    );
    expect(res.cookie).toHaveBeenCalledWith(
      'sms_refresh_token_session',
      'raw-refresh-token',
      expect.objectContaining({ httpOnly: true, path: '/api/v1/auth' }),
    );
    const options = res.cookie.mock.calls[0][2] as Record<string, unknown>;
    expect('maxAge' in options).toBe(false);
    expect(res.clearCookie).toHaveBeenCalledWith(
      'sms_refresh_token',
      expect.objectContaining({ maxAge: 0 }),
    );
  });

  it('refresh re-sets the same kind of cookie it read (session stays session)', async () => {
    const { controller, authService } = controllerWith({
      NODE_ENV: 'development',
      API_PREFIX: '/api/v1',
    });
    const res = mockRes();
    await controller.refresh(mockReq({ sms_refresh_token_session: 'old-raw' }), res);
    expect(authService.refresh).toHaveBeenCalledWith('old-raw', expect.anything());
    expect(res.cookie).toHaveBeenCalledWith(
      'sms_refresh_token_session',
      'raw-refresh-token',
      expect.objectContaining({ path: '/api/v1/auth' }),
    );
    expect('maxAge' in (res.cookie.mock.calls[0][2] as Record<string, unknown>)).toBe(false);
  });

  it('refresh with no cookie throws 401', async () => {
    const { controller } = controllerWith({ NODE_ENV: 'development', API_PREFIX: '/api/v1' });
    await expect(controller.refresh(mockReq(), mockRes())).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('logout revokes the presented token and clears both cookie names', async () => {
    const { controller, authService } = controllerWith({
      NODE_ENV: 'development',
      API_PREFIX: '/api/v1',
    });
    const res = mockRes();
    await controller.logout(mockReq({ sms_refresh_token_session: 'old-raw' }), res);
    expect(authService.logout).toHaveBeenCalledWith('old-raw', expect.anything());
    const cleared = res.clearCookie.mock.calls.map((c) => c[0] as string);
    expect(cleared).toContain('sms_refresh_token');
    expect(cleared).toContain('sms_refresh_token_session');
  });
});
