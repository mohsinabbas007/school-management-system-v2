/**
 * Students e2e tests (Module 2) — run against a real PostgreSQL database.
 *
 * Prerequisites (see README):
 *   - docker compose up postgres   (or a local Postgres on :5432)
 *   - TEST_DATABASE_URL set in .env (default: postgresql://sms:sms_dev_password@localhost:5432/school_management_test?schema=public)
 *
 * The suite applies migrations, seeds an academic year, classes, subjects
 * and users, then exercises: class/section/subject management, student
 * admission (with admission-number generation and guardian logins),
 * search/filter, RBAC scoping (teacher / parent 404s), guardians,
 * enrolments, documents (upload/download/verify/delete), bulk import
 * (dry run + commit + bad rows), export, and soft delete / restore.
 */
import { execSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { Algorithm, hash } from '@node-rs/argon2';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import * as XLSX from 'xlsx';
import { AppModule } from '../src/app.module';

process.env.JWT_ACCESS_SECRET = 'test-access-secret-that-is-long-enough';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-that-is-long-enough';
// Rate limiting is off for this suite (see auth.e2e-spec.ts for why).
process.env.THROTTLE_ENABLED = 'false';
process.env.JWT_ACCESS_TTL_SECONDS = '900';
process.env.JWT_REFRESH_TTL_SECONDS = '2592000';
process.env.NODE_ENV = 'test';
// Uploads go to a scratch directory under test/, removed in afterAll.
process.env.UPLOADS_DIR = path.join(__dirname, 'tmp-uploads');

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  'postgresql://sms:sms_dev_password@localhost:5432/school_management_test?schema=public';
const REPO_ROOT = path.join(__dirname, '..', '..', '..');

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
];

