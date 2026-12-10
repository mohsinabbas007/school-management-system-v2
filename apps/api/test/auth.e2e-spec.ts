/**
 * Auth e2e tests — run against a real PostgreSQL database.
 *
 * Prerequisites (see README):
 *   - docker compose up postgres   (or a local Postgres on :5432)
 *   - TEST_DATABASE_URL set in .env (default: school_management_test)
 *
 * The suite applies migrations, seeds a Super Admin / Teacher / Accountant,
 * and exercises: login, refresh rotation + reuse detection, RBAC denial,
 * deactivated users, password change, forgot/reset flow and logout.
 */
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as path from 'node:path';
import { Algorithm, hash } from '@node-rs/argon2';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppModule } from '../src/app.module';

process.env.JWT_ACCESS_SECRET = 'e2e-access-secret-at-least-32-chars-long';
process.env.JWT_REFRESH_SECRET = 'e2e-refresh-secret-at-least-32-chars-long';
// Rate limiting is off for this suite: it makes ~12 logins from one IP,
// far above the production limit of 5 logins / 15 min. The limit itself is
// verified by rate-limit.e2e-spec.ts (which leaves throttling enabled).
process.env.THROTTLE_ENABLED = 'false';
process.env.JWT_ACCESS_TTL_SECONDS = '900';
process.env.JWT_REFRESH_TTL_SECONDS = '2592000';
process.env.NODE_ENV = 'test';

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  'postgresql://sms:sms_dev_password@localhost:5432/school_management_test?schema=public';
const REPO_ROOT = path.join(__dirname, '..', '..', '..');

const ADMIN = { email: 'admin@school.local', password: 'Admin@123456' };
const TEACHER = { email: 'teacher@school.local', password: 'Teacher@123456' };
const ACCOUNTANT = { email: 'accountant@school.local', password: 'Accountant@123456' };

