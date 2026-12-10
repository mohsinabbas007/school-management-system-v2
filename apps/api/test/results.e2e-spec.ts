/**
 * Results & Promotion e2e tests (Module 5) — run against a real PostgreSQL
 * database.
 *
 * Prerequisites (see README):
 *   - docker compose up postgres   (or a local Postgres on :5432)
 *   - TEST_DATABASE_URL set in .env (default: postgresql://sms:sms_dev_password@localhost:5432/school_management_test?schema=<redacted>
 *
 * The suite seeds an academic year, classes, subjects, users and students
 * (via the real admission endpoint), then exercises: exam CRUD and the
 * DRAFT → OPEN → LOCKED → PUBLISHED lifecycle (with audited unlock),
 * exam-subject setup (incl. the no-removal / no-max-change guards once
 * marks exist), mark entry (single + bulk grid save with per-row errors),
 * mark correction (audit-logged, reason required), results and rankings,
 * report-card PDFs (real %PDF bytes), student/parent visibility (only
 * published, no rankings, 404-not-403), promotion rules, preview, manual
 * override and idempotent confirm, and role scoping (teacher own classes,
 * accountant no access at all).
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
  'fee_structures',
  'fee_components',
  'discounts',
  'late_fine_rules',
  'invoices',
  'invoice_items',
  'payments',
  'receipts',
  'marks',
  'results',
  'exam_subjects',
  'exams',
  'date_sheet_rows',
  'date_sheets',
  'promotion_decisions',
  'promotion_runs',
  'promotion_rules',
];

describe('Results & Promotion (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let prisma: PrismaClient;

  let adminToken: string;
  let teacher1Token: string;
  let teacher2Token: string;
  let accountantToken: string;
  let parentToken: string;
  let studentToken: string;

  let yearId: string;
  let nextYearId: string;
  let grade1Id: string;
  let grade1SectionAId: string;
  let grade2Id: string;
  let nextGrade1Id: string;
  let nextGrade2Id: string;
  let engId: string;
  let mathId: string;
  let student1Id: string; // Ayesha Khan (Grade 1-A, parent login)
  let student2Id: string; // Bilal Ahmed (Grade 1-A, student login)
  let student3Id: string; // Daniyal Raza (Grade 1-A)
  let student4Id: string; // Omar Ali (Grade 2-A, no marks)
  let enrollment1Id: string;
  let enrollment2Id: string;
  let enrollment3Id: string;

  let examId: string;
  let ayeshaEngMarkId: string;
  let bilalEngMarkId: string;
  let runId: string;

  async function createUser(
    email: string,
    password: string,
    role: 'SUPER_ADMIN' | 'TEACHER' | 'ACCOUNTANT' | 'STUDENT',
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

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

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

    const nextYear = await prisma.academicYear.create({
      data: {
        name: '2027-28',
        startDate: new Date('2027-08-01'),
        endDate: new Date('2028-06-30'),
        isCurrent: false,
        status: 'PLANNED',
      },
    });
    nextYearId = nextYear.id;

    const scale = await prisma.gradingScale.create({ data: { name: 'Default Percentage Scale' } });
    const bands = [
      { minPercent: 90, maxPercent: 100, grade: 'A+', point: 4.0 },
      { minPercent: 80, maxPercent: 89.99, grade: 'A', point: 4.0 },
      { minPercent: 70, maxPercent: 79.99, grade: 'B', point: 3.0 },
      { minPercent: 60, maxPercent: 69.99, grade: 'C', point: 2.0 },
      { minPercent: 50, maxPercent: 59.99, grade: 'D', point: 1.0 },
      { minPercent: 40, maxPercent: 49.99, grade: 'E', point: 0.5 },
      { minPercent: 0, maxPercent: 39.99, grade: 'F', point: 0.0 },
    ];
    for (const band of bands) {
      await prisma.gradeBand.create({ data: { gradingScaleId: scale.id, ...band } });
    }

    await prisma.schoolSettings.create({
      data: {
        schoolName: '[School Name]',
        currency: 'USD',
        timezone: 'Asia/Riyadh',
        dateFormat: 'DD/MM/YYYY',
        academicYearId: year.id,
        gradingScaleId: scale.id,
        invoiceDueDays: 14,
      },
    });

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

    // Classes: Grade 1 (A/B) and Grade 2 (A) in the current year.
    const grade1 = await http
      .post('/api/v1/classes')
      .set(auth(adminToken))
      .send({ name: 'Grade 1', level: 1, sections: ['A', 'B'] })
      .expect(201);
    grade1Id = grade1.body.id as string;
    grade1SectionAId = grade1.body.sections.find((s: { name: string }) => s.name === 'A').id as string;

    const grade2 = await http
      .post('/api/v1/classes')
      .set(auth(adminToken))
      .send({ name: 'Grade 2', level: 2, sections: ['A'] })
      .expect(201);
    grade2Id = grade2.body.id as string;
    const grade2SectionAId = grade2.body.sections[0].id as string;

    // Target-year classes (created directly — there is no academic-year
    // creation endpoint yet, so the test seeds them like the seed does).
    const nextGrade1 = await prisma.class.create({
      data: { academicYearId: nextYearId, name: 'Grade 1', level: 1 },
    });
    nextGrade1Id = nextGrade1.id;
    await prisma.section.create({ data: { classId: nextGrade1Id, name: 'A', capacity: 30 } });
    const nextGrade2 = await prisma.class.create({
      data: { academicYearId: nextYearId, name: 'Grade 2', level: 2 },
    });
    nextGrade2Id = nextGrade2.id;
    await prisma.section.create({ data: { classId: nextGrade2Id, name: 'A', capacity: 30 } });

    // Teacher1 is class teacher of Grade 1-A.
    await http
      .patch(`/api/v1/classes/${grade1Id}/sections/${grade1SectionAId}`)
      .set(auth(adminToken))
      .send({ classTeacherId: teacher1.id })
      .expect(200);

    // Subjects: English (taught by Teacher1 in Grade 1) and Mathematics.
    const eng = await http
      .post('/api/v1/classes/subjects')
      .set(auth(adminToken))
      .send({ name: 'English', code: 'ENG', isCore: true })
      .expect(201);
    engId = eng.body.id as string;
    const math = await http
      .post('/api/v1/classes/subjects')
      .set(auth(adminToken))
      .send({ name: 'Mathematics', code: 'MATH', isCore: true })
      .expect(201);
    mathId = math.body.id as string;
    for (const classId of [grade1Id, grade2Id]) {
      for (const subject of [
        { subjectId: engId, teacherId: classId === grade1Id ? teacher1.id : null },
        { subjectId: mathId },
      ]) {
        await http
          .post(`/api/v1/classes/${classId}/subjects`)
          .set(auth(adminToken))
          .send({ ...subject, maxMarks: 100, passMarks: 40 })
          .expect(201);
      }
    }

    // Students: three in Grade 1-A, one in Grade 2-A.
    async function admit(
      firstName: string,
      lastName: string,
      classId: string,
      sectionId: string,
      withParent = false,
    ) {
      const res = await http
        .post('/api/v1/students')
        .set(auth(adminToken))
        .send({
          firstName,
          lastName,
          dateOfBirth: '2019-03-12',
          gender: 'FEMALE',
          enrollment: { classId, sectionId },
          guardians: withParent
            ? [
                {
                  name: 'Ahmed Khan',
                  relationship: 'FATHER',
                  phone: '+966 50 000 0001',
                  email: 'ahmed.khan@example.com',
                  isPrimary: true,
                  createLogin: true,
                },
              ]
            : [],
        })
        .expect(201);
      return res.body as { id: string; guardianLogins?: { temporaryPassword: string }[] };
    }
    const s1 = await admit('Ayesha', 'Khan', grade1Id, grade1SectionAId, true);
    student1Id = s1.id;
    parentToken = await login('ahmed.khan@example.com', s1.guardianLogins![0]!.temporaryPassword);

    const s2 = await admit('Bilal', 'Ahmed', grade1Id, grade1SectionAId);
    student2Id = s2.id;
    const bilalLogin = await createUser('bilal@student.local', 'Student@123456', 'STUDENT');
    await prisma.student.update({ where: { id: student2Id }, data: { userId: bilalLogin.id } });
    studentToken = await login('bilal@student.local', 'Student@123456');

    const s3 = await admit('Daniyal', 'Raza', grade1Id, grade1SectionAId);
    student3Id = s3.id;
    const s4 = await admit('Omar', 'Ali', grade2Id, grade2SectionAId);
    student4Id = s4.id;

    const enrolments = await prisma.enrollment.findMany({
      where: { academicYearId: yearId },
      orderBy: { student: { admissionNo: 'asc' } },
    });
    enrollment1Id = enrolments.find((e) => e.studentId === student1Id)!.id;
    enrollment2Id = enrolments.find((e) => e.studentId === student2Id)!.id;
    enrollment3Id = enrolments.find((e) => e.studentId === student3Id)!.id;
  });

  afterAll(async () => {
    await prisma?.$disconnect();
    await app?.close();
  });

  // ── Exams ─────────────────────────────────────────────────────────────

  it('creates an exam as DRAFT and validates dates', async () => {
    const bad = await http
      .post('/api/v1/results/exams')
      .set(auth(adminToken))
      .send({
        academicYearId: yearId,
        name: 'Mid-Term Examination',
        type: 'MIDTERM',
        startDate: '2026-12-12',
        endDate: '2026-12-08',
      })
      .expect(400);
    expect(bad.body.message).toMatch(/endDate must be on or after startDate/);

    const res = await http
      .post('/api/v1/results/exams')
      .set(auth(adminToken))
      .send({
        academicYearId: yearId,
        name: 'Mid-Term Examination',
        type: 'MIDTERM',
        startDate: '2026-12-08',
        endDate: '2026-12-12',
      })
      .expect(201);
    examId = res.body.id as string;
    expect(res.body.status).toBe('DRAFT');
    expect(res.body.type).toBe('MIDTERM');

    // Teachers and accountants cannot create exams.
    await http
      .post('/api/v1/results/exams')
      .set(auth(teacher1Token))
      .send({ academicYearId: yearId, name: 'X', type: 'MOCK', startDate: '2026-12-08', endDate: '2026-12-09' })
      .expect(403);
    await http
      .post('/api/v1/results/exams')
      .set(auth(accountantToken))
      .send({ academicYearId: yearId, name: 'X', type: 'MOCK', startDate: '2026-12-08', endDate: '2026-12-09' })
      .expect(403);
  });

  it('sets up exam subjects with the class-scheme max marks', async () => {
    const res = await http
      .post(`/api/v1/results/exams/${examId}/subjects`)
      .set(auth(adminToken))
      .send({ subjects: [{ subjectId: engId }, { subjectId: mathId }] })
      .expect(201);
    expect(res.body.subjects).toHaveLength(2);
    expect(res.body.subjects[0].maxMarks).toBe(100);
    expect(res.body.subjects[0].subjectCode).toBe('ENG');
  });

  // NOTE: the date-sheet block runs before the promotion tests below —
  // confirming a promotion run marks the current-year enrolments
  // PROMOTED, and the student/parent scoping below reads only ACTIVE
  // enrolments for the exam's year.

  // ── Exam Date Sheets (Phase 9) ────────────────────────────────────────
  // One timetable per exam (Mid-Term, 2026-12-08 → 2026-12-12, subjects
  // ENG + MATH). Runs after the exam tests above, so the exam and its
  // subjects already exist; the sheet is created fresh here.

  describe('Exam Date Sheets', () => {
    let sheetId: string;
    let invigilatorId: string;
    let artId: string;
    let rowId: string;

    const row = (overrides: Record<string, unknown> = {}) => ({
      classId: grade1Id,
      subjectId: engId,
      date: '2026-12-08',
      startTime: '09:00',
      endTime: '11:00',
      room: 'Room 1',
      ...overrides,
    });

    it('returns 404 while the exam has no date sheet', async () => {
      await http.get(`/api/v1/results/exams/${examId}/date-sheet`).set(auth(adminToken)).expect(404);
    });

    it('refuses sheet creation for teachers and accountants', async () => {
      await http.post(`/api/v1/results/exams/${examId}/date-sheet`).set(auth(teacher1Token)).expect(403);
      await http.post(`/api/v1/results/exams/${examId}/date-sheet`).set(auth(accountantToken)).expect(403);
    });

    it('creates the sheet as DRAFT and refuses a second one', async () => {
      const res = await http
        .post(`/api/v1/results/exams/${examId}/date-sheet`)
        .set(auth(adminToken))
        .expect(201);
      sheetId = res.body.id as string;
      expect(res.body.status).toBe('DRAFT');
      expect(res.body.rows).toEqual([]);
      await http.post(`/api/v1/results/exams/${examId}/date-sheet`).set(auth(adminToken)).expect(409);
    });

    it('refuses to publish an empty sheet', async () => {
      const res = await http
        .post(`/api/v1/results/exams/${examId}/date-sheet/publish`)
        .set(auth(adminToken))
        .expect(400);
      expect(res.body.message).toMatch(/at least one row/);
    });

    it('validates rows (date window, times, exam subjects, duplicates, overlap)', async () => {
      // Date outside the exam window.
      await http
        .post(`/api/v1/results/exams/${examId}/date-sheet/rows`)
        .set(auth(adminToken))
        .send(row({ date: '2026-12-20' }))
        .expect(400);
      // End time not after start time.
      await http
        .post(`/api/v1/results/exams/${examId}/date-sheet/rows`)
        .set(auth(adminToken))
        .send(row({ startTime: '11:00', endTime: '09:00' }))
        .expect(400);
      // Subject that is not part of the exam.
      const art = await http
        .post('/api/v1/classes/subjects')
        .set(auth(adminToken))
        .send({ name: 'Art', code: 'ART', isCore: false })
        .expect(201);
      artId = art.body.id as string;
      await http
        .post(`/api/v1/results/exams/${examId}/date-sheet/rows`)
        .set(auth(adminToken))
        .send(row({ subjectId: artId }))
        .expect(400);
      // Class from another academic year.
      await http
        .post(`/api/v1/results/exams/${examId}/date-sheet/rows`)
        .set(auth(adminToken))
        .send(row({ classId: nextGrade1Id }))
        .expect(400);

      // A valid row, then a duplicate (same class + subject) and an
      // overlapping row (same class + day, 10:00–12:00 vs 09:00–11:00).
      const created = await http
        .post(`/api/v1/results/exams/${examId}/date-sheet/rows`)
        .set(auth(adminToken))
        .send(row())
        .expect(201);
      expect(created.body.rows).toHaveLength(1);
      rowId = created.body.rows[0].id as string;
      expect(created.body.rows[0].room).toBe('Room 1');
      await http
        .post(`/api/v1/results/exams/${examId}/date-sheet/rows`)
        .set(auth(adminToken))
        .send(row())
        .expect(409);
      const overlap = await http
        .post(`/api/v1/results/exams/${examId}/date-sheet/rows`)
        .set(auth(adminToken))
        .send(row({ subjectId: mathId, startTime: '10:00', endTime: '12:00' }))
        .expect(400);
      expect(overlap.body.message).toMatch(/overlap/);
      // …but a back-to-back paper on the same day is allowed.
      const second = await http
        .post(`/api/v1/results/exams/${examId}/date-sheet/rows`)
        .set(auth(adminToken))
        .send(row({ subjectId: mathId, startTime: '11:00', endTime: '13:00' }))
        .expect(201);
      expect(second.body.rows).toHaveLength(2);
    });

    it('stores an invigilator and edits + deletes rows', async () => {
      const teacher1 = await prisma.user.findUnique({ where: { email: TEACHER1.email } });
      const profile = await prisma.staffProfile.create({
        data: {
          userId: teacher1!.id,
          employeeNo: 'EMP-T1',
          designation: 'Teacher',
          dateOfJoining: new Date('2026-08-01'),
          status: 'ACTIVE',
        },
      });
      invigilatorId = profile.id;

      const updated = await http
        .patch(`/api/v1/results/exams/${examId}/date-sheet/rows/${rowId}`)
        .set(auth(adminToken))
        .send({ room: 'Hall A', invigilatorId })
        .expect(200);
      const edited = updated.body.rows.find((r: { id: string }) => r.id === rowId);
      expect(edited.room).toBe('Hall A');
      expect(edited.invigilatorId).toBe(invigilatorId);
      expect(edited.invigilatorName).toMatch(/Test/);

      // Deleting a row removes it; the sheet keeps the other row.
      const afterDelete = await http
        .delete(`/api/v1/results/exams/${examId}/date-sheet/rows/${rowId}`)
        .set(auth(adminToken))
        .expect(200);
      expect(afterDelete.body.rows).toHaveLength(1);
      expect(afterDelete.body.rows[0].subjectId).toBe(mathId);
    });

    it('hides the DRAFT sheet from students and parents (404, not 403)', async () => {
      await http.get(`/api/v1/results/exams/${examId}/date-sheet`).set(auth(studentToken)).expect(404);
      await http.get(`/api/v1/results/exams/${examId}/date-sheet`).set(auth(parentToken)).expect(404);
      // Accountants have no access to date sheets at all.
      await http.get(`/api/v1/results/exams/${examId}/date-sheet`).set(auth(accountantToken)).expect(403);
    });

    it('publishes the sheet and scopes it per role', async () => {
      const published = await http
        .post(`/api/v1/results/exams/${examId}/date-sheet/publish`)
        .set(auth(adminToken))
        .expect(201);
      expect(published.body.status).toBe('PUBLISHED');
      const audit = await prisma.auditLog.findFirst({ where: { action: 'DATE_SHEET_PUBLISHED', entityId: sheetId } });
      expect(audit).not.toBeNull();

      // Admin sees everything.
      const adminView = await http
        .get(`/api/v1/results/exams/${examId}/date-sheet`)
        .set(auth(adminToken))
        .expect(200);
      expect(adminView.body.rows).toHaveLength(1);

      // Teacher1 (class teacher of Grade 1-A) sees the Grade 1 row;
      // Teacher2 (no classes) sees an empty sheet.
      const t1 = await http
        .get(`/api/v1/results/exams/${examId}/date-sheet`)
        .set(auth(teacher1Token))
        .expect(200);
      expect(t1.body.rows).toHaveLength(1);
      const t2 = await http
        .get(`/api/v1/results/exams/${examId}/date-sheet`)
        .set(auth(teacher2Token))
        .expect(200);
      expect(t2.body.rows).toHaveLength(0);

      // Student (Bilal, Grade 1-A) and parent (Ayesha's father, Grade 1-A)
      // see only their own class's rows.
      const studentView = await http
        .get(`/api/v1/results/exams/${examId}/date-sheet`)
        .set(auth(studentToken))
        .expect(200);
      expect(studentView.body.rows).toHaveLength(1);
      expect(studentView.body.rows[0].classId).toBe(grade1Id);
      const parentView = await http
        .get(`/api/v1/results/exams/${examId}/date-sheet`)
        .set(auth(parentToken))
        .expect(200);
      expect(parentView.body.rows).toHaveLength(1);
      expect(parentView.body.rows[0].classId).toBe(grade1Id);
    });

    it('refuses to delete a PUBLISHED sheet, then unpublishes and deletes it', async () => {
      await http.delete(`/api/v1/results/exams/${examId}/date-sheet`).set(auth(adminToken)).expect(400);
      const unpublished = await http
        .post(`/api/v1/results/exams/${examId}/date-sheet/unpublish`)
        .set(auth(adminToken))
        .expect(201);
      expect(unpublished.body.status).toBe('DRAFT');
      await http.delete(`/api/v1/results/exams/${examId}/date-sheet`).set(auth(adminToken)).expect(200);
      await http.get(`/api/v1/results/exams/${examId}/date-sheet`).set(auth(adminToken)).expect(404);
    });
  });

  it('refuses mark entry while the exam is a draft', async () => {
    await http
      .post(`/api/v1/results/exams/${examId}/marks/bulk`)
      .set(auth(adminToken))
      .send({
        classId: grade1Id,
        subjectId: engId,
        entries: [{ enrollmentId: enrollment1Id, marksObtained: 90 }],
      })
      .expect(400);
  });

  it('opens the exam and lists it', async () => {
    const opened = await http.post(`/api/v1/results/exams/${examId}/open`).set(auth(adminToken)).expect(201);
    expect(opened.body.status).toBe('OPEN');
    const list = await http.get('/api/v1/results/exams').set(auth(adminToken)).expect(200);
    expect(list.body.some((e: { id: string }) => e.id === examId)).toBe(true);
    // Accountants cannot list exams.
    await http.get('/api/v1/results/exams').set(auth(accountantToken)).expect(403);
  });

  // ── Mark entry ────────────────────────────────────────────────────────

  it('returns the mark-entry grid for the teacher', async () => {
    const res = await http
      .get(`/api/v1/results/exams/${examId}/marks?classId=${grade1Id}&subjectId=${engId}&sectionId=${grade1SectionAId}`)
      .set(auth(teacher1Token))
      .expect(200);
    expect(res.body.rows).toHaveLength(3);
    expect(res.body.rows[0].mark).toBeNull();
    // Teacher2 teaches nothing in Grade 1.
    await http
      .get(`/api/v1/results/exams/${examId}/marks?classId=${grade1Id}&subjectId=${engId}`)
      .set(auth(teacher2Token))
      .expect(403);
  });

  it('saves a bulk grid with per-row errors for invalid rows', async () => {
    const res = await http
      .post(`/api/v1/results/exams/${examId}/marks/bulk`)
      .set(auth(teacher1Token))
      .send({
        classId: grade1Id,
        subjectId: engId,
        entries: [
          { enrollmentId: enrollment1Id, marksObtained: 92 },
          { enrollmentId: enrollment2Id, marksObtained: 38 },
          { enrollmentId: enrollment3Id, marksObtained: 28 },
          { enrollmentId: '00000000-0000-0000-0000-000000000000', marksObtained: 80 },
          { enrollmentId: enrollment1Id, marksObtained: 95 },
        ],
      })
      .expect(201);
    expect(res.body.created).toBe(3);
    expect(res.body.updated).toBe(0);
    expect(res.body.errors).toHaveLength(2);
    expect(res.body.errors.map((e: { message: string }) => e.message).join(' | ')).toMatch(
      /not enrolled|Duplicate row/,
    );

    // Over-max and absent-with-marks are per-row errors too.
    const overMax = await http
      .post(`/api/v1/results/exams/${examId}/marks/bulk`)
      .set(auth(teacher1Token))
      .send({
        classId: grade1Id,
        subjectId: engId,
        entries: [{ enrollmentId: enrollment1Id, marksObtained: 150 }],
      })
      .expect(201);
    expect(overMax.body.created).toBe(0);
    expect(overMax.body.errors[0].message).toMatch(/cannot exceed the max of 100/);

    const absent = await http
      .post(`/api/v1/results/exams/${examId}/marks/bulk`)
      .set(auth(teacher1Token))
      .send({
        classId: grade1Id,
        subjectId: engId,
        entries: [{ enrollmentId: enrollment3Id, marksObtained: 50, isAbsent: true }],
      })
      .expect(201);
    expect(absent.body.created).toBe(0);
    expect(absent.body.errors[0].message).toMatch(/absent student must have 0 marks/);

    // A teacher with no access to the class cannot enter marks.
    await http
      .post(`/api/v1/results/exams/${examId}/marks/bulk`)
      .set(auth(teacher2Token))
      .send({
        classId: grade1Id,
        subjectId: engId,
        entries: [{ enrollmentId: enrollment1Id, marksObtained: 10 }],
      })
      .expect(403);
    await http
      .post(`/api/v1/results/exams/${examId}/marks/bulk`)
      .set(auth(accountantToken))
      .send({
        classId: grade1Id,
        subjectId: engId,
        entries: [{ enrollmentId: enrollment1Id, marksObtained: 10 }],
      })
      .expect(403);
  });

  it('saves the second subject and guards subject setup once marks exist', async () => {
    const math = await http
      .post(`/api/v1/results/exams/${examId}/marks/bulk`)
      .set(auth(adminToken))
      .send({
        classId: grade1Id,
        subjectId: mathId,
        entries: [
          { enrollmentId: enrollment1Id, marksObtained: 88 },
          { enrollmentId: enrollment2Id, marksObtained: 40 },
          { enrollmentId: enrollment3Id, marksObtained: 32 },
        ],
      })
      .expect(201);
    expect(math.body.created).toBe(3);

    // Cannot remove a subject that has marks, or change its max marks.
    await http
      .post(`/api/v1/results/exams/${examId}/subjects`)
      .set(auth(adminToken))
      .send({ subjects: [{ subjectId: mathId }] })
      .expect(400);
    await http
      .post(`/api/v1/results/exams/${examId}/subjects`)
      .set(auth(adminToken))
      .send({ subjects: [{ subjectId: engId, maxMarks: 50 }, { subjectId: mathId }] })
      .expect(400);
  });

  // ── Corrections & results ─────────────────────────────────────────────

  it('corrects a mark with a reason and audits it', async () => {
    const grid = await http
      .get(`/api/v1/results/exams/${examId}/marks?classId=${grade1Id}&subjectId=${engId}`)
      .set(auth(adminToken))
      .expect(200);
    const bilalRow = grid.body.rows.find((r: { studentId: string }) => r.studentId === student2Id);
    bilalEngMarkId = bilalRow.mark.id as string;
    const ayeshaRow = grid.body.rows.find((r: { studentId: string }) => r.studentId === student1Id);
    ayeshaEngMarkId = ayeshaRow.mark.id as string;

    // No reason → 400 (DTO validation).
    await http
      .patch(`/api/v1/results/marks/${bilalEngMarkId}`)
      .set(auth(teacher1Token))
      .send({ marksObtained: 36 })
      .expect(400);

    const corrected = await http
      .patch(`/api/v1/results/marks/${bilalEngMarkId}`)
      .set(auth(teacher1Token))
      .send({ marksObtained: 36, reason: 'Rechecked — 2 marks missed' })
      .expect(200);
    expect(corrected.body.marksObtained).toBe(36);

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'MARK_CORRECTED', entityId: bilalEngMarkId },
    });
    expect(audit).not.toBeNull();
    expect(audit!.reason).toBe('Rechecked — 2 marks missed');
    expect((audit!.before as { marksObtained: number }).marksObtained).toBe(38);
    expect((audit!.after as { marksObtained: number }).marksObtained).toBe(36);

    // Teacher2 cannot correct a mark in a class they do not teach.
    await http
      .patch(`/api/v1/results/marks/${ayeshaEngMarkId}`)
      .set(auth(teacher2Token))
      .send({ marksObtained: 10, reason: 'Trying anyway' })
      .expect(403);
  });

  it('computes results with standard competition ranking', async () => {
    const res = await http
      .get(`/api/v1/results/exams/${examId}/results?classId=${grade1Id}`)
      .set(auth(adminToken))
      .expect(200);
    expect(res.body.results).toHaveLength(3);
    type ClassResultRow = {
      firstName: string;
      percent: number;
      grade: string;
      positionInClass: number;
      totalObtained: number;
    };
    const [first, second, third] = res.body.results as [ClassResultRow, ClassResultRow, ClassResultRow];
    expect(first.firstName).toBe('Ayesha');
    expect(first.percent).toBe(90);
    expect(first.grade).toBe('A+');
    expect(first.positionInClass).toBe(1);
    expect(first.totalObtained).toBe(180);
    expect(second.firstName).toBe('Bilal');
    expect(second.percent).toBe(38);
    expect(second.grade).toBe('F');
    expect(second.positionInClass).toBe(2);
    expect(third.firstName).toBe('Daniyal');
    expect(third.percent).toBe(30);
    expect(third.positionInClass).toBe(3);
    expect(res.body.averagePercent).toBe(52.67);
    expect(res.body.passCount).toBe(1);
    expect(res.body.failCount).toBe(2);
    // Teacher2 cannot read another class's results (404, not 403).
    await http
      .get(`/api/v1/results/exams/${examId}/results?classId=${grade1Id}`)
      .set(auth(teacher2Token))
      .expect(404);
    // Accountants have no access to results.
    await http
      .get(`/api/v1/results/exams/${examId}/results?classId=${grade1Id}`)
      .set(auth(accountantToken))
      .expect(403);
  });

  it('hides unpublished results from students and parents', async () => {
    const parent = await http.get(`/api/v1/results/students/${student1Id}`).set(auth(parentToken)).expect(200);
    expect(parent.body).toHaveLength(0);
    const student = await http.get(`/api/v1/results/students/${student2Id}`).set(auth(studentToken)).expect(200);
    expect(student.body).toHaveLength(0);
    // Staff see the draft results.
    const admin = await http.get(`/api/v1/results/students/${student1Id}`).set(auth(adminToken)).expect(200);
    expect(admin.body).toHaveLength(1);
    expect(admin.body[0].percent).toBe(90);
  });

  // ── Publish & report cards ────────────────────────────────────────────

  it('publishes the exam and shows results to students and parents (without rankings)', async () => {
    const published = await http.post(`/api/v1/results/exams/${examId}/publish`).set(auth(adminToken)).expect(201);
    expect(published.body.status).toBe('PUBLISHED');

    const parent = await http.get(`/api/v1/results/students/${student1Id}`).set(auth(parentToken)).expect(200);
    expect(parent.body).toHaveLength(1);
    expect(parent.body[0].percent).toBe(90);
    expect(parent.body[0].positionInClass).toBeNull();
    expect(parent.body[0].subjects).toHaveLength(2);

    const student = await http.get(`/api/v1/results/students/${student2Id}`).set(auth(studentToken)).expect(200);
    expect(student.body).toHaveLength(1);
    expect(student.body[0].positionInClass).toBeNull();

    // A parent asking for another child gets 404, not 403.
    await http.get(`/api/v1/results/students/${student4Id}`).set(auth(parentToken)).expect(404);
    // A student asking for another student gets 404.
    await http.get(`/api/v1/results/students/${student1Id}`).set(auth(studentToken)).expect(404);
    // Accountants still have no access.
    await http.get(`/api/v1/results/students/${student1Id}`).set(auth(accountantToken)).expect(403);
  });

  it('downloads a real report-card PDF', async () => {
    const adminPdf = await http
      .get(`/api/v1/results/exams/${examId}/report-cards/${student1Id}`)
      .set(auth(adminToken))
      .expect(200)
      .expect('Content-Type', /application\/pdf/);
    expect(adminPdf.body.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(adminPdf.body.length).toBeGreaterThan(1000);

    // The stored file is linked to the result and reused on a second download.
    const result = await prisma.result.findFirst({ where: { examId, enrollmentId: enrollment1Id } });
    expect(result!.reportCardFileId).not.toBeNull();
    const second = await http
      .get(`/api/v1/results/exams/${examId}/report-cards/${student1Id}`)
      .set(auth(adminToken))
      .expect(200);
    expect(second.body.length).toBe(adminPdf.body.length);

    // A parent downloads their own child's card; another child's is 404.
    const parentPdf = await http
      .get(`/api/v1/results/exams/${examId}/report-cards/${student1Id}`)
      .set(auth(parentToken))
      .expect(200);
    expect(parentPdf.body.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    await http
      .get(`/api/v1/results/exams/${examId}/report-cards/${student4Id}`)
      .set(auth(parentToken))
      .expect(404);

    // A student with no result in the exam has no report card.
    await http
      .get(`/api/v1/results/exams/${examId}/report-cards/${student4Id}`)
      .set(auth(adminToken))
      .expect(404);
  });

  // ── Phase 8: previous term + final result ─────────────────────────────

  it('shows the previous-term summary on a Term 2 card and the final result with both terms', async () => {
    // Terms are created directly — there is no terms endpoint yet.
    const term1 = await prisma.term.create({
      data: {
        academicYearId: yearId,
        name: 'Term 1',
        sequence: 1,
        startDate: new Date('2026-08-01'),
        endDate: new Date('2026-11-30'),
      },
    });
    const term2 = await prisma.term.create({
      data: {
        academicYearId: yearId,
        name: 'Term 2',
        sequence: 2,
        startDate: new Date('2026-12-01'),
        endDate: new Date('2027-03-31'),
      },
    });

    async function makeTermExam(name: string, termId: string, engMarks: number, mathMarks: number) {
      const exam = await http
        .post('/api/v1/results/exams')
        .set(auth(adminToken))
        .send({
          academicYearId: yearId,
          termId,
          name,
          type: 'MIDTERM',
          startDate: '2026-12-08',
          endDate: '2026-12-12',
        })
        .expect(201);
      const id = exam.body.id as string;
      await http
        .post(`/api/v1/results/exams/${id}/subjects`)
        .set(auth(adminToken))
        .send({ subjects: [{ subjectId: engId }, { subjectId: mathId }] })
        .expect(201);
      await http.post(`/api/v1/results/exams/${id}/open`).set(auth(adminToken)).expect(201);
      for (const [subjectId, marks] of [
        [engId, engMarks],
        [mathId, mathMarks],
      ] as const) {
        await http
          .post(`/api/v1/results/exams/${id}/marks/bulk`)
          .set(auth(adminToken))
          .send({
            classId: grade1Id,
            subjectId,
            entries: [{ enrollmentId: enrollment1Id, marksObtained: marks }],
          })
          .expect(201);
      }
      await http.post(`/api/v1/results/exams/${id}/publish`).set(auth(adminToken)).expect(201);
      return id;
    }

    // Term 1: 80 + 70 = 150/200 = 75% (B). Term 2: 90 + 90 = 180/200 = 90% (A+).
    const term1ExamId = await makeTermExam('First Term Examination', term1.id, 80, 70);
    const term2ExamId = await makeTermExam('Second Term Examination', term2.id, 90, 90);

    // The Term 2 report card carries the Term 1 summary; the Term 1 card has none.
    const term2Card = await http
      .get(`/api/v1/results/students/${student1Id}/report-card?examId=${term2ExamId}`)
      .set(auth(adminToken))
      .expect(200);
    expect(term2Card.body.previousTerm).toMatchObject({
      termName: 'Term 1',
      examName: 'First Term Examination',
      totalObtained: 150,
      totalMax: 200,
      percent: 75,
      grade: 'B',
    });
    const term1Card = await http
      .get(`/api/v1/results/students/${student1Id}/report-card?examId=${term1ExamId}`)
      .set(auth(adminToken))
      .expect(200);
    expect(term1Card.body.previousTerm).toBeNull();

    // Final result: both terms, plus the overall by aggregate marks.
    // The earlier term-less exam (180/200) counts toward the overall only,
    // so the overall is (150 + 180 + 180) / 600 = 85% (A).
    const final = await http
      .get(`/api/v1/results/students/${student1Id}/final-result`)
      .set(auth(adminToken))
      .expect(200);
    expect(final.body.student.firstName).toBe('Ayesha');
    expect(final.body.student.lastName).toBe('Khan');
    expect(final.body.terms).toHaveLength(2);
    expect(final.body.terms[0]).toMatchObject({
      termName: 'Term 1',
      totalObtained: 150,
      totalMax: 200,
      percent: 75,
      grade: 'B',
    });
    expect(final.body.terms[1]).toMatchObject({
      termName: 'Term 2',
      totalObtained: 180,
      totalMax: 200,
      percent: 90,
      grade: 'A+',
    });
    expect(final.body.overall).toMatchObject({ totalObtained: 510, totalMax: 600, percent: 85, grade: 'A' });

    // A parent sees their own child's final result; another child is 404.
    const parentFinal = await http
      .get(`/api/v1/results/students/${student1Id}/final-result`)
      .set(auth(parentToken))
      .expect(200);
    expect(parentFinal.body.overall.percent).toBe(85);
    await http.get(`/api/v1/results/students/${student4Id}/final-result`).set(auth(parentToken)).expect(404);
    // Accountants have no access to results.
    await http.get(`/api/v1/results/students/${student1Id}/final-result`).set(auth(accountantToken)).expect(403);
  });

  // ── Exam lifecycle: lock / unlock ─────────────────────────────────────

  it('locks an exam, refuses marks, and unlocks only with a reason', async () => {
    const draft = await http
      .post('/api/v1/results/exams')
      .set(auth(adminToken))
      .send({ academicYearId: yearId, name: 'Class Test 1', type: 'CLASS_TEST', startDate: '2026-12-08', endDate: '2026-12-08' })
      .expect(201);
    const exam2Id = draft.body.id as string;
    await http.post(`/api/v1/results/exams/${exam2Id}/subjects`).set(auth(adminToken)).send({ subjects: [{ subjectId: engId }] }).expect(201);
    await http.post(`/api/v1/results/exams/${exam2Id}/open`).set(auth(adminToken)).expect(201);
    await http.post(`/api/v1/results/exams/${exam2Id}/lock`).set(auth(adminToken)).expect(201);
    await http
      .post(`/api/v1/results/exams/${exam2Id}/marks/bulk`)
      .set(auth(adminToken))
      .send({ classId: grade1Id, subjectId: engId, entries: [{ enrollmentId: enrollment1Id, marksObtained: 10 }] })
      .expect(400);
    // Unlock without a reason → 400.
    await http.post(`/api/v1/results/exams/${exam2Id}/unlock`).set(auth(adminToken)).send({}).expect(400);
    const unlocked = await http
      .post(`/api/v1/results/exams/${exam2Id}/unlock`)
      .set(auth(adminToken))
      .send({ reason: 'Marks were entered for the wrong subject' })
      .expect(201);
    expect(unlocked.body.status).toBe('OPEN');
    const audit = await prisma.auditLog.findFirst({ where: { action: 'EXAM_UNLOCKED', entityId: exam2Id } });
    expect(audit).not.toBeNull();
    expect(audit!.reason).toBe('Marks were entered for the wrong subject');
    // Publishing a locked exam is fine, and a published exam can be unlocked.
    await http.post(`/api/v1/results/exams/${exam2Id}/publish`).set(auth(adminToken)).expect(201);
    const reopened = await http
      .post(`/api/v1/results/exams/${exam2Id}/unlock`)
      .set(auth(adminToken))
      .send({ reason: 'Reopening for a late correction' })
      .expect(201);
    expect(reopened.body.status).toBe('OPEN');
    // A draft exam with no marks can be deleted; an exam with marks cannot.
    await http.delete(`/api/v1/results/exams/${exam2Id}`).set(auth(adminToken)).expect(400); // now OPEN, not DRAFT
    const draft2 = await http
      .post('/api/v1/results/exams')
      .set(auth(adminToken))
      .send({ academicYearId: yearId, name: 'To Delete', type: 'MOCK', startDate: '2026-12-08', endDate: '2026-12-08' })
      .expect(201);
    await http.delete(`/api/v1/results/exams/${draft2.body.id}`).set(auth(adminToken)).expect(200);
  });

  // ── Promotion ─────────────────────────────────────────────────────────

  it('returns the default promotion rule and lets an admin change it', async () => {
    const def = await http
      .get(`/api/v1/promotion/rules?academicYearId=${yearId}&classId=${grade1Id}`)
      .set(auth(adminToken))
      .expect(200);
    expect(def.body.minPercent).toBe(40);
    expect(def.body.maxFailedSubjects).toBeNull();

    const strict = await http
      .post('/api/v1/promotion/rules')
      .set(auth(adminToken))
      .send({ academicYearId: yearId, classId: grade1Id, minPercent: 50, maxFailedSubjects: 0 })
      .expect(201);
    expect(strict.body.minPercent).toBe(50);
    expect(strict.body.maxFailedSubjects).toBe(0);

    // With the stricter rule Ayesha still promotes (90% ≥ 50, 0 failed).
    const preview = await http
      .post('/api/v1/promotion/runs/preview')
      .set(auth(adminToken))
      .send({
        fromAcademicYearId: yearId,
        fromClassId: grade1Id,
        toAcademicYearId: nextYearId,
        examId,
      })
      .expect(201);
    expect(outcomeFor(preview.body, '0001')).toBe('PROMOTE');
    expect(outcomeFor(preview.body, '0002')).toBe('REPEAT');
    // Cancel this preview — it was only for the rule check.
    await http.post(`/api/v1/promotion/runs/${preview.body.id}/cancel`).set(auth(adminToken)).expect(201);

    // At 95% even Ayesha repeats — the rule really drives the outcome.
    await http
      .post('/api/v1/promotion/rules')
      .set(auth(adminToken))
      .send({ academicYearId: yearId, classId: grade1Id, minPercent: 95 })
      .expect(201);
    const harsh = await http
      .post('/api/v1/promotion/runs/preview')
      .set(auth(adminToken))
      .send({ fromAcademicYearId: yearId, fromClassId: grade1Id, toAcademicYearId: nextYearId, examId })
      .expect(201);
    expect(outcomeFor(harsh.body, '0001')).toBe('REPEAT');
    await http.post(`/api/v1/promotion/runs/${harsh.body.id}/cancel`).set(auth(adminToken)).expect(201);

    // Restore the default rule for the real run.
    await http
      .post('/api/v1/promotion/rules')
      .set(auth(adminToken))
      .send({ academicYearId: yearId, classId: grade1Id, minPercent: 40, maxFailedSubjects: null })
      .expect(201);
  });

  it('previews a promotion run without creating enrolments', async () => {
    const res = await http
      .post('/api/v1/promotion/runs/preview')
      .set(auth(adminToken))
      .send({ fromAcademicYearId: yearId, fromClassId: grade1Id, toAcademicYearId: nextYearId, examId })
      .expect(201);
    runId = res.body.id as string;
    expect(res.body.status).toBe('PREVIEW');
    expect(res.body.toClassName).toBe('Grade 2');
    expect(res.body.totalCount).toBe(3);
    expect(res.body.promoteCount).toBe(1);
    expect(res.body.repeatCount).toBe(2);
    expect(res.body.borderlineCount).toBe(1);
    expect(outcomeFor(res.body, '0001')).toBe('PROMOTE');
    expect(outcomeFor(res.body, '0002')).toBe('REPEAT');
    expect(outcomeFor(res.body, '0003')).toBe('REPEAT');
    const bilal = res.body.decisions.find((d: { admissionNo: string }) => d.admissionNo.endsWith('0002'));
    expect(bilal.isBorderline).toBe(true);
    expect(bilal.overallPercent).toBe(38);
    expect(bilal.toClassName).toBe('Grade 1');
    // No enrolments were created by the preview.
    const target = await prisma.enrollment.count({ where: { academicYearId: nextYearId } });
    expect(target).toBe(0);

    // Preview validation: same year, and an unpublished exam.
    await http
      .post('/api/v1/promotion/runs/preview')
      .set(auth(adminToken))
      .send({ fromAcademicYearId: yearId, fromClassId: grade1Id, toAcademicYearId: yearId, examId })
      .expect(400);
    const draftExam = await http
      .post('/api/v1/results/exams')
      .set(auth(adminToken))
      .send({ academicYearId: yearId, name: 'Draft Exam', type: 'FINAL', startDate: '2027-03-01', endDate: '2027-03-05' })
      .expect(201);
    await http
      .post('/api/v1/promotion/runs/preview')
      .set(auth(adminToken))
      .send({ fromAcademicYearId: yearId, fromClassId: grade1Id, toAcademicYearId: nextYearId, examId: draftExam.body.id })
      .expect(400);
  });

  it('overrides one decision with a reason and audits it', async () => {
    const run = await http.get(`/api/v1/promotion/runs/${runId}`).set(auth(adminToken)).expect(200);
    const bilal = run.body.decisions.find((d: { admissionNo: string }) => d.admissionNo.endsWith('0002'));
    const updated = await http
      .patch(`/api/v1/promotion/runs/${runId}/decisions/${bilal.id}`)
      .set(auth(adminToken))
      .send({ outcome: 'PROMOTE', overrideReason: 'Teacher discretion — strong improvement in term 2' })
      .expect(200);
    const overridden = updated.body.decisions.find((d: { id: string }) => d.id === bilal.id);
    expect(overridden.outcome).toBe('MANUAL');
    expect(overridden.overrideReason).toBe('Teacher discretion — strong improvement in term 2');
    expect(overridden.toClassName).toBe('Grade 2');
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'PROMOTION_OVERRIDDEN', entityId: bilal.id },
    });
    expect(audit).not.toBeNull();
    expect(audit!.reason).toContain('Teacher discretion');

    // Override without a reason → 400.
    await http
      .patch(`/api/v1/promotion/runs/${runId}/decisions/${bilal.id}`)
      .set(auth(adminToken))
      .send({ outcome: 'REPEAT' })
      .expect(400);
  });

  it('confirms the run, creates next-year enrolments, and is idempotent', async () => {
    const confirmed = await http.post(`/api/v1/promotion/runs/${runId}/confirm`).set(auth(adminToken)).expect(201);
    expect(confirmed.body.status).toBe('CONFIRMED');

    const next = await prisma.enrollment.findMany({
      where: { academicYearId: nextYearId },
      include: { student: true },
      orderBy: { student: { admissionNo: 'asc' } },
    });
    expect(next).toHaveLength(3);
    expect(next[0]!.student.admissionNo.endsWith('0001')).toBe(true);
    expect(next[0]!.classId).toBe(nextGrade2Id); // Ayesha promoted
    expect(next[1]!.classId).toBe(nextGrade2Id); // Bilal promoted by override
    expect(next[2]!.classId).toBe(nextGrade1Id); // Daniyal repeats
    // Every new enrolment links back to its previous one.
    expect(next.every((e) => e.previousEnrollmentId !== null)).toBe(true);

    // Old enrolments are re-marked but their results are untouched.
    const from = await prisma.enrollment.findMany({ where: { academicYearId: yearId } });
    expect(from.find((e) => e.id === enrollment1Id)!.status).toBe('PROMOTED');
    expect(from.find((e) => e.id === enrollment2Id)!.status).toBe('PROMOTED');
    expect(from.find((e) => e.id === enrollment3Id)!.status).toBe('REPEATED');
    expect(await prisma.result.count({ where: { examId } })).toBe(3);

    // Confirming again is a no-op — no duplicate enrolments.
    await http.post(`/api/v1/promotion/runs/${runId}/confirm`).set(auth(adminToken)).expect(201);
    expect(await prisma.enrollment.count({ where: { academicYearId: nextYearId } })).toBe(3);
  });

  it('cancels a preview run and refuses to confirm it', async () => {
    const preview = await http
      .post('/api/v1/promotion/runs/preview')
      .set(auth(adminToken))
      .send({ fromAcademicYearId: yearId, fromClassId: grade1Id, toAcademicYearId: nextYearId, examId })
      .expect(201);
    const cancelled = await http
      .post(`/api/v1/promotion/runs/${preview.body.id}/cancel`)
      .set(auth(adminToken))
      .expect(201);
    expect(cancelled.body.status).toBe('CANCELLED');
    await http.post(`/api/v1/promotion/runs/${preview.body.id}/confirm`).set(auth(adminToken)).expect(400);
  });

  function outcomeFor(run: { decisions: { admissionNo: string; outcome: string }[] }, suffix: string): string {
    return run.decisions.find((d) => d.admissionNo.endsWith(suffix))!.outcome;
  }
});
