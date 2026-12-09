/**
 * Settings e2e tests (Phase 2 — Pakistan settings & school logo).
 *
 * Covers: public settings (PKR / Asia/Karachi / hasLogo), admin PATCH
 * (including the Pakistan preset values and a bad currency code),
 * role scoping (teachers get 403), logo upload/download/removal, and
 * upload validation (non-image rejected, oversized rejected).
 * Phase 3.1 — logo fallback: GET /settings/logo serves the seed asset
 * when the seeded logo file is missing from disk.
 */
import { execSync } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { Algorithm, hash } from '@node-rs/argon2';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppModule } from '../src/app.module';

process.env.JWT_ACCESS_SECRET = 'test-access-secret-e2e-only-0123456789abcdef';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-e2e-only-fedcba9876543210';
process.env.THROTTLE_ENABLED = 'false';
process.env.JWT_ACCESS_TTL_SECONDS = '900';
process.env.JWT_REFRESH_TTL_SECONDS = '2592000';
process.env.NODE_ENV = 'test';

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? '"postgresql://sms:sms_dev_password@localhost:5432/school_management_test?schema=public"';
  process.env.TEST_DATABASE_URL ??
  'postgresql://sms:sms_dev_password@localhost:5432/school_management_test?schema=public';
const REPO_ROOT = path.join(__dirname, '..', '..', '..');

// 1x1 transparent PNG.
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
);
const ADMIN = { email: 'admin@school.local', password: 'Admin@123456' };
const TEACHER = { email: 'teacher@school.local', password: 'Teacher@123456' };

