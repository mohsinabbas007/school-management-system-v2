/**
 * Fees e2e tests (Module 4) — run against a real PostgreSQL database.
 *
 * Prerequisites (see README):
 *   - docker compose up postgres   (or a local Postgres on :5432)
 *   - TEST_DATABASE_URL set in .env (default: postgresql://sms:sms_dev_password@localhost:5432/school_management_test?schema=public)
 *
 * The suite seeds an academic year, classes, users and students (via the
 * real admission endpoint), then exercises: fee structures (incl. the
 * one-per-class rule), discounts (incl. the percentage cap), late-fine
 * rules (one active at a time), idempotent invoice generation with
 * discount maths, partial/full payments, overpayment rejection,
 * idempotency keys, receipt PDFs (real %PDF bytes), late fines with
 * grace days and cap, the defaulter list, the collection report and its
 * export, invoice/payment voiding, and role scoping (teacher own
 * classes, parent own child, 404-not-403 for out-of-scope reads).
 */
import { execSync } from 'node:child_process';
import { inflateSync } from 'node:zlib';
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

function daysBetween(from: string, to: string): number {
  return Math.floor(
    (new Date(`${to}T00:00:00.000Z`).getTime() - new Date(`${from}T00:00:00.000Z`).getTime()) / 86_400_000,
  );
}

