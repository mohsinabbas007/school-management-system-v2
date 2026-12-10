/**
 * Dashboard e2e tests (Module 11) — run against a real PostgreSQL database.
 *
 * Prerequisites (see README): TEST_DATABASE_URL set in .env. The suite
 * seeds a year, classes, users and students (via the real admission
 * endpoint), then fees/expenses/exams/results/inventory/leave/audit rows
 * directly, and exercises: the role-aware summary for admin, accountant,
 * teacher, student and parent (each sees only their own numbers), the
 * income-vs-expenses chart endpoint and its role gating, the attendance
 * trend window, and query validation.
 */
import { execSync } from 'node:child_process';
import { Algorithm, hash } from '@node-rs/argon2';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppModule } from '../src/app.module';

process.env.JWT_ACCESS_SECRET = 'test-access-secret-for-e2e-only-0123456789abcdef';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-for-e2e-only-0123456789abcdef';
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
const STUDENT_USER = { email: 'ayesha@student.local', password: 'Student@123456' };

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
  'exams',
  'exam_subjects',
  'marks',
  'results',
  'promotion_rules',
  'promotion_runs',
  'promotion_decisions',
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
  'online_tests',
  'online_test_questions',
  'online_test_attempts',
  'online_test_answers',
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

/**
 * Working days (Mon–Sat; Sunday is the weekly holiday since Phase 8)
 * from the 1st of the current month through today.
 * The myOverview attendance counts working days month-to-date, so the
 * expectation must follow the calendar instead of hard-coding a count
 * that is only right on the day the test was written.
 */
function workingDaysMonthToDate(today: string): number {
  const parts = today.split('-').map(Number);
  const year = parts[0]!;
  const month = parts[1]!;
  const day = parts[2]!;
  let count = 0;
  for (let d = 1; d <= day; d++) {
    const weekday = new Date(Date.UTC(year, month - 1, d)).getUTCDay();
    if (weekday !== 0) count++;
  }
  return count;
}

function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