describe('Settings (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let prisma: PrismaClient;
  let adminToken: string;
  let teacherToken: string;

  async function createUser(
    email: string,
    password: string,
    role: 'SUPER_ADMIN' | 'TEACHER',
  ) {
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

  async function login(email: string, password: string): Promise<string> {
    const res = await http.post('/api/v1/auth/login').send({ email, password }).expect(200);
    return res.body.accessToken as string;
  }

  beforeAll(async () => {
    execSync('npx prisma migrate deploy', {
      cwd: REPO_ROOT,
      env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
      stdio: 'pipe',
    });

    prisma = new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } } });
    // The in-process app reads DATABASE_URL from process.env, so point it
    // at the test database too (same as the other e2e suites).
    process.env.DATABASE_URL = TEST_DATABASE_URL;
    await prisma.$executeRaw`TRUNCATE "audit_logs", "password_reset_tokens", "refresh_tokens", "users", "school_settings", "file_objects" RESTART IDENTITY CASCADE`;
    await prisma.schoolSettings.create({
      data: {
        schoolName: 'Qaid E Azam Model School',
        currency: 'PKR',
        timezone: 'Asia/Karachi',
        dateFormat: 'DD/MM/YYYY',
        address: 'Main Campus Road, Lahore',
        phone: '+92 300 000 0000',
        email: 'info@school.edu.pk',
      },
    });
    await createUser(ADMIN.email, ADMIN.password, 'SUPER_ADMIN');
    await createUser(TEACHER.email, TEACHER.password, 'TEACHER');

    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    http = request(app.getHttpServer());
    adminToken = await login(ADMIN.email, ADMIN.password);
    teacherToken = await login(TEACHER.email, TEACHER.password);
  }, 120_000);

  afterAll(async () => {
    if (prisma) {
      await prisma.$executeRaw`TRUNCATE "audit_logs", "password_reset_tokens", "refresh_tokens", "users", "school_settings", "file_objects" RESTART IDENTITY CASCADE`;
    }
    await prisma?.$disconnect();
    await app?.close();
  });

  it('GET /settings/public returns the Pakistan defaults with contact details', async () => {
    const res = await http.get('/api/v1/settings/public').expect(200);
    expect(res.body.schoolName).toBe('Qaid E Azam Model School');
    expect(res.body.currency).toBe('PKR');
    expect(res.body.timezone).toBe('Asia/Karachi');
    expect(res.body.dateFormat).toBe('DD/MM/YYYY');
    expect(res.body.hasLogo).toBe(false);
    expect(res.body.address).toBe('Main Campus Road, Lahore');
    expect(res.body.phone).toBe('+92 300 000 0000');
    expect(res.body.email).toBe('info@school.edu.pk');
  });

  it('GET /settings/logo is 404 before any logo is uploaded', async () => {
    await http.get('/api/v1/settings/logo').expect(404);
  });

  it('PATCH /settings rejects a bad currency code and a teacher', async () => {
    await http
      .patch('/api/v1/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ currency: 'Rupees' })
      .expect(400);
    await http
      .patch('/api/v1/settings')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ schoolName: 'Nope' })
      .expect(403);
  });

  it('PATCH /settings applies the Pakistan preset and updates contact details', async () => {
    const res = await http
      .patch('/api/v1/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        currency: 'PKR',
        timezone: 'Asia/Karachi',
        dateFormat: 'DD/MM/YYYY',
        phone: '+92 321 111 2222',
      })
      .expect(200);
    expect(res.body.currency).toBe('PKR');
    expect(res.body.timezone).toBe('Asia/Karachi');
    expect(res.body.phone).toBe('+92 321 111 2222');
    const pub = await http.get('/api/v1/settings/public').expect(200);
    expect(pub.body.phone).toBe('+92 321 111 2222');
  });

  it('PATCH /settings stores bank details for receipts, but never exposes the IBAN publicly (Phase 7)', async () => {
    // Deliberately fake test IBAN — never the reference school's real one.
    const testIban = 'PK00TEST0000000000000000';
    const res = await http
      .patch('/api/v1/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ bankName: 'Meezan Bank', accountTitle: 'Qaid E Azam Model School', bankIban: testIban })
      .expect(200);
    expect(res.body.bankName).toBe('Meezan Bank');
    expect(res.body.accountTitle).toBe('Qaid E Azam Model School');
    expect(res.body.bankIban).toBe(testIban);

    // The public endpoint (login page, print headers) must not leak it.
    const pub = await http.get('/api/v1/settings/public').expect(200);
    expect(JSON.stringify(pub.body)).not.toContain(testIban);
    expect(pub.body.bankIban).toBeUndefined();

    // Clear it again so later tests see the empty default.
    await http
      .patch('/api/v1/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ bankName: null, accountTitle: null, bankIban: null })
      .expect(200);
  });

  it('logo upload → public download → removal round-trips', async () => {
    const upload = await http
      .post('/api/v1/settings/logo')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', TINY_PNG, { filename: 'logo.png', contentType: 'image/png' })
      .expect(201);
    expect(upload.body.hasLogo).toBe(true);

    const pub = await http.get('/api/v1/settings/public').expect(200);
    expect(pub.body.hasLogo).toBe(true);

    const logo = await http.get('/api/v1/settings/logo').expect(200);
    expect(logo.headers['content-type']).toBe('image/png');
    expect(Number(logo.headers['content-length'])).toBe(TINY_PNG.length);

    await http
      .delete('/api/v1/settings/logo')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    await http.get('/api/v1/settings/logo').expect(404);
    const pubAfter = await http.get('/api/v1/settings/public').expect(200);
    expect(pubAfter.body.hasLogo).toBe(false);
  });

  it('Phase 5 — public settings carries a logoVersion that changes when the logo changes, and logo caching is safe', async () => {
    const before = await http.get('/api/v1/settings/public').expect(200);
    expect(typeof before.body.logoVersion).toBe('number');
    expect(before.body.logoVersion).toBeGreaterThan(0);

    // Make sure the clock ticks between the reads (updatedAt has ms
    // resolution, so an upload in the same millisecond could otherwise
    // produce an identical version).
    await new Promise((resolve) => setTimeout(resolve, 10));

    await http
      .post('/api/v1/settings/logo')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', TINY_PNG, { filename: 'logo.png', contentType: 'image/png' })
      .expect(201);

    const after = await http.get('/api/v1/settings/public').expect(200);
    expect(after.body.hasLogo).toBe(true);
    expect(after.body.logoVersion).toBeGreaterThan(before.body.logoVersion);

    // Success is cacheable for a long time (the versioned URL changes
    // whenever the logo does); the 404 is never cached.
    const logo = await http.get('/api/v1/settings/logo').expect(200);
    expect(logo.headers['cache-control']).toContain('immutable');
    // Phase 5 — the logo is public branding embedded cross-origin by
    // the web, so Helmet's CORP: same-origin must be overridden here;
    // without it the browser blocks the <img> (ERR_BLOCKED_BY_RESPONSE)
    // even though curl returns 200.
    expect(logo.headers['cross-origin-resource-policy']).toBe('cross-origin');

    await http
      .delete('/api/v1/settings/logo')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const missing = await http.get('/api/v1/settings/logo').expect(404);
    expect(missing.headers['cache-control']).toBe('no-store');
  });

  it('logo upload rejects non-images and a teacher', async () => {
    await http
      .post('/api/v1/settings/logo')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', Buffer.from('%PDF-1.4 fake'), {
        filename: 'logo.pdf',
        contentType: 'application/pdf',
      })
      .expect(400);
    await http
      .post('/api/v1/settings/logo')
      .set('Authorization', `Bearer ${teacherToken}`)
      .attach('file', TINY_PNG, { filename: 'logo.png', contentType: 'image/png' })
      .expect(403);
  });

  it('Phase 3.1 — GET /settings/logo serves the seed asset when the seeded logo file is missing from disk', async () => {
    // Simulate Render's ephemeral disk: the database still points at the
    // seeded logo, but no file exists under UPLOADS_DIR for that key.
    const admin = await prisma.user.findUniqueOrThrow({ where: { email: ADMIN.email } });
    const fileObject = await prisma.fileObject.create({
      data: {
        storageKey: 'branding/e2e-fallback-school-logo.png',
        originalName: 'qaid-e-azam-model-school-logo.png',
        mimeType: 'image/png',
        sizeBytes: 356579,
        uploadedById: admin.id,
      },
    });
    const settings = await prisma.schoolSettings.findFirstOrThrow();
    await prisma.schoolSettings.update({
      where: { id: settings.id },
      data: { logoFileId: fileObject.id },
    });

    const logo = await http.get('/api/v1/settings/logo').expect(200);
    expect(logo.headers['content-type']).toBe('image/png');
    expect(Number(logo.headers['content-length'])).toBe(356579);
    // PNG magic bytes — the response is the real seed asset, not a 404 page.
    expect(Buffer.from(logo.body).subarray(0, 8)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );

    // Clean up so later suites see a logo-free state.
    await http
      .delete('/api/v1/settings/logo')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
  });

  it('Phase 4 — an uploaded logo survives the stored file being wiped (database copy)', async () => {
    const upload = await http
      .post('/api/v1/settings/logo')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', TINY_PNG, { filename: 'custom-logo.png', contentType: 'image/png' })
      .expect(201);
    expect(upload.body.hasLogo).toBe(true);

    // Simulate Render's ephemeral disk: delete the stored file. The
    // database copy must keep serving the logo anyway.
    const settings = await prisma.schoolSettings.findFirstOrThrow();
    const fileObject = await prisma.fileObject.findUniqueOrThrow({
      where: { id: settings.logoFileId as string },
    });
    await fs.unlink(path.join(__dirname, '..', 'uploads', fileObject.storageKey));

    const logo = await http.get('/api/v1/settings/logo').expect(200);
    expect(logo.headers['content-type']).toBe('image/png');
    expect(Number(logo.headers['content-length'])).toBe(TINY_PNG.length);
    expect(Buffer.from(logo.body)).toEqual(TINY_PNG);

    // The settings API never leaks the stored bytes.
    const full = await http
      .get('/api/v1/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(full.body).not.toHaveProperty('logoData');

    // Clean up.
    await http
      .delete('/api/v1/settings/logo')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    await http.get('/api/v1/settings/logo').expect(404);
  });
});
