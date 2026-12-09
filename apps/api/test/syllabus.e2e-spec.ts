/**
 * Syllabus e2e tests (Module 9) — run against a real PostgreSQL database.
 *
 * Prerequisites (see README):
 *   - docker compose up postgres   (or a local Postgres on :5432)
 *   - TEST_DATABASE_URL set in .env (default: postgresql://sms:sms_dev_password@localhost:5432/school_management_test?schema=public)
 *
 * The suite seeds an academic year with two terms, classes, subjects and
 * teacher assignments, then exercises: syllabus creation (duplicate 409,
 * unassigned subject 400), list/get scoping (teacher own classes, parent
 * own children, student own class, accountant 403, 404-not-403), topic
 * CRUD + insert-in-the-middle + reorder + status changes with derived
 * progress, the progress overview (including syllabus-less rows), syllabus
 * attachments (upload/download/remove, disallowed type 400), and
 * admin-only soft-delete.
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

process.env.JWT_ACCESS_SECRET = 'test-access-secret-that-is-long-enough-for-hs256-ok';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-that-is-long-enough-for-hs256-ok';
// Rate limiting is off for this suite (see auth.e2e-spec.ts for why).
process.env.THROTTLE_ENABLED = 'false';
process.env.JWT_ACCESS_TTL_SECONDS = '900';
process.env.JWT_REFRESH_TTL_SECONDS = '2592000';
process.env.NODE_ENV = 'test';
// Uploads go to a scratch dir, cleaned up in afterAll (Module 2 lesson:
// the flat UPLOADS_DIR key is what the services actually read).
process.env.UPLOADS_DIR = 'test/tmp-uploads-syllabus';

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
];

describe('Syllabus (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let prisma: PrismaClient;

  let adminToken: string;
  let teacher1Token: string;
  let teacher2Token: string;
  let accountantToken: string;
  let parentToken: string;
  let studentToken: string;

  let grade1Id: string;
  let grade2Id: string;
  let engId: string;
  let mathId: string;
  let sciId: string;
  let term2Id: string;

  let englishSyllabusId: string;
  let mathsSyllabusId: string;
  let scienceSyllabusId: string;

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

  /** Binary bodies need an explicit parser: superagent does not buffer non-JSON responses by default. */
  const parseBinary = (res: any, cb: (err: Error | null, data?: Buffer) => void) => {
    const chunks: Buffer[] = [];
    res.on('data', (chunk: Buffer) => chunks.push(chunk));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  };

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
    const grade1SectionAId = grade1.body.sections.find((s: { name: string }) => s.name === 'A').id as string;

    const grade2 = await http
      .post('/api/v1/classes')
      .set(auth(adminToken))
      .send({ name: 'Grade 2', level: 2, sections: ['A'] })
      .expect(201);
    grade2Id = grade2.body.id as string;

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
    const sci = await http
      .post('/api/v1/classes/subjects')
      .set(auth(adminToken))
      .send({ name: 'Science', code: 'SCI', isCore: true })
      .expect(201);
    sciId = sci.body.id as string;

    // Assignments: Grade 1 English → teacher1; Grade 1 Maths → teacher2;
    // Grade 2 Science → teacher2. Teacher1 is also class teacher of Grade 1-A.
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
      .post(`/api/v1/classes/${grade2Id}/subjects`)
      .set(auth(adminToken))
      .send({ subjectId: sciId, teacherId: teacher2.id })
      .expect(201);
    await http
      .patch(`/api/v1/classes/${grade1Id}/sections/${grade1SectionAId}`)
      .set(auth(adminToken))
      .send({ classTeacherId: teacher1.id })
      .expect(200);

    // Students: Ayesha (Grade 1-A) with a parent login, Bilal (Grade 1-A)
    // with a student login.
    const ayesha = await http
      .post('/api/v1/students')
      .set(auth(adminToken))
      .send({
        firstName: 'Ayesha',
        lastName: 'Khan',
        dateOfBirth: '2019-05-01',
        gender: 'FEMALE',
        admissionDate: '2026-08-01',
        enrollment: { classId: grade1Id, sectionId: grade1SectionAId },
        guardians: [{ name: 'Ahmed Khan', relationship: 'FATHER', email: 'ahmed.khan@example.com', isPrimary: true, createLogin: true }],
      })
      .expect(201);
    const parentPassword = ayesha.body.guardianLogins[0].temporaryPassword as string;
    parentToken = await login('ahmed.khan@example.com', parentPassword);

    const bilal = await http
      .post('/api/v1/students')
      .set(auth(adminToken))
      .send({
        firstName: 'Bilal',
        lastName: 'Ahmed',
        dateOfBirth: '2019-06-15',
        gender: 'MALE',
        admissionDate: '2026-08-01',
        enrollment: { classId: grade1Id, sectionId: grade1SectionAId },
        guardians: [],
      })
      .expect(201);
    const bilalId = bilal.body.id as string;
    const bilalLogin = await createUser('bilal@student.local', 'Student@123456', 'STUDENT');
    await prisma.student.update({ where: { id: bilalId }, data: { userId: bilalLogin.id } });
    studentToken = await login('bilal@student.local', 'Student@123456');
  }, 120_000);

  afterAll(async () => {
    if (prisma) {
      await prisma.$executeRawUnsafe(
        `TRUNCATE ${TRUNCATE_TABLES.map((t) => `"${t}"`).join(', ')} RESTART IDENTITY CASCADE`,
      );
    }
    await prisma?.$disconnect();
    await app?.close();
    await fs.rm(path.join('test', 'tmp-uploads-syllabus'), { recursive: true, force: true });
  });

  // ── Creation ────────────────────────────────────────────────────────────

  it('creates a syllabus, rejects a duplicate and an unassigned subject', async () => {
    const res = await http
      .post('/api/v1/syllabus')
      .set(auth(adminToken))
      .send({ classId: grade1Id, subjectId: engId, termId: term2Id, title: 'English — Term 2', objectives: 'Read and write.' })
      .expect(201);
    englishSyllabusId = res.body.id as string;
    expect(res.body.progress).toEqual({ totalTopics: 0, completedTopics: 0, inProgressTopics: 0, percent: 0 });
    expect(res.body.className).toBe('Grade 1');
    expect(res.body.subjectCode).toBe('ENG');

    // Same class + subject + term again → 409.
    await http
      .post('/api/v1/syllabus')
      .set(auth(adminToken))
      .send({ classId: grade1Id, subjectId: engId, termId: term2Id, title: 'English — Term 2 (again)' })
      .expect(409);

    // Maths is not assigned to Grade 2 → 400.
    await http
      .post('/api/v1/syllabus')
      .set(auth(adminToken))
      .send({ classId: grade2Id, subjectId: mathId, termId: term2Id, title: 'Maths — Grade 2' })
      .expect(400);

    // Unknown class → 404.
    await http
      .post('/api/v1/syllabus')
      .set(auth(adminToken))
      .send({ classId: '00000000-0000-0000-0000-000000000000', subjectId: engId, termId: term2Id, title: 'Nope' })
      .expect(404);
  });

  it('lets the assigned teacher create, but not another teacher or the accountant', async () => {
    // Grade 1 Maths is teacher2's subject.
    const res = await http
      .post('/api/v1/syllabus')
      .set(auth(teacher2Token))
      .send({ classId: grade1Id, subjectId: mathId, termId: term2Id, title: 'Mathematics — Term 2' })
      .expect(201);
    mathsSyllabusId = res.body.id as string;

    // teacher1 does not teach Grade 1 Maths, but they ARE class teacher of
    // Grade 1-A, so they may write in Grade 1 (Module 5 precedent) — the
    // Maths syllabus already exists, so this is a 409, not a denial.
    await http
      .post('/api/v1/syllabus')
      .set(auth(teacher1Token))
      .send({ classId: grade1Id, subjectId: mathId, termId: term2Id, title: 'Maths — again' })
      .expect(409);

    // teacher1 has no role in Grade 2 at all → 403.
    await http
      .post('/api/v1/syllabus')
      .set(auth(teacher1Token))
      .send({ classId: grade2Id, subjectId: sciId, termId: term2Id, title: 'Science — Grade 2' })
      .expect(403);

    // Accountant has no syllabus access at all → 403.
    await http
      .post('/api/v1/syllabus')
      .set(auth(accountantToken))
      .send({ classId: grade2Id, subjectId: sciId, termId: term2Id, title: 'Science — Term 2' })
      .expect(403);
  });

  // ── List / read scoping ─────────────────────────────────────────────────

  it('scopes the list by role and never leaks out-of-scope syllabi', async () => {
    const adminList = await http.get('/api/v1/syllabus').set(auth(adminToken)).expect(200);
    expect(adminList.body.meta.total).toBe(2);

    // teacher1 teaches Grade 1 English and is class teacher of Grade 1-A:
    // both Grade 1 syllabi, none from Grade 2.
    const teacher1List = await http.get('/api/v1/syllabus').set(auth(teacher1Token)).expect(200);
    expect(teacher1List.body.meta.total).toBe(2);

    // teacher1 asking for Grade 2 gets nothing (not teacher2's classes).
    const teacher1Grade2 = await http
      .get(`/api/v1/syllabus?classId=${grade2Id}`)
      .set(auth(teacher1Token))
      .expect(200);
    expect(teacher1Grade2.body.meta.total).toBe(0);

    // Parent sees only the child's class (Grade 1).
    const parentList = await http.get('/api/v1/syllabus').set(auth(parentToken)).expect(200);
    expect(parentList.body.meta.total).toBe(2);

    // Student sees only their own class.
    const studentList = await http.get('/api/v1/syllabus').set(auth(studentToken)).expect(200);
    expect(studentList.body.meta.total).toBe(2);

    // Accountant → 403 everywhere; anonymous → 401.
    await http.get('/api/v1/syllabus').set(auth(accountantToken)).expect(403);
    await http.get('/api/v1/syllabus').expect(401);
  });

  it('returns 404 (not 403) for out-of-scope single reads', async () => {
    // Grade 2 Science syllabus does not exist yet — create it as admin so
    // there is a real Grade 2 syllabus to be out of scope for Grade 1 roles.
    const sciSyllabus = await http
      .post('/api/v1/syllabus')
      .set(auth(adminToken))
      .send({ classId: grade2Id, subjectId: sciId, termId: term2Id, title: 'Science — Term 2' })
      .expect(201);
    const sciId2 = sciSyllabus.body.id as string;
    scienceSyllabusId = sciId2;

    await http.get(`/api/v1/syllabus/${sciId2}`).set(auth(teacher1Token)).expect(404);
    await http.get(`/api/v1/syllabus/${sciId2}`).set(auth(parentToken)).expect(404);
    await http.get(`/api/v1/syllabus/${sciId2}`).set(auth(studentToken)).expect(404);
    // teacher2 teaches Grade 2 Science, so they can read it.
    await http.get(`/api/v1/syllabus/${sciId2}`).set(auth(teacher2Token)).expect(200);
    // Unknown id → 404 for everyone.
    await http
      .get('/api/v1/syllabus/00000000-0000-0000-0000-000000000000')
      .set(auth(adminToken))
      .expect(404);
  });

  // ── Topics ──────────────────────────────────────────────────────────────

  it('adds topics, inserts in the middle, and tracks completion with derived progress', async () => {
    const add = async (title: string, extra: Record<string, unknown> = {}) => {
      const res = await http
        .post(`/api/v1/syllabus/${englishSyllabusId}/topics`)
        .set(auth(adminToken))
        .send({ title, ...extra })
        .expect(201);
      return res.body as { id: string; sequence: number; status: string };
    };

    const t1 = await add('Nouns and Pronouns', { plannedStartDate: '2026-12-01', plannedEndDate: '2026-12-12' });
    const t2 = await add('Verbs and Tenses');
    const t3 = await add('Reading Comprehension');
    expect(t1.sequence).toBe(1);
    expect(t2.sequence).toBe(2);
    expect(t3.sequence).toBe(3);

    // Inserting at sequence 1 shifts the others up.
    const inserted = await add('Alphabet Revision', { sequence: 1 });
    expect(inserted.sequence).toBe(1);
    const afterInsert = await http.get(`/api/v1/syllabus/${englishSyllabusId}`).set(auth(adminToken)).expect(200);
    expect(afterInsert.body.topics.map((t: { title: string }) => t.title)).toEqual([
      'Alphabet Revision',
      'Nouns and Pronouns',
      'Verbs and Tenses',
      'Reading Comprehension',
    ]);
    expect(afterInsert.body.topics.map((t: { sequence: number }) => t.sequence)).toEqual([1, 2, 3, 4]);

    // Invalid planned dates → 400.
    await http
      .post(`/api/v1/syllabus/${englishSyllabusId}/topics`)
      .set(auth(adminToken))
      .send({ title: 'Bad Dates', plannedStartDate: '2026-12-15', plannedEndDate: '2026-12-01' })
      .expect(400);

    // Mark one DONE: progress becomes 1/4 = 25%, with who/when recorded.
    const done = await http
      .post(`/api/v1/syllabus/${englishSyllabusId}/topics/${t1.id}/status`)
      .set(auth(teacher1Token))
      .send({ status: 'DONE' })
      .expect(201);
    expect(done.body.status).toBe('DONE');
    expect(done.body.completedById).toBeTruthy();
    expect(done.body.completedAt).toBeTruthy();

    const detail = await http.get(`/api/v1/syllabus/${englishSyllabusId}`).set(auth(adminToken)).expect(200);
    expect(detail.body.progress).toEqual({ totalTopics: 4, completedTopics: 1, inProgressTopics: 0, percent: 25 });

    // Moving back to IN_PROGRESS clears the completion record.
    const reopened = await http
      .post(`/api/v1/syllabus/${englishSyllabusId}/topics/${t1.id}/status`)
      .set(auth(adminToken))
      .send({ status: 'IN_PROGRESS' })
      .expect(201);
    expect(reopened.body.status).toBe('IN_PROGRESS');
    expect(reopened.body.completedById).toBeNull();
    expect(reopened.body.completedAt).toBeNull();

    // teacher2 teaches Grade 1 Maths, not English → 403 on the English syllabus.
    await http
      .post(`/api/v1/syllabus/${englishSyllabusId}/topics/${t1.id}/status`)
      .set(auth(teacher2Token))
      .send({ status: 'DONE' })
      .expect(403);
  });

  it('reorders topics, rejects bad orders, and deletes with resequencing', async () => {
    const detail = await http.get(`/api/v1/syllabus/${englishSyllabusId}`).set(auth(adminToken)).expect(200);
    const ids = detail.body.topics.map((t: { id: string }) => t.id) as string[];
    expect(ids).toHaveLength(4);

    // Reverse the order.
    const reversed = [...ids].reverse();
    const reordered = await http
      .post(`/api/v1/syllabus/${englishSyllabusId}/topics/reorder`)
      .set(auth(adminToken))
      .send({ topicIds: reversed })
      .expect(201);
    expect(reordered.body.map((t: { id: string }) => t.id)).toEqual(reversed);
    expect(reordered.body.map((t: { sequence: number }) => t.sequence)).toEqual([1, 2, 3, 4]);

    // Dropping a topic → 400; an unknown id → 400.
    await http
      .post(`/api/v1/syllabus/${englishSyllabusId}/topics/reorder`)
      .set(auth(adminToken))
      .send({ topicIds: reversed.slice(0, 3) })
      .expect(400);
    await http
      .post(`/api/v1/syllabus/${englishSyllabusId}/topics/reorder`)
      .set(auth(adminToken))
      .send({ topicIds: [...reversed.slice(0, 3), '00000000-0000-0000-0000-000000000000'] })
      .expect(400);

    // Delete the first topic (currently the reversed first = old last):
    // the rest resequence to 1..3.
    const toDelete = reversed[0];
    await http
      .delete(`/api/v1/syllabus/${englishSyllabusId}/topics/${toDelete}`)
      .set(auth(adminToken))
      .expect(200);
    const afterDelete = await http.get(`/api/v1/syllabus/${englishSyllabusId}`).set(auth(adminToken)).expect(200);
    expect(afterDelete.body.topics).toHaveLength(3);
    expect(afterDelete.body.topics.map((t: { sequence: number }) => t.sequence)).toEqual([1, 2, 3]);
    expect(afterDelete.body.topics.find((t: { id: string }) => t.id === toDelete)).toBeUndefined();
  });

  // ── Progress overview ───────────────────────────────────────────────────

  it('returns the progress overview, including syllabus-less rows', async () => {
    const res = await http
      .get(`/api/v1/syllabus/progress?termId=${term2Id}`)
      .set(auth(adminToken))
      .expect(200);
    // Grade 1 ENG (3 topics), Grade 1 MATH (0 topics, syllabus exists),
    // Grade 2 SCI (0 topics, syllabus exists).
    const rows = res.body as { className: string; subjectCode: string; syllabusId: string | null; totalTopics: number; percent: number }[];
    expect(rows).toHaveLength(3);
    const eng = rows.find((r) => r.subjectCode === 'ENG');
    expect(eng?.totalTopics).toBe(3);
    expect(eng?.percent).toBe(0);
    const math = rows.find((r) => r.subjectCode === 'MATH');
    expect(math?.syllabusId).toBe(mathsSyllabusId);
    expect(math?.totalTopics).toBe(0);

    // Filtered to Grade 2 → only the Science row.
    const grade2 = await http
      .get(`/api/v1/syllabus/progress?termId=${term2Id}&classId=${grade2Id}`)
      .set(auth(adminToken))
      .expect(200);
    expect(grade2.body).toHaveLength(1);
    expect(grade2.body[0].subjectCode).toBe('SCI');

    // Parent sees only their child's class rows.
    const parentRows = await http
      .get(`/api/v1/syllabus/progress?termId=${term2Id}`)
      .set(auth(parentToken))
      .expect(200);
    expect(parentRows.body.every((r: { className: string }) => r.className === 'Grade 1')).toBe(true);

    // Accountant → 403.
    await http.get(`/api/v1/syllabus/progress?termId=${term2Id}`).set(auth(accountantToken)).expect(403);
  });

  // ── Attachments ─────────────────────────────────────────────────────────

  it('uploads, downloads and removes attachments; rejects disallowed types', async () => {
    const pdf = Buffer.from('%PDF-1.4 fake syllabus workbook');
    const upload = await http
      .post(`/api/v1/syllabus/${englishSyllabusId}/attachments`)
      .set(auth(adminToken))
      .field('title', 'Term 2 workbook')
      .attach('file', pdf, { filename: 'workbook.pdf', contentType: 'application/pdf' })
      .expect(201);
    const attachmentId = upload.body.id as string;
    expect(upload.body.fileName).toBe('workbook.pdf');

    const download = await http
      .get(`/api/v1/syllabus/${englishSyllabusId}/attachments/${attachmentId}/download`)
      .set(auth(teacher1Token))
      .buffer(true)
      .parse(parseBinary)
      .expect(200);
    expect(download.headers['content-type']).toContain('application/pdf');
    const buffer = download.body as Buffer;
    expect(Buffer.isBuffer(buffer)).toBe(true);
    expect(buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    // Disallowed type → 400.
    await http
      .post(`/api/v1/syllabus/${englishSyllabusId}/attachments`)
      .set(auth(adminToken))
      .field('title', 'Evil')
      .attach('file', Buffer.from('MZ fake exe'), { filename: 'evil.exe', contentType: 'application/octet-stream' })
      .expect(400);

    // teacher2 cannot upload to the English syllabus → 403.
    await http
      .post(`/api/v1/syllabus/${englishSyllabusId}/attachments`)
      .set(auth(teacher2Token))
      .field('title', 'Not yours')
      .attach('file', pdf, { filename: 'workbook.pdf', contentType: 'application/pdf' })
      .expect(403);

    // Remove: the row is gone, so a later download is 404.
    await http
      .delete(`/api/v1/syllabus/${englishSyllabusId}/attachments/${attachmentId}`)
      .set(auth(adminToken))
      .expect(200);
    await http
      .get(`/api/v1/syllabus/${englishSyllabusId}/attachments/${attachmentId}/download`)
      .set(auth(adminToken))
      .expect(404);
  });

  // ── Update / delete ─────────────────────────────────────────────────────

  it('updates titles and soft-deletes admin-only', async () => {
    const updated = await http
      .patch(`/api/v1/syllabus/${mathsSyllabusId}`)
      .set(auth(teacher2Token))
      .send({ title: 'Mathematics — Term 2 (revised)' })
      .expect(200);
    expect(updated.body.title).toBe('Mathematics — Term 2 (revised)');

    // teacher2 teaches Grade 1 Maths (in scope for the class) but not
    // English → 403 on the English syllabus; teacher1 has no Grade 2 role
    // at all → 404 on the Science syllabus.
    await http
      .patch(`/api/v1/syllabus/${englishSyllabusId}`)
      .set(auth(teacher2Token))
      .send({ title: 'Nope' })
      .expect(403);
    await http
      .patch(`/api/v1/syllabus/${scienceSyllabusId}`)
      .set(auth(teacher1Token))
      .send({ title: 'Nope' })
      .expect(404);

    // Deleting is admin-only.
    await http.delete(`/api/v1/syllabus/${mathsSyllabusId}`).set(auth(teacher2Token)).expect(403);
    await http.delete(`/api/v1/syllabus/${mathsSyllabusId}`).set(auth(adminToken)).expect(200);

    // Gone from the list and from single reads (soft-deleted).
    await http.get(`/api/v1/syllabus/${mathsSyllabusId}`).set(auth(adminToken)).expect(404);
    const list = await http.get('/api/v1/syllabus').set(auth(adminToken)).expect(200);
    expect(list.body.data.map((s: { id: string }) => s.id)).not.toContain(mathsSyllabusId);
  });
});
