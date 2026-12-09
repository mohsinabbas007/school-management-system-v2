/**
 * Online Tests e2e tests (Module 10) — run against a real PostgreSQL database.
 *
 * Prerequisites (see README):
 *   - docker compose up postgres   (or a local Postgres on :5432)
 *   - TEST_DATABASE_URL set in .env (default: postgresql://sms:sms_dev_password@localhost:5432/school_management_test?schema=public)
 *   - the Prisma engine env vars from docs/module-1-authentication.md exported in the shell
 *
 * The suite seeds an academic year with two terms, classes, subjects and
 * teacher assignments, then exercises: the question bank (validation,
 * freezing on published tests, staff-only scoping), test lifecycle
 * (draft → publish → active → close), timed attempts on the server clock
 * (start, progressive save, submit with auto-marking, deadline expiry,
 * close auto-submit), manual marking of SHORT answers, result visibility
 * (score at once, correct answers only after close), and reports by
 * student, class, subject and question.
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
  'promotion_decisions',
  'promotion_runs',
  'promotion_rules',
  'staff_profiles',
  'staff_attendance',
  'leave_requests',
  'salary_structures',
  'salary_components',
  'salary_advances',
  'payroll_runs',
  'payslips',
  'payroll_payments',
  'expense_categories',
  'vendors',
  'expenses',
  'inventory_items',
  'inventory_item_variants',
  'stock_movements',
  'inventory_purchases',
  'inventory_purchase_lines',
  'inventory_sales',
  'inventory_sale_lines',
  'inventory_charges',
  'syllabi',
  'syllabus_topics',
  'syllabus_attachments',
  'online_questions',
  'online_test_questions',
  'online_tests',
  'online_test_attempts',
  'online_test_answers',
];

describe('Online Tests (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let prisma: PrismaClient;

  let adminToken: string;
  let teacher1Token: string;
  let teacher2Token: string;
  let accountantToken: string;
  let parentToken: string;
  let studentToken: string;
  let student2Token: string;

  let grade1Id: string;
  let grade1SectionAId: string;
  let grade2Id: string;
  let engId: string;
  let mathId: string;
  let term2Id: string;

  let ayeshaId: string;
  let bilalId: string;
  let daniyalId: string;
  let omarId: string;

  let q1Id: string;
  let q2Id: string;
  let q3Id: string;
  let q4Id: string;
  let q5Id: string;
  let test1Id: string;
  let test2Id: string;
  let test3Id: string;
  let ayeshaAttemptId: string;
  let daniyalAttemptId: string;
  let bilalAttemptId: string;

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

  /** ISO strings relative to now, so windows are live whenever the suite runs. */
  const minutesFromNow = (m: number) => new Date(Date.now() + m * 60_000).toISOString();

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

    await prisma.term.create({
      data: { academicYearId: year.id, name: 'Term 1', sequence: 1, startDate: new Date('2026-08-01'), endDate: new Date('2026-11-30') },
    });
    const term2 = await prisma.term.create({
      data: { academicYearId: year.id, name: 'Term 2', sequence: 2, startDate: new Date('2026-12-01'), endDate: new Date('2027-03-31') },
    });
    term2Id = term2.id;

    await prisma.schoolSettings.create({
      data: {
        schoolName: '[School Name]',
        currency: 'USD',
        timezone: 'Asia/Riyadh',
        dateFormat: 'DD/MM/YYYY',
        academicYearId: year.id,
        invoiceDueDays: 14,
      },
    });

    await createUser(ADMIN.email, ADMIN.password, 'SUPER_ADMIN');
    const teacher1 = await createUser(TEACHER1.email, TEACHER1.password, 'TEACHER');
    const teacher2 = await createUser(TEACHER2.email, TEACHER2.password, 'TEACHER');
    await createUser(ACCOUNTANT.email, ACCOUNTANT.password, 'ACCOUNTANT');

    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    http = request(app.getHttpServer());

    adminToken = await login(ADMIN.email, ADMIN.password);
    teacher1Token = await login(TEACHER1.email, TEACHER1.password);
    teacher2Token = await login(TEACHER2.email, TEACHER2.password);
    accountantToken = await login(ACCOUNTANT.email, ACCOUNTANT.password);

    // Classes Grade 1 (A/B) and Grade 2 (A).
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
    const grade2SectionAId = grade2.body.sections.find((s: { name: string }) => s.name === 'A').id as string;

    // Subjects.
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

    // Assignments: Grade 1 English → teacher1; Grade 1 Maths → teacher2.
    // Teacher1 is also class teacher of Grade 1-A.
    await http
      .post(`/api/v1/classes/${grade1Id}/subjects`)
      .set(auth(adminToken))
      .send({ subjectId: engId, teacherId: teacher1.id })
      .expect(201);
    await http
      .post(`/api/v1/classes/${grade1Id}/subjects`)
      .set(auth(adminToken))
      .send({ subjectId: mathId, teacherId: teacher2.id })
      .expect(201);
    await http
      .patch(`/api/v1/classes/${grade1Id}/sections/${grade1SectionAId}`)
      .set(auth(adminToken))
      .send({ classTeacherId: teacher1.id })
      .expect(200);

    // Students: Ayesha (Grade 1-A) with a parent login, Bilal (Grade 1-A)
    // and Daniyal (Grade 1-A) with student logins, Omar (Grade 2-A).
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
    ayeshaId = s1.id;
    parentToken = await login('ahmed.khan@example.com', s1.guardianLogins![0]!.temporaryPassword);

    const s2 = await admit('Bilal', 'Ahmed', grade1Id, grade1SectionAId);
    bilalId = s2.id;
    const bilalLogin = await createUser('bilal@student.local', 'Student@123456', 'STUDENT');
    await prisma.student.update({ where: { id: bilalId }, data: { userId: bilalLogin.id } });
    studentToken = await login('bilal@student.local', 'Student@123456');

    const s3 = await admit('Daniyal', 'Raza', grade1Id, grade1SectionAId);
    daniyalId = s3.id;
    const daniyalLogin = await createUser('daniyal@student.local', 'Student@123456', 'STUDENT');
    await prisma.student.update({ where: { id: daniyalId }, data: { userId: daniyalLogin.id } });
    student2Token = await login('daniyal@student.local', 'Student@123456');

    const s4 = await admit('Omar', 'Ali', grade2Id, grade2SectionAId);
    omarId = s4.id;
    void omarId;
  });

  afterAll(async () => {
    await prisma?.$disconnect();
    await app?.close();
  });

  // ── Question bank ───────────────────────────────────────────────────────

  it('creates questions for every type and validates their content', async () => {
    const bad = await http
      .post('/api/v1/online-tests/questions')
      .set(auth(adminToken))
      .send({
        subjectId: engId,
        classId: grade1Id,
        type: 'MCQ',
        prompt: 'What is 7 × 8?',
        options: ['54', '56', '58'],
        correctAnswer: '60',
        marks: 2,
      })
      .expect(400);
    expect(bad.body.message).toMatch(/must be one of the options/);

    const q1 = await http
      .post('/api/v1/online-tests/questions')
      .set(auth(adminToken))
      .send({
        subjectId: engId,
        classId: grade1Id,
        type: 'MCQ',
        prompt: 'What is 7 × 8?',
        options: ['54', '56', '58'],
        correctAnswer: '56',
        marks: 2,
        topic: 'Multiplication',
      })
      .expect(201);
    q1Id = q1.body.id as string;
    expect(q1.body.type).toBe('MCQ');
    expect(q1.body.correctAnswer).toBe('56');

    const q2 = await http
      .post('/api/v1/online-tests/questions')
      .set(auth(teacher1Token))
      .send({
        subjectId: engId,
        classId: grade1Id,
        type: 'MCQ',
        prompt: 'Which word is a noun?',
        options: ['Run', 'Happy', 'Dog'],
        correctAnswer: 'Dog',
        marks: 1,
      })
      .expect(201);
    q2Id = q2.body.id as string;

    const q3 = await http
      .post('/api/v1/online-tests/questions')
      .set(auth(adminToken))
      .send({
        subjectId: engId,
        classId: grade1Id,
        type: 'TRUE_FALSE',
        prompt: 'The sun rises in the east.',
        correctAnswer: 'True',
        marks: 1,
      })
      .expect(201);
    q3Id = q3.body.id as string;
    expect(q3.body.options).toEqual(['True', 'False']);

    const q4 = await http
      .post('/api/v1/online-tests/questions')
      .set(auth(adminToken))
      .send({
        subjectId: engId,
        classId: grade1Id,
        type: 'SHORT',
        prompt: 'Why does the moon shine at night?',
        correctAnswer: 'It reflects sunlight.',
        marks: 3,
      })
      .expect(201);
    q4Id = q4.body.id as string;

    const q5 = await http
      .post('/api/v1/online-tests/questions')
      .set(auth(teacher2Token))
      .send({
        subjectId: mathId,
        classId: grade1Id,
        type: 'MCQ',
        prompt: 'What is 5 + 5?',
        options: ['9', '10', '11'],
        correctAnswer: '10',
        marks: 1,
      })
      .expect(201);
    q5Id = q5.body.id as string;
  });

  it('scopes the question bank: teacher2 sees only Maths, accountant and students get 403', async () => {
    const mine = await http
      .get('/api/v1/online-tests/questions')
      .set(auth(teacher2Token))
      .expect(200);
    expect(mine.body.data.map((q: { id: string }) => q.id)).toEqual([q5Id]);

    await http.get(`/api/v1/online-tests/questions/${q1Id}`).set(auth(teacher2Token)).expect(404);
    await http.get('/api/v1/online-tests/questions').set(auth(accountantToken)).expect(403);
    await http.get('/api/v1/online-tests/questions').set(auth(studentToken)).expect(403);
    await http.get('/api/v1/online-tests/questions').set(auth(parentToken)).expect(403);
  });

  // ── Tests ───────────────────────────────────────────────────────────────

  it('creates a draft test and validates its window', async () => {
    const bad = await http
      .post('/api/v1/online-tests/tests')
      .set(auth(adminToken))
      .send({
        title: 'Bad window',
        classId: grade1Id,
        subjectId: engId,
        durationMinutes: 30,
        opensAt: minutesFromNow(120),
        closesAt: minutesFromNow(60),
      })
      .expect(400);
    expect(bad.body.message).toMatch(/closesAt must be after opensAt/);

    const test = await http
      .post('/api/v1/online-tests/tests')
      .set(auth(teacher1Token))
      .send({
        title: 'Grade 1 English — Weekly Quiz',
        instructions: 'Answer every question. You have 30 minutes.',
        classId: grade1Id,
        subjectId: engId,
        termId: term2Id,
        durationMinutes: 30,
        opensAt: minutesFromNow(-60),
        closesAt: minutesFromNow(120),
      })
      .expect(201);
    test1Id = test.body.id as string;
    expect(test.body.status).toBe('DRAFT');
    expect(test.body.effectiveStatus).toBe('DRAFT');
    expect(test.body.totalMarks).toBe(0);

    // Students cannot see a draft test at all.
    await http.get(`/api/v1/online-tests/tests/${test1Id}`).set(auth(studentToken)).expect(404);
    const list = await http.get('/api/v1/online-tests/tests').set(auth(studentToken)).expect(200);
    expect(list.body.data).toEqual([]);
  });

  it('sets a draft test questions and refuses wrong-scope or duplicate questions', async () => {
    const wrongScope = await http
      .post(`/api/v1/online-tests/tests/${test1Id}/questions`)
      .set(auth(adminToken))
      .send({ questionIds: [q1Id, q5Id] })
      .expect(400);
    expect(wrongScope.body.message).toMatch(/same class and subject/);

    await http
      .post(`/api/v1/online-tests/tests/${test1Id}/questions`)
      .set(auth(adminToken))
      .send({ questionIds: [q1Id, q1Id] })
      .expect(400);

    const set = await http
      .post(`/api/v1/online-tests/tests/${test1Id}/questions`)
      .set(auth(adminToken))
      .send({ questionIds: [q1Id, q2Id, q3Id, q4Id] })
      .expect(201);
    expect(set.body.questionCount).toBe(4);
    expect(set.body.totalMarks).toBe(7);
    expect(set.body.questions.map((q: { questionId: string }) => q.questionId)).toEqual([q1Id, q2Id, q3Id, q4Id]);
  });

  it('publishes a test with no questions is refused; a live window publishes as ACTIVE', async () => {
    const empty = await http
      .post('/api/v1/online-tests/tests')
      .set(auth(adminToken))
      .send({
        title: 'Empty test',
        classId: grade1Id,
        subjectId: engId,
        durationMinutes: 15,
        opensAt: minutesFromNow(-60),
        closesAt: minutesFromNow(120),
      })
      .expect(201);
    await http.post(`/api/v1/online-tests/tests/${empty.body.id}/publish`).set(auth(adminToken)).expect(400);

    const published = await http
      .post(`/api/v1/online-tests/tests/${test1Id}/publish`)
      .set(auth(adminToken))
      .expect(201);
    expect(published.body.status).toBe('ACTIVE');
    expect(published.body.effectiveStatus).toBe('ACTIVE');
    expect(published.body.isOpenNow).toBe(true);

    // A published test's questions are frozen.
    await http
      .post(`/api/v1/online-tests/tests/${test1Id}/questions`)
      .set(auth(adminToken))
      .send({ questionIds: [q1Id] })
      .expect(409);
    await http.patch(`/api/v1/online-tests/tests/${test1Id}`).set(auth(adminToken)).send({ title: 'Renamed' }).expect(409);
    await http.patch(`/api/v1/online-tests/questions/${q1Id}`).set(auth(adminToken)).send({ marks: 5 }).expect(409);
    await http.delete(`/api/v1/online-tests/questions/${q1Id}`).set(auth(adminToken)).expect(409);
  });

  it('students see the published test but a student of another class gets 404', async () => {
    const list = await http.get('/api/v1/online-tests/tests').set(auth(studentToken)).expect(200);
    expect(list.body.data.map((t: { id: string }) => t.id)).toContain(test1Id);

    const omarLogin = await createUser('omar@student.local', 'Student@123456', 'STUDENT');
    await prisma.student.update({ where: { id: omarId }, data: { userId: omarLogin.id } });
    const omarToken = await login('omar@student.local', 'Student@123456');
    await http.get(`/api/v1/online-tests/tests/${test1Id}`).set(auth(omarToken)).expect(404);
    await http.post(`/api/v1/online-tests/tests/${test1Id}/start`).set(auth(omarToken)).expect(404);
  });

  // ── Attempts ────────────────────────────────────────────────────────────

  it('starts an attempt on the server clock and refuses a second attempt', async () => {
    // A test whose window has not opened yet cannot be started.
    const future = await http
      .post('/api/v1/online-tests/tests')
      .set(auth(adminToken))
      .send({
        title: 'Future quiz',
        classId: grade1Id,
        subjectId: engId,
        durationMinutes: 15,
        opensAt: minutesFromNow(60),
        closesAt: minutesFromNow(120),
      })
      .expect(201);
    test3Id = future.body.id as string;
    await http
      .post(`/api/v1/online-tests/tests/${test3Id}/questions`)
      .set(auth(adminToken))
      .send({ questionIds: [q1Id] })
      .expect(201);
    await http.post(`/api/v1/online-tests/tests/${test3Id}/publish`).set(auth(adminToken)).expect(201);
    await http.post(`/api/v1/online-tests/tests/${test3Id}/start`).set(auth(studentToken)).expect(400);

    const started = await http
      .post(`/api/v1/online-tests/tests/${test1Id}/start`)
      .set(auth(student2Token))
      .expect(201);
    daniyalAttemptId = started.body.attemptId as string;
    expect(started.body.questions).toHaveLength(4);
    expect(started.body.remainingSeconds).toBeGreaterThan(0);
    expect(started.body.remainingSeconds).toBeLessThanOrEqual(30 * 60);
    // Correct answers are never sent to the student client (the options
    // are, of course — the student needs them to answer).
    expect(started.body.questions[0]).not.toHaveProperty('correctAnswer');
    expect(JSON.stringify(started.body)).not.toContain('reflects sunlight');

    await http.post(`/api/v1/online-tests/tests/${test1Id}/start`).set(auth(student2Token)).expect(409);
  });

  it('saves answers progressively, validates them, and clears with null', async () => {
    // Parents cannot take tests.
    await http.post(`/api/v1/online-tests/tests/${test1Id}/start`).set(auth(parentToken)).expect(403);

    const ayeshaLogin = await createUser('ayesha@student.local', 'Student@123456', 'STUDENT');
    await prisma.student.update({ where: { id: ayeshaId }, data: { userId: ayeshaLogin.id } });
    const ayeshaToken = await login('ayesha@student.local', 'Student@123456');

    const take = await http
      .post(`/api/v1/online-tests/tests/${test1Id}/start`)
      .set(auth(ayeshaToken))
      .expect(201);
    ayeshaAttemptId = take.body.attemptId as string;

    const bad = await http
      .post(`/api/v1/online-tests/attempts/${ayeshaAttemptId}/answers`)
      .set(auth(ayeshaToken))
      .send({ questionId: q1Id, answer: 'Not an option' })
      .expect(400);
    expect(bad.body.message).toMatch(/one of the options/);

    await http
      .post(`/api/v1/online-tests/attempts/${ayeshaAttemptId}/answers`)
      .set(auth(ayeshaToken))
      .send({ questionId: q1Id, answer: '56' })
      .expect(201);
    await http
      .post(`/api/v1/online-tests/attempts/${ayeshaAttemptId}/answers`)
      .set(auth(ayeshaToken))
      .send({ questionId: q2Id, answer: 'Run' })
      .expect(201);
    await http
      .post(`/api/v1/online-tests/attempts/${ayeshaAttemptId}/answers`)
      .set(auth(ayeshaToken))
      .send({ questionId: q3Id, answer: 'True' })
      .expect(201);
    await http
      .post(`/api/v1/online-tests/attempts/${ayeshaAttemptId}/answers`)
      .set(auth(ayeshaToken))
      .send({ questionId: q4Id, answer: 'It reflects sunlight from the sun.' })
      .expect(201);

    // A saved answer survives a fresh take-view read.
    const reloaded = await http
      .get(`/api/v1/online-tests/attempts/${ayeshaAttemptId}/take`)
      .set(auth(ayeshaToken))
      .expect(200);
    expect(reloaded.body.questions.find((q: { questionId: string }) => q.questionId === q1Id).answer).toBe('56');

    // Clearing an answer works.
    const cleared = await http
      .post(`/api/v1/online-tests/attempts/${ayeshaAttemptId}/answers`)
      .set(auth(ayeshaToken))
      .send({ questionId: q2Id, answer: null })
      .expect(201);
    expect(cleared.body.answer).toBeNull();
    // …and the student can answer it again.
    await http
      .post(`/api/v1/online-tests/attempts/${ayeshaAttemptId}/answers`)
      .set(auth(ayeshaToken))
      .send({ questionId: q2Id, answer: 'Run' })
      .expect(201);

    // Another student cannot touch this attempt.
    await http
      .post(`/api/v1/online-tests/attempts/${ayeshaAttemptId}/answers`)
      .set(auth(student2Token))
      .send({ questionId: q1Id, answer: '54' })
      .expect(404);
  });

  it('submits with auto-marking: score at once, correct answers hidden until close', async () => {
    const ayeshaToken = await login('ayesha@student.local', 'Student@123456');
    const submitted = await http
      .post(`/api/v1/online-tests/attempts/${ayeshaAttemptId}/submit`)
      .set(auth(ayeshaToken))
      .expect(201);
    expect(submitted.body.status).toBe('SUBMITTED');
    expect(submitted.body.submitKind).toBe('MANUAL');
    // Objective marks only: q1 correct (2) + q2 wrong (0) + q3 correct (1) = 3 of 7.
    expect(submitted.body.score).toBe(3);
    expect(submitted.body.maxScore).toBe(7);
    expect(submitted.body.percent).toBe(42.86);
    expect(submitted.body.pendingManualCount).toBe(1);
    expect(submitted.body.showCorrectAnswers).toBe(false);
    const q1Answer = submitted.body.answers.find((a: { questionId: string }) => a.questionId === q1Id);
    expect(q1Answer.isCorrect).toBe(true);
    expect(q1Answer.correctAnswer).toBeNull();
    const q4Answer = submitted.body.answers.find((a: { questionId: string }) => a.questionId === q4Id);
    expect(q4Answer.marksAwarded).toBeNull();

    // A double submit returns the finished attempt instead of erroring.
    const again = await http
      .post(`/api/v1/online-tests/attempts/${ayeshaAttemptId}/submit`)
      .set(auth(ayeshaToken))
      .expect(201);
    expect(again.body.status).toBe('SUBMITTED');
    expect(again.body.score).toBe(3);
  });

  it('manually marks a short answer and recomputes the score', async () => {
    // Objective questions cannot be hand-marked, and marks cannot exceed the question.
    await http
      .post(`/api/v1/online-tests/attempts/${ayeshaAttemptId}/answers/${q1Id}/mark`)
      .set(auth(teacher1Token))
      .send({ marksAwarded: 1 })
      .expect(400);
    await http
      .post(`/api/v1/online-tests/attempts/${ayeshaAttemptId}/answers/${q4Id}/mark`)
      .set(auth(teacher1Token))
      .send({ marksAwarded: 4 })
      .expect(400);
    // A teacher of another subject cannot mark this test's answers.
    await http
      .post(`/api/v1/online-tests/attempts/${ayeshaAttemptId}/answers/${q4Id}/mark`)
      .set(auth(teacher2Token))
      .send({ marksAwarded: 2 })
      .expect(403);

    const marked = await http
      .post(`/api/v1/online-tests/attempts/${ayeshaAttemptId}/answers/${q4Id}/mark`)
      .set(auth(teacher1Token))
      .send({ marksAwarded: 2 })
      .expect(201);
    expect(marked.body.score).toBe(5);
    expect(marked.body.percent).toBe(71.43);
    expect(marked.body.pendingManualCount).toBe(0);
    const q4Answer = marked.body.answers.find((a: { questionId: string }) => a.questionId === q4Id);
    expect(q4Answer.marksAwarded).toBe(2);
    expect(q4Answer.isCorrect).toBe(false); // 2 of 3 marks is not full marks
  });

  it('auto-submits an attempt past its server deadline as EXPIRED', async () => {
    const test2 = await http
      .post('/api/v1/online-tests/tests')
      .set(auth(adminToken))
      .send({
        title: 'Grade 1 English — Quick Check',
        classId: grade1Id,
        subjectId: engId,
        durationMinutes: 30,
        opensAt: minutesFromNow(-60),
        closesAt: minutesFromNow(120),
      })
      .expect(201);
    test2Id = test2.body.id as string;
    await http
      .post(`/api/v1/online-tests/tests/${test2Id}/questions`)
      .set(auth(adminToken))
      .send({ questionIds: [q1Id] })
      .expect(201);
    await http.post(`/api/v1/online-tests/tests/${test2Id}/publish`).set(auth(adminToken)).expect(201);

    const take = await http
      .post(`/api/v1/online-tests/tests/${test2Id}/start`)
      .set(auth(studentToken))
      .expect(201);
    bilalAttemptId = take.body.attemptId as string;
    await http
      .post(`/api/v1/online-tests/attempts/${bilalAttemptId}/answers`)
      .set(auth(studentToken))
      .send({ questionId: q1Id, answer: '56' })
      .expect(201);

    // Simulate the deadline passing by moving expiresAt into the past.
    const pastDeadline = new Date(Date.now() - 60_000);
    await prisma.onlineTestAttempt.update({
      where: { id: bilalAttemptId },
      data: { expiresAt: pastDeadline },
    });

    const submitted = await http
      .post(`/api/v1/online-tests/attempts/${bilalAttemptId}/submit`)
      .set(auth(studentToken))
      .expect(201);
    expect(submitted.body.status).toBe('EXPIRED');
    expect(submitted.body.submitKind).toBe('AUTO');
    expect(submitted.body.submittedAt).toBe(pastDeadline.toISOString());
    expect(submitted.body.score).toBe(2); // the saved answer was still auto-marked
  });

  it('closing a test auto-submits in-progress attempts and reveals correct answers', async () => {
    // Daniyal started an attempt and never submitted it.
    await http
      .post(`/api/v1/online-tests/attempts/${daniyalAttemptId}/answers`)
      .set(auth(student2Token))
      .send({ questionId: q1Id, answer: '56' })
      .expect(201);

    const closed = await http
      .post(`/api/v1/online-tests/tests/${test1Id}/close`)
      .set(auth(adminToken))
      .expect(201);
    expect(closed.body.status).toBe('CLOSED');

    const daniyal = await http
      .get(`/api/v1/online-tests/attempts/${daniyalAttemptId}`)
      .set(auth(student2Token))
      .expect(200);
    expect(daniyal.body.status).toBe('EXPIRED');
    expect(daniyal.body.score).toBe(2);

    // After close, the student sees the correct answers on review.
    const ayeshaToken = await login('ayesha@student.local', 'Student@123456');
    const review = await http
      .get(`/api/v1/online-tests/attempts/${ayeshaAttemptId}`)
      .set(auth(ayeshaToken))
      .expect(200);
    expect(review.body.showCorrectAnswers).toBe(true);
    const q1Answer = review.body.answers.find((a: { questionId: string }) => a.questionId === q1Id);
    expect(q1Answer.correctAnswer).toBe('56');

    // A closed test cannot be closed again, and its attempt cannot be re-taken.
    await http.post(`/api/v1/online-tests/tests/${test1Id}/close`).set(auth(adminToken)).expect(409);
    await http.get(`/api/v1/online-tests/attempts/${ayeshaAttemptId}/take`).set(auth(ayeshaToken)).expect(409);
  });

  // ── Reports ─────────────────────────────────────────────────────────────

  it('reports by class: averages, distribution and a per-student table', async () => {
    const report = await http
      .get(`/api/v1/online-tests/reports/class/${test1Id}`)
      .set(auth(teacher1Token))
      .expect(200);
    expect(report.body.participants).toBe(2);
    expect(report.body.submitted).toBe(1);
    expect(report.body.expired).toBe(1);
    expect(report.body.inProgress).toBe(0);
    // Ayesha 5/7 = 71.43%, Daniyal 2/7 = 28.57% → average 50%.
    expect(report.body.averagePercent).toBe(50);
    expect(report.body.highestScore).toBe(5);
    expect(report.body.lowestScore).toBe(2);
    expect(report.body.distribution).toEqual([
      { band: '0–39', count: 1 },
      { band: '40–59', count: 0 },
      { band: '60–79', count: 1 },
      { band: '80–100', count: 0 },
    ]);
    expect(report.body.students.map((s: { admissionNo: string }) => s.admissionNo).sort()).toEqual([
      'ADM-2026-0001',
      'ADM-2026-0003',
    ]);

    // Students and parents cannot read class reports; a teacher of another
    // subject cannot read this class's report.
    await http.get(`/api/v1/online-tests/reports/class/${test1Id}`).set(auth(studentToken)).expect(403);
    await http.get(`/api/v1/online-tests/reports/class/${test1Id}`).set(auth(parentToken)).expect(403);
    await http.get(`/api/v1/online-tests/reports/class/${test1Id}`).set(auth(teacher2Token)).expect(404);
    await http.get(`/api/v1/online-tests/reports/class/${test1Id}`).set(auth(accountantToken)).expect(403);
  });

  it('reports by question: item analysis with the most-missed first', async () => {
    const report = await http
      .get(`/api/v1/online-tests/reports/question/${test1Id}`)
      .set(auth(adminToken))
      .expect(200);
    expect(report.body.questions).toHaveLength(4);
    const q1 = report.body.questions.find((q: { questionId: string }) => q.questionId === q1Id);
    expect(q1.answered).toBe(2);
    expect(q1.correct).toBe(2);
    expect(q1.percentCorrect).toBe(100);
    const q2 = report.body.questions.find((q: { questionId: string }) => q.questionId === q2Id);
    expect(q2.answered).toBe(1);
    expect(q2.correct).toBe(0);
    expect(q2.percentCorrect).toBe(0);
    const q4 = report.body.questions.find((q: { questionId: string }) => q.questionId === q4Id);
    expect(q4.percentCorrect).toBeNull(); // SHORT has no auto-correct answer
    expect(q4.pendingManual).toBe(0);
    expect(report.body.mostMissed[0].questionId).toBe(q2Id);
  });

  it('reports by student and by subject, with scoping', async () => {
    const ayeshaToken = await login('ayesha@student.local', 'Student@123456');
    const mine = await http
      .get(`/api/v1/online-tests/reports/student/${ayeshaId}`)
      .set(auth(ayeshaToken))
      .expect(200);
    expect(mine.body.totalAttempts).toBe(1);
    expect(mine.body.averagePercent).toBe(71.43);

    // The parent sees their own child's summary, but not another child's.
    const asParent = await http
      .get(`/api/v1/online-tests/reports/student/${ayeshaId}`)
      .set(auth(parentToken))
      .expect(200);
    expect(asParent.body.totalAttempts).toBe(1);
    await http.get(`/api/v1/online-tests/reports/student/${bilalId}`).set(auth(parentToken)).expect(404);
    await http.get(`/api/v1/online-tests/reports/student/${ayeshaId}`).set(auth(studentToken)).expect(404);

    const subject = await http
      .get(`/api/v1/online-tests/reports/subject?subjectId=${engId}`)
      .set(auth(teacher1Token))
      .expect(200);
    expect(subject.body.tests).toBe(3); // Weekly Quiz, Quick Check, Future quiz
    expect(subject.body.attempts).toBe(3);
    await http
      .get(`/api/v1/online-tests/reports/subject?subjectId=${engId}`)
      .set(auth(teacher2Token))
      .expect(404);
    await http
      .get(`/api/v1/online-tests/reports/subject?subjectId=${engId}`)
      .set(auth(accountantToken))
      .expect(403);
  });

  it('deletes a draft test but refuses to delete a published one', async () => {
    const draft = await http
      .post('/api/v1/online-tests/tests')
      .set(auth(adminToken))
      .send({
        title: 'Throwaway draft',
        classId: grade1Id,
        subjectId: engId,
        durationMinutes: 15,
        opensAt: minutesFromNow(-60),
        closesAt: minutesFromNow(120),
      })
      .expect(201);
    const deleted = await http
      .delete(`/api/v1/online-tests/tests/${draft.body.id}`)
      .set(auth(adminToken))
      .expect(200);
    expect(deleted.body.deleted).toBe(true);
    await http.get(`/api/v1/online-tests/tests/${draft.body.id}`).set(auth(adminToken)).expect(404);

    // Published tests keep their history: scheduled, active and closed alike.
    await http.delete(`/api/v1/online-tests/tests/${test3Id}`).set(auth(adminToken)).expect(409);
    await http.delete(`/api/v1/online-tests/tests/${test1Id}`).set(auth(adminToken)).expect(409);
    await http.delete(`/api/v1/online-tests/tests/${test2Id}`).set(auth(adminToken)).expect(409);

    // An unused question can be deleted; a frozen one cannot (covered
    // above) — q5 was never used in a test, so it deletes cleanly.
    const removed = await http
      .delete(`/api/v1/online-tests/questions/${q5Id}`)
      .set(auth(adminToken))
      .expect(200);
    expect(removed.body.deleted).toBe(true);
  });
});
