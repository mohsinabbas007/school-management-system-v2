/**
 * Attendance e2e tests (Module 3) — run against a real PostgreSQL database.
 *
 * Prerequisites (see README):
 *   - docker compose up postgres   (or a local Postgres on :5432)
 *   - TEST_DATABASE_URL set in .env (default: postgresql://sms:sms_dev_password@localhost:5432/school_management_test?schema=public)
 *
 * The suite seeds an academic year, classes, users and students (via the
 * real admission endpoint), then exercises: bulk marking, re-marking with
 * and without a reason (correction audit), mark-all-present, teacher
 * same-day / own-classes rules, future-date and non-enrolled rejections,
 * class roster reads, student history + parent scoping, monthly report
 * numbers, Excel/CSV export, today's summary, and the school calendar.
 */
import { execSync } from 'node:child_process';
import { Algorithm, hash } from '@node-rs/argon2';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppModule } from '../src/app.module';

process.env.JWT_ACCESS_SECRET = 'test-access-secret-that-is-long-enough';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-that-is-long-enough';
// Rate limiting is off for this suite (see auth.e2e-spec.ts for why).
process.env.THROTTLE_ENABLED = 'false';
process.env.JWT_ACCESS_TTL_SECONDS = '900';
process.env.JWT_REFRESH_TTL_SECONDS = '2592000';
process.env.NODE_ENV = 'test';

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  'postgresql://sms:sms_dev_password@localhost:5432/school_management_test?schema=public';
const REPO_ROOT = '/home/hatch/workspace/school-management-system';

const ADMIN = { email: 'admin@school.local', password: 'Admin@123456' };
const TEACHER1 = { email: 'teacher1@school.local', password: 'Teacher@123456' };
const TEACHER2 = { email: 'teacher2@school.local', password: 'Teacher@123456' };
const ACCOUNTANT = { email: 'accountant@school.local', password: 'Accountant@123456' };

const TRUNCATE_TABLES = [
  'audit_logs',
  'password_reset_tokens',
  'refresh_tokens',
  'users',
  'school_settings',
  'academic_years',
  'terms',
  'grading_scales',
  'grade_bands',
  'students',
  'guardians',
  'student_guardians',
  'enrollments',
  'classes',
  'sections',
  'subjects',
  'class_subjects',
  'student_documents',
  'file_objects',
  'import_batches',
  'student_attendance',
  'school_days',
];