describe('Dashboard (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let prisma: PrismaClient;

  let adminToken: string;
  let teacher1Token: string;
  let teacher2Token: string;
  let accountantToken: string;
  let studentToken: string;
  let parentToken: string;

  let yearId: string;
  let grade1Id: string;
  let grade1SectionAId: string;
  let grade2Id: string;
  let grade2SectionAId: string;
  let student1Id: string;
  let student2Id: string;
  let student3Id: string;
  let englishSubjectId: string;

  const today = todayInRiyadh();
  const yesterday = addDays(today, -1);
  const monthLabel = today.slice(0, 7);
  const monthIdx = Number(today.slice(5, 7)) - 1;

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

  async function summary(token: string, query = '') {
    return http
      .get(`/api/v1/dashboard/summary${query}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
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
      data: { schoolName: '[School Name]', currency: 'USD', timezone: 'Asia/Riyadh' },
    });

    const scale = await prisma.gradingScale.create({ data: { name: 'Default' } });
    for (const [grade, min, max] of [
      ['A+', 90, 100],
      ['A', 80, 89.99],
      ['B', 70, 79.99],
      ['C', 60, 69.99],
      ['D', 50, 59.99],
      ['F', 0, 49.99],
    ] as const) {
      await prisma.gradeBand.create({
        data: { gradingScaleId: scale.id, grade, minPercent: min, maxPercent: max, point: 4 },
      });
    }

    const adminUser = await createUser(ADMIN.email, ADMIN.password, 'SUPER_ADMIN');
    const teacher1 = await createUser(TEACHER1.email, TEACHER1.password, 'TEACHER');
    await createUser(TEACHER2.email, TEACHER2.password, 'TEACHER');
    await createUser(ACCOUNTANT.email, ACCOUNTANT.password, 'ACCOUNTANT');
    const studentUser = await createUser(STUDENT_USER.email, STUDENT_USER.password, 'STUDENT');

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

    // Teacher1 is class teacher of Grade 1-A.
    await http
      .patch(`/api/v1/classes/${grade1Id}/sections/${grade1SectionAId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ classTeacherId: teacher1.id })
      .expect(200);

    // English subject, taught by Teacher1 in Grade 1.
    const english = await prisma.subject.create({
      data: { name: 'English', code: 'ENG', isCore: true },
    });
    englishSubjectId = english.id;
    await prisma.classSubject.create({
      data: { classId: grade1Id, subjectId: english.id, teacherId: teacher1.id },
    });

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

    // Student login: link the STUDENT user to Ayesha.
    await prisma.student.update({ where: { id: student1Id }, data: { userId: studentUser.id } });
    studentToken = await login(STUDENT_USER.email, STUDENT_USER.password);

    const enrolments = await prisma.enrollment.findMany({
      where: { academicYearId: yearId },
      select: { id: true, studentId: true },
    });
    const enrolmentId = (studentId: string) =>
      enrolments.find((e) => e.studentId === studentId)!.id;

    // Staff profile + today's staff attendance for Teacher1.
    const profile = await prisma.staffProfile.create({
      data: {
        userId: teacher1.id,
        employeeNo: 'EMP-0001',
        designation: 'Teacher',
        dateOfJoining: new Date('2026-08-01'),
      },
    });
    await prisma.staffAttendance.create({
      data: { staffProfileId: profile.id, date: new Date(`${today}T00:00:00.000Z`), status: 'PRESENT', markedById: adminUser.id },
    });
    await prisma.leaveRequest.create({
      data: {
        staffProfileId: profile.id,
        type: 'CASUAL',
        fromDate: new Date(`${addDays(today, 3)}T00:00:00.000Z`),
        toDate: new Date(`${addDays(today, 3)}T00:00:00.000Z`),
        reason: 'Family event',
        status: 'PENDING',
      },
    });

    // Attendance: today Ayesha present, Bilal late (Omar unmarked);
    // yesterday both Grade 1 students present.
    for (const [date, entries] of [
      [
        today,
        [
          { studentId: student1Id, status: 'PRESENT' },
          { studentId: student2Id, status: 'LATE' },
        ],
      ],
      [
        yesterday,
        [
          { studentId: student1Id, status: 'PRESENT' },
          { studentId: student2Id, status: 'PRESENT' },
        ],
      ],
    ] as const) {
      await http
        .post('/api/v1/attendance/mark')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ classId: grade1Id, sectionId: grade1SectionAId, date, entries })
        .expect(201);
    }

    // Fees: one structure for Grade 1 + one for Grade 2, invoices for the
    // current month. Ayesha partial (6000/15000), Bilal paid in full,
    // Omar overdue (due 5 days ago, nothing paid).
    const structure1 = await prisma.feeStructure.create({
      data: { academicYearId: yearId, classId: grade1Id, name: 'Grade 1 fees' },
    });
    const structure2 = await prisma.feeStructure.create({
      data: { academicYearId: yearId, classId: grade2Id, name: 'Grade 2 fees' },
    });
    const paidAt = new Date(`${today}T12:00:00.000Z`);
    const invoice = async (
      studentId: string,
      structureId: string,
      status: 'ISSUED' | 'PARTIALLY_PAID' | 'PAID',
      dueDate: string,
      paidMinor: number,
    ) => {
      const inv = await prisma.invoice.create({
        data: {
          invoiceNo: `INV-2026-${studentId.slice(0, 4)}`,
          enrollmentId: enrolmentId(studentId),
          feeStructureId: structureId,
          periodLabel: monthLabel,
          issueDate: new Date(`${monthLabel}-01T00:00:00.000Z`),
          dueDate: new Date(`${dueDate}T00:00:00.000Z`),
          status,
          totalMinor: 15000,
          currency: 'USD',
        },
      });
      await prisma.invoiceItem.create({
        data: { invoiceId: inv.id, description: 'Tuition', amountMinor: 15000, sourceType: 'FEE' },
      });
      if (paidMinor > 0) {
        await prisma.payment.create({
          data: {
            invoiceId: inv.id,
            amountMinor: paidMinor,
            method: 'CASH',
            paidAt,
            receivedById: adminUser.id,
            status: 'POSTED',
          },
        });
      }
      return inv;
    };
    await invoice(student1Id, structure1.id, 'PARTIALLY_PAID', addDays(today, 5), 6000);
    await invoice(student2Id, structure1.id, 'PAID', addDays(today, 5), 15000);
    await invoice(student3Id, structure2.id, 'ISSUED', addDays(today, -5), 0);

    // Expenses: one PAID this month, one APPROVED last month, one PENDING.
    const category = await prisma.expenseCategory.create({ data: { name: 'Utilities' } });
    await prisma.expense.create({
      data: {
        categoryId: category.id,
        amountMinor: 50000,
        expenseDate: new Date(`${today}T00:00:00.000Z`),
        description: 'Electricity bill',
        paymentMethod: 'BANK',
        status: 'PAID',
        createdById: adminUser.id,
      },
    });
    await prisma.expense.create({
      data: {
        categoryId: category.id,
        amountMinor: 30000,
        expenseDate: new Date(`${addDays(today, -35).slice(0, 7)}-15T00:00:00.000Z`),
        description: 'Internet bill',
        paymentMethod: 'BANK',
        status: 'APPROVED',
        createdById: adminUser.id,
      },
    });
    await prisma.expense.create({
      data: {
        categoryId: category.id,
        amountMinor: 20000,
        expenseDate: new Date(`${today}T00:00:00.000Z`),
        description: 'Stationery',
        paymentMethod: 'CASH',
        status: 'PENDING',
        createdById: adminUser.id,
      },
    });

    // Results: published Mid-Term (Ayesha A+ 91.83, Bilal F 31.83) and an
    // OPEN class test with English marks for Ayesha only (pending marking).
    const midterm = await prisma.exam.create({
      data: {
        academicYearId: yearId,
        name: 'Mid-Term Examination',
        type: 'MIDTERM',
        startDate: new Date(`${today}T00:00:00.000Z`),
        endDate: new Date(`${today}T00:00:00.000Z`),
        status: 'PUBLISHED',
      },
    });
    for (const [studentId, percent, grade] of [
      [student1Id, 91.83, 'A+'],
      [student2Id, 31.83, 'F'],
    ] as const) {
      await prisma.result.create({
        data: {
          examId: midterm.id,
          enrollmentId: enrolmentId(studentId),
          totalObtained: percent,
          totalMax: 100,
          percent,
          grade,
          status: 'PUBLISHED',
        },
      });
    }
    const classTest = await prisma.exam.create({
      data: {
        academicYearId: yearId,
        name: 'English Class Test',
        type: 'CLASS_TEST',
        startDate: new Date(`${today}T00:00:00.000Z`),
        endDate: new Date(`${today}T00:00:00.000Z`),
        status: 'OPEN',
      },
    });

    // Phase 10 — published Mid-Term date sheet: one sitting tomorrow
    // (Grade 1 English, 09:00–11:00, Room 1, Teacher1 invigilating).
    const dateSheet = await prisma.dateSheet.create({
      data: { examId: midterm.id, status: 'PUBLISHED', createdById: adminUser.id },
    });
    await prisma.dateSheetRow.create({
      data: {
        dateSheetId: dateSheet.id,
        classId: grade1Id,
        subjectId: english.id,
        date: new Date(`${addDays(today, 1)}T00:00:00.000Z`),
        startTime: '09:00',
        endTime: '11:00',
        room: 'Room 1',
        invigilatorId: profile.id,
        createdById: adminUser.id,
      },
    });
    await prisma.examSubject.create({
      data: { examId: classTest.id, subjectId: english.id, maxMarks: 100 },
    });
    await prisma.mark.create({
      data: {
        examId: classTest.id,
        enrollmentId: enrolmentId(student1Id),
        classId: grade1Id,
        subjectId: english.id,
        marksObtained: 80,
        enteredById: teacher1.id,
      },
    });

    // Inventory: one variant at 2 units against a threshold of 5.
    const item = await prisma.inventoryItem.create({
      data: { name: 'English Textbook G1', type: 'BOOK' },
    });
    const variant = await prisma.inventoryItemVariant.create({
      data: { itemId: item.id, name: 'Standard', sku: 'BK-ENG-G1', unitPriceMinor: 120000, lowStockThreshold: 5 },
    });
    await prisma.stockMovement.create({
      data: { variantId: variant.id, type: 'PURCHASE', quantity: 2, unitCostMinor: 90000 },
    });

    // Online test: published Grade 1 English quiz, open for a week.
    await prisma.onlineTest.create({
      data: {
        title: 'Grade 1 English — Weekly Quiz',
        classId: grade1Id,
        subjectId: english.id,
        academicYearId: yearId,
        durationMinutes: 30,
        opensAt: new Date(Date.now() - 60_000),
        closesAt: new Date(Date.now() + 7 * 24 * 60_60_000),
        status: 'ACTIVE',
      },
    });

    // Audit log: one fee entry and one attendance entry.
    await prisma.auditLog.create({
      data: { actorId: adminUser.id, action: 'PAYMENT_RECORDED', entityType: 'Payment', entityId: 'p-1' },
    });
    await prisma.auditLog.create({
      data: { actorId: adminUser.id, action: 'ATTENDANCE_MARKED', entityType: 'StudentAttendance', entityId: 'a-1' },
    });
  }, 180_000);

  afterAll(async () => {
    if (prisma) {
      await prisma.$executeRawUnsafe(
        `TRUNCATE ${TRUNCATE_TABLES.map((t) => `"${t}"`).join(', ')} RESTART IDENTITY CASCADE`,
      );
    }
    await prisma?.$disconnect();
    await app?.close();
  });

  // ── Admin ───────────────────────────────────────────────────────────────

  it('admin sees whole-school totals, today, charts, distribution and activity', async () => {
    const res = await summary(adminToken);
    const body = res.body;
    expect(body.date).toBe(today);
    expect(body.role).toBe('SUPER_ADMIN');
    expect(body.totals).toMatchObject({
      students: 3,
      teachers: 1,
      classes: 2,
      subjects: 1,
      feesCollectedMonthMinor: 21000,
      feesPendingMinor: 24000,
      feesOverdueMinor: 15000,
      expensesMonthMinor: 50000,
      defaulterCount: 1,
    });
    expect(body.todayStudentAttendance).toMatchObject({
      present: 1,
      late: 1,
      unmarked: 1,
      total: 3,
    });
    expect(body.todayTeacherAttendance).toMatchObject({ present: 1, total: 1, unmarked: 0 });
    expect(body.incomeVsExpenses.months).toHaveLength(12);
    expect(body.incomeVsExpenses.months[monthIdx]).toMatchObject({
      month: monthLabel,
      incomeMinor: 21000,
      expensesMinor: 50000,
    });
    expect(body.incomeVsExpenses.totalIncomeMinor).toBe(21000);
    expect(body.resultsDistribution).toMatchObject({
      examName: 'Mid-Term Examination',
      averagePercent: 61.83,
      passCount: 1,
      failCount: 1,
    });
    expect(body.resultsDistribution.bands).toEqual([
      { grade: 'A+', count: 1 },
      { grade: 'F', count: 1 },
    ]);
    // Phase 10 widgets: top classes, upcoming sittings, recent payments.
    expect(body.topClasses).toEqual([
      {
        classId: grade1Id,
        className: 'Grade 1',
        averagePercent: 61.83,
        passCount: 1,
        studentCount: 2,
      },
    ]);
    expect(body.upcomingDateSheet).toEqual([
      {
        examId: expect.any(String),
        examName: 'Mid-Term Examination',
        subjectName: 'English',
        className: 'Grade 1',
        date: addDays(today, 1),
        startTime: '09:00',
        endTime: '11:00',
        room: 'Room 1',
        invigilatorName: expect.any(String),
      },
    ]);
    expect(body.recentPayments).toHaveLength(2);
    expect(body.recentPayments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ studentName: 'Ayesha Khan', amountMinor: 6000, method: 'CASH' }),
        expect.objectContaining({ studentName: 'Bilal Ahmed', amountMinor: 15000, method: 'CASH' }),
      ]),
    );
    // The setup itself writes audit rows (admissions, marking), so the
    // feed holds more than the two rows seeded directly — both must appear.
    expect(body.activity.length).toBeGreaterThanOrEqual(2);
    expect(body.activity.map((a: { action: string }) => a.action)).toEqual(
      expect.arrayContaining(['PAYMENT_RECORDED', 'ATTENDANCE_MARKED']),
    );
    const kinds = body.notifications.map((n: { kind: string }) => n.kind);
    expect(kinds).toEqual(
      expect.arrayContaining(['low-stock', 'defaulters', 'leave', 'expense-approval', 'unmarked-attendance']),
    );
    expect(body.quickActions.map((a: { label: string }) => a.label)).toContain('Admit student');
    expect(body.myClasses).toBeNull();
    expect(body.myOverview).toBeNull();
    expect(body.children).toBeNull();
    expect(body.finance).toBeNull();
  });

  it('admin attendance trend covers working days only', async () => {
    const res = await summary(adminToken, '?days=7');
    const trend = res.body.attendanceTrend as { date: string; present: number; late: number; unmarked: number; total: number; percentage: number }[];
    // Last 7 days hold 6 working days (Mon–Sat; Sunday is the weekly holiday).
    expect(trend).toHaveLength(6);
    const todayRow = trend.find((d) => d.date === today)!;
    expect(todayRow).toMatchObject({ present: 1, late: 1, unmarked: 1, total: 3, percentage: 66.7 });
    const yesterdayRow = trend.find((d) => d.date === yesterday)!;
    expect(yesterdayRow).toMatchObject({ present: 2, late: 0, unmarked: 1, total: 3, percentage: 66.7 });
  });

  // ── Accountant ──────────────────────────────────────────────────────────

  it('accountant sees finance totals and the finance section, fee-only activity, no results', async () => {
    const res = await summary(accountantToken);
    const body = res.body;
    expect(body.totals.students).toBeNull();
    expect(body.totals.teachers).toBeNull();
    expect(body.totals.feesCollectedMonthMinor).toBe(21000);
    expect(body.totals.feesPendingMinor).toBe(24000);
    expect(body.totals.feesOverdueMinor).toBe(15000);
    expect(body.resultsDistribution).toBeNull();
    expect(body.topClasses).toBeNull();
    expect(body.upcomingDateSheet).toHaveLength(1);
    expect(body.upcomingDateSheet[0]).toMatchObject({
      examName: 'Mid-Term Examination',
      subjectName: 'English',
      className: 'Grade 1',
    });
    expect(body.recentPayments).toHaveLength(2);
    expect(body.finance).toMatchObject({
      collectionsTodayMinor: 21000,
      collectionsMonthMinor: 21000,
      outstandingMinor: 24000,
      defaulterCount: 1,
      expensesMonthMinor: 50000,
      expensesPendingMinor: 20000,
      payroll: null,
    });
    expect(body.activity).toHaveLength(1);
    expect(body.activity[0].action).toBe('PAYMENT_RECORDED');
    const kinds = body.notifications.map((n: { kind: string }) => n.kind);
    expect(kinds).toEqual(expect.arrayContaining(['defaulters', 'expense-payment', 'low-stock']));
  });

  // ── Teacher ─────────────────────────────────────────────────────────────

  it('teacher sees only their own classes, pending marking and own leave', async () => {
    const res = await summary(teacher1Token);
    const body = res.body;
    expect(body.totals.students).toBeNull();
    expect(body.totals.feesCollectedMonthMinor).toBeNull();
    expect(body.incomeVsExpenses).toBeNull();
    expect(body.finance).toBeNull();
    expect(body.todayStudentAttendance).toMatchObject({
      present: 1,
      late: 1,
      unmarked: 0,
      total: 2,
    });
    expect(body.todayStudentAttendance.byClass).toHaveLength(2);
    expect(body.todayTeacherAttendance).toMatchObject({ present: 1, total: 1 });
    expect(body.myClasses).toHaveLength(2);
    const sectionA = body.myClasses.find((c: { sectionName: string }) => c.sectionName === 'A');
    expect(sectionA).toMatchObject({ className: 'Grade 1', studentCount: 2 });
    expect(sectionA.todayAttendance).toMatchObject({ present: 1, late: 1, unmarked: 0 });
    expect(sectionA.pendingMarkEntry).toHaveLength(1);
    expect(sectionA.pendingMarkEntry[0]).toMatchObject({
      examName: 'English Class Test',
      subjectName: 'English',
      markedCount: 1,
      totalCount: 2,
    });
    expect(body.resultsDistribution.bands).toEqual([
      { grade: 'A+', count: 1 },
      { grade: 'F', count: 1 },
    ]);
    const kinds = body.notifications.map((n: { kind: string }) => n.kind);
    expect(kinds).toEqual(expect.arrayContaining(['pending-marking', 'leave']));
    expect(kinds).not.toContain('unmarked-attendance');
    // Phase 10: teacher sees top classes + sittings for their own classes only.
    expect(body.topClasses).toHaveLength(1);
    expect(body.topClasses[0]).toMatchObject({
      className: 'Grade 1',
      averagePercent: 61.83,
      passCount: 1,
      studentCount: 2,
    });
    expect(body.upcomingDateSheet).toHaveLength(1);
    expect(body.upcomingDateSheet[0]).toMatchObject({
      className: 'Grade 1',
      subjectName: 'English',
      date: addDays(today, 1),
    });
    expect(body.recentPayments).toBeNull();
  });

  it('a teacher with no classes sees empty classes and no notifications about registers', async () => {
    const res = await summary(teacher2Token);
    expect(res.body.myClasses).toEqual([]);
    expect(res.body.todayStudentAttendance.total).toBe(0);
    expect(res.body.notifications).toEqual([]);
    expect(res.body.topClasses).toEqual([]);
    expect(res.body.upcomingDateSheet).toEqual([]);
    expect(res.body.recentPayments).toBeNull();
  });

  // ── Student ─────────────────────────────────────────────────────────────

  it('student sees only their own overview', async () => {
    const res = await summary(studentToken);
    const body = res.body;
    expect(body.totals.students).toBeNull();
    expect(body.incomeVsExpenses).toBeNull();
    expect(body.resultsDistribution).toBeNull();
    expect(body.todayTeacherAttendance).toBeNull();
    expect(body.activity).toEqual([]);
    expect(body.myOverview).toMatchObject({
      studentName: 'Ayesha Khan',
      admissionNo: expect.any(String),
      className: 'Grade 1',
      feesDueMinor: 9000,
      latestResult: { examName: 'Mid-Term Examination', percent: 91.83, grade: 'A+' },
    });
    const monthWorkingDays = workingDaysMonthToDate(today);
    expect(body.myOverview.attendance).toMatchObject({
      present: 2,
      workingDays: monthWorkingDays,
      percentage: Math.round((2 / monthWorkingDays) * 1000) / 10,
    });
    expect(body.myOverview.upcomingTests).toHaveLength(1);
    expect(body.myOverview.upcomingTests[0]).toMatchObject({
      testTitle: 'Grade 1 English — Weekly Quiz',
      attemptStatus: null,
    });
    const kinds = body.notifications.map((n: { kind: string }) => n.kind);
    expect(kinds).toEqual(expect.arrayContaining(['fees-due', 'upcoming-test']));
    expect(body.children).toBeNull();
    // Phase 10: student sees only their own class's sittings, no rankings or payments.
    expect(body.topClasses).toBeNull();
    expect(body.recentPayments).toBeNull();
    expect(body.upcomingDateSheet).toHaveLength(1);
    expect(body.upcomingDateSheet[0]).toMatchObject({
      className: 'Grade 1',
      subjectName: 'English',
      date: addDays(today, 1),
    });
  });

  // ── Parent ──────────────────────────────────────────────────────────────

  it('parent sees one card per child', async () => {
    const res = await summary(parentToken);
    const body = res.body;
    expect(body.children).toHaveLength(1);
    expect(body.children[0]).toMatchObject({
      studentName: 'Ayesha Khan',
      className: 'Grade 1',
      feesDueMinor: 9000,
      latestResult: { examName: 'Mid-Term Examination', percent: 91.83, grade: 'A+' },
    });
    expect(body.children[0].upcomingTests).toHaveLength(1);
    expect(body.totals.students).toBeNull();
    expect(body.incomeVsExpenses).toBeNull();
    expect(body.resultsDistribution).toBeNull();
    expect(body.myOverview).toBeNull();
    expect(body.todayStudentAttendance.total).toBe(1);
    // Phase 10: parent sees only their child's class's sittings.
    expect(body.topClasses).toBeNull();
    expect(body.recentPayments).toBeNull();
    expect(body.upcomingDateSheet).toHaveLength(1);
    expect(body.upcomingDateSheet[0]).toMatchObject({
      className: 'Grade 1',
      subjectName: 'English',
    });
  });

  // ── Chart endpoint ──────────────────────────────────────────────────────

  it('chart endpoint returns the 12-month series for finance staff', async () => {
    const res = await http
      .get('/api/v1/dashboard/charts/income-vs-expenses?year=2026')
      .set('Authorization', `Bearer ${accountantToken}`)
      .expect(200);
    expect(res.body.year).toBe(2026);
    expect(res.body.months).toHaveLength(12);
    expect(res.body.months[monthIdx]).toMatchObject({
      month: monthLabel,
      incomeMinor: 21000,
      expensesMinor: 50000,
    });
    expect(res.body.totalIncomeMinor).toBe(21000);
    expect(res.body.totalExpensesMinor).toBe(80000);
  });

  it('chart endpoint refuses teachers, students and parents', async () => {
    await http
      .get('/api/v1/dashboard/charts/income-vs-expenses')
      .set('Authorization', `Bearer ${teacher1Token}`)
      .expect(403);
    await http
      .get('/api/v1/dashboard/charts/income-vs-expenses')
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(403);
    await http
      .get('/api/v1/dashboard/charts/income-vs-expenses')
      .set('Authorization', `Bearer ${parentToken}`)
      .expect(403);
  });

  it('rejects an out-of-range trend window', async () => {
    await http
      .get('/api/v1/dashboard/summary?days=3')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
    await http
      .get('/api/v1/dashboard/summary?days=91')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
  });
});
