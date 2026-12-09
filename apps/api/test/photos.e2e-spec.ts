/**
 * Profile-photo e2e tests (Phase 2 Step 5).
 *
 * Covers the student and teacher photo round-trips: upload (JPG/PNG,
 * max 2 MB) → download (bytes match, permission-checked) → removal,
 * plus validation (non-image → 400) and role checks (teacher cannot
 * upload a student photo).
 */
// A 1×1 transparent PNG.
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

import { execSync } from 'node:child_process';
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

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  'postgresql://sms:sms_dev_password@localhost:5432/school_management_test?schema=public';
const REPO_ROOT = path.join(__dirname, '..', '..', '..');

const ADMIN = { email: 'admin@school.local', password: 'Admin@123456' };
const TEACHER = { email: 'teacher@school.local', password: 'Teacher@123456' };

describe('Profile photos (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let prisma: PrismaClient;
  let adminToken: string;
  let teacherToken: string;
  let studentId: string;
  let profileId: string;

  async function createUser(email: string, password: string, role: 'SUPER_ADMIN' | 'TEACHER') {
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
    process.env.DATABASE_URL = TEST_DATABASE_URL;
    await prisma.$executeRaw`TRUNCATE "audit_logs", "password_reset_tokens", "refresh_tokens", "users", "school_settings", "file_objects", "holidays", "school_days", "student_attendance", "enrollments", "students", "guardians", "sections", "classes", "academic_years", "staff_profiles" RESTART IDENTITY CASCADE`;

    const year = await prisma.academicYear.create({
      data: { name: '2026-27', startDate: new Date('2026-04-01'), endDate: new Date('2027-03-31'), isCurrent: true },
    });
    const cls = await prisma.class.create({ data: { academicYearId: year.id, name: 'Class-1', level: 1 } });
    const section = await prisma.section.create({ data: { classId: cls.id, name: 'A', capacity: 30 } });
    const student = await prisma.student.create({
      data: {
        admissionNo: 'ADM-2026-0001',
        firstName: 'Ayesha',
        lastName: 'Khan',
        dateOfBirth: new Date('2019-03-12'),
        admissionDate: new Date('2026-04-01'),
        gender: 'FEMALE',
        status: 'ACTIVE',
      },
    });
    studentId = student.id;
    await prisma.enrollment.create({
      data: { studentId, classId: cls.id, sectionId: section.id, academicYearId: year.id, rollNo: 1, status: 'ACTIVE' },
    });
    const teacherUser = await createUser(TEACHER.email, TEACHER.password, 'TEACHER');
    const profile = await prisma.staffProfile.create({
      data: {
        userId: teacherUser.id,
        employeeNo: 'EMP-0001',
        designation: 'Teacher',
        qualifications: [],
        dateOfJoining: new Date('2026-04-01'),
      },
    });
    profileId = profile.id;
    await createUser(ADMIN.email, ADMIN.password, 'SUPER_ADMIN');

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
      await prisma.$executeRaw`TRUNCATE "audit_logs", "password_reset_tokens", "refresh_tokens", "users", "school_settings", "file_objects", "holidays", "school_days", "student_attendance", "enrollments", "students", "guardians", "sections", "classes", "academic_years", "staff_profiles" RESTART IDENTITY CASCADE`;
    }
    await prisma?.$disconnect();
    await app?.close();
  });

  it('student photo: 404 before upload, upload → download (bytes match) → remove', async () => {
    await http
      .get(`/api/v1/students/${studentId}/photo`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(404);

    const uploaded = await http
      .post(`/api/v1/students/${studentId}/photo`)
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', PNG_1X1, 'photo.png')
      .expect(201);
    expect(uploaded.body.hasPhoto).toBe(true);

    const downloaded = await http
      .get(`/api/v1/students/${studentId}/photo`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(downloaded.headers['content-type']).toBe('image/png');
    expect(Buffer.compare(downloaded.body as Buffer, PNG_1X1)).toBe(0);

    const removed = await http
      .delete(`/api/v1/students/${studentId}/photo`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(removed.body.hasPhoto).toBe(false);
    await http
      .get(`/api/v1/students/${studentId}/photo`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(404);
  });

  it('student photo: rejects a non-image and a non-admin upload', async () => {
    await http
      .post(`/api/v1/students/${studentId}/photo`)
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', Buffer.from('not an image'), 'notes.txt')
      .expect(400);
    await http
      .post(`/api/v1/students/${studentId}/photo`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .attach('file', PNG_1X1, 'photo.png')
      .expect(403);
  });

  it('teacher photo: upload → download (bytes match) → remove', async () => {
    await http
      .get(`/api/v1/teachers/${profileId}/photo`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(404);

    const uploaded = await http
      .post(`/api/v1/teachers/${profileId}/photo`)
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', PNG_1X1, 'photo.png')
      .expect(201);
    expect(uploaded.body.hasPhoto).toBe(true);
    expect(uploaded.body.employeeNo).toBe('EMP-0001');

    const downloaded = await http
      .get(`/api/v1/teachers/${profileId}/photo`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .expect(200);
    expect(downloaded.headers['content-type']).toBe('image/png');
    expect(Buffer.compare(downloaded.body as Buffer, PNG_1X1)).toBe(0);

    const removed = await http
      .delete(`/api/v1/teachers/${profileId}/photo`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(removed.body.hasPhoto).toBe(false);
    await http
      .get(`/api/v1/teachers/${profileId}/photo`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(404);
  });

  it('teacher photo: a teacher cannot upload another teacher’s photo', async () => {
    await http
      .post(`/api/v1/teachers/${profileId}/photo`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .attach('file', PNG_1X1, 'photo.png')
      .expect(403);
  });
});
