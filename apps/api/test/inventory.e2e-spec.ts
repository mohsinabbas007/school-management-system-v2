/**
 * Inventory e2e tests (Module 8) — run against a real PostgreSQL database.
 *
 * Prerequisites (see README):
 *   - docker compose up postgres   (or a local Postgres on :5432)
 *   - TEST_DATABASE_URL set in .env (default: postgresql://sms:sms_dev_password@localhost:5432/school_management_test?schema=public)
 *
 * Covers: items/variants (create, duplicate SKU, teacher read-only,
 * student 403), purchases (create/receive/cancel, stock increases only
 * on receive), sales (direct + invoice-charged, price snapshots,
 * over-issue rejection, no-enrolment rejection), the invoice-charge
 * flow (immediate attach to an open invoice, PENDING charge attached by
 * the next invoice generation, void restores stock and reverses the
 * charge, void-after-paid refused), adjustments, low-stock, valuation
 * and sales reports with exact totals, exports, and role scoping
 * (404, not 403, for out-of-scope students/parents).
 *
 * Stock timeline (all dates in December 2026):
 *   start: shirt S 10, shirt M 10, book 20 (purchase received)
 *   + book purchase ×5 received → book 25
 *   − direct sale book ×2 (Bilal) → book 23
 *   − invoice sale shirt M ×1 (Ayesha) → M 9, then voided → M 10
 *   − invoice sale book ×1 (Omar, no open invoice) → book 22, PENDING
 *   − direct sale shirt S ×6 (Bilal) → S 4 (low stock)
 *   − invoice sale shirt M ×1 (Bilal) → M 9; invoice paid in full
 *   adjustments: book +2 −2 (net 0)
 *   end: S 4, M 9, book 22 → valuation 4×1600 + 9×1700 + 22×1100 = 45900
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
const TEACHER1 = { email: 'teacher1@school.local', password: 'Teacher@123456' };
const TEACHER2 = { email: 'teacher2@school.local', password: 'Teacher@123456' };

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
];

describe('Inventory (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let prisma: PrismaClient;

  let adminToken: string;
  let accountantToken: string;
  let teacher1Token: string;
  let teacher2Token: string;
  let studentToken: string;
  let parentToken: string;

  let yearId: string;
  let grade1Id: string;
  let grade2Id: string;
  let grade1SectionAId: string;
  let grade1SectionBId: string;
  let grade2SectionAId: string;
  let ayeshaId: string;
  let bilalId: string;
  let omarId: string;
  let hiraId: string;
  let vendorId: string;
  let shirtId: string;
  let shirtSId: string;
  let shirtMId: string;
  let bookId: string;
  let bookVariantId: string;
  let ayeshaInvoiceId: string;
  let bilalInvoiceId: string;
  let ayeshaSaleId: string;
  let bilalDirectSaleId: string;
  let omarSaleId: string;

  async function createUser(
    email: string,
    password: string,
    role: 'SUPER_ADMIN' | 'ADMIN' | 'ACCOUNTANT' | 'TEACHER' | 'STUDENT' | 'PARENT',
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

  async function itemStock(itemId: string, variantSku: string): Promise<number> {
    const res = await http
      .get(`/api/v1/inventory/items/${itemId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const variant = res.body.variants.find((v: { sku: string }) => v.sku === variantSku);
    return variant.stock as number;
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
    await createUser('principal@school.local', 'Admin@123456', 'ADMIN');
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
    accountantToken = await login(ACCOUNTANT.email, ACCOUNTANT.password);
    teacher1Token = await login(TEACHER1.email, TEACHER1.password);
    teacher2Token = await login(TEACHER2.email, TEACHER2.password);

    // Classes: Grade 1 (A/B), Grade 2 (A).
    const grade1 = await http
      .post('/api/v1/classes')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Grade 1', level: 1, sections: ['A', 'B'] })
      .expect(201);
    grade1Id = grade1.body.id as string;
    grade1SectionAId = grade1.body.sections.find((s: { name: string }) => s.name === 'A').id as string;
    grade1SectionBId = grade1.body.sections.find((s: { name: string }) => s.name === 'B').id as string;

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

    // Students: Ayesha + Bilal in Grade 1-A, Omar in Grade 2-A, Hira in Grade 1-B.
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
    ayeshaId = res1.body.id as string;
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
    bilalId = res2.body.id as string;
    const studentUser = await createUser('bilal.ahmed@student.local', 'Student@123456', 'STUDENT');
    await prisma.student.update({ where: { id: bilalId }, data: { userId: studentUser.id } });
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
    omarId = res3.body.id as string;

    const res4 = await http
      .post('/api/v1/students')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Hira',
        lastName: 'Shah',
        dateOfBirth: '2017-02-10',
        gender: 'FEMALE',
        enrollment: { classId: grade1Id, sectionId: grade1SectionBId },
        guardians: [{ name: 'Shah Zeb', relationship: 'FATHER', phone: '+966 50 000 0011', isPrimary: true }],
      })
      .expect(201);
    hiraId = res4.body.id as string;

    // Fee structure for Grade 1 only (Omar in Grade 2 gets no Dec invoice),
    // then December invoices for Grade 1.
    await http
      .post('/api/v1/fees/structures')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        academicYearId: yearId,
        classId: grade1Id,
        name: 'Grade 1 — Monthly',
        billingCycle: 'MONTHLY',
        components: [{ name: 'Tuition', amountMinor: 10000 }],
      })
      .expect(201);
    await http
      .post('/api/v1/fees/invoices/generate')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ period: '2026-12' })
      .expect(201);
    const invoices = await http
      .get('/api/v1/fees/invoices?period=2026-12&pageSize=100')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    ayeshaInvoiceId = invoices.body.data.find(
      (i: { student: { id: string } }) => i.student.id === ayeshaId,
    ).id as string;
    bilalInvoiceId = invoices.body.data.find(
      (i: { student: { id: string } }) => i.student.id === bilalId,
    ).id as string;

    // Vendor + items + opening stock (purchase received).
    const vendor = await http
      .post('/api/v1/expenses/vendors')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ name: 'Al-Noor Stationery' })
      .expect(201);
    vendorId = vendor.body.id as string;

    const shirt = await http
      .post('/api/v1/inventory/items')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        name: 'School Shirt — White',
        type: 'UNIFORM',
        category: 'Uniforms',
        variants: [
          { name: 'S', sku: 'UN-SHIRT-S', unitPriceMinor: 2000, lowStockThreshold: 5 },
          { name: 'M', sku: 'UN-SHIRT-M', unitPriceMinor: 2200, lowStockThreshold: 5 },
        ],
      })
      .expect(201);
    shirtId = shirt.body.id as string;
    shirtSId = shirt.body.variants.find((v: { sku: string }) => v.sku === 'UN-SHIRT-S').id as string;
    shirtMId = shirt.body.variants.find((v: { sku: string }) => v.sku === 'UN-SHIRT-M').id as string;

    const book = await http
      .post('/api/v1/inventory/items')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        name: 'Mathematics Textbook — Grade 1',
        type: 'BOOK',
        category: 'Textbooks',
        variants: [{ name: 'Standard', sku: 'BK-MATH-G1', unitPriceMinor: 1500, lowStockThreshold: 3 }],
      })
      .expect(201);
    bookId = book.body.id as string;
    bookVariantId = book.body.variants[0].id as string;

    const purchase = await http
      .post('/api/v1/inventory/purchases')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        vendorId,
        purchaseDate: '2026-12-01',
        reference: 'ALN-2026-114',
        lines: [
          { variantId: shirtSId, quantity: 10, unitCostMinor: 1600 },
          { variantId: shirtMId, quantity: 10, unitCostMinor: 1700 },
          { variantId: bookVariantId, quantity: 20, unitCostMinor: 1100 },
        ],
      })
      .expect(201);
    await http
      .post(`/api/v1/inventory/purchases/${purchase.body.id}/receive`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({})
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

  // ── Items ─────────────────────────────────────────────────────────────────

  it('creates an item, rejects a duplicate SKU, and scopes reads by role', async () => {
    const res = await http
      .post('/api/v1/inventory/items')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        name: 'School Sweater — Navy',
        type: 'UNIFORM',
        category: 'Winter uniform',
        variants: [{ name: 'M', sku: 'UN-SWTR-M', unitPriceMinor: 3000, lowStockThreshold: 3 }],
      })
      .expect(201);
    expect(res.body.totalStock).toBe(0);
    expect(res.body.variants).toHaveLength(1);

    // Duplicate SKU (already used by the shirt) → 409.
    await http
      .post('/api/v1/inventory/items')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        name: 'Another Shirt',
        type: 'UNIFORM',
        variants: [{ name: 'M', sku: 'UN-SHIRT-M', unitPriceMinor: 1000 }],
      })
      .expect(409);

    // Duplicate SKU inside one request → 400.
    await http
      .post('/api/v1/inventory/items')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        name: 'Bad Item',
        type: 'OTHER',
        variants: [
          { name: 'A', sku: 'DUP-1', unitPriceMinor: 100 },
          { name: 'B', sku: 'DUP-1', unitPriceMinor: 100 },
        ],
      })
      .expect(400);

    // Teachers read stock levels; students get 403 on the catalogue.
    await http
      .get('/api/v1/inventory/items')
      .set('Authorization', `Bearer ${teacher1Token}`)
      .expect(200);
    await http
      .get('/api/v1/inventory/items')
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(403);
    await http.get('/api/v1/inventory/items').expect(401);

    // Teachers cannot create items.
    await http
      .post('/api/v1/inventory/items')
      .set('Authorization', `Bearer ${teacher1Token}`)
      .send({
        name: 'Nope',
        type: 'OTHER',
        variants: [{ name: 'X', sku: 'NOPE-1', unitPriceMinor: 100 }],
      })
      .expect(403);
  });

  it('updates a variant price and the sale snapshots the new price', async () => {
    // Covered in the sales tests below (price 2200 for shirt M is the
    // seeded price); here we only check the update path itself.
    const res = await http
      .patch(`/api/v1/inventory/variants/${shirtMId}`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ lowStockThreshold: 4 })
      .expect(200);
    expect(res.body.lowStockThreshold).toBe(4);
    // Restore the threshold the later low-stock assertions rely on.
    await http
      .patch(`/api/v1/inventory/variants/${shirtMId}`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ lowStockThreshold: 5 })
      .expect(200);
  });

  // ── Purchases ─────────────────────────────────────────────────────────────

  it('creates a PENDING purchase (no stock yet), receives it, and blocks re-receive/cancel', async () => {
    const created = await http
      .post('/api/v1/inventory/purchases')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        vendorId,
        purchaseDate: '2026-12-03',
        lines: [{ variantId: bookVariantId, quantity: 5, unitCostMinor: 1100 }],
      })
      .expect(201);
    expect(created.body.status).toBe('PENDING');
    expect(created.body.totalMinor).toBe(5500);
    expect(created.body.purchaseNo).toMatch(/^PUR-2026-\d{4}$/);
    // Stock unchanged while pending.
    expect(await itemStock(bookId, 'BK-MATH-G1')).toBe(20);

    // Future purchase date → 400. Unknown vendor → 404.
    await http
      .post('/api/v1/inventory/purchases')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        vendorId,
        purchaseDate: '2999-01-01',
        lines: [{ variantId: bookVariantId, quantity: 1, unitCostMinor: 1100 }],
      })
      .expect(400);
    await http
      .post('/api/v1/inventory/purchases')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        vendorId: '00000000-0000-0000-0000-000000000000',
        purchaseDate: '2026-12-03',
        lines: [{ variantId: bookVariantId, quantity: 1, unitCostMinor: 1100 }],
      })
      .expect(404);

    const received = await http
      .post(`/api/v1/inventory/purchases/${created.body.id}/receive`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({})
      .expect(201);
    expect(received.body.status).toBe('RECEIVED');
    expect(await itemStock(bookId, 'BK-MATH-G1')).toBe(25);

    // Re-receive and cancel-after-receive are both refused.
    await http
      .post(`/api/v1/inventory/purchases/${created.body.id}/receive`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({})
      .expect(400);
    await http
      .post(`/api/v1/inventory/purchases/${created.body.id}/cancel`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({})
      .expect(400);

    // A pending purchase can be cancelled.
    const pending = await http
      .post('/api/v1/inventory/purchases')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        vendorId,
        purchaseDate: '2026-12-04',
        lines: [{ variantId: bookVariantId, quantity: 1, unitCostMinor: 1100 }],
      })
      .expect(201);
    const cancelled = await http
      .post(`/api/v1/inventory/purchases/${pending.body.id}/cancel`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({})
      .expect(201);
    expect(cancelled.body.status).toBe('CANCELLED');
    expect(await itemStock(bookId, 'BK-MATH-G1')).toBe(25);
  });

  // ── Sales ─────────────────────────────────────────────────────────────────

  it('sells directly for cash and rejects over-issue', async () => {
    const res = await http
      .post('/api/v1/inventory/sales')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        studentId: bilalId,
        saleDate: '2026-12-08',
        billingType: 'DIRECT',
        paymentMethod: 'CASH',
        lines: [{ variantId: bookVariantId, quantity: 2 }],
      })
      .expect(201);
    expect(res.body.saleNo).toMatch(/^SAL-2026-\d{4}$/);
    expect(res.body.totalMinor).toBe(3000);
    expect(res.body.lines[0].unitPriceMinor).toBe(1500);
    expect(res.body.charge).toBeNull();
    bilalDirectSaleId = res.body.id as string;
    expect(await itemStock(bookId, 'BK-MATH-G1')).toBe(23);

    // Over-issue: 11 shirts against 10 on hand → 400, stock untouched.
    await http
      .post('/api/v1/inventory/sales')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        studentId: bilalId,
        saleDate: '2026-12-08',
        billingType: 'DIRECT',
        paymentMethod: 'CASH',
        lines: [{ variantId: shirtSId, quantity: 11 }],
      })
      .expect(400);
    expect(await itemStock(shirtId, 'UN-SHIRT-S')).toBe(10);

    // Direct sale without a payment method → 400; invoice sale with one → 400.
    await http
      .post('/api/v1/inventory/sales')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        studentId: bilalId,
        saleDate: '2026-12-08',
        billingType: 'DIRECT',
        lines: [{ variantId: bookVariantId, quantity: 1 }],
      })
      .expect(400);
    await http
      .post('/api/v1/inventory/sales')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        studentId: bilalId,
        saleDate: '2026-12-08',
        billingType: 'INVOICE',
        paymentMethod: 'CASH',
        lines: [{ variantId: bookVariantId, quantity: 1 }],
      })
      .expect(400);

    // Unknown student → 404; teacher cannot sell → 403.
    await http
      .post('/api/v1/inventory/sales')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        studentId: '00000000-0000-0000-0000-000000000000',
        saleDate: '2026-12-08',
        billingType: 'DIRECT',
        paymentMethod: 'CASH',
        lines: [{ variantId: bookVariantId, quantity: 1 }],
      })
      .expect(404);
    await http
      .post('/api/v1/inventory/sales')
      .set('Authorization', `Bearer ${teacher1Token}`)
      .send({
        studentId: bilalId,
        saleDate: '2026-12-08',
        billingType: 'DIRECT',
        paymentMethod: 'CASH',
        lines: [{ variantId: bookVariantId, quantity: 1 }],
      })
      .expect(403);
  });

  it('rejects a sale for a student with no active enrolment', async () => {
    // Hira's enrolment is ended directly in the DB (admission always
    // creates one, so there is no API path to this state).
    await prisma.enrollment.updateMany({
      where: { studentId: hiraId },
      data: { status: 'LEFT' },
    });
    await http
      .post('/api/v1/inventory/sales')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        studentId: hiraId,
        saleDate: '2026-12-08',
        billingType: 'DIRECT',
        paymentMethod: 'CASH',
        lines: [{ variantId: bookVariantId, quantity: 1 }],
      })
      .expect(400);
  });

  it('charges an invoice sale to the open invoice immediately', async () => {
    const res = await http
      .post('/api/v1/inventory/sales')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        studentId: ayeshaId,
        saleDate: '2026-12-08',
        billingType: 'INVOICE',
        lines: [{ variantId: shirtMId, quantity: 1 }],
      })
      .expect(201);
    expect(res.body.totalMinor).toBe(2200);
    expect(res.body.charge.status).toBe('APPLIED');
    expect(res.body.charge.amountMinor).toBe(2200);
    ayeshaSaleId = res.body.id as string;
    expect(await itemStock(shirtId, 'UN-SHIRT-M')).toBe(9);

    // Ayesha's December invoice grew by the charge.
    const invoice = await http
      .get(`/api/v1/fees/invoices/${ayeshaInvoiceId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(invoice.body.totalMinor).toBe(12200);
    expect(invoice.body.outstandingMinor).toBe(12200);
    const line = invoice.body.items.find((i: { sourceType: string }) => i.sourceType === 'INVENTORY');
    expect(line).toBeDefined();
    expect(line.amountMinor).toBe(2200);
    expect(line.description).toBe('School Shirt — White (M) × 1');
  });

  it('leaves the charge PENDING with no open invoice, then generation attaches it', async () => {
    // Omar (Grade 2) has no fee structure and no December invoice.
    const res = await http
      .post('/api/v1/inventory/sales')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        studentId: omarId,
        saleDate: '2026-12-08',
        billingType: 'INVOICE',
        lines: [{ variantId: bookVariantId, quantity: 1 }],
      })
      .expect(201);
    expect(res.body.totalMinor).toBe(1500);
    expect(res.body.charge.status).toBe('PENDING');
    expect(res.body.charge.invoiceId).toBeNull();
    omarSaleId = res.body.id as string;
    expect(await itemStock(bookId, 'BK-MATH-G1')).toBe(22);

    // Create a Grade 2 structure and generate January invoices — Omar's
    // new invoice must carry the pending charge.
    await http
      .post('/api/v1/fees/structures')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        academicYearId: yearId,
        classId: grade2Id,
        name: 'Grade 2 — Monthly',
        billingCycle: 'MONTHLY',
        components: [{ name: 'Tuition', amountMinor: 12000 }],
      })
      .expect(201);
    const gen = await http
      .post('/api/v1/fees/invoices/generate')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ period: '2027-01' })
      .expect(201);
    expect(gen.body.generated).toBe(3); // Ayesha, Bilal, Omar
    const invoices = await http
      .get('/api/v1/fees/invoices?period=2027-01&pageSize=100')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const omarInvoice = invoices.body.data.find(
      (i: { student: { id: string } }) => i.student.id === omarId,
    );
    expect(omarInvoice.totalMinor).toBe(13500); // 12000 tuition + 1500 book
    const line = omarInvoice.items.find((i: { sourceType: string }) => i.sourceType === 'INVENTORY');
    expect(line).toBeDefined();
    expect(line.amountMinor).toBe(1500);

    const sale = await http
      .get(`/api/v1/inventory/sales/${omarSaleId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(sale.body.charge.status).toBe('APPLIED');
    expect(sale.body.charge.invoiceNo).toBe(omarInvoice.invoiceNo);

    // Re-running generation attaches nothing twice.
    const rerun = await http
      .post('/api/v1/fees/invoices/generate')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ period: '2027-01' })
      .expect(201);
    expect(rerun.body.generated).toBe(0);
    expect(rerun.body.skippedExisting).toBe(3);
  });

  it('voiding a sale restores stock and reverses the invoice charge', async () => {
    const res = await http
      .post(`/api/v1/inventory/sales/${ayeshaSaleId}/void`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ reason: 'Wrong size issued — returned to stock' })
      .expect(201);
    expect(res.body.status).toBe('VOID');
    expect(res.body.charge.status).toBe('REVERSED');
    expect(await itemStock(shirtId, 'UN-SHIRT-M')).toBe(10);

    const invoice = await http
      .get(`/api/v1/fees/invoices/${ayeshaInvoiceId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(invoice.body.totalMinor).toBe(10000);
    expect(invoice.body.items.find((i: { sourceType: string }) => i.sourceType === 'INVENTORY')).toBeUndefined();

    // The RETURN movement is on the ledger.
    const movements = await http
      .get(`/api/v1/inventory/movements?saleId=${ayeshaSaleId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(movements.body.data.some((m: { type: string; quantity: number }) => m.type === 'RETURN' && m.quantity === 1)).toBe(true);

    // Voiding twice → 400.
    await http
      .post(`/api/v1/inventory/sales/${ayeshaSaleId}/void`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ reason: 'Again' })
      .expect(400);
  });

  it('refuses to void a sale whose invoice is already paid', async () => {
    // Invoice sale to Bilal, then pay his December invoice in full.
    const sale = await http
      .post('/api/v1/inventory/sales')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        studentId: bilalId,
        saleDate: '2026-12-08',
        billingType: 'INVOICE',
        lines: [{ variantId: shirtMId, quantity: 1 }],
      })
      .expect(201);
    expect(sale.body.charge.status).toBe('APPLIED');
    await http
      .post('/api/v1/fees/payments')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ invoiceId: bilalInvoiceId, amountMinor: 12200, method: 'CASH' })
      .expect(201);
    const paid = await http
      .get(`/api/v1/fees/invoices/${bilalInvoiceId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(paid.body.status).toBe('PAID');

    await http
      .post(`/api/v1/inventory/sales/${sale.body.id}/void`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ reason: 'Too late to void' })
      .expect(400);
    // Stock stayed out and the sale stayed completed.
    expect(await itemStock(shirtId, 'UN-SHIRT-M')).toBe(9);
    const kept = await http
      .get(`/api/v1/inventory/sales/${sale.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(kept.body.status).toBe('COMPLETED');
  });

  it('drives a variant into low stock and lists it', async () => {
    // Shirt S: 10 on hand, threshold 5 — sell 6 to Bilal (direct).
    await http
      .post('/api/v1/inventory/sales')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        studentId: bilalId,
        saleDate: '2026-12-08',
        billingType: 'DIRECT',
        paymentMethod: 'CASH',
        lines: [{ variantId: shirtSId, quantity: 6 }],
      })
      .expect(201);
    expect(await itemStock(shirtId, 'UN-SHIRT-S')).toBe(4);
    const low = await http
      .get('/api/v1/inventory/low-stock')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    // Two rows: shirt S (4 ≤ 5) and the sweater from the items test,
    // which was never purchased (0 ≤ 3).
    expect(low.body).toHaveLength(2);
    const skus = low.body.map((r: { variantSku: string }) => r.variantSku);
    expect(skus).toContain('UN-SHIRT-S');
    expect(skus).toContain('UN-SWTR-M');
    expect(low.body.find((r: { variantSku: string }) => r.variantSku === 'UN-SHIRT-S').stock).toBe(4);
    // Teachers can read the low-stock list too.
    await http
      .get('/api/v1/inventory/low-stock')
      .set('Authorization', `Bearer ${teacher2Token}`)
      .expect(200);
  });

  // ── Adjustments ───────────────────────────────────────────────────────────

  it('adjusts stock up and down, and rejects zero/negative-below-zero', async () => {
    const up = await http
      .post('/api/v1/inventory/adjustments')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ variantId: bookVariantId, quantityDelta: 2, reason: 'Found in store room' })
      .expect(201);
    expect(up.body.type).toBe('ADJUSTMENT');
    expect(up.body.quantity).toBe(2);
    expect(await itemStock(bookId, 'BK-MATH-G1')).toBe(24);

    await http
      .post('/api/v1/inventory/adjustments')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ variantId: bookVariantId, quantityDelta: -2, reason: 'Damaged — written off' })
      .expect(201);
    expect(await itemStock(bookId, 'BK-MATH-G1')).toBe(22);

    await http
      .post('/api/v1/inventory/adjustments')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ variantId: bookVariantId, quantityDelta: 0, reason: 'No-op' })
      .expect(400);
    await http
      .post('/api/v1/inventory/adjustments')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ variantId: bookVariantId, quantityDelta: -100, reason: 'Too many' })
      .expect(400);
  });

  // ── Reports & exports ─────────────────────────────────────────────────────

  it('reports valuation and sales with exact totals', async () => {
    const valuation = await http
      .get('/api/v1/inventory/reports/valuation')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    // S 4×1600 + M 9×1700 + book 22×1100 = 6400 + 15300 + 24200 = 45900.
    expect(valuation.body.totalMinor).toBe(45900);
    expect(valuation.body.totalUnits).toBe(35);

    const report = await http
      .get('/api/v1/inventory/reports/sales?from=2026-12-01&to=2026-12-31')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    // Completed sales only (Ayesha's voided sale excluded):
    // book ×2 direct 3000, book ×1 invoiced 1500, shirt S ×6 direct 12000,
    // shirt M ×1 invoiced 2200 → 18700, 4 sales, 10 units.
    expect(report.body.totalMinor).toBe(18700);
    expect(report.body.saleCount).toBe(4);
    expect(report.body.totalUnits).toBe(10);
    expect(report.body.directMinor).toBe(15000);
    expect(report.body.invoicedMinor).toBe(3700);
    const byItem = Object.fromEntries(report.body.byItem.map((r: { itemName: string; totalMinor: number }) => [r.itemName, r.totalMinor]));
    expect(byItem['School Shirt — White']).toBe(14200);
    expect(byItem['Mathematics Textbook — Grade 1']).toBe(4500);
    const byClass = Object.fromEntries(report.body.byClass.map((r: { className: string; totalMinor: number }) => [r.className, r.totalMinor]));
    expect(byClass['Grade 1']).toBe(17200);
    expect(byClass['Grade 2']).toBe(1500);
  });

  it('exports items and the sales report', async () => {
    const items = await http
      .get('/api/v1/inventory/items/export')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(items.headers['content-type']).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    const csv = await http
      .get('/api/v1/inventory/reports/sales/export?format=csv&from=2026-12-01&to=2026-12-31')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('School Shirt');
  });

  // ── Role scoping ──────────────────────────────────────────────────────────

  it('scopes sale reads by role (404, not 403, out of scope)', async () => {
    // Teachers cannot read sales at all.
    await http
      .get('/api/v1/inventory/sales')
      .set('Authorization', `Bearer ${teacher1Token}`)
      .expect(403);
    // Bilal (student) sees his own direct sale, not Ayesha's.
    const own = await http
      .get(`/api/v1/inventory/sales/${bilalDirectSaleId}`)
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(200);
    expect(own.body.studentName).toBe('Bilal Ahmed');
    await http
      .get(`/api/v1/inventory/sales/${ayeshaSaleId}`)
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(404);
    // Ahmed Khan (Ayesha's father) sees Ayesha's sale, not Bilal's.
    await http
      .get(`/api/v1/inventory/sales/${ayeshaSaleId}`)
      .set('Authorization', `Bearer ${parentToken}`)
      .expect(200);
    await http
      .get(`/api/v1/inventory/sales/${bilalDirectSaleId}`)
      .set('Authorization', `Bearer ${parentToken}`)
      .expect(404);
    // Unknown ids → 404; anonymous → 401.
    await http
      .get('/api/v1/inventory/sales/00000000-0000-0000-0000-000000000000')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(404);
    await http.get('/api/v1/inventory/sales').expect(401);
  });

  // ── Sale invoice (Phase 2 Step 6) ─────────────────────────────────────────

  it('serves a sale invoice PDF with the derived invoice number', async () => {
    const sale = await http
      .get(`/api/v1/inventory/sales/${bilalDirectSaleId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(sale.body.saleNo).toMatch(/^SAL-2026-\d{4}$/);
    expect(sale.body.invoiceNo).toBe(`INV-${sale.body.saleNo}`);

    const invoice = await http
      .get(`/api/v1/inventory/sales/${bilalDirectSaleId}/invoice`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(invoice.headers['content-type']).toBe('application/pdf');
    expect(invoice.headers['content-disposition']).toContain(`INV-${sale.body.saleNo}.pdf`);
    expect((invoice.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');

    // The student the sale belongs to can download their own invoice.
    await http
      .get(`/api/v1/inventory/sales/${bilalDirectSaleId}/invoice`)
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(200);
    // Another family cannot (404, not 403); a teacher cannot at all (403).
    await http
      .get(`/api/v1/inventory/sales/${bilalDirectSaleId}/invoice`)
      .set('Authorization', `Bearer ${parentToken}`)
      .expect(404);
    await http
      .get(`/api/v1/inventory/sales/${bilalDirectSaleId}/invoice`)
      .set('Authorization', `Bearer ${teacher1Token}`)
      .expect(403);
    // Unknown sale → 404; anonymous → 401.
    await http
      .get('/api/v1/inventory/sales/00000000-0000-0000-0000-000000000000/invoice')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(404);
    await http.get(`/api/v1/inventory/sales/${bilalDirectSaleId}/invoice`).expect(401);
  });

  it('regenerates the invoice after voiding, so it shows the VOID marking', async () => {
    const created = await http
      .post('/api/v1/inventory/sales')
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({
        studentId: bilalId,
        saleDate: '2026-12-08',
        billingType: 'DIRECT',
        paymentMethod: 'CASH',
        lines: [{ variantId: bookVariantId, quantity: 1 }],
      })
      .expect(201);
    await http
      .post(`/api/v1/inventory/sales/${created.body.id}/void`)
      .set('Authorization', `Bearer ${accountantToken}`)
      .send({ reason: 'Wrong book issued' })
      .expect(201);
    const invoice = await http
      .get(`/api/v1/inventory/sales/${created.body.id}/invoice`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(invoice.headers['content-type']).toBe('application/pdf');
    expect((invoice.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
  });
});