describe('Auth (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let prisma: PrismaClient;

  async function createUser(email: string, password: string, role: 'SUPER_ADMIN' | 'ADMIN' | 'ACCOUNTANT' | 'TEACHER') {
    return prisma.user.create({
      data: {
        email,
        passwordHash: await hash(password, { algorithm: Algorithm.Argon2id }),
        role,
        firstName: 'Test',
        lastName: role,
        isActive: true,
      },
    });
  }

  function refreshCookieFrom(res: { headers: Record<string, unknown> }): string | undefined {
    const setCookie = res.headers['set-cookie'];
    if (!Array.isArray(setCookie)) return undefined;
    const cookie = setCookie.find((c) => typeof c === 'string' && c.startsWith('sms_refresh_token='));
    return cookie?.split(';')[0];
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DATABASE_URL;
    // Apply Module 1 migrations to the test database.
    execSync('npx prisma migrate deploy', {
      cwd: REPO_ROOT,
      env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
      stdio: 'pipe',
    });

    prisma = new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } } });
    await prisma.$executeRaw`TRUNCATE "audit_logs", "password_reset_tokens", "refresh_tokens", "users" RESTART IDENTITY CASCADE`;
    await prisma.schoolSettings.create({
      data: { schoolName: '[School Name]', currency: 'USD', timezone: 'Asia/Riyadh' },
    });
    await createUser(ADMIN.email, ADMIN.password, 'SUPER_ADMIN');
    await createUser(TEACHER.email, TEACHER.password, 'TEACHER');
    await createUser(ACCOUNTANT.email, ACCOUNTANT.password, 'ACCOUNTANT');

    // NOTE: throttling is disabled via THROTTLE_ENABLED=false above.
    // (Overriding ThrottlerGuard does not work: APP_GUARD providers are
    // registered under the APP_GUARD token, not the guard class, so
    // overrideGuard(ThrottlerGuard) silently does nothing.)
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    // Mirror main.ts: the refresh/logout endpoints read req.cookies, which
    // only exists with the cookie-parser middleware. Without it every
    // refresh looked like a missing token (401) and logout was a no-op.
    app.use(cookieParser());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    http = request(app.getHttpServer());
  }, 120_000);

  afterAll(async () => {
    if (prisma) {
      await prisma.$executeRaw`TRUNCATE "audit_logs", "password_reset_tokens", "refresh_tokens", "users", "school_settings" RESTART IDENTITY CASCADE`;
    }
    await prisma?.$disconnect();
    await app?.close();
  });

  it('logs in the Super Admin and sets an httpOnly refresh cookie', async () => {
    const res = await http.post('/api/v1/auth/login').send(ADMIN).expect(200);
    expect(res.body.accessToken).toBeDefined();
    expect(res.body.user.email).toBe(ADMIN.email);
    expect(res.body.user.role).toBe('SUPER_ADMIN');
    const cookie = refreshCookieFrom(res);
    expect(cookie).toBeDefined();
    // refreshCookieFrom strips cookie attributes (it returns only
    // `name=value` for use as a Cookie header), so check HttpOnly on the
    // raw Set-Cookie header instead.
    expect(res.headers['set-cookie']).toBeDefined();
    expect(String(res.headers['set-cookie'])).toContain('HttpOnly');
  });

  it('rejects a wrong password with 401', async () => {
    await http.post('/api/v1/auth/login').send({ email: ADMIN.email, password: 'Wrong@123456' }).expect(401);
  });

  it('rejects an unknown email with the same 401 (no enumeration)', async () => {
    await http.post('/api/v1/auth/login').send({ email: 'ghost@school.local', password: 'Wrong@123456' }).expect(401);
  });

  it('rejects unauthenticated access to protected routes', async () => {
    await http.get('/api/v1/users').expect(401);
    await http.get('/api/v1/auth/me').expect(401);
  });

  it('denies a Teacher from listing users (RBAC, 403)', async () => {
    const login = await http.post('/api/v1/auth/login').send(TEACHER).expect(200);
    await http
      .get('/api/v1/users')
      .set('Authorization', `Bearer ${login.body.accessToken as string}`)
      .expect(403);
  });

  it('lets an Admin create a user, and that user can log in', async () => {
    const login = await http.post('/api/v1/auth/login').send(ADMIN).expect(200);
    const token = login.body.accessToken as string;
    const created = await http
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${token}`)
      .send({
        email: 'newteacher@school.local',
        password: 'NewTeacher@123456',
        role: 'TEACHER',
        firstName: 'Nadia',
        lastName: 'New',
      })
      .expect(201);
    expect(created.body.email).toBe('newteacher@school.local');
    expect(created.body.passwordHash).toBeUndefined();
    await http
      .post('/api/v1/auth/login')
      .send({ email: 'newteacher@school.local', password: 'NewTeacher@123456' })
      .expect(200);
  });

  it('rotates the refresh token, then detects reuse of the old token', async () => {
    const login = await http.post('/api/v1/auth/login').send(ACCOUNTANT).expect(200);
    const firstCookie = refreshCookieFrom(login);
    expect(firstCookie).toBeDefined();

    // First rotation succeeds and issues a new cookie.
    const rotated = await http
      .post('/api/v1/auth/refresh')
      .set('Cookie', firstCookie as string)
      .expect(200);
    const secondCookie = refreshCookieFrom(rotated);
    expect(secondCookie).toBeDefined();
    expect(secondCookie).not.toBe(firstCookie);
    expect(rotated.body.accessToken).toBeDefined();

    // Re-presenting the already-rotated token is reuse: 401...
    await http.post('/api/v1/auth/refresh').set('Cookie', firstCookie as string).expect(401);
    // ...and the whole family is revoked, so even the newest token fails.
    await http.post('/api/v1/auth/refresh').set('Cookie', secondCookie as string).expect(401);
  });

  it('rejects login for a deactivated user', async () => {
    const login = await http.post('/api/v1/auth/login').send(ADMIN).expect(200);
    const token = login.body.accessToken as string;
    const victim = await createUser('victim@school.local', 'Victim@123456', 'TEACHER');
    await http.post(`/api/v1/users/${victim.id}/deactivate`).set('Authorization', `Bearer ${token}`).expect(201);
    await http
      .post('/api/v1/auth/login')
      .send({ email: 'victim@school.local', password: 'Victim@123456' })
      .expect(401);
  });

  it('refuses to deactivate the last Super Admin', async () => {
    const login = await http.post('/api/v1/auth/login').send(ADMIN).expect(200);
    const token = login.body.accessToken as string;
    const adminRow = await prisma.user.findUniqueOrThrow({ where: { email: ADMIN.email } });
    await http
      .post(`/api/v1/users/${adminRow.id}/deactivate`)
      .set('Authorization', `Bearer ${token}`)
      .expect(400);
  });

  it('lets a Super Admin edit their own account, and refuses a self role change (Phase 3)', async () => {
    const login = await http.post('/api/v1/auth/login').send(ADMIN).expect(200);
    const token = login.body.accessToken as string;
    const adminRow = await prisma.user.findUniqueOrThrow({ where: { email: ADMIN.email } });

    // Name + phone edit sticks (the Phase 3 seed bug used to revert it).
    const edited = await http
      .patch(`/api/v1/users/${adminRow.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ firstName: 'Boss', lastName: 'Admin', phone: '+92 300 000 0099', role: 'SUPER_ADMIN' })
      .expect(200);
    expect(edited.body.firstName).toBe('Boss');
    expect(edited.body.phone).toBe('+92 300 000 0099');
    const reloaded = await prisma.user.findUniqueOrThrow({ where: { email: ADMIN.email } });
    expect(reloaded.firstName).toBe('Boss');

    // Nobody may change their own role — not even a Super Admin demoting
    // themselves (that would lock the school out of Super Admin functions).
    await http
      .patch(`/api/v1/users/${adminRow.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ role: 'ADMIN' })
      .expect(403);

    // Own password change works; the old password stops working.
    await http
      .patch(`/api/v1/users/${adminRow.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ password: 'Admin@654321' })
      .expect(200);
    await http.post('/api/v1/auth/login').send(ADMIN).expect(401);
    await http
      .post('/api/v1/auth/login')
      .send({ email: ADMIN.email, password: 'Admin@654321' })
      .expect(200);

    // Restore the seed credentials for the rest of the suite.
    const login2 = await http
      .post('/api/v1/auth/login')
      .send({ email: ADMIN.email, password: 'Admin@654321' })
      .expect(200);
    await http
      .patch(`/api/v1/users/${adminRow.id}`)
      .set('Authorization', `Bearer ${login2.body.accessToken as string}`)
      .send({ firstName: 'Super', password: ADMIN.password })
      .expect(200);
    await http.post('/api/v1/auth/login').send(ADMIN).expect(200);
  });

  it('Phase 4 — lets a Super Admin change their email, and refuses a duplicate', async () => {
    const login = await http.post('/api/v1/auth/login').send(ADMIN).expect(200);
    const token = login.body.accessToken as string;
    const adminRow = await prisma.user.findUniqueOrThrow({ where: { email: ADMIN.email } });
    const NEW_EMAIL = 'principal@school.local';

    // A duplicate address is refused.
    await http
      .patch(`/api/v1/users/${adminRow.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ email: TEACHER.email })
      .expect(409);

    // The email change sticks; the old address stops working and the new
    // one signs in with the same password.
    const edited = await http
      .patch(`/api/v1/users/${adminRow.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ email: NEW_EMAIL })
      .expect(200);
    expect(edited.body.email).toBe(NEW_EMAIL);
    const reloaded = await prisma.user.findUniqueOrThrow({ where: { email: NEW_EMAIL } });
    expect(reloaded.id).toBe(adminRow.id);
    await http.post('/api/v1/auth/login').send(ADMIN).expect(401);
    await http
      .post('/api/v1/auth/login')
      .send({ email: NEW_EMAIL, password: ADMIN.password })
      .expect(200);

    // Restore the seed email for the rest of the suite.
    const login2 = await http
      .post('/api/v1/auth/login')
      .send({ email: NEW_EMAIL, password: ADMIN.password })
      .expect(200);
    await http
      .patch(`/api/v1/users/${adminRow.id}`)
      .set('Authorization', `Bearer ${login2.body.accessToken as string}`)
      .send({ email: ADMIN.email })
      .expect(200);
    await http.post('/api/v1/auth/login').send(ADMIN).expect(200);
  });

  it('changes password and invalidates other sessions', async () => {
    const login = await http.post('/api/v1/auth/login').send(TEACHER).expect(200);
    const token = login.body.accessToken as string;
    const cookie = refreshCookieFrom(login);
    await http
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: TEACHER.password, newPassword: 'Teacher2@123456' })
      .expect(200);
    // Old refresh token no longer works.
    await http.post('/api/v1/auth/refresh').set('Cookie', cookie as string).expect(401);
    // New password works.
    await http
      .post('/api/v1/auth/login')
      .send({ email: TEACHER.email, password: 'Teacher2@123456' })
      .expect(200);
    // Restore the original password for other tests.
    const login2 = await http
      .post('/api/v1/auth/login')
      .send({ email: TEACHER.email, password: 'Teacher2@123456' })
      .expect(200);
    await http
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${login2.body.accessToken as string}`)
      .send({ currentPassword: 'Teacher2@123456', newPassword: TEACHER.password })
      .expect(200);
  });

  it('forgot-password always returns 200; reset with a valid token works', async () => {
    await http.post('/api/v1/auth/forgot-password').send({ email: 'nobody@school.local' }).expect(200);
    await http.post('/api/v1/auth/forgot-password').send({ email: TEACHER.email }).expect(200);

    // The raw token is not returned by the API (dev log only). For the test,
    // mint a token directly in the DB with a known raw value.
    const raw = 'test-reset-token-raw-value';
    const teacher = await prisma.user.findUniqueOrThrow({ where: { email: TEACHER.email } });
    await prisma.passwordResetToken.create({
      data: {
        userId: teacher.id,
        tokenHash: createHash('sha256').update(raw).digest('hex'),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    await http
      .post('/api/v1/auth/reset-password')
      .send({ token: raw, password: 'Teacher3@123456' })
      .expect(200);
    // Token is single-use.
    await http
      .post('/api/v1/auth/reset-password')
      .send({ token: raw, password: 'Teacher4@123456' })
      .expect(401);
    // New password works; restore the original.
    const login = await http
      .post('/api/v1/auth/login')
      .send({ email: TEACHER.email, password: 'Teacher3@123456' })
      .expect(200);
    await http
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${login.body.accessToken as string}`)
      .send({ currentPassword: 'Teacher3@123456', newPassword: TEACHER.password })
      .expect(200);
  });

  it('logout revokes the refresh family', async () => {
    const login = await http.post('/api/v1/auth/login').send(ACCOUNTANT).expect(200);
    const cookie = refreshCookieFrom(login);
    await http.post('/api/v1/auth/logout').set('Cookie', cookie as string).expect(200);
    await http.post('/api/v1/auth/refresh').set('Cookie', cookie as string).expect(401);
  });

  // ── Phase 10 — refresh bug + Remember me ───────────────────────────────
  // Regression for "refresh karne par Login Page par aa jata hai": the
  // browser restores its session with the refresh cookie alone (no access
  // token in memory after a reload), so a refresh with only the cookie
  // must issue a new access token that /auth/me accepts.

  function setCookieEntries(res: { headers: Record<string, unknown> }): string[] {
    const raw = res.headers['set-cookie'];
    return Array.isArray(raw) ? (raw as string[]) : [];
  }

  function cookieEntry(res: { headers: Record<string, unknown> }, name: string): string | undefined {
    return setCookieEntries(res).find((c) => c.startsWith(`${name}=`));
  }

  it('Phase 10 — restores the session from the refresh cookie alone (reload)', async () => {
    const login = await http.post('/api/v1/auth/login').send(ADMIN).expect(200);
    const cookie = refreshCookieFrom(login);
    expect(cookie).toBeDefined();

    // No Authorization header anywhere: this is exactly what the browser
    // does after a reload, when the in-memory access token is gone.
    const refreshed = await http
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie as string)
      .expect(200);
    expect(refreshed.body.accessToken).toBeDefined();
    const me = await http
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${refreshed.body.accessToken as string}`)
      .expect(200);
    expect(me.body.email).toBe(ADMIN.email);
  });

  it('Phase 10 — remembered login sets a persistent cookie (Max-Age 30 days)', async () => {
    const login = await http.post('/api/v1/auth/login').send(ADMIN).expect(200);
    const entry = cookieEntry(login, 'sms_refresh_token');
    expect(entry).toBeDefined();
    expect(entry).toContain('Max-Age=2592000');
    expect(entry).toContain('HttpOnly');
  });

  it('Phase 10 — rememberMe:false sets a session cookie (no Max-Age)', async () => {
    const login = await http
      .post('/api/v1/auth/login')
      .send({ ...ADMIN, rememberMe: false })
      .expect(200);
    const session = cookieEntry(login, 'sms_refresh_token_session');
    expect(session).toBeDefined();
    expect(session).not.toContain('Max-Age');
    // The stale persistent cookie is cleared in the same response.
    const persistent = cookieEntry(login, 'sms_refresh_token');
    expect(persistent).toBeDefined();
    expect(persistent).toContain('Expires=Thu, 01 Jan 1970');
  });

  it('Phase 10 — a session cookie refreshes as a session cookie', async () => {
    const login = await http
      .post('/api/v1/auth/login')
      .send({ ...TEACHER, rememberMe: false })
      .expect(200);
    const entries = setCookieEntries(login);
    const session = entries.find((c) => c.startsWith('sms_refresh_token_session=')) as string;
    expect(session).toBeDefined();
    const refreshed = await http
      .post('/api/v1/auth/refresh')
      .set('Cookie', session.split(';')[0] as string)
      .expect(200);
    const next = cookieEntry(refreshed, 'sms_refresh_token_session');
    expect(next).toBeDefined();
    expect(next).not.toContain('Max-Age');
    expect(refreshed.body.accessToken).toBeDefined();
  });

  it('Phase 10 — logout clears both the persistent and the session cookie', async () => {
    const login = await http
      .post('/api/v1/auth/login')
      .send({ ...ACCOUNTANT, rememberMe: false })
      .expect(200);
    const entries = setCookieEntries(login);
    const session = entries.find((c) => c.startsWith('sms_refresh_token_session=')) as string;
    const out = await http
      .post('/api/v1/auth/logout')
      .set('Cookie', session.split(';')[0] as string)
      .expect(200);
    expect(cookieEntry(out, 'sms_refresh_token')).toContain('Expires=Thu, 01 Jan 1970');
    expect(cookieEntry(out, 'sms_refresh_token_session')).toContain('Expires=Thu, 01 Jan 1970');
    await http.post('/api/v1/auth/refresh').set('Cookie', session.split(';')[0] as string).expect(401);
  });

  it('serves public branding settings without auth', async () => {
    const res = await http.get('/api/v1/settings/public').expect(200);
    expect(res.body.schoolName).toBe('[School Name]');
    expect(res.body.currency).toBe('USD');
  });
});