/** Today in the school timezone (Asia/Riyadh), so the suite is stable near midnight UTC. */
function todayInRiyadh(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Riyadh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

describe('Attendance (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let prisma: PrismaClient;

  let adminToken: string;
  let teacher1Token: string;
  let teacher2Token: string;
  let accountantToken: string;
  let parentToken: string;

  let yearId: string;
  let grade1Id: string;
  let grade1SectionAId: string;
  let grade2Id: string;
  let grade2SectionAId: string;
  let student1Id: string;
  let student2Id: string;
  let student3Id: string;

  const today = todayInRiyadh();
  const yesterday = addDays(today, -1);

  async function createUser(
    email: string,
    password: string,
    role: 'SUPER_ADMIN' | 'TEACHER' | 'ACCOUNTANT',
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
process.env.DATABASE_URL = TEST_DATABASE_URL;
    execSync('npx prisma migrate deploy', {
      cwd: REPO_ROOT,
      env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
      stdio: 'pipe',
    });

    prisma = new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } } });
    await prisma.$executeRawUnsafe(
      `TRUNCATE ${TRUNCATE_TABLES.map((t) => `"${t}"`).join(', ')} RESTART IDENTITY CASCADE`,
    );

    const year = await prisma.academicYear.create({
      data: {
        name: '2026-27',
        startDate: new Date('2026-08-01'),
        endDate: new Date('2027-06-30'),
        isCurrent: true,
        status: 'ACTIVE',
      },
    });
    yearId = year.id;

    await createUser(ADMIN.email, ADMIN.password, 'SUPER_ADMIN');
    const teacher1 = await createUser(TEACHER1.email, TEACHER1.password, 'TEACHER');
    await createUser(TEACHER2.email, TEACHER2.password, 'TEACHER');
    await createUser(ACCOUNTANT.email, ACCOUNTANT.password, 'ACCOUNTANT');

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
    teacher1Token = await login(TEACHER1.email, TEACHER1.password);
    teacher2Token = await login(TEACHER2.email, TEACHER2.password);
    accountantToken = await login(ACCOUNTANT.email, ACCOUNTANT.password);

    // Classes: Grade 1 (sections A/B), Grade 2 (section A).
    const grade1 = await http
      .post('/api/v1/classes')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Grade 1', level: 1, sections: ['A', 'B'] })
      .expect(201);
    grade1Id = grade1.body.id as string;
    grade1SectionAId = grade1.body.sections.find((s: { name: string }) => s.name === 'A').id as string;

    const grade2 = await http
      .post('/api/v1/classes')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Grade 2', level: 2, sections: ['A'] })
      .expect(201);
    grade2Id = grade2.body.id as string;
    grade2SectionAId = grade2.body.sections[0].id as string;

    // Teacher1 is class teacher of Grade 1-A; Teacher2 teaches nothing.
    await http
      .patch(`/api/v1/classes/${grade1Id}/sections/${grade1SectionAId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ classTeacherId: teacher1.id })
      .expect(200);

    // Students: two in Grade 1-A, one in Grade 2-A. Student1's father gets a login.
    const res1 = await http
      .post('/api/v1/students')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Ayesha',
        lastName: 'Khan',
        dateOfBirth: '2019-03-12',
        gender: 'FEMALE',
        enrollment: { classId: grade1Id, sectionId: grade1SectionAId },
        guardians: [
          {
            name: 'Ahmed Khan',
            relationship: 'FATHER',
            phone: '+966 50 000 0001',
            email: 'ahmed.khan@example.com',
            isPrimary: true,
            createLogin: true,
          },
        ],
      })
      .expect(201);
    student1Id = res1.body.id as string;
    const parentPassword = res1.body.guardianLogins[0].temporaryPassword as string;
    parentToken = await login('ahmed.khan@example.com', parentPassword);

    const res2 = await http
      .post('/api/v1/students')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Bilal',
        lastName: 'Ahmed',
        dateOfBirth: '2019-04-02',
        gender: 'MALE',
        enrollment: { classId: grade1Id, sectionId: grade1SectionAId },
        guardians: [{ name: 'Sara Ahmed', relationship: 'MOTHER', phone: '+966 50 000 0002', isPrimary: true }],
      })
      .expect(201);
    student2Id = res2.body.id as string;

    const res3 = await http
      .post('/api/v1/students')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Omar',
        lastName: 'Ali',
        dateOfBirth: '2019-05-02',
        gender: 'MALE',
        enrollment: { classId: grade2Id, sectionId: grade2SectionAId },
        guardians: [{ name: 'Bilal Ali', relationship: 'FATHER', phone: '+966 50 000 0003', isPrimary: true }],
      })
      .expect(201);
    student3Id = res3.body.id as string;
  }, 120_000);

  afterAll(async () => {
    if (prisma) {
      await prisma.$executeRawUnsafe(
        `TRUNCATE ${TRUNCATE_TABLES.map((t) => `"${t}"`).join(', ')} RESTART IDENTITY CASCADE`,
      );
    }
    await prisma?.$disconnect();
    await app?.close();
  });

  // ── Marking ─────────────────────────────────────────────────────────────

  it('marks attendance for a class and reads the roster back', async () => {
    const mark = await http
      .post('/api/v1/attendance/mark')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        classId: grade1Id,
        sectionId: grade1SectionAId,
        date: today,
        entries: [
          { studentId: student1Id, status: 'PRESENT' },
          { studentId: student2Id, status: 'ABSENT', note: 'Sick' },
        ],
      })
      .expect(201);
    expect(mark.body).toMatchObject({ created: 2, updated: 0, unchanged: 0, isWorkingDay: true });

    const roster = await http
      .get(`/api/v1/attendance/class?classId=${grade1Id}&sectionId=${grade1SectionAId}&date=${today}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(roster.body.roster).toHaveLength(2);
    const s1 = roster.body.roster.find((r: { studentId: string }) => r.studentId === student1Id);
    const s2 = roster.body.roster.find((r: { studentId: string }) => r.studentId === student2Id);
    expect(s1.status).toBe('PRESENT');
    expect(s1.recordId).toBeTruthy();
    expect(s2.status).toBe('ABSENT');
    expect(s2.note).toBe('Sick');
  });

  it('rejects a future date and a student who is not enrolled in the class', async () => {
    await http
      .post('/api/v1/attendance/mark')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        classId: grade1Id,
        sectionId: grade1SectionAId,
        date: '2999-01-01',
        entries: [{ studentId: student1Id, status: 'PRESENT' }],
      })
      .expect(400);

    await http
      .post('/api/v1/attendance/mark')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        classId: grade1Id,
        sectionId: grade1SectionAId,
        date: today,
        entries: [{ studentId: student3Id, status: 'PRESENT' }],
      })
      .expect(400);
  });

  it('re-marking needs a reason, then updates and audit-logs the correction', async () => {
    await http
      .post('/api/v1/attendance/mark')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        classId: grade1Id,
        sectionId: grade1SectionAId,
        date: today,
        entries: [
          { studentId: student1Id, status: 'LATE' },
          { studentId: student2Id, status: 'PRESENT' },
        ],
      })
      .expect(400);

    const remark = await http
      .post('/api/v1/attendance/mark')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        classId: grade1Id,
        sectionId: grade1SectionAId,
        date: today,
        reason: 'First marking was entered against the wrong roster',
        entries: [
          { studentId: student1Id, status: 'LATE' },
          { studentId: student2Id, status: 'PRESENT' },
        ],
      })
      .expect(201);
    expect(remark.body).toMatchObject({ created: 0, updated: 2, unchanged: 0 });

    // Still one record per student per day, and the correction is audited.
    const count = await prisma.studentAttendance.count({
      where: { date: new Date(`${today}T00:00:00.000Z`) },
    });
    expect(count).toBe(2);
    const corrections = await prisma.auditLog.count({ where: { action: 'ATTENDANCE_CORRECTED' } });
    expect(corrections).toBe(2);
  });

  it('marks all present for a class in one call', async () => {
    const res = await http
      .post('/api/v1/attendance/mark-all-present')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ classId: grade2Id, sectionId: grade2SectionAId, date: today })
      .expect(201);
    expect(res.body).toMatchObject({ created: 1, updated: 0 });

    const roster = await http
      .get(`/api/v1/attendance/class?classId=${grade2Id}&sectionId=${grade2SectionAId}&date=${today}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(roster.body.roster[0].status).toBe('PRESENT');
  });

  // ── Teacher rules ───────────────────────────────────────────────────────

  it('a teacher may not mark a past date or another class', async () => {
    await http
      .post('/api/v1/attendance/mark')
      .set('Authorization', `Bearer ${teacher1Token}`)
      .send({
        classId: grade1Id,
        sectionId: grade1SectionAId,
        date: yesterday,
        entries: [{ studentId: student1Id, status: 'PRESENT' }],
      })
      .expect(403);

    await http
      .post('/api/v1/attendance/mark')
      .set('Authorization', `Bearer ${teacher1Token}`)
      .send({
        classId: grade2Id,
        sectionId: grade2SectionAId,
        date: today,
        entries: [{ studentId: student3Id, status: 'PRESENT' }],
      })
      .expect(403);
  });

  it('a teacher with no classes sees nothing (404 on the roster, empty today summary)', async () => {
    await http
      .get(`/api/v1/attendance/class?classId=${grade1Id}&sectionId=${grade1SectionAId}&date=${today}`)
      .set('Authorization', `Bearer ${teacher2Token}`)
      .expect(404);

    const summary = await http
      .get('/api/v1/attendance/today')
      .set('Authorization', `Bearer ${teacher2Token}`)
      .expect(200);
    expect(summary.body.byClass).toHaveLength(0);
    expect(summary.body.total).toBe(0);
  });

  it('an accountant can read but not mark', async () => {
    await http
      .get(`/api/v1/attendance/class?classId=${grade1Id}&sectionId=${grade1SectionAId}&date=${today}`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .expect(200);
    await http
      .post('/api/v1/attendance/mark')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        classId: grade1Id,
        sectionId: grade1SectionAId,
        date: today,
        entries: [{ studentId: student1Id, status: 'PRESENT' }],
      })
      .expect(403);
  });

  // ── Correction, history, reports ────────────────────────────────────────

  it('corrects a single record (reason required) and a parent sees only their own child', async () => {
    const roster = await http
      .get(`/api/v1/attendance/class?classId=${grade1Id}&sectionId=${grade1SectionAId}&date=${today}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const recordId = roster.body.roster.find(
      (r: { studentId: string }) => r.studentId === student1Id,
    ).recordId as string;

    await http
      .patch(`/api/v1/attendance/${recordId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'PRESENT' })
      .expect(400);

    const corrected = await http
      .patch(`/api/v1/attendance/${recordId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'PRESENT', reason: 'Arrived on time after all' })
      .expect(200);
    expect(corrected.body.status).toBe('PRESENT');
    expect(corrected.body.studentId).toBe(student1Id);

    const own = await http
      .get(`/api/v1/attendance/student/${student1Id}`)
      .set('Authorization', `Bearer ${parentToken}`)
      .expect(200);
    expect(own.body.summary.present).toBe(1);
    expect(own.body.records).toHaveLength(1);

    await http
      .get(`/api/v1/attendance/student/${student2Id}`)
      .set('Authorization', `Bearer ${parentToken}`)
      .expect(404);
  });

  it('reports the monthly numbers and exports them as Excel and CSV', async () => {
    const report = await http
      .get(`/api/v1/attendance/reports/monthly?classId=${grade1Id}&sectionId=${grade1SectionAId}&year=2026&month=12`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    // December 2026 has 27 Mon–Sat working days; no holidays set yet.
    expect(report.body.workingDays).toHaveLength(27);
    expect(report.body.workingDays).toContain('2026-12-25');
    const s1 = report.body.students.find((s: { studentId: string }) => s.studentId === student1Id);
    const s2 = report.body.students.find((s: { studentId: string }) => s.studentId === student2Id);
    expect(s1.present).toBe(1);
    expect(s1.days[today]).toBe('PRESENT');
    expect(s2.present).toBe(1);
    expect(s1.percentage).toBe(3.7);
    expect(s2.percentage).toBe(3.7);

    const xlsx = await http
      .get(`/api/v1/attendance/reports/monthly/export?classId=${grade1Id}&sectionId=${grade1SectionAId}&year=2026&month=12`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(xlsx.headers['content-type']).toContain('spreadsheetml.sheet');
    expect(xlsx.headers['content-disposition']).toContain('attendance-2026-12.xlsx');

    const csv = await http
      .get(`/api/v1/attendance/reports/monthly/export?classId=${grade1Id}&sectionId=${grade1SectionAId}&year=2026&month=12&format=csv`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('ADM-2026-0001');
    expect(csv.text).toContain('Attendance %');
  });

  it('summarizes today across classes', async () => {
    const summary = await http
      .get('/api/v1/attendance/today')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(summary.body.date).toBe(today);
    expect(summary.body.present).toBe(3);
    expect(summary.body.absent).toBe(0);
    expect(summary.body.total).toBe(3);
    // Every section in the year is listed, including Grade 1-B (no students yet).
    expect(summary.body.byClass).toHaveLength(3);
    const grade1A = summary.body.byClass.find(
      (c: { sectionId: string }) => c.sectionId === grade1SectionAId,
    );
    expect(grade1A.present).toBe(2);
    expect(grade1A.total).toBe(2);
    const grade1B = summary.body.byClass.find(
      (c: { sectionId: string; classId: string }) =>
        c.sectionId !== grade1SectionAId && c.classId === grade1Id,
    );
    expect(grade1B.total).toBe(0);
  });

  // ── School calendar ─────────────────────────────────────────────────────

  it('an admin can declare a holiday; a teacher cannot', async () => {
    await http
      .patch('/api/v1/attendance/school-days')
      .set('Authorization', `Bearer ${teacher1Token}`)
      .send({ date: '2026-12-25', isWorkingDay: false, note: 'Holiday' })
      .expect(403);

    const day = await http
      .patch('/api/v1/attendance/school-days')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ date: '2026-12-25', isWorkingDay: false, note: 'Winter break' })
      .expect(200);
    expect(day.body).toMatchObject({ date: '2026-12-25', isWorkingDay: false });

    const list = await http
      .get('/api/v1/attendance/school-days?from=2026-12-25&to=2026-12-25')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].note).toBe('Winter break');

    // The holiday no longer counts as a working day in the monthly report.
    const report = await http
      .get(`/api/v1/attendance/reports/monthly?classId=${grade1Id}&sectionId=${grade1SectionAId}&year=2026&month=12`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(report.body.workingDays).toHaveLength(26);
    expect(report.body.workingDays).not.toContain('2026-12-25');
  });
});