describe('Students (e2e)', () => {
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
  let grade1SectionBId: string;
  let grade2Id: string;
  let grade2SectionAId: string;
  let englishId: string;
  let student1Id: string;
  let student2Id: string;
  let guardian1Id: string;
  let parentPassword: string;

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

  function xlsxBuffer(rows: unknown[][]): Buffer {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Students');
    return Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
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

    const admin = await createUser(ADMIN.email, ADMIN.password, 'SUPER_ADMIN');
    const teacher1 = await createUser(TEACHER1.email, TEACHER1.password, 'TEACHER');
    await createUser(TEACHER2.email, TEACHER2.password, 'TEACHER');
    await createUser(ACCOUNTANT.email, ACCOUNTANT.password, 'ACCOUNTANT');
    void admin;
    void teacher1;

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
  }, 120_000);

  afterAll(async () => {
    if (prisma) {
      await prisma.$executeRawUnsafe(
        `TRUNCATE ${TRUNCATE_TABLES.map((t) => `"${t}"`).join(', ')} RESTART IDENTITY CASCADE`,
      );
    }
    await prisma?.$disconnect();
    await app?.close();
    fs.rmSync(path.join(__dirname, 'tmp-uploads'), { recursive: true, force: true });
  });

  // ── Classes / subjects ──────────────────────────────────────────────────

  it('creates classes with sections and rejects a duplicate name', async () => {
    const grade1 = await http
      .post('/api/v1/classes')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Grade 1', level: 1, sections: ['A', 'B'] })
      .expect(201);
    grade1Id = grade1.body.id as string;
    expect(grade1.body.level).toBe(1);
    expect(grade1.body.sections).toHaveLength(2);
    grade1SectionAId = grade1.body.sections.find((s: { name: string }) => s.name === 'A').id as string;
    grade1SectionBId = grade1.body.sections.find((s: { name: string }) => s.name === 'B').id as string;

    const grade2 = await http
      .post('/api/v1/classes')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Grade 2', level: 2, sections: ['A'] })
      .expect(201);
    grade2Id = grade2.body.id as string;
    grade2SectionAId = grade2.body.sections[0].id as string;

    await http
      .post('/api/v1/classes')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Grade 1', level: 1 })
      .expect(409);

    // Teacher1 becomes class teacher of Grade 1-A and English teacher.
    const teacher1 = await prisma.user.findUniqueOrThrow({ where: { email: TEACHER1.email } });
    await http
      .patch(`/api/v1/classes/${grade1Id}/sections/${grade1SectionAId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ classTeacherId: teacher1.id })
      .expect(200);

    const subject = await http
      .post('/api/v1/classes/subjects')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'English', code: 'ENG' })
      .expect(201);
    englishId = subject.body.id as string;

    await http
      .post(`/api/v1/classes/${grade1Id}/subjects`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ subjectId: englishId, teacherId: teacher1.id })
      .expect(201);
  });

  it('denies a teacher from creating a class (403)', async () => {
    await http
      .post('/api/v1/classes')
      .set('Authorization', `Bearer ${teacher1Token}`)
      .send({ name: 'Grade 3', level: 3 })
      .expect(403);
  });

  // ── Admission ───────────────────────────────────────────────────────────

  it('admits a student with an auto-generated admission number and a guardian login', async () => {
    const res = await http
      .post('/api/v1/students')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Ayesha',
        lastName: 'Khan',
        dateOfBirth: '2019-03-12',
        gender: 'FEMALE',
        email: 'ayesha.khan@example.com',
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
    expect(res.body.admissionNo).toBe('ADM-2026-0001');
    expect(res.body.currentEnrollment.rollNo).toBe(1);
    expect(res.body.capacityWarning).toBe(false);
    expect(res.body.guardianLogins).toHaveLength(1);
    parentPassword = res.body.guardianLogins[0].temporaryPassword as string;
    expect(parentPassword).toBeDefined();
    expect(parentPassword.length).toBeGreaterThanOrEqual(10);
    student1Id = res.body.id as string;
    guardian1Id = res.body.guardians[0].id as string;

    // The temporary password really logs the parent in.
    parentToken = await login('ahmed.khan@example.com', parentPassword);

    // Second student in Grade 2, no login.
    const res2 = await http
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
    expect(res2.body.admissionNo).toBe('ADM-2026-0002');
    student2Id = res2.body.id as string;
  });

  it('rejects a duplicate admission number (409) and an unknown class (404)', async () => {
    await http
      .post('/api/v1/students')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Sara',
        lastName: 'Ahmed',
        dateOfBirth: '2019-01-25',
        gender: 'FEMALE',
        admissionNo: 'ADM-2026-0001',
        enrollment: { classId: grade1Id, sectionId: grade1SectionBId },
      })
      .expect(409);

    await http
      .post('/api/v1/students')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Sara',
        lastName: 'Ahmed',
        dateOfBirth: '2019-01-25',
        gender: 'FEMALE',
        enrollment: { classId: '00000000-0000-0000-0000-000000000000', sectionId: grade1SectionBId },
      })
      .expect(404);
  });

  it('denies an accountant from admitting a student (403)', async () => {
    await http
      .post('/api/v1/students')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        firstName: 'Sara',
        lastName: 'Ahmed',
        dateOfBirth: '2019-01-25',
        gender: 'FEMALE',
        enrollment: { classId: grade1Id, sectionId: grade1SectionBId },
      })
      .expect(403);
  });

  // ── Search / filter / RBAC scoping ──────────────────────────────────────

  it('searches and filters the student list', async () => {
    const search = await http
      .get('/api/v1/students?search=Khan')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(search.body.meta.total).toBe(1);
    expect(search.body.data[0].admissionNo).toBe('ADM-2026-0001');

    const byClass = await http
      .get(`/api/v1/students?classId=${grade2Id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(byClass.body.meta.total).toBe(1);
    expect(byClass.body.data[0].admissionNo).toBe('ADM-2026-0002');

    const byGender = await http
      .get('/api/v1/students?gender=MALE')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(byGender.body.meta.total).toBe(1);

    const sorted = await http
      .get('/api/v1/students?sort=admissionNo&order=desc&pageSize=1')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(sorted.body.meta.total).toBe(2);
    expect(sorted.body.data).toHaveLength(1);
    expect(sorted.body.data[0].admissionNo).toBe('ADM-2026-0002');
  });

  it('scopes a teacher to their own classes (404 for other classes)', async () => {
    const list = await http
      .get('/api/v1/students')
      .set('Authorization', `Bearer ${teacher1Token}`)
      .expect(200);
    expect(list.body.meta.total).toBe(1);
    expect(list.body.data[0].admissionNo).toBe('ADM-2026-0001');

    await http
      .get(`/api/v1/students/${student1Id}`)
      .set('Authorization', `Bearer ${teacher1Token}`)
      .expect(200);
    await http
      .get(`/api/v1/students/${student2Id}`)
      .set('Authorization', `Bearer ${teacher1Token}`)
      .expect(404);

    // A teacher with no classes sees nobody.
    const empty = await http
      .get('/api/v1/students')
      .set('Authorization', `Bearer ${teacher2Token}`)
      .expect(200);
    expect(empty.body.meta.total).toBe(0);
  });

  it('scopes a parent to their own children (404 for other children)', async () => {
    const list = await http
      .get('/api/v1/students')
      .set('Authorization', `Bearer ${parentToken}`)
      .expect(200);
    expect(list.body.meta.total).toBe(1);
    expect(list.body.data[0].id).toBe(student1Id);

    await http
      .get(`/api/v1/students/${student1Id}`)
      .set('Authorization', `Bearer ${parentToken}`)
      .expect(200);
    await http
      .get(`/api/v1/students/${student2Id}`)
      .set('Authorization', `Bearer ${parentToken}`)
      .expect(404);
  });

  it('rejects unauthenticated access (401)', async () => {
    await http.get('/api/v1/students').expect(401);
    await http.get(`/api/v1/students/${student1Id}`).expect(401);
  });

  // ── Guardians ───────────────────────────────────────────────────────────

  it('links, reuses and unlinks guardians', async () => {
    // Link a second guardian to student 1.
    const added = await http
      .post(`/api/v1/students/${student1Id}/guardians`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Sana Khan', relationship: 'MOTHER', phone: '+966 50 000 0002' })
      .expect(201);
    expect(added.body.guardian.name).toBe('Sana Khan');

    // Linking the same email to student 2 reuses the guardian row.
    const reused = await http
      .post(`/api/v1/students/${student2Id}/guardians`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Ahmed Khan', relationship: 'FATHER', email: 'ahmed.khan@example.com' })
      .expect(201);
    expect(reused.body.guardian.id).toBe(guardian1Id);

    // Linking the same guardian twice is a conflict.
    await http
      .post(`/api/v1/students/${student1Id}/guardians`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Ahmed Khan', relationship: 'FATHER', email: 'ahmed.khan@example.com' })
      .expect(409);

    // A login cannot be created for a guardian without an email.
    const noEmail = await http
      .post(`/api/v1/students/${student1Id}/guardians`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'No Email', relationship: 'GUARDIAN' })
      .expect(201);
    await http
      .post(`/api/v1/students/${student1Id}/guardians/${noEmail.body.guardian.id}/create-login`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);

    // Unlink the mother again.
    const mother = await http
      .get(`/api/v1/students/${student1Id}/guardians`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const motherId = mother.body.find((g: { name: string }) => g.name === 'Sana Khan').id as string;
    await http
      .delete(`/api/v1/students/${student1Id}/guardians/${motherId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
  });

  // ── Enrolments ──────────────────────────────────────────────────────────

  it('keeps enrolment history across academic years', async () => {
    const nextYear = await prisma.academicYear.create({
      data: {
        name: '2027-28',
        startDate: new Date('2027-08-01'),
        endDate: new Date('2028-06-30'),
        isCurrent: false,
        status: 'ACTIVE',
      },
    });
    const nextClass = await prisma.class.create({
      data: { name: 'Grade 2', level: 2, academicYearId: nextYear.id },
    });
    const nextSection = await prisma.section.create({
      data: { name: 'A', capacity: 30, classId: nextClass.id },
    });

    const enrolment = await http
      .post(`/api/v1/students/${student1Id}/enrollments`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ academicYearId: nextYear.id, classId: nextClass.id, sectionId: nextSection.id })
      .expect(201);
    expect(enrolment.body.academicYearName).toBe('2027-28');
    expect(enrolment.body.rollNo).toBe(1);

    // Same year twice is a conflict.
    await http
      .post(`/api/v1/students/${student1Id}/enrollments`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ academicYearId: nextYear.id, classId: nextClass.id, sectionId: nextSection.id })
      .expect(409);

    const detail = await http
      .get(`/api/v1/students/${student1Id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(detail.body.enrollments).toHaveLength(2);
    expect(detail.body.enrollments.map((e: { academicYearName: string }) => e.academicYearName)).toContain('2026-27');
  });

  // ── Documents ───────────────────────────────────────────────────────────

  it('uploads, downloads, verifies and deletes documents', async () => {
    const pdf = Buffer.from('%PDF-1.4 fake birth certificate');
    const uploaded = await http
      .post(`/api/v1/students/${student1Id}/documents`)
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', pdf, { filename: 'birth-cert.pdf', contentType: 'application/pdf' })
      .field('type', 'BIRTH_CERT')
      .expect(201);
    expect(uploaded.body.hasFile).toBe(true);
    expect(uploaded.body.originalName).toBe('birth-cert.pdf');
    const documentId = uploaded.body.id as string;

    // A disallowed file type is rejected.
    await http
      .post(`/api/v1/students/${student1Id}/documents`)
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', Buffer.from('MZ fake exe'), { filename: 'evil.exe', contentType: 'application/octet-stream' })
      .field('type', 'OTHER')
      .expect(400);

    const downloaded = await http
      .get(`/api/v1/students/${student1Id}/documents/${documentId}/download`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(downloaded.headers['content-type']).toContain('application/pdf');
    expect(Number(downloaded.headers['content-length'])).toBeGreaterThan(0);
    expect(downloaded.headers['content-disposition']).toContain('birth-cert.pdf');

    // A parent can download their own child's document; a teacher cannot see documents.
    await http
      .get(`/api/v1/students/${student1Id}/documents/${documentId}/download`)
      .set('Authorization', `Bearer ${parentToken}`)
      .expect(200);
    const teacherDocs = await http
      .get(`/api/v1/students/${student1Id}/documents`)
      .set('Authorization', `Bearer ${teacher1Token}`)
      .expect(200);
    expect(teacherDocs.body).toHaveLength(0);

    const verified = await http
      .post(`/api/v1/students/${student1Id}/documents/${documentId}/verify`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(201);
    expect(verified.body.verifiedAt).toBeDefined();

    // Verified documents are never deleted.
    await http
      .delete(`/api/v1/students/${student1Id}/documents/${documentId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);

    // An unverified document can be deleted.
    const second = await http
      .post(`/api/v1/students/${student1Id}/documents`)
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', pdf, { filename: 'other.pdf', contentType: 'application/pdf' })
      .field('type', 'OTHER')
      .expect(201);
    await http
      .delete(`/api/v1/students/${student1Id}/documents/${second.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
  });

  // ── Bulk import / export ────────────────────────────────────────────────

  it('dry-runs an import, commits the valid rows and reports the bad ones', async () => {
    const headers = ['First Name', 'Last Name', 'Date of Birth', 'Gender', 'Class', 'Section'];
    const buffer = xlsxBuffer([
      headers,
      ['Sara', 'Ahmed', '2019-01-25', 'FEMALE', 'Grade 1', 'B'],
      ['Bilal', 'Hussain', '2018-07-14', 'MALE', 'Grade 2', 'A'],
      ['', 'NoFirst', '2018-07-14', 'MALE', 'Grade 1', 'A'],
    ]);

    const dryRun = await http
      .post('/api/v1/students/import/dry-run')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', buffer, { filename: 'import.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
      .expect(201);
    expect(dryRun.body.totalRows).toBe(3);
    expect(dryRun.body.validRows).toBe(2);
    expect(dryRun.body.invalidRows).toBe(1);
    expect(dryRun.body.errors.map((e: { message: string }) => e.message)).toContain('First name is required');

    const commit = await http
      .post('/api/v1/students/import/commit')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', buffer, { filename: 'import.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
      .expect(201);
    expect(commit.body.created).toBe(2);
    expect(commit.body.skipped).toBe(1);
    expect(commit.body.batchId).toBeDefined();

    const list = await http
      .get('/api/v1/students?search=Bilal')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(list.body.meta.total).toBe(1);
    // Sara (row 2) took ADM-2026-0003; Bilal (row 3) is next.
    expect(list.body.data[0].admissionNo).toBe('ADM-2026-0004');
  });

  it('downloads the import template and exports the list', async () => {
    const template = await http
      .get('/api/v1/students/import/template')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(template.headers['content-type']).toContain('spreadsheetml.sheet');

    const exported = await http
      .get('/api/v1/students/export?format=xlsx')
      .set('Authorization', `Bearer ${adminToken}`)
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(exported.headers['content-type']).toContain('spreadsheetml.sheet');
    const workbook = XLSX.read(exported.body as Buffer, { type: 'buffer' });
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]!]!);
    expect(rows.length).toBeGreaterThanOrEqual(4);

    const csv = await http
      .get('/api/v1/students/export?format=csv')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('ADM-2026-0001');
  });

  // ── Deactivate / soft delete ────────────────────────────────────────────

  it('deactivates, reactivates, soft-deletes and restores a student', async () => {
    const deactivated = await http
      .post(`/api/v1/students/${student2Id}/deactivate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(201);
    expect(deactivated.body.status).toBe('LEFT');

    const reactivated = await http
      .post(`/api/v1/students/${student2Id}/reactivate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(201);
    expect(reactivated.body.status).toBe('ACTIVE');

    await http
      .delete(`/api/v1/students/${student2Id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const listAfterDelete = await http
      .get('/api/v1/students')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(listAfterDelete.body.data.map((s: { id: string }) => s.id)).not.toContain(student2Id);
    await http
      .get(`/api/v1/students/${student2Id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(404);

    const restored = await http
      .post(`/api/v1/students/${student2Id}/restore`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(201);
    expect(restored.body.status).toBe('ACTIVE');
  });

  it('blocks deleting a class that has enrolments', async () => {
    await http
      .delete(`/api/v1/classes/${grade1Id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
    await http
      .delete(`/api/v1/classes/subjects/${englishId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
  });

  it('keeps an audit trail for student creates', async () => {
    const logs = await prisma.auditLog.findMany({
      where: { entityType: 'Student', action: 'STUDENT_CREATED' },
    });
    expect(logs.length).toBeGreaterThanOrEqual(2);
    expect(logs[0]?.actorId).toBeDefined();
  });

  // Phase 7 — placed last on purpose: it admits one more student, and the
  // count-based tests above (search, teacher scoping, import) run before it.
  it('admits a student with the Phase 7 fields (religion, place of birth, previous school, transport route, remarks, guardian CNIC + WhatsApp)', async () => {
    const res = await http
      .post('/api/v1/students')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Zain',
        lastName: 'Ali',
        dateOfBirth: '2021-01-15',
        gender: 'MALE',
        placeOfBirth: 'Lahore',
        religion: 'Islam',
        previousSchool: 'Little Stars Montessori',
        transportRoute: 'Route 3 — Gulberg',
        remarks: 'Referred by a neighbour',
        enrollment: { classId: grade1Id, sectionId: grade1SectionAId },
        guardians: [
          {
            name: 'Muhammad Hussain',
            relationship: 'FATHER',
            phone: '+92 300 000 0009',
            whatsapp: '0300-0000009',
            cnic: '35202-1234567-1',
            email: 'hussain@example.com',
            isPrimary: true,
          },
        ],
      })
      .expect(201);
    expect(res.body.admissionNo).toMatch(/^ADM-2026-\d{4}$/);
    expect(res.body.placeOfBirth).toBe('Lahore');
    expect(res.body.religion).toBe('Islam');
    expect(res.body.previousSchool).toBe('Little Stars Montessori');
    expect(res.body.transportRoute).toBe('Route 3 — Gulberg');
    expect(res.body.remarks).toBe('Referred by a neighbour');
    expect(res.body.guardians[0].whatsapp).toBe('0300-0000009');
    expect(res.body.guardians[0].cnic).toBe('35202-1234567-1');
    const student3Id = res.body.id as string;

    // The fields round-trip on a fresh read…
    const reread = await http
      .get(`/api/v1/students/${student3Id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(reread.body.religion).toBe('Islam');
    expect(reread.body.guardians[0].cnic).toBe('35202-1234567-1');

    // …and the edit endpoint updates them.
    const updated = await http
      .patch(`/api/v1/students/${student3Id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ religion: 'Christianity', transportRoute: 'Route 5 — Model Town' })
      .expect(200);
    expect(updated.body.religion).toBe('Christianity');
    expect(updated.body.transportRoute).toBe('Route 5 — Model Town');
    expect(updated.body.placeOfBirth).toBe('Lahore');
  });

  it('uses the seeded academic year', () => {
    expect(yearId).toBeDefined();
  });
});
