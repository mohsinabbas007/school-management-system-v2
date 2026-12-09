/**
 * Rate-limit e2e tests — verifies the production throttling on auth routes
 * (architecture §13/§15) with the real ThrottlerGuard enabled.
 *
 * Kept in its own file because it deliberately exhausts the login limit:
 * it must run against a fresh app instance, and the e2e suite runs with
 * --runInBand so the two specs never share the test database at once.
 *
 * Prerequisites: same as auth.e2e-spec.ts (local Postgres on :5432,
 * TEST_DATABASE_URL in .env).
 */
import { execSync } from 'node:child_process';
import * as path from 'node:path';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppModule } from '../src/app.module';

process.env.JWT_ACCESS_SECRET = 'e2e-access-secret-at-least-32-chars-long';
process.env.JWT_REFRESH_SECRET = 'e2e-refresh-secret-at-least-32-chars-long';
// Throttling MUST stay on here (unlike auth.e2e-spec.ts, which disables
// it). Set explicitly: with --runInBand both specs share one worker, so
// process.env from the other file would otherwise leak in.
process.env.THROTTLE_ENABLED = 'true';
process.env.JWT_ACCESS_TTL_SECONDS = '900';
process.env.JWT_REFRESH_TTL_SECONDS = '2592000';
process.env.NODE_ENV = 'test';

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  'postgresql://sms:sms_dev_password@localhost:5432/school_management_test?schema=public';
const REPO_ROOT = path.join(__dirname, '..', '..', '..');

describe('Rate limiting (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let prisma: PrismaClient;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DATABASE_URL;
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

    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    http = request(app.getHttpServer());
  }, 120_000);

  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
    if (app) await app.close();
  });

  it('allows 5 login attempts, then returns 429 on the 6th', async () => {
    for (let i = 0; i < 5; i++) {
      await http
        .post('/api/v1/auth/login')
        .send({ email: 'ghost@school.local', password: 'Wrong@123456' })
        .expect(401);
    }
    await http
      .post('/api/v1/auth/login')
      .send({ email: 'ghost@school.local', password: 'Wrong@123456' })
      .expect(429);
  });

  it('does not throttle other routes when the login limit is exhausted', async () => {
    await http.get('/api/v1/settings/public').expect(200);
  });
});
