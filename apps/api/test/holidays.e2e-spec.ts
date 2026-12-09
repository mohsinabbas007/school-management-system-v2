/**
 * Holidays e2e tests (Phase 2 Step 4).
 *
 * Covers: no holidays seeded, admin CRUD with role checks, range
 * validation, SchoolDay sync (holiday days become non-working) and
 * restore on delete, attendance marking blocked on a holiday, and
 * holidays excluded from the monthly report's working days and
 * percentage.
 */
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

// December 2026: the 9th is a Wednesday (a working day before the holiday).
const HOLIDAY_DATE = '2026-12-09';

describe('Holidays (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let prisma: PrismaClient;
  let adminToken: string;
  let teacherToken: string;
  let yearId: string;
  let classId: string;
  let sectionId: string;
  let studentId: string;
  let holidayId: string;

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
    await prisma.$executeRaw`TRUNCATE "audit_logs", "password_reset_tokens", "refresh_tokens", "users", "school_settings", "file_objects", "holidays", "school_days", "student_attendance", "enrollments", "students", "guardians", "sections", "classes", "academic_years" RESTART IDENTITY CASCADE`;

    const year = await prisma.academicYear.create({
      data: { name: '2026-27', startDate: new Date('2026-04-01'), endDate: new Date('2027-03-31'), isCurrent: true },
    });
    yearId = year.id;
    const cls = await prisma.class.create({ data: { academicYearId: yearId, name: 'Class-1', level: 1 } });
    classId = cls.id;
    const section = await prisma.section.create({ data: { classId, name: 'A', capacity: 30 } });
    sectionId = section.id;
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
      data: { studentId, classId, sectionId, academicYearId: yearId, rollNo: 1, status: 'ACTIVE' },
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
      await prisma.$executeRaw`TRUNCATE "audit_logs", "password_reset_tokens", "refresh_tokens", "users", "school_settings", "file_objects", "holidays", "school_days", "student_attendance", "enrollments", "students", "guardians", "sections", "classes", "academic_years" RESTART IDENTITY CASCADE`;
    }
    await prisma?.$disconnect();
    await app?.close();
  });

  it('GET /holidays starts empty — no holidays are seeded', async () => {
    const res = await http.get('/api/v1/holidays').set('Authorization', `Bearer ${adminToken}`).expect(200);
    expect(res.body).toEqual([]);
  });

  it('POST validates the range and the role', async () => {
    await http
      .post('/api/v1/holidays')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Bad', type: 'PUBLIC', startDate: '2026-12-10', endDate: '2026-12-09' })
      .expect(400);
    await http
      .post('/api/v1/holidays')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Outside', type: 'PUBLIC', startDate: '2027-04-01', endDate: '2027-04-02' })
      .expect(400);
    await http
      .post('/api/v1/holidays')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ name: 'Nope', type: 'PUBLIC', startDate: HOLIDAY_DATE, endDate: HOLIDAY_DATE })
      .expect(403);
  });

  it('POST creates a holiday and syncs its days to non-working SchoolDays', async () => {
    const res = await http
      .post('/api/v1/holidays')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Eid-ul-Fitr', type: 'PUBLIC', startDate: HOLIDAY_DATE, endDate: HOLIDAY_DATE })
      .expect(201);
    holidayId = res.body.id;
    expect(res.body.name).toBe('Eid-ul-Fitr');
    expect(res.body.type).toBe('PUBLIC');
    const day = await prisma.schoolDay.findUnique({ where: { date: new Date(`${HOLIDAY_DATE}T00:00:00.000Z`) } });
    expect(day?.isWorkingDay).toBe(false);
    expect(day?.note).toBe('Eid-ul-Fitr');

    const list = await http.get('/api/v1/holidays').set('Authorization', `Bearer ${teacherToken}`).expect(200);
    expect(list.body).toHaveLength(1);
    const filtered = await http
      .get(`/api/v1/holidays?from=2026-12-01&to=2026-12-31`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(filtered.body).toHaveLength(1);
    const outside = await http
      .get(`/api/v1/holidays?from=2027-01-01&to=2027-01-31`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(outside.body).toHaveLength(0);
  });

  it('attendance marking is blocked on the holiday, naming it', async () => {
    const res = await http
      .post('/api/v1/attendance/mark')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        classId,
        sectionId,
        date: HOLIDAY_DATE,
        entries: [{ studentId, status: 'PRESENT' }],
      });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch('Eid-ul-Fitr');

    const day = await http
      .get(`/api/v1/attendance/class?classId=${classId}&sectionId=${sectionId}&date=${HOLIDAY_DATE}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(day.body.isWorkingDay).toBe(false);
    expect(day.body.holiday?.name).toBe('Eid-ul-Fitr');
  });

  it('the holiday is excluded from the monthly report working days and percentage', async () => {
    // Present on the working days either side of the holiday.
    for (const date of ['2026-12-07', '2026-12-08']) {
      await http
        .post('/api/v1/attendance/mark')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ classId, sectionId, date, entries: [{ studentId, status: 'PRESENT' }] })
        .expect(201);
    }
    const report = await http
      .get(`/api/v1/attendance/reports/monthly?academicYearId=${yearId}&classId=${classId}&sectionId=${sectionId}&year=2026&month=12`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    // December 2026 has 27 Mon–Sat working days; minus the 1 holiday = 26 working days.
    expect(report.body.workingDays).toHaveLength(26);
    expect(report.body.workingDays).not.toContain(HOLIDAY_DATE);
    const student = report.body.students[0];
    expect(student.present).toBe(2);
    expect(student.percentage).toBe(7.7);
  });

  it('PATCH moves the holiday and re-syncs; DELETE restores the days', async () => {
    const patched = await http
      .patch(`/api/v1/holidays/${holidayId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Eid-ul-Fitr (observed)', startDate: '2026-12-10', endDate: '2026-12-10' })
      .expect(200);
    expect(patched.body.name).toBe('Eid-ul-Fitr (observed)');
    const oldDay = await prisma.schoolDay.findUnique({ where: { date: new Date(`${HOLIDAY_DATE}T00:00:00.000Z`) } });
    expect(oldDay?.isWorkingDay).toBe(true);
    expect(oldDay?.note).toBeNull();
    const newDay = await prisma.schoolDay.findUnique({ where: { date: new Date('2026-12-10T00:00:00.000Z') } });
    expect(newDay?.isWorkingDay).toBe(false);
    expect(newDay?.note).toBe('Eid-ul-Fitr (observed)');

    await http.delete(`/api/v1/holidays/${holidayId}`).set('Authorization', `Bearer ${adminToken}`).expect(200);
    const restored = await prisma.schoolDay.findUnique({ where: { date: new Date('2026-12-10T00:00:00.000Z') } });
    expect(restored?.isWorkingDay).toBe(true);
    const list = await http.get('/api/v1/holidays').set('Authorization', `Bearer ${adminToken}`).expect(200);
    expect(list.body).toEqual([]);

    // Marking works again once the holiday is gone.
    await http
      .post('/api/v1/attendance/mark')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ classId, sectionId, date: '2026-12-09', entries: [{ studentId, status: 'PRESENT' }] })
      .expect(201);
  });

  it('GET /holidays/years lists the academic year', async () => {
    const res = await http.get('/api/v1/holidays/years').set('Authorization', `Bearer ${teacherToken}`).expect(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0]).toMatchObject({ name: '2026-27', isCurrent: true });
  });
});