describe('Fees (e2e)', () => {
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
  let grade1Id: string;
  let grade1SectionAId: string;
  let grade2Id: string;
  let grade2SectionAId: string;
  let grade3Id: string;
  let student1Id: string; // Ayesha Khan (Grade 1-A, parent login)
  let student2Id: string; // Bilal Ahmed (Grade 1-A, student login)
  let student3Id: string; // Omar Ali (Grade 2-A)

  const today = todayInRiyadh();
  const period = today.slice(0, 7); // current month, YYYY-MM

  let ayeshaInvoiceId: string;
  let bilalInvoiceId: string;
  let omarInvoiceId: string;
  let ayeshaReceiptId: string;
  let ayeshaJanInvoiceId: string; // Phase 7 — per-student invoice for 2027-01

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

    // Classes: Grade 1 (A/B), Grade 2 (A), Grade 3 (A — no fee structure).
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

    const grade3 = await http
      .post('/api/v1/classes')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Grade 3', level: 3, sections: ['A'] })
      .expect(201);
    grade3Id = grade3.body.id as string;

    // Teacher1 is class teacher of Grade 1-A; Teacher2 teaches nothing.
    await http
      .patch(`/api/v1/classes/${grade1Id}/sections/${grade1SectionAId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ classTeacherId: teacher1.id })
      .expect(200);

    // Students: two in Grade 1-A, one in Grade 2-A, one in Grade 3-A.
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
    // Bilal gets a student login (linked directly — admission creates no login).
    const studentUser = await createUser('bilal.ahmed@student.local', 'Student@123456', 'STUDENT');
    await prisma.student.update({ where: { id: student2Id }, data: { userId: studentUser.id } });
    studentToken = await login('bilal.ahmed@student.local', 'Student@123456');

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

    await http
      .post('/api/v1/students')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Hira',
        lastName: 'Shah',
        dateOfBirth: '2017-02-10',
        gender: 'FEMALE',
        enrollment: { classId: grade3Id, sectionId: (await prisma.section.findFirstOrThrow({ where: { classId: grade3Id } })).id },
        guardians: [{ name: 'Shah Zeb', relationship: 'FATHER', phone: '+966 50 000 0011', isPrimary: true }],
      })
      .expect(201);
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

  // ── Fee structures ──────────────────────────────────────────────────────

  it('creates a fee structure per class, and rejects a duplicate', async () => {
    const res = await http
      .post('/api/v1/fees/structures')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        classId: grade1Id,
        name: 'Grade 1 monthly fees',
        billingCycle: 'MONTHLY',
        components: [
          { name: 'Tuition', amountMinor: 12000 },
          { name: 'Exam fee', amountMinor: 2000 },
          { name: 'Transport', amountMinor: 3000, isOptional: true },
        ],
      })
      .expect(201);
    expect(res.body.components).toHaveLength(3);
    expect(res.body.className).toBe('Grade 1');

    await http
      .post('/api/v1/fees/structures')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        classId: grade1Id,
        name: 'Duplicate',
        components: [{ name: 'Tuition', amountMinor: 1000 }],
      })
      .expect(409);

    // Grade 2 structure for generation.
    await http
      .post('/api/v1/fees/structures')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        classId: grade2Id,
        name: 'Grade 2 monthly fees',
        components: [
          { name: 'Tuition', amountMinor: 13000 },
          { name: 'Exam fee', amountMinor: 2000 },
        ],
      })
      .expect(201);
  });

  it('forbids teachers from managing fee structures', async () => {
    await http
      .post('/api/v1/fees/structures')
      .set('Authorization', `Bearer ${teacher1Token}`)
      .send({ classId: grade1Id, name: 'Nope', components: [{ name: 'Tuition', amountMinor: 1 }] })
      .expect(403);
  });

  // ── Discounts ───────────────────────────────────────────────────────────

  it('creates discounts and rejects a percentage above 100', async () => {
    const res = await http
      .post('/api/v1/fees/discounts')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        studentId: student1Id,
        type: 'PERCENT',
        value: 20,
        reason: 'Merit scholarship',
        validFrom: '2026-08-01',
        validTo: '2027-06-30',
      })
      .expect(201);
    expect(res.body.approvedByName).toBe('Test SUPER_ADMIN');

    await http
      .post('/api/v1/fees/discounts')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        studentId: student1Id,
        type: 'PERCENT',
        value: 101,
        reason: 'Too much',
        validFrom: '2026-08-01',
        validTo: '2027-06-30',
      })
      .expect(400);

    await http
      .post('/api/v1/fees/discounts')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        studentId: student2Id,
        type: 'FIXED',
        value: 5000,
        reason: 'Sibling discount',
        validFrom: '2026-08-01',
        validTo: '2027-06-30',
      })
      .expect(201);
  });

  // ── Late-fine rules ─────────────────────────────────────────────────────

  it('keeps at most one late-fine rule active', async () => {
    const first = await http
      .post('/api/v1/fees/late-fine-rules')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ type: 'PER_DAY', value: 500, graceDays: 3, maxMinor: 5000, isActive: true })
      .expect(201);
    expect(first.body.isActive).toBe(true);

    await http
      .post('/api/v1/fees/late-fine-rules')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ type: 'FIXED', value: 1000, graceDays: 0, isActive: true })
      .expect(201);

    const list = await http
      .get('/api/v1/fees/late-fine-rules')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(list.body.filter((r: { isActive: boolean }) => r.isActive)).toHaveLength(1);

    // Reactivate the PER_DAY rule (the one the fine tests rely on).
    await http
      .patch(`/api/v1/fees/late-fine-rules/${first.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: true })
      .expect(200);
    const relist = await http
      .get('/api/v1/fees/late-fine-rules')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(relist.body.find((r: { id: string }) => r.id === first.body.id).isActive).toBe(true);
  });

  // ── Invoice generation ──────────────────────────────────────────────────

  it('generates monthly invoices idempotently, with discount maths', async () => {
    const res = await http
      .post('/api/v1/fees/invoices/generate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ period })
      .expect(201);
    expect(res.body.generated).toBe(3);
    expect(res.body.skippedExisting).toBe(0);
    // Grade 3 has no fee structure.
    expect(res.body.classesWithoutStructure).toHaveLength(1);
    expect(res.body.classesWithoutStructure[0].className).toBe('Grade 3');

    // Ayesha: 12000 + 2000 = 14000, minus 20% scholarship = 11200.
    const list = await http
      .get(`/api/v1/fees/invoices?period=${period}&pageSize=100`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(list.body.meta.total).toBe(3);
    const ayesha = list.body.data.find((i: { student: { id: string } }) => i.student.id === student1Id);
    const bilal = list.body.data.find((i: { student: { id: string } }) => i.student.id === student2Id);
    const omar = list.body.data.find((i: { student: { id: string } }) => i.student.id === student3Id);
    expect(ayesha.totalMinor).toBe(11200);
    expect(ayesha.items).toHaveLength(3); // tuition, exam fee, discount line
    expect(ayesha.items.find((i: { sourceType: string }) => i.sourceType === 'DISCOUNT').amountMinor).toBe(-2800);
    expect(bilal.totalMinor).toBe(9000); // 14000 - 5000 fixed
    expect(omar.totalMinor).toBe(15000); // 13000 + 2000, no discount
    ayeshaInvoiceId = ayesha.id;
    bilalInvoiceId = bilal.id;
    omarInvoiceId = omar.id;

    // Re-running the same month generates nothing new.
    const rerun = await http
      .post('/api/v1/fees/invoices/generate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ period })
      .expect(201);
    expect(rerun.body.generated).toBe(0);
    expect(rerun.body.skippedExisting).toBe(3);
  });

  it('generates invoices for one student only, and rejects a class the student is not in (Phase 7)', async () => {
    // A fresh period so the class-wide run above does not interfere.
    const jan = await http
      .post('/api/v1/fees/invoices/generate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ studentId: student1Id, classId: grade1Id, period: '2027-01' })
      .expect(201);
    expect(jan.body.generated).toBe(1);
    expect(jan.body.skippedExisting).toBe(0);
    expect(jan.body.invoiceIds).toHaveLength(1);
    ayeshaJanInvoiceId = jan.body.invoiceIds[0] as string;

    // Only Ayesha has an invoice for that month — Bilal and Omar do not.
    const list = await http
      .get('/api/v1/fees/invoices?period=2027-01&pageSize=100')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(list.body.meta.total).toBe(1);
    expect(list.body.data[0].student.id).toBe(student1Id);
    expect(list.body.data[0].totalMinor).toBe(11200);

    // Re-running for the same student is a no-op (idempotent).
    const rerun = await http
      .post('/api/v1/fees/invoices/generate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ studentId: student1Id, classId: grade1Id, period: '2027-01' })
      .expect(201);
    expect(rerun.body.generated).toBe(0);
    expect(rerun.body.skippedExisting).toBe(1);

    // A class the student is not enrolled in is a 400, not a silent skip.
    await http
      .post('/api/v1/fees/invoices/generate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ studentId: student1Id, classId: grade2Id, period: '2027-01' })
      .expect(400);

    // A student with no enrolment in the year is a 400, not a silent no-op.
    await http
      .post('/api/v1/fees/invoices/generate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ studentId: '00000000-0000-0000-0000-000000000000', classId: grade1Id, period: '2027-01' })
      .expect(400);
  });

  it('rejects generation with a future issue date', async () => {
    await http
      .post('/api/v1/fees/invoices/generate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ period: '2027-01', issueDate: '2999-01-01' })
      .expect(400);
  });

  // ── Role scoping on invoice reads ───────────────────────────────────────

  it('scopes invoice reads by role (404, not 403, out of scope)', async () => {
    // Teacher1 (Grade 1-A) sees Ayesha + Bilal only.
    const teacher1List = await http
      .get(`/api/v1/fees/invoices?period=${period}`)
      .set('Authorization', `Bearer ${teacher1Token}`)
      .expect(200);
    expect(teacher1List.body.meta.total).toBe(2);

    // Teacher2 teaches nothing.
    const teacher2List = await http
      .get(`/api/v1/fees/invoices?period=${period}`)
      .set('Authorization', `Bearer ${teacher2Token}`)
      .expect(200);
    expect(teacher2List.body.meta.total).toBe(0);

    // Parent sees only Ayesha.
    const parentList = await http
      .get(`/api/v1/fees/invoices?period=${period}`)
      .set('Authorization', `Bearer ${parentToken}`)
      .expect(200);
    expect(parentList.body.meta.total).toBe(1);
    expect(parentList.body.data[0].student.id).toBe(student1Id);

    // Student sees only himself.
    const studentList = await http
      .get(`/api/v1/fees/invoices?period=${period}`)
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(200);
    expect(studentList.body.meta.total).toBe(1);
    expect(studentList.body.data[0].student.id).toBe(student2Id);

    // Out-of-scope reads are 404.
    await http
      .get(`/api/v1/fees/invoices/${omarInvoiceId}`)
      .set('Authorization', `Bearer ${parentToken}`)
      .expect(404);
    await http
      .get(`/api/v1/fees/invoices/${omarInvoiceId}`)
      .set('Authorization', `Bearer ${teacher1Token}`)
      .expect(404);
    await http
      .get(`/api/v1/fees/invoices/${ayeshaInvoiceId}`)
      .set('Authorization', `Bearer ${teacher1Token}`)
      .expect(200);
  });

  // ── Payments ────────────────────────────────────────────────────────────

  it('records partial then full payment, and rejects overpayment', async () => {
    // Partial payment on Ayesha's invoice (11200).
    const partial = await http
      .post('/api/v1/fees/payments')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ invoiceId: ayeshaInvoiceId, amountMinor: 5000, method: 'CASH' })
      .expect(201);
    expect(partial.body.amountMinor).toBe(5000);
    expect(partial.body.receipt.receiptNo).toMatch(/^RCT-2026-\d{4}$/);
    ayeshaReceiptId = partial.body.receipt.id;

    const afterPartial = await http
      .get(`/api/v1/fees/invoices/${ayeshaInvoiceId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(afterPartial.body.status).toBe('PARTIALLY_PAID');
    expect(afterPartial.body.paidMinor).toBe(5000);
    expect(afterPartial.body.outstandingMinor).toBe(6200);

    // Overpayment is rejected, not silently accepted.
    await http
      .post('/api/v1/fees/payments')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ invoiceId: ayeshaInvoiceId, amountMinor: 6201, method: 'CASH' })
      .expect(400);

    // Pay the rest.
    await http
      .post('/api/v1/fees/payments')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ invoiceId: ayeshaInvoiceId, amountMinor: 6200, method: 'CARD', reference: 'CARD-9981' })
      .expect(201);
    const afterFull = await http
      .get(`/api/v1/fees/invoices/${ayeshaInvoiceId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(afterFull.body.status).toBe('PAID');
    expect(afterFull.body.outstandingMinor).toBe(0);

    // Overpayment on Bilal's invoice (9000 outstanding).
    await http
      .post('/api/v1/fees/payments')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ invoiceId: bilalInvoiceId, amountMinor: 9001, method: 'CASH' })
      .expect(400);
  });

  it('forbids teachers from recording payments', async () => {
    await http
      .post('/api/v1/fees/payments')
      .set('Authorization', `Bearer ${teacher1Token}`)
      .send({ invoiceId: bilalInvoiceId, amountMinor: 1000, method: 'CASH' })
      .expect(403);
  });

  it('replays an idempotency key instead of double-charging', async () => {
    const first = await http
      .post('/api/v1/fees/payments')
      .set('Authorization', `Bearer ${accountantToken}`)
      .set('Idempotency-Key', 'fees-test-key-1')
      .send({ invoiceId: bilalInvoiceId, amountMinor: 3000, method: 'CASH' })
      .expect(201);
    const replay = await http
      .post('/api/v1/fees/payments')
      .set('Authorization', `Bearer ${accountantToken}`)
      .set('Idempotency-Key', 'fees-test-key-1')
      .send({ invoiceId: bilalInvoiceId, amountMinor: 3000, method: 'CASH' })
      .expect(201);
    expect(replay.body.id).toBe(first.body.id);
    const invoice = await http
      .get(`/api/v1/fees/invoices/${bilalInvoiceId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(invoice.body.payments.filter((p: { status: string }) => p.status === 'POSTED')).toHaveLength(1);
    expect(invoice.body.paidMinor).toBe(3000);
  });

  // ── Receipt PDF ─────────────────────────────────────────────────────────

  it('downloads a real PDF receipt, and 404s for another child', async () => {
    // Binary bodies need an explicit parser: superagent does not buffer
    // application/pdf into res.body by default.
    const parseBinary = (res: any, cb: (err: Error | null, data?: Buffer) => void) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    };
    const res = await http
      .get(`/api/v1/fees/receipts/${ayeshaReceiptId}/download`)
      .set('Authorization', `Bearer ${adminToken}`)
      .buffer(true)
      .parse(parseBinary)
      .expect(200);
    expect(res.headers['content-type']).toMatch(/application\/pdf/);
    const buffer = res.body as Buffer;
    expect(Buffer.isBuffer(buffer)).toBe(true);
    expect(buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(buffer.length).toBeGreaterThan(1000);

    // The parent may download their own child's receipt…
    await http
      .get(`/api/v1/fees/receipts/${ayeshaReceiptId}/download`)
      .set('Authorization', `Bearer ${parentToken}`)
      .expect(200);
    // …but not another child's (Bilal's receipt).
    const bilal = await http
      .get(`/api/v1/fees/invoices/${bilalInvoiceId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const bilalReceiptId = bilal.body.payments[0].receipt.id as string;
    await http
      .get(`/api/v1/fees/receipts/${bilalReceiptId}/download`)
      .set('Authorization', `Bearer ${parentToken}`)
      .expect(404);
  });

  it('renders receipts in the school currency even when the invoice was stored in another currency (Phase 6)', async () => {
    // Invoices in this suite are stored in USD (the settings currency when
    // they were created). If the school later switches currency, receipts
    // must follow the CURRENT school currency — the live bug was a receipt
    // showing "$" everywhere after the school moved to PKR.
    // pdf-lib Flate-compresses content streams, so plain-text search of
    // the bytes never works: inflate the streams, then decode the hex and
    // literal strings pdf-lib writes for each drawn text run.
    const extractPdfText = (buffer: Buffer): string => {
      const latin = buffer.toString('latin1');
      const chunks: string[] = [];
      const streamRe = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
      let m: RegExpExecArray | null;
      while ((m = streamRe.exec(latin)) !== null) {
        const raw = Buffer.from(m[1] ?? '', 'latin1');
        try {
          chunks.push(inflateSync(raw).toString('latin1'));
        } catch {
          chunks.push(m[1] ?? '');
        }
      }
      const joined = chunks.join('\n');
      const out: string[] = [];
      for (const h of joined.matchAll(/<([0-9A-Fa-f\s]+)>/g)) {
        const hex = (h[1] ?? '').replace(/\s+/g, '');
        if (hex.length > 0 && hex.length % 2 === 0) out.push(Buffer.from(hex, 'hex').toString('latin1'));
      }
      for (const l of joined.matchAll(/\((?:\\.|[^()\\])*\)/g)) {
        out.push(l[0].slice(1, -1).replace(/\\([()\\])/g, '$1'));
      }
      return out.join(' ');
    };
    const parseBinary = (res: any, cb: (err: Error | null, data?: Buffer) => void) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    };

    await prisma.schoolSettings.updateMany({ data: { currency: 'PKR' } });
    try {
      // Drop the stored PDF (rendered with "$" at payment time) so the
      // download regenerates from the current data, as the live download
      // path does whenever the stored file is missing.
      const receipt = await prisma.receipt.findUniqueOrThrow({ where: { id: ayeshaReceiptId } });
      if (receipt.pdfFileId) {
        await prisma.fileObject.delete({ where: { id: receipt.pdfFileId } }).catch(() => undefined);
        await prisma.receipt.update({ where: { id: ayeshaReceiptId }, data: { pdfFileId: null } });
      }
      const res = await http
        .get(`/api/v1/fees/receipts/${ayeshaReceiptId}/download`)
        .set('Authorization', `Bearer ${adminToken}`)
        .buffer(true)
        .parse(parseBinary)
        .expect(200);
      const text = extractPdfText(res.body as Buffer);
      expect(text).toContain('Rs');
      expect(text).not.toContain('$');
    } finally {
      // The rest of the suite runs against USD settings.
      await prisma.schoolSettings.updateMany({ data: { currency: 'USD' } });
    }
  });

  it('shows the bank IBAN on the receipt PDF only when the school set one (Phase 7)', async () => {
    const extractPdfText = (buffer: Buffer): string => {
      const latin = buffer.toString('latin1');
      const chunks: string[] = [];
      const streamRe = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
      let m: RegExpExecArray | null;
      while ((m = streamRe.exec(latin)) !== null) {
        const raw = Buffer.from(m[1] ?? '', 'latin1');
        try {
          chunks.push(inflateSync(raw).toString('latin1'));
        } catch {
          chunks.push(m[1] ?? '');
        }
      }
      const joined = chunks.join('\n');
      const out: string[] = [];
      for (const h of joined.matchAll(/<([0-9A-Fa-f\s]+)>/g)) {
        const hex = (h[1] ?? '').replace(/\s+/g, '');
        if (hex.length > 0 && hex.length % 2 === 0) out.push(Buffer.from(hex, 'hex').toString('latin1'));
      }
      for (const l of joined.matchAll(/\((?:\\.|[^()\\])*\)/g)) {
        out.push(l[0].slice(1, -1).replace(/\\([()\\])/g, '$1'));
      }
      return out.join(' ');
    };
    const parseBinary = (res: any, cb: (err: Error | null, data?: Buffer) => void) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    };
    const downloadReceiptText = async (): Promise<string> => {
      const receipt = await prisma.receipt.findUniqueOrThrow({ where: { id: ayeshaReceiptId } });
      if (receipt.pdfFileId) {
        await prisma.fileObject.delete({ where: { id: receipt.pdfFileId } }).catch(() => undefined);
        await prisma.receipt.update({ where: { id: ayeshaReceiptId }, data: { pdfFileId: null } });
      }
      const res = await http
        .get(`/api/v1/fees/receipts/${ayeshaReceiptId}/download`)
        .set('Authorization', `Bearer ${adminToken}`)
        .buffer(true)
        .parse(parseBinary)
        .expect(200);
      return extractPdfText(res.body as Buffer);
    };

    // Deliberately fake test IBAN — never the reference school's real one.
    const testIban = 'PK00TEST0000000000000000';
    await http
      .patch('/api/v1/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ bankName: 'Meezan Bank', accountTitle: 'Qaid E Azam Model School', bankIban: testIban })
      .expect(200);
    expect(await downloadReceiptText()).toContain(testIban);

    // Cleared again, the IBAN disappears from the receipt.
    await http
      .patch('/api/v1/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ bankName: null, accountTitle: null, bankIban: null })
      .expect(200);
    expect(await downloadReceiptText()).not.toContain(testIban);
  });

  // ── Late fines, defaulters, reports ─────────────────────────────────────

  it('applies late fines with grace days and cap, idempotently', async () => {
    // Make Omar's invoice overdue: due 2026-11-15 (past), unpaid.
    const dueDate = '2026-11-15';
    await prisma.invoice.update({ where: { id: omarInvoiceId }, data: { dueDate: new Date(dueDate) } });
    const daysPastDue = daysBetween(dueDate, today);
    expect(daysPastDue).toBeGreaterThan(3);

    const res = await http
      .post('/api/v1/fees/invoices/apply-late-fines')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({})
      .expect(201);
    // Only Omar is overdue and unpaid; Ayesha is PAID, Bilal is not yet due.
    expect(res.body.fined).toBe(1);
    // PER_DAY 500 × (daysPastDue − 3 grace), capped at 5000.
    const expectedFine = Math.min(500 * (daysPastDue - 3), 5000);
    expect(res.body.totalFineMinor).toBe(expectedFine);

    const invoice = await http
      .get(`/api/v1/fees/invoices/${omarInvoiceId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(invoice.body.status).toBe('OVERDUE');
    expect(invoice.body.daysOverdue).toBe(daysPastDue);
    const fineLine = invoice.body.items.find((i: { sourceType: string }) => i.sourceType === 'FINE');
    expect(fineLine.amountMinor).toBe(expectedFine);
    expect(invoice.body.totalMinor).toBe(15000 + expectedFine);
    expect(invoice.body.outstandingMinor).toBe(15000 + expectedFine);

    // Re-applying changes nothing (same fine line, same amount).
    const rerun = await http
      .post('/api/v1/fees/invoices/apply-late-fines')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({})
      .expect(201);
    expect(rerun.body.totalFineMinor).toBe(expectedFine);
    const after = await http
      .get(`/api/v1/fees/invoices/${omarInvoiceId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(after.body.items.filter((i: { sourceType: string }) => i.sourceType === 'FINE')).toHaveLength(1);
    expect(after.body.totalMinor).toBe(15000 + expectedFine);
  });

  it('lists defaulters sorted by amount, and reports collections', async () => {
    const defaulters = await http
      .get('/api/v1/fees/defaulters')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(defaulters.body.meta.total).toBe(1);
    expect(defaulters.body.data[0].studentId).toBe(student3Id);
    expect(defaulters.body.data[0].overdueMinor).toBeGreaterThan(15000);

    const report = await http
      .get(`/api/v1/fees/reports/collections?from=${period}-01&to=${today}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    // Collected this month: Ayesha 5000 + 6200, Bilal 3000 = 14200 minor.
    expect(report.body.totals.collectedMinor).toBe(14200);
    // 4, not 3: the Phase 7 per-student test generated Ayesha's January
    // invoice too, and this report counts every non-void invoice in the year.
    expect(report.body.totals.invoiceCount).toBe(4);
    expect(report.body.totals.paidInvoiceCount).toBe(1);
    expect(report.body.totals.defaulterCount).toBe(1);
    expect(report.body.totals.overdueMinor).toBeGreaterThan(15000);
    const cash = report.body.byMethod.find((m: { method: string }) => m.method === 'CASH');
    expect(cash.collectedMinor).toBe(8000); // 5000 + 3000
    const card = report.body.byMethod.find((m: { method: string }) => m.method === 'CARD');
    expect(card.collectedMinor).toBe(6200);
    expect(report.body.byClass.find((c: { className: string }) => c.className === 'Grade 1').collectedMinor).toBe(14200);

    // Export returns a real spreadsheet.
    const exported = await http
      .get(`/api/v1/fees/reports/collections/export?from=${period}-01&to=${today}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(exported.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
    expect(exported.headers['content-disposition']).toContain('collection-report-');
  });

  // ── Voids and line items ────────────────────────────────────────────────

  it('voids an invoice with payments, keeps history, and blocks new payments', async () => {
    const voided = await http
      .post(`/api/v1/fees/invoices/${ayeshaInvoiceId}/void`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Issued to the wrong student' })
      .expect(201);
    expect(voided.body.status).toBe('VOID');
    expect(voided.body.payments.filter((p: { status: string }) => p.status === 'POSTED')).toHaveLength(2);
    expect(voided.body.voidReason).toBe('Issued to the wrong student');

    await http
      .post(`/api/v1/fees/payments`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ invoiceId: ayeshaInvoiceId, amountMinor: 100, method: 'CASH' })
      .expect(400);
    await http
      .post(`/api/v1/fees/invoices/${ayeshaInvoiceId}/void`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Again' })
      .expect(400);
  });

  it('voids a payment and reopens the balance; adds a line item; blocks lines on paid invoices', async () => {
    // Bilal: one POSTED payment of 3000. Void it.
    const invoice = await http
      .get(`/api/v1/fees/invoices/${bilalInvoiceId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const paymentId = invoice.body.payments[0].id as string;
    await http
      .post(`/api/v1/fees/payments/${paymentId}/void`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ reason: 'Cash returned' })
      .expect(201);
    const afterVoid = await http
      .get(`/api/v1/fees/invoices/${bilalInvoiceId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(afterVoid.body.status).toBe('ISSUED');
    expect(afterVoid.body.paidMinor).toBe(0);
    expect(afterVoid.body.outstandingMinor).toBe(9000);
    await http
      .post(`/api/v1/fees/payments/${paymentId}/void`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ reason: 'Again' })
      .expect(400);

    // Add the optional transport line by hand.
    const withItem = await http
      .post(`/api/v1/fees/invoices/${bilalInvoiceId}/items`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ description: 'Transport — December', amountMinor: 3000, sourceType: 'FEE' })
      .expect(201);
    expect(withItem.body.totalMinor).toBe(12000);
    expect(withItem.body.outstandingMinor).toBe(12000);

    // Pay in full, then a new line is blocked.
    await http
      .post('/api/v1/fees/payments')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ invoiceId: bilalInvoiceId, amountMinor: 12000, method: 'BANK', reference: 'TRF-1' })
      .expect(201);
    await http
      .post(`/api/v1/fees/invoices/${bilalInvoiceId}/items`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ description: 'Too late', amountMinor: 100, sourceType: 'FEE' })
      .expect(400);

    // Voiding Omar's invoice clears the defaulter list.
    await http
      .post(`/api/v1/fees/invoices/${omarInvoiceId}/void`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Student left' })
      .expect(201);
    const defaulters = await http
      .get('/api/v1/fees/defaulters')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(defaulters.body.meta.total).toBe(0);
  });

  it('accepts negative adjustment lines and blocks a line that would push the total below paid (Phase 7)', async () => {
    // Ayesha's January invoice (per-student generation above): 11200, unpaid.
    const before = await http
      .get(`/api/v1/fees/invoices/${ayeshaJanInvoiceId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(before.body.totalMinor).toBe(11200);
    expect(before.body.paidMinor).toBe(0);

    // The fee screen's Save Changes posts component deltas as adjustments —
    // a bigger discount is a negative line.
    const adjusted = await http
      .post(`/api/v1/fees/invoices/${ayeshaJanInvoiceId}/items`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ description: 'Discount adjustment', amountMinor: -500, sourceType: 'FEE' })
      .expect(201);
    expect(adjusted.body.totalMinor).toBe(10700);
    expect(adjusted.body.outstandingMinor).toBe(10700);

    // A zero line is meaningless and rejected.
    await http
      .post(`/api/v1/fees/invoices/${ayeshaJanInvoiceId}/items`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ description: 'Zero adjustment', amountMinor: 0, sourceType: 'FEE' })
      .expect(400);

    // A line that would push the total below what is already paid is
    // rejected (nothing is paid here, so the total may not go negative).
    await http
      .post(`/api/v1/fees/invoices/${ayeshaJanInvoiceId}/items`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ description: 'Too much discount', amountMinor: -11000, sourceType: 'FEE' })
      .expect(400);
  });

  it('blocks deleting a fee structure with issued invoices', async () => {
    const list = await http
      .get('/api/v1/fees/structures')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const grade1 = list.body.find((s: { classId: string }) => s.classId === grade1Id);
    await http
      .delete(`/api/v1/fees/structures/${grade1.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
  });

  it('rejects a payment on a draft-like missing invoice and unknown ids', async () => {
    await http
      .get('/api/v1/fees/invoices/00000000-0000-0000-0000-000000000000')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(404);
    await http
      .post('/api/v1/fees/payments')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ invoiceId: '00000000-0000-0000-0000-000000000000', amountMinor: 100, method: 'CASH' })
      .expect(404);
  });
});
