/**
 * Expenses e2e tests (Module 7) — run against a real PostgreSQL database.
 *
 * Prerequisites (see README):
 *   - docker compose up postgres   (or a local Postgres on :5432)
 *   - TEST_DATABASE_URL set in .env (default: postgresql://sms:sms_dev_password@localhost:5432/school_management_test?schema=public)
 *
 * Covers: categories (create/duplicate/deactivate-blocked), vendors,
 * expense creation and the approval workflow (PENDING → APPROVED → PAID,
 * REJECTED, VOID), receipt upload/download/removal, monthly/yearly
 * reports with exact totals (report fixtures live in November 2025 so no
 * other test's December 2026 expenses can pollute them), Excel/CSV
 * export, and role scoping (teachers/students/parents get 403 everywhere).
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
const ACCOUNTANT = { email: 'accountant@school.local', password: 'Accountant@123456' };
const TEACHER = { email: 'teacher@school.local', password: 'Teacher@123456' };
const STUDENT = { email: 'student@school.local', password: 'Student@123456' };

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
];

describe('Expenses (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let prisma: PrismaClient;

  let adminToken: string;
  let principalToken: string;
  let accountantToken: string;
  let teacherToken: string;
  let studentToken: string;

  let utilitiesId: string;
  let stationeryId: string;
  let transportId: string;
  let powerVendorId: string;
  let noorVendorId: string;

  async function createUser(
    email: string,
    password: string,
    role: 'SUPER_ADMIN' | 'ADMIN' | 'ACCOUNTANT' | 'TEACHER' | 'STUDENT',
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

  /** Create an expense and drive it to the given status. Returns its id. */
  async function seedExpense(spec: {
    categoryId: string;
    vendorId?: string;
    amountMinor: number;
    expenseDate: string;
    description: string;
    paymentMethod?: 'CASH' | 'CARD' | 'BANK' | 'ONLINE';
    status: 'PENDING' | 'APPROVED' | 'PAID' | 'REJECTED' | 'VOID';
  }): Promise<string> {
    const res = await http
      .post('/api/v1/expenses')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        categoryId: spec.categoryId,
        vendorId: spec.vendorId,
        amountMinor: spec.amountMinor,
        expenseDate: spec.expenseDate,
        description: spec.description,
        paymentMethod: spec.paymentMethod ?? 'BANK',
      })
      .expect(201);
    const id = res.body.id as string;
    if (spec.status === 'PENDING') return id;
    if (spec.status === 'REJECTED') {
      await http
        .post(`/api/v1/expenses/${id}/reject`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ reason: 'Not in budget' })
        .expect(201);
      return id;
    }
    await http
      .post(`/api/v1/expenses/${id}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({})
      .expect(201);
    if (spec.status === 'APPROVED') return id;
    if (spec.status === 'PAID') {
      await http
        .post(`/api/v1/expenses/${id}/mark-paid`)
        .set('Authorization', `Bearer ${accountantToken}`)
        .send({})
        .expect(201);
      return id;
    }
    // VOID
    await http
      .post(`/api/v1/expenses/${id}/void`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Duplicate entry' })
      .expect(201);
    return id;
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
    await createUser('principal@school.local', 'Admin@123456', 'ADMIN');
    await createUser(ACCOUNTANT.email, ACCOUNTANT.password, 'ACCOUNTANT');
    await createUser(TEACHER.email, TEACHER.password, 'TEACHER');
    await createUser(STUDENT.email, STUDENT.password, 'STUDENT');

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
    principalToken = await login('principal@school.local', 'Admin@123456');
    accountantToken = await login(ACCOUNTANT.email, ACCOUNTANT.password);
    teacherToken = await login(TEACHER.email, TEACHER.password);
    studentToken = await login(STUDENT.email, STUDENT.password);

    // Seed categories + vendors via the API (also exercises creation).
    const utilities = await http
      .post('/api/v1/expenses/categories')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ name: 'Utilities', description: 'Power, water, internet' })
      .expect(201);
    utilitiesId = utilities.body.id as string;
    const stationery = await http
      .post('/api/v1/expenses/categories')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ name: 'Stationery' })
      .expect(201);
    stationeryId = stationery.body.id as string;
    const transport = await http
      .post('/api/v1/expenses/categories')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ name: 'Transport' })
      .expect(201);
    transportId = transport.body.id as string;

    const power = await http
      .post('/api/v1/expenses/vendors')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ name: 'City Power & Water Co.', phone: '+966 11 000 0001' })
      .expect(201);
    powerVendorId = power.body.id as string;
    const noor = await http
      .post('/api/v1/expenses/vendors')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ name: 'Al-Noor Stationery', contact: 'Mr Noor' })
      .expect(201);
    noorVendorId = noor.body.id as string;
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

  // ── Categories ──────────────────────────────────────────────────────────

  it('rejects a duplicate category name and lists categories with totals', async () => {
    await http
      .post('/api/v1/expenses/categories')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ name: 'Utilities' })
      .expect(409);
    const res = await http
      .get('/api/v1/expenses/categories')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(res.body.map((c: { name: string }) => c.name)).toEqual([
      'Stationery',
      'Transport',
      'Utilities',
    ]);
    expect(res.body[0]).toMatchObject({ expenseCount: 0, totalMinor: 0, isActive: true });
  });

  it('deactivates an unused category but blocks deactivation while expenses exist', async () => {
    const created = await http
      .post('/api/v1/expenses/categories')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ name: 'Events' })
      .expect(201);
    await http
      .delete(`/api/v1/expenses/categories/${created.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    // Utilities has no expenses yet at this point in the suite — create one,
    // then deactivation must fail.
    await seedExpense({
      categoryId: utilitiesId,
      vendorId: powerVendorId,
      amountMinor: 1000,
      expenseDate: '2026-12-01',
      description: 'Small utility bill',
      status: 'PAID',
    });
    await http
      .delete(`/api/v1/expenses/categories/${utilitiesId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
  });

  it('keeps teachers and students out of categories (403)', async () => {
    await http
      .get('/api/v1/expenses/categories')
      .set('Authorization', `Bearer ${teacherToken}`)
      .expect(403);
    await http
      .post('/api/v1/expenses/categories')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ name: 'Sneaky' })
      .expect(403);
  });

  // ── Vendors ─────────────────────────────────────────────────────────────

  it('creates, updates and lists vendors', async () => {
    const created = await http
      .post('/api/v1/expenses/vendors')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ name: 'Swift Transport Services', contact: 'Dispatch', phone: '+966 55 000 0002' })
      .expect(201);
    const updated = await http
      .patch(`/api/v1/expenses/vendors/${created.body.id}`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ phone: '+966 55 000 0003' })
      .expect(200);
    expect(updated.body.phone).toBe('+966 55 000 0003');
    const list = await http
      .get('/api/v1/expenses/vendors')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(list.body.map((v: { name: string }) => v.name)).toContain('Swift Transport Services');
  });

  it('blocks deactivating a vendor that still has expenses', async () => {
    await http
      .delete(`/api/v1/expenses/vendors/${powerVendorId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
  });

  // ── Expense creation ────────────────────────────────────────────────────

  it('creates a PENDING expense; Admin cannot create, Teacher cannot create', async () => {
    const res = await http
      .post('/api/v1/expenses')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        categoryId: stationeryId,
        vendorId: noorVendorId,
        amountMinor: 12000,
        expenseDate: '2026-12-03',
        description: 'Notebooks and pens',
        paymentMethod: 'CASH',
      })
      .expect(201);
    expect(res.body).toMatchObject({
      status: 'PENDING',
      categoryName: 'Stationery',
      vendorName: 'Al-Noor Stationery',
      amountMinor: 12000,
    });
    await http
      .post('/api/v1/expenses')
      .set('Authorization', `Bearer ${principalToken}`)
      .send({
        categoryId: stationeryId,
        amountMinor: 1000,
        expenseDate: '2026-12-03',
        description: 'Admin creating',
        paymentMethod: 'CASH',
      })
      .expect(403);
    await http
      .post('/api/v1/expenses')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        categoryId: stationeryId,
        amountMinor: 1000,
        expenseDate: '2026-12-03',
        description: 'Teacher creating',
        paymentMethod: 'CASH',
      })
      .expect(403);
  });

  it('allows an expense without a vendor, and rejects future dates and unknown categories', async () => {
    const res = await http
      .post('/api/v1/expenses')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        categoryId: transportId,
        amountMinor: 5000,
        expenseDate: '2026-12-04',
        description: 'Taxi for a school trip',
        paymentMethod: 'CASH',
      })
      .expect(201);
    expect(res.body.vendorId).toBeNull();
    expect(res.body.vendorName).toBeNull();
    await http
      .post('/api/v1/expenses')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        categoryId: transportId,
        amountMinor: 5000,
        expenseDate: '2999-01-01',
        description: 'Future',
        paymentMethod: 'CASH',
      })
      .expect(400);
    await http
      .post('/api/v1/expenses')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        categoryId: '00000000-0000-0000-0000-000000000000',
        amountMinor: 5000,
        expenseDate: '2026-12-04',
        description: 'Unknown category',
        paymentMethod: 'CASH',
      })
      .expect(404);
  });

  // ── Approval workflow ───────────────────────────────────────────────────

  it('runs PENDING → APPROVED → PAID, and rejects illegal transitions', async () => {
    const id = await seedExpense({
      categoryId: stationeryId,
      vendorId: noorVendorId,
      amountMinor: 7000,
      expenseDate: '2026-12-05',
      description: 'Whiteboard markers',
      status: 'PENDING',
    });
    // Accountant cannot approve (approve is Admin/Super Admin only).
    await http
      .post(`/api/v1/expenses/${id}/approve`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({})
      .expect(403);
    // Cannot mark a pending expense paid.
    await http
      .post(`/api/v1/expenses/${id}/mark-paid`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({})
      .expect(400);
    const approved = await http
      .post(`/api/v1/expenses/${id}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({})
      .expect(201);
    expect(approved.body.status).toBe('APPROVED');
    expect(approved.body.approvedByName).toBeTruthy();
    // Cannot approve twice, cannot edit once approved.
    await http
      .post(`/api/v1/expenses/${id}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({})
      .expect(400);
    await http
      .patch(`/api/v1/expenses/${id}`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ amountMinor: 8000 })
      .expect(400);
    const paid = await http
      .post(`/api/v1/expenses/${id}/mark-paid`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({})
      .expect(201);
    expect(paid.body.status).toBe('PAID');
    expect(paid.body.paidAt).toBeTruthy();
  });

  it('rejects with a reason and voids with history kept', async () => {
    const rejectedId = await seedExpense({
      categoryId: transportId,
      amountMinor: 40000,
      expenseDate: '2026-12-06',
      description: 'Staff party catering',
      status: 'PENDING',
    });
    const rejected = await http
      .post(`/api/v1/expenses/${rejectedId}/reject`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Not in budget' })
      .expect(201);
    expect(rejected.body).toMatchObject({ status: 'REJECTED', rejectReason: 'Not in budget' });

    const paidId = await seedExpense({
      categoryId: utilitiesId,
      vendorId: powerVendorId,
      amountMinor: 9000,
      expenseDate: '2026-12-06',
      description: 'Water bill',
      status: 'PAID',
    });
    const voided = await http
      .post(`/api/v1/expenses/${paidId}/void`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Duplicate entry' })
      .expect(201);
    expect(voided.body).toMatchObject({ status: 'VOID', voidReason: 'Duplicate entry' });
    // Still readable after voiding, and cannot be voided twice.
    const read = await http
      .get(`/api/v1/expenses/${paidId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(read.body.status).toBe('VOID');
    await http
      .post(`/api/v1/expenses/${paidId}/void`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Again' })
      .expect(400);
  });

  it('edits a pending expense', async () => {
    const id = await seedExpense({
      categoryId: stationeryId,
      amountMinor: 2000,
      expenseDate: '2026-12-07',
      description: 'Draft expense',
      status: 'PENDING',
    });
    const updated = await http
      .patch(`/api/v1/expenses/${id}`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ amountMinor: 2500, description: 'Draft expense (revised)' })
      .expect(200);
    expect(updated.body).toMatchObject({ amountMinor: 2500, description: 'Draft expense (revised)' });
  });

  // ── Receipts ────────────────────────────────────────────────────────────

  it('uploads, downloads and removes a receipt (file is kept, only the link is removed)', async () => {
    const id = await seedExpense({
      categoryId: utilitiesId,
      vendorId: powerVendorId,
      amountMinor: 45000,
      expenseDate: '2026-12-08',
      description: 'December electricity bill',
      status: 'APPROVED',
    });
    const uploaded = await http
      .post(`/api/v1/expenses/${id}/receipt`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .attach('file', Buffer.from('%PDF-1.4 fake receipt content'), 'electricity-bill.pdf')
      .expect(201);
    expect(uploaded.body.receiptFileName).toBe('electricity-bill.pdf');
    expect(uploaded.body.receiptFileId).toBeTruthy();

    // Binary bodies need an explicit parser: superagent does not buffer
    // non-JSON responses by default.
    const parseBinary = (res: any, cb: (err: Error | null, data?: Buffer) => void) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    };
    const downloaded = await http
      .get(`/api/v1/expenses/${id}/receipt/download`)
      .set('Authorization', `Bearer ${adminToken}`)
      .buffer(true)
      .parse(parseBinary)
      .expect(200);
    expect(downloaded.headers['content-type']).toBe('application/pdf');
    const buffer = downloaded.body as Buffer;
    expect(Buffer.isBuffer(buffer)).toBe(true);
    expect(buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    // Disallowed file type → 400.
    await http
      .post(`/api/v1/expenses/${id}/receipt`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .attach('file', Buffer.from('MZ fake exe'), 'evil.exe')
      .expect(400);

    // Removing the receipt unlinks it; the file stays on disk (verified by
    // the service unit test asserting no FileObject delete).
    const removed = await http
      .delete(`/api/v1/expenses/${id}/receipt`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .expect(200);
    expect(removed.body.receiptFileId).toBeNull();
    await http
      .get(`/api/v1/expenses/${id}/receipt/download`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
  });

  // ── Reports (November 2025 fixtures — isolated from December 2026 tests) ──

  it('reports exact monthly and yearly totals (APPROVED + PAID only)', async () => {
    await seedExpense({
      categoryId: utilitiesId,
      vendorId: powerVendorId,
      amountMinor: 45000,
      expenseDate: '2025-11-05',
      description: 'November electricity',
      paymentMethod: 'BANK',
      status: 'PAID',
    });
    await seedExpense({
      categoryId: utilitiesId,
      vendorId: powerVendorId,
      amountMinor: 8000,
      expenseDate: '2025-11-06',
      description: 'November water',
      paymentMethod: 'CASH',
      status: 'APPROVED',
    });
    await seedExpense({
      categoryId: stationeryId,
      vendorId: noorVendorId,
      amountMinor: 12000,
      expenseDate: '2025-11-07',
      description: 'November stationery',
      paymentMethod: 'CARD',
      status: 'PAID',
    });
    await seedExpense({
      categoryId: transportId,
      amountMinor: 3000,
      expenseDate: '2025-11-08',
      description: 'November taxi (still pending)',
      paymentMethod: 'CASH',
      status: 'PENDING',
    });
    await seedExpense({
      categoryId: utilitiesId,
      vendorId: powerVendorId,
      amountMinor: 9999,
      expenseDate: '2025-11-09',
      description: 'November duplicate (voided)',
      paymentMethod: 'BANK',
      status: 'VOID',
    });

    const monthly = await http
      .get('/api/v1/expenses/reports/monthly?year=2025&month=11')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(monthly.body).toMatchObject({
      year: 2025,
      month: 11,
      totalMinor: 65000,
      expenseCount: 3,
    });
    expect(monthly.body.byCategory).toEqual([
      { categoryId: utilitiesId, categoryName: 'Utilities', totalMinor: 53000, expenseCount: 2 },
      { categoryId: stationeryId, categoryName: 'Stationery', totalMinor: 12000, expenseCount: 1 },
    ]);
    expect(monthly.body.byVendor).toEqual([
      { vendorId: powerVendorId, vendorName: 'City Power & Water Co.', totalMinor: 53000, expenseCount: 2 },
      { vendorId: noorVendorId, vendorName: 'Al-Noor Stationery', totalMinor: 12000, expenseCount: 1 },
    ]);
    expect(monthly.body.byPaymentMethod).toEqual([
      { method: 'BANK', totalMinor: 45000, expenseCount: 1 },
      { method: 'CARD', totalMinor: 12000, expenseCount: 1 },
      { method: 'CASH', totalMinor: 8000, expenseCount: 1 },
    ]);

    const yearly = await http
      .get('/api/v1/expenses/reports/yearly?year=2025')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(yearly.body).toMatchObject({ year: 2025, totalMinor: 65000, expenseCount: 3 });
    expect(yearly.body.byMonth).toHaveLength(12);
    expect(yearly.body.byMonth[10]).toEqual({ month: '2025-11', totalMinor: 65000, expenseCount: 3 });
    expect(yearly.body.byMonth[0]).toEqual({ month: '2025-01', totalMinor: 0, expenseCount: 0 });
    expect(yearly.body.byCategory).toHaveLength(2);
  });

  it('exports the monthly report and the filtered list as Excel and CSV', async () => {
    const monthlyXlsx = await http
      .get('/api/v1/expenses/reports/monthly/export?year=2025&month=11&format=xlsx')
      .set('Authorization', `Bearer ${adminToken}`)
      .buffer(true)
      .parse((res: any, cb: (err: Error | null, data?: Buffer) => void) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(monthlyXlsx.headers['content-type']).toContain('spreadsheetml.sheet');
    expect((monthlyXlsx.body as Buffer).length).toBeGreaterThan(100);

    const listCsv = await http
      .get('/api/v1/expenses/export?status=PAID&format=csv')
      .set('Authorization', `Bearer ${accountantToken}`)
      .expect(200);
    expect(listCsv.headers['content-type']).toContain('text/csv');
    expect(listCsv.text).toContain('Small utility bill');
  });

  // ── List, filters, RBAC ─────────────────────────────────────────────────

  it('lists with filters and pagination totals', async () => {
    const paid = await http
      .get('/api/v1/expenses?status=PAID&pageSize=100')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(paid.body.meta.total).toBeGreaterThanOrEqual(3);
    expect(paid.body.data.every((e: { status: string }) => e.status === 'PAID')).toBe(true);
    expect(paid.body.totals.reportableCount).toBe(paid.body.meta.total);
    const byCategory = await http
      .get(`/api/v1/expenses?categoryId=${transportId}&pageSize=100`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(byCategory.body.data.every((e: { categoryId: string }) => e.categoryId === transportId)).toBe(true);
  });

  it('keeps teachers and students out of expenses and reports (403), and rejects anonymous calls (401)', async () => {
    await http.get('/api/v1/expenses').set('Authorization', `Bearer ${teacherToken}`).expect(403);
    await http.get('/api/v1/expenses').set('Authorization', `Bearer ${studentToken}`).expect(403);
    await http
      .get('/api/v1/expenses/reports/monthly?year=2025&month=11')
      .set('Authorization', `Bearer ${teacherToken}`)
      .expect(403);
    await http.get('/api/v1/expenses').expect(401);
    await http.get('/api/v1/expenses/00000000-0000-0000-0000-000000000000')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(404);
  });
});
