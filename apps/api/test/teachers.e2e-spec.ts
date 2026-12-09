/**
 * Teachers & Salaries e2e tests (Module 6) — run against a real PostgreSQL
 * database.
 *
 * Prerequisites (see README):
 *   - docker compose up postgres   (or a local Postgres on :5432)
 *   - TEST_DATABASE_URL set in .env (default: postgresql://sms:sms_dev_password@localhost:5432/school_management_test?schema=public)
 *
 * The suite seeds an academic year, classes, subjects and users, then
 * exercises: teacher creation (with login / linked user, duplicate and
 * validation guards), list/detail scoping (teacher sees only self,
 * 404-not-403), assignments (subject + class teacher, unassign guards),
 * versioned salary structures (closing the previous one, forward-only
 * dates, component validation), advances (base-salary limit, recovery
 * cap, no-structure guard), staff attendance (bulk mark, roster,
 * correction with reason, future-date and leave-lock guards, teacher
 * own-only + today-only rules), leave (create, overlap guard, approve
 * auto-marks LEAVE, reject, cancel, decide guards), and payroll
 * (idempotent generation with advance recovery, approve, partial/full
 * payments, overpayment rejection, payslip PDFs, payment voiding,
 * run completion, monthly report, draft-run deletion restoring advance
 * balances).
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
const TEACHER3 = { email: 'teacher3@school.local', password: 'Teacher@123456' };
const ACCOUNTANT = { email: 'accountant@school.local', password: 'Accountant@123456' };
const PARENT = { email: 'parent@school.local', password: 'Parent@123456' };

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

describe('Teachers & Salaries (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let prisma: PrismaClient;

  let adminToken: string;
  let teacher1Token: string;
  let teacher2Token: string;
  let teacher3Token: string;
  let accountantToken: string;
  let parentToken: string;

  let yearId: string;
  let grade1Id: string;
  let grade1SectionAId: string;
  let engId: string;
  let mathId: string;

  let teacher1Id: string; // profile id (Fatima, Grade 1)
  let teacher2Id: string; // profile id
  let teacher3Id: string; // profile id (no salary structure)
  let newTeacherId: string; // profile id (created with a login)
  let teacher1UserId: string;
  let teacher2UserId: string;
  let teacher3UserId: string;

  let leave1Id: string; // teacher1 Dec 15–16 sick leave (approved)
  let runId: string; // November 2026 payroll run
  let teacher1SlipId: string;
  let teacher2SlipId: string;

  const today = todayInRiyadh();
  const yesterday = addDays(today, -1);

  async function createUser(
    email: string,
    password: string,
    role: 'SUPER_ADMIN' | 'TEACHER' | 'ACCOUNTANT' | 'PARENT',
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

    const scale = await prisma.gradingScale.create({ data: { name: 'Default Percentage Scale' } });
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
    const t1 = await createUser(TEACHER1.email, TEACHER1.password, 'TEACHER');
    teacher1UserId = t1.id;
    const t2 = await createUser(TEACHER2.email, TEACHER2.password, 'TEACHER');
    teacher2UserId = t2.id;
    const t3 = await createUser(TEACHER3.email, TEACHER3.password, 'TEACHER');
    teacher3UserId = t3.id;
    await createUser(ACCOUNTANT.email, ACCOUNTANT.password, 'ACCOUNTANT');
    await createUser(PARENT.email, PARENT.password, 'PARENT');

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
    teacher3Token = await login(TEACHER3.email, TEACHER3.password);
    accountantToken = await login(ACCOUNTANT.email, ACCOUNTANT.password);
    parentToken = await login(PARENT.email, PARENT.password);

    // Class Grade 1 (A/B) with ENG + MATH subjects.
    const grade1 = await http
      .post('/api/v1/classes')
      .set(auth(adminToken))
      .send({ name: 'Grade 1', level: 1, sections: ['A', 'B'] })
      .expect(201);
    grade1Id = grade1.body.id as string;
    grade1SectionAId = grade1.body.sections.find((s: { name: string }) => s.name === 'A').id as string;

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

    await http
      .post(`/api/v1/classes/${grade1Id}/subjects`)
      .set(auth(adminToken))
      .send({ subjectId: engId })
      .expect(201);
    await http
      .post(`/api/v1/classes/${grade1Id}/subjects`)
      .set(auth(adminToken))
      .send({ subjectId: mathId })
      .expect(201);
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  // ── Teacher profiles ──────────────────────────────────────────────────

  it('creates a teacher with a login (temporary password returned once)', async () => {
    const res = await http
      .post('/api/v1/teachers')
      .set(auth(adminToken))
      .send({
        createLogin: { email: 'newteacher@school.local', firstName: 'Nadia', lastName: 'New' },
        designation: 'Junior Teacher',
        qualifications: [{ title: 'B.Ed', institution: 'City University', year: 2022 }],
        dateOfJoining: '2026-08-01',
      })
      .expect(201);
    expect(res.body.teacher.employeeNo).toBe('EMP-0001');
    expect(res.body.temporaryPassword).toBeDefined();
    expect(typeof res.body.temporaryPassword).toBe('string');
    newTeacherId = res.body.teacher.id as string;
    // The generated login works.
    const token = await login('newteacher@school.local', res.body.temporaryPassword as string);
    expect(token).toBeTruthy();
  });

  it('creates a teacher linked to an existing TEACHER user', async () => {
    const res = await http
      .post('/api/v1/teachers')
      .set(auth(adminToken))
      .send({
        userId: teacher1UserId,
        designation: 'Senior Teacher',
        qualifications: [{ title: 'M.Sc Mathematics', year: 2016 }],
        dateOfJoining: '2026-08-01',
      })
      .expect(201);
    expect(res.body.teacher.employeeNo).toBe('EMP-0002');
    expect(res.body.temporaryPassword).toBeUndefined();
    teacher1Id = res.body.teacher.id as string;
  });

  it('creates the other two teachers', async () => {
    const t2 = await http
      .post('/api/v1/teachers')
      .set(auth(adminToken))
      .send({ userId: teacher2UserId, designation: 'Mathematics Teacher', dateOfJoining: '2026-08-01' })
      .expect(201);
    teacher2Id = t2.body.teacher.id as string;
    const t3 = await http
      .post('/api/v1/teachers')
      .set(auth(adminToken))
      .send({ userId: teacher3UserId, designation: 'Science Teacher', dateOfJoining: '2026-08-15' })
      .expect(201);
    teacher3Id = t3.body.teacher.id as string;
  });

  it('refuses a second profile for the same user (409)', async () => {
    await http
      .post('/api/v1/teachers')
      .set(auth(adminToken))
      .send({ userId: teacher1UserId, designation: 'Teacher', dateOfJoining: '2026-08-01' })
      .expect(409);
  });

  it('refuses both userId and createLogin, and neither (400)', async () => {
    await http
      .post('/api/v1/teachers')
      .set(auth(adminToken))
      .send({
        userId: teacher2UserId,
        createLogin: { email: 'x@school.local', firstName: 'X', lastName: 'Y' },
        designation: 'Teacher',
        dateOfJoining: '2026-08-01',
      })
      .expect(400);
    await http
      .post('/api/v1/teachers')
      .set(auth(adminToken))
      .send({ designation: 'Teacher', dateOfJoining: '2026-08-01' })
      .expect(400);
  });

  it('refuses a duplicate employee number (409)', async () => {
    await http
      .post('/api/v1/teachers')
      .set(auth(adminToken))
      .send({
        createLogin: { email: 'dup@school.local', firstName: 'Dup', lastName: 'Licate' },
        employeeNo: 'EMP-0001',
        designation: 'Teacher',
        dateOfJoining: '2026-08-01',
      })
      .expect(409);
  });

  it('refuses teacher creation for an accountant (403)', async () => {
    await http
      .post('/api/v1/teachers')
      .set(auth(accountantToken))
      .send({
        createLogin: { email: 'nope@school.local', firstName: 'No', lastName: 'Pe' },
        designation: 'Teacher',
        dateOfJoining: '2026-08-01',
      })
      .expect(403);
  });

  it('lists teachers with scoping: admin sees all, a teacher sees only self', async () => {
    const adminList = await http.get('/api/v1/teachers').set(auth(adminToken)).expect(200);
    expect(adminList.body.meta.total).toBe(4);
    const ownList = await http.get('/api/v1/teachers').set(auth(teacher1Token)).expect(200);
    expect(ownList.body.meta.total).toBe(1);
    expect(ownList.body.data[0].id).toBe(teacher1Id);
    await http.get('/api/v1/teachers').set(auth(parentToken)).expect(403);
  });

  it('returns 404 (not 403) when a teacher reads another teacher', async () => {
    await http.get(`/api/v1/teachers/${teacher2Id}`).set(auth(teacher1Token)).expect(404);
    const own = await http.get(`/api/v1/teachers/${teacher1Id}`).set(auth(teacher1Token)).expect(200);
    expect(own.body.employeeNo).toBe('EMP-0002');
    expect(own.body.designation).toBe('Senior Teacher');
  });

  // ── Assignments ─────────────────────────────────────────────────────

  it('assigns a subject and a class teacher, then unassigns', async () => {
    const assigned = await http
      .post(`/api/v1/teachers/${teacher1Id}/assignments`)
      .set(auth(adminToken))
      .send({ classId: grade1Id, subjectId: engId })
      .expect(201);
    expect(assigned.body.assignments).toContainEqual(
      expect.objectContaining({ kind: 'SUBJECT', className: 'Grade 1', subjectName: 'English' }),
    );
    const asClassTeacher = await http
      .post(`/api/v1/teachers/${teacher1Id}/assignments`)
      .set(auth(adminToken))
      .send({ sectionId: grade1SectionAId })
      .expect(201);
    expect(asClassTeacher.body.assignments).toContainEqual(
      expect.objectContaining({ kind: 'CLASS_TEACHER', className: 'Grade 1', sectionName: 'A' }),
    );
    // The assignment drives the teacher's class list (students module scoping).
    const classes = await prisma.classSubject.findUnique({
      where: { classId_subjectId: { classId: grade1Id, subjectId: engId } },
    });
    expect(classes?.teacherId).toBe(teacher1UserId);

    const unassigned = await http
      .delete(`/api/v1/teachers/${teacher1Id}/assignments`)
      .set(auth(adminToken))
      .send({ classId: grade1Id, subjectId: engId })
      .expect(200);
    expect(unassigned.body.assignments).not.toContainEqual(
      expect.objectContaining({ kind: 'SUBJECT', subjectName: 'English' }),
    );
    // Unassigning again is a 400 (the teacher no longer teaches it).
    await http
      .delete(`/api/v1/teachers/${teacher1Id}/assignments`)
      .set(auth(adminToken))
      .send({ classId: grade1Id, subjectId: engId })
      .expect(400);
    // Re-assign so later tests keep the subject assignment.
    await http
      .post(`/api/v1/teachers/${teacher1Id}/assignments`)
      .set(auth(adminToken))
      .send({ classId: grade1Id, subjectId: engId })
      .expect(201);
  });

  // ── Salary structures & advances ────────────────────────────────────

  it('creates salary structures (versioned) and guards the rules', async () => {
    const first = await http
      .post(`/api/v1/teachers/${teacher1Id}/salary-structures`)
      .set(auth(accountantToken))
      .send({
        baseMinor: 150000,
        effectiveFrom: '2026-08-01',
        components: [
          { name: 'HRA', type: 'ALLOWANCE', percentOfBase: 20, sortOrder: 0 },
          { name: 'Transport', type: 'ALLOWANCE', amountMinor: 10000, sortOrder: 1 },
          { name: 'Tax', type: 'DEDUCTION', percentOfBase: 5, sortOrder: 2 },
          { name: 'Pension', type: 'DEDUCTION', percentOfBase: 3, sortOrder: 3 },
        ],
      })
      .expect(201);
    expect(first.body.components).toHaveLength(4);
    expect(first.body.effectiveTo).toBeNull();

    // A component with both amount and percent is a 400.
    await http
      .post(`/api/v1/teachers/${teacher1Id}/salary-structures`)
      .set(auth(accountantToken))
      .send({
        baseMinor: 160000,
        effectiveFrom: '2026-12-01',
        components: [{ name: 'HRA', type: 'ALLOWANCE', amountMinor: 10000, percentOfBase: 20 }],
      })
      .expect(400);

    // A pay rise closes the previous structure (effectiveTo = day before).
    const second = await http
      .post(`/api/v1/teachers/${teacher1Id}/salary-structures`)
      .set(auth(accountantToken))
      .send({ baseMinor: 160000, effectiveFrom: '2026-12-01', components: [] })
      .expect(201);
    expect(second.body.baseMinor).toBe(160000);
    const history = await http
      .get(`/api/v1/teachers/${teacher1Id}/salary-structures`)
      .set(auth(adminToken))
      .expect(200);
    const firstAgain = history.body.find((s: { id: string }) => s.id === first.body.id);
    expect(firstAgain.effectiveTo).toBe('2026-11-30');

    // A structure dated on or before the latest one is refused.
    await http
      .post(`/api/v1/teachers/${teacher1Id}/salary-structures`)
      .set(auth(accountantToken))
      .send({ baseMinor: 170000, effectiveFrom: '2026-12-01', components: [] })
      .expect(400);

    // Teacher2 gets a plain structure (base only) for payroll.
    await http
      .post(`/api/v1/teachers/${teacher2Id}/salary-structures`)
      .set(auth(accountantToken))
      .send({ baseMinor: 160000, effectiveFrom: '2026-08-01', components: [] })
      .expect(201);
  });

  it('creates advances with the base-salary limit and recovery cap', async () => {
    const advance = await http
      .post(`/api/v1/teachers/${teacher1Id}/advances`)
      .set(auth(accountantToken))
      .send({ amountMinor: 30000, recoveryPerMonthMinor: 10000 })
      .expect(201);
    expect(advance.body.balanceMinor).toBe(30000);
    expect(advance.body.status).toBe('ACTIVE');

    // Above the current base salary (160000 after the December rise).
    await http
      .post(`/api/v1/teachers/${teacher1Id}/advances`)
      .set(auth(accountantToken))
      .send({ amountMinor: 200000, recoveryPerMonthMinor: 10000 })
      .expect(400);
    // Monthly recovery above the amount.
    await http
      .post(`/api/v1/teachers/${teacher1Id}/advances`)
      .set(auth(accountantToken))
      .send({ amountMinor: 10000, recoveryPerMonthMinor: 20000 })
      .expect(400);
    // No salary structure at all (teacher3).
    await http
      .post(`/api/v1/teachers/${teacher3Id}/advances`)
      .set(auth(accountantToken))
      .send({ amountMinor: 10000, recoveryPerMonthMinor: 5000 })
      .expect(400);
  });

  // ── Staff attendance ────────────────────────────────────────────────

  it('marks staff attendance in bulk and reads the roster back', async () => {
    const marked = await http
      .post('/api/v1/teachers/attendance/mark')
      .set(auth(adminToken))
      .send({
        date: today,
        entries: [
          { staffProfileId: teacher1Id, status: 'PRESENT' },
          { staffProfileId: teacher2Id, status: 'PRESENT' },
        ],
      })
      .expect(201);
    expect(marked.body.created).toBe(2);
    expect(marked.body.isWorkingDay).toBe(true);

    const roster = await http
      .get(`/api/v1/teachers/attendance/roster?date=${today}`)
      .set(auth(adminToken))
      .expect(200);
    expect(roster.body.roster).toHaveLength(4);
    const t1 = roster.body.roster.find((r: { staffProfileId: string }) => r.staffProfileId === teacher1Id);
    expect(t1.status).toBe('PRESENT');
  });

  it('marks everyone present for yesterday, then corrects with a reason', async () => {
    const marked = await http
      .post('/api/v1/teachers/attendance/mark-all-present')
      .set(auth(adminToken))
      .send({ date: yesterday })
      .expect(201);
    expect(marked.body.created).toBe(4);

    // Re-marking without a reason is a 400 when it changes a record.
    await http
      .post('/api/v1/teachers/attendance/mark')
      .set(auth(adminToken))
      .send({ date: today, entries: [{ staffProfileId: teacher1Id, status: 'ABSENT' }] })
      .expect(400);
    const corrected = await http
      .post('/api/v1/teachers/attendance/mark')
      .set(auth(adminToken))
      .send({
        date: today,
        entries: [{ staffProfileId: teacher1Id, status: 'ABSENT' }],
        reason: 'Left early, marked wrong',
      })
      .expect(201);
    expect(corrected.body.updated).toBe(1);
    const audit = await prisma.auditLog.count({
      where: { action: 'STAFF_ATTENDANCE_CORRECTED', entityType: 'StaffAttendance' },
    });
    expect(audit).toBeGreaterThanOrEqual(1);

    // A future date is a 400.
    await http
      .post('/api/v1/teachers/attendance/mark')
      .set(auth(adminToken))
      .send({ date: addDays(today, 1), entries: [{ staffProfileId: teacher1Id, status: 'PRESENT' }] })
      .expect(400);
  });

  it('lets a teacher mark only their own attendance, and only for today', async () => {
    // Teacher1 corrects their own record back to PRESENT.
    const own = await http
      .post('/api/v1/teachers/attendance/mark')
      .set(auth(teacher1Token))
      .send({
        date: today,
        entries: [{ staffProfileId: teacher1Id, status: 'PRESENT' }],
        reason: 'Was present after all',
      })
      .expect(201);
    expect(own.body.updated).toBe(1);
    // Another teacher's record is a 403.
    await http
      .post('/api/v1/teachers/attendance/mark')
      .set(auth(teacher1Token))
      .send({ date: today, entries: [{ staffProfileId: teacher2Id, status: 'ABSENT' }] })
      .expect(403);
    // A past date is a 403 for teachers.
    await http
      .post('/api/v1/teachers/attendance/mark')
      .set(auth(teacher1Token))
      .send({
        date: yesterday,
        entries: [{ staffProfileId: teacher1Id, status: 'PRESENT' }],
        reason: 'Late correction',
      })
      .expect(403);
    // Today's summary works for a teacher (own row only).
    const summary = await http.get('/api/v1/teachers/attendance/today').set(auth(teacher1Token)).expect(200);
    expect(summary.body.total).toBe(1);
    expect(summary.body.present).toBe(1);
  });

  // ── Leave ───────────────────────────────────────────────────────────

  it('files, approves (auto-marks LEAVE) and guards leave requests', async () => {
    // Teacher1: sick leave Dec 15–16 (Tue/Wed — both working days).
    const leave = await http
      .post('/api/v1/teachers/leave')
      .set(auth(teacher1Token))
      .send({ type: 'SICK', fromDate: '2026-12-15', toDate: '2026-12-16', reason: 'Fever' })
      .expect(201);
    expect(leave.body.status).toBe('PENDING');
    expect(leave.body.workingDays).toBe(2);
    leave1Id = leave.body.id as string;

    // An overlapping request is refused.
    await http
      .post('/api/v1/teachers/leave')
      .set(auth(teacher1Token))
      .send({ type: 'CASUAL', fromDate: '2026-12-16', toDate: '2026-12-17', reason: 'Overlap' })
      .expect(400);
    // Filing for another teacher is a 403.
    await http
      .post('/api/v1/teachers/leave')
      .set(auth(teacher1Token))
      .send({
        staffProfileId: teacher2Id,
        type: 'CASUAL',
        fromDate: '2026-12-20',
        toDate: '2026-12-21',
        reason: 'Not mine',
      })
      .expect(403);

    const approved = await http
      .post(`/api/v1/teachers/leave/${leave1Id}/approve`)
      .set(auth(adminToken))
      .send({ decisionNote: 'Get well soon' })
      .expect(201);
    expect(approved.body.status).toBe('APPROVED');

    // The leave days are now marked LEAVE in staff attendance.
    const roster = await http
      .get('/api/v1/teachers/attendance/roster?date=2026-12-15')
      .set(auth(adminToken))
      .expect(200);
    const t1 = roster.body.roster.find((r: { staffProfileId: string }) => r.staffProfileId === teacher1Id);
    expect(t1.status).toBe('LEAVE');
    expect(t1.onApprovedLeave).toBe(true);

    // A leave-locked day cannot be marked present.
    await http
      .post('/api/v1/teachers/attendance/mark')
      .set(auth(adminToken))
      .send({ date: '2026-12-15', entries: [{ staffProfileId: teacher1Id, status: 'PRESENT' }] })
      .expect(400);

    // Deciding an already-decided request is a 400.
    await http
      .post(`/api/v1/teachers/leave/${leave1Id}/approve`)
      .set(auth(adminToken))
      .send({})
      .expect(400);
  });

  it('rejects and cancels leave requests', async () => {
    const leave = await http
      .post('/api/v1/teachers/leave')
      .set(auth(teacher2Token))
      .send({ type: 'CASUAL', fromDate: '2026-12-20', toDate: '2026-12-21', reason: 'Family event' })
      .expect(201);
    const rejected = await http
      .post(`/api/v1/teachers/leave/${leave.body.id}/reject`)
      .set(auth(adminToken))
      .send({ decisionNote: 'Too short notice' })
      .expect(201);
    expect(rejected.body.status).toBe('REJECTED');

    const second = await http
      .post('/api/v1/teachers/leave')
      .set(auth(teacher2Token))
      .send({ type: 'ANNUAL', fromDate: '2027-01-05', toDate: '2027-01-06', reason: 'Holiday' })
      .expect(201);
    const cancelled = await http
      .post(`/api/v1/teachers/leave/${second.body.id}/cancel`)
      .set(auth(teacher2Token))
      .send({ reason: 'Plans changed' })
      .expect(201);
    expect(cancelled.body.status).toBe('CANCELLED');
    // Cancelling again is a 400.
    await http
      .post(`/api/v1/teachers/leave/${second.body.id}/cancel`)
      .set(auth(teacher2Token))
      .send({})
      .expect(400);
  });

  // ── Payroll ─────────────────────────────────────────────────────────

  it('generates the November payroll run (idempotent) with advance recovery', async () => {
    const generated = await http
      .post('/api/v1/payroll/runs/generate')
      .set(auth(accountantToken))
      .send({ month: 11, year: 2026 })
      .expect(201);
    expect(generated.body.created).toBe(true);
    runId = generated.body.run.id as string;
    expect(generated.body.run.payslipCount).toBe(2);
    expect(generated.body.run.skipped).toHaveLength(2); // teacher3 + new teacher: no structure
    const t1 = generated.body.run.payslips.find((p: { staffProfileId: string }) => p.staffProfileId === teacher1Id);
    // November uses the August structure: base 150000 + HRA 30000 + Transport
    // 10000 = 190000 gross; Tax 7500 + Pension 4500 = 12000; advance 10000.
    expect(t1.grossMinor).toBe(190000);
    expect(t1.deductionsMinor).toBe(12000);
    expect(t1.advanceRecoveredMinor).toBe(10000);
    expect(t1.netMinor).toBe(168000);
    const t2 = generated.body.run.payslips.find((p: { staffProfileId: string }) => p.staffProfileId === teacher2Id);
    expect(t2.netMinor).toBe(160000);
    teacher1SlipId = t1.id as string;
    teacher2SlipId = t2.id as string;

    // Re-generating returns the same run, no duplicates.
    const again = await http
      .post('/api/v1/payroll/runs/generate')
      .set(auth(accountantToken))
      .send({ month: 11, year: 2026 })
      .expect(201);
    expect(again.body.created).toBe(false);
    expect(again.body.run.id).toBe(runId);

    // The advance balance dropped by the recovered amount.
    const advances = await http
      .get(`/api/v1/teachers/${teacher1Id}/advances`)
      .set(auth(adminToken))
      .expect(200);
    expect(advances.body[0].balanceMinor).toBe(20000);
  });

  it('approves the run (Admin only) and enforces payment rules', async () => {
    // Payments are blocked while the run is a draft.
    await http
      .post(`/api/v1/payroll/payslips/${teacher2SlipId}/payments`)
      .set(auth(accountantToken))
      .send({ amountMinor: 60000, method: 'BANK' })
      .expect(400);
    // The accountant cannot approve; the admin can.
    await http.post(`/api/v1/payroll/runs/${runId}/approve`).set(auth(accountantToken)).send({}).expect(403);
    const approved = await http
      .post(`/api/v1/payroll/runs/${runId}/approve`)
      .set(auth(adminToken))
      .send({})
      .expect(201);
    expect(approved.body.status).toBe('APPROVED');

    // Partial payment, then void it (balance reopens).
    const partial = await http
      .post(`/api/v1/payroll/payslips/${teacher2SlipId}/payments`)
      .set(auth(accountantToken))
      .send({ amountMinor: 60000, method: 'BANK', reference: 'TRF-1' })
      .expect(201);
    expect(partial.body.payslip.status).toBe('PARTIAL');
    expect(partial.body.payslip.paidMinor).toBe(60000);
    const voided = await http
      .post(`/api/v1/payroll/payments/${partial.body.payment.id}/void`)
      .set(auth(accountantToken))
      .send({ reason: 'Wrong account' })
      .expect(201);
    expect(voided.body.payslip.status).toBe('UNPAID');
    expect(voided.body.payment.status).toBe('VOID');

    // Overpayment is rejected.
    await http
      .post(`/api/v1/payroll/payslips/${teacher2SlipId}/payments`)
      .set(auth(accountantToken))
      .send({ amountMinor: 200000, method: 'BANK' })
      .expect(400);
    // Full payment.
    const full = await http
      .post(`/api/v1/payroll/payslips/${teacher2SlipId}/payments`)
      .set(auth(accountantToken))
      .send({ amountMinor: 160000, method: 'BANK' })
      .expect(201);
    expect(full.body.payslip.status).toBe('PAID');
    // The run is still APPROVED (teacher1 is unpaid).
    const run = await http.get(`/api/v1/payroll/runs/${runId}`).set(auth(adminToken)).expect(200);
    expect(run.body.status).toBe('APPROVED');
  });

  it('serves real salary-slip PDFs with teacher scoping', async () => {
    const res = await http
      .get(`/api/v1/payroll/payslips/${teacher2SlipId}/download`)
      .set(auth(accountantToken))
      .expect(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.body.length).toBeGreaterThan(1000);
    // Explicit binary check (supertest buffers the PDF).
    const buf = res.body as Buffer;
    expect(buf.toString('latin1', 0, 5)).toBe('%PDF-');

    // A teacher downloads their own slip, but not another teacher's.
    await http
      .get(`/api/v1/payroll/payslips/${teacher1SlipId}/download`)
      .set(auth(teacher1Token))
      .expect(200);
    await http
      .get(`/api/v1/payroll/payslips/${teacher2SlipId}/download`)
      .set(auth(teacher1Token))
      .expect(404);
    await http.get(`/api/v1/payroll/payslips/${teacher2SlipId}/download`).set(auth(parentToken)).expect(403);
  });

  it('completes the run when every payslip is paid, then locks it', async () => {
    await http
      .post(`/api/v1/payroll/payslips/${teacher1SlipId}/payments`)
      .set(auth(accountantToken))
      .send({ amountMinor: 168000, method: 'BANK' })
      .expect(201);
    const run = await http.get(`/api/v1/payroll/runs/${runId}`).set(auth(adminToken)).expect(200);
    expect(run.body.status).toBe('PAID');

    // Voiding a payment on a PAID run is refused (corrections go in the next run).
    const slips = await http.get(`/api/v1/payroll/runs/${runId}`).set(auth(adminToken)).expect(200);
    const t1 = slips.body.payslips.find((p: { staffProfileId: string }) => p.staffProfileId === teacher1Id);
    const detail = await http
      .get(`/api/v1/payroll/payslips/${teacher1SlipId}`)
      .set(auth(adminToken))
      .expect(200);
    const paymentId = detail.body.payments[0].id as string;
    expect(t1.status).toBe('PAID');
    await http
      .post(`/api/v1/payroll/payments/${paymentId}/void`)
      .set(auth(accountantToken))
      .send({ reason: 'Too late' })
      .expect(400);
  });

  it('reports monthly payroll totals', async () => {
    const report = await http
      .get('/api/v1/payroll/reports/monthly?month=11&year=2026')
      .set(auth(accountantToken))
      .expect(200);
    expect(report.body.grossMinor).toBe(350000);
    expect(report.body.netMinor).toBe(328000);
    expect(report.body.paidMinor).toBe(328000);
    expect(report.body.outstandingMinor).toBe(0);
    expect(report.body.payslipCount).toBe(2);
    expect(report.body.paidCount).toBe(2);
    // The advance still has 20000 outstanding after the November recovery.
    expect(report.body.advancesOutstandingMinor).toBe(20000);
    expect(report.body.activeAdvanceCount).toBe(1);
  });

  it('deletes a draft run and restores the advance balances', async () => {
    const december = await http
      .post('/api/v1/payroll/runs/generate')
      .set(auth(accountantToken))
      .send({ month: 12, year: 2026 })
      .expect(201);
    expect(december.body.created).toBe(true);
    // December recovered another 10000 from teacher1's advance.
    let advances = await http
      .get(`/api/v1/teachers/${teacher1Id}/advances`)
      .set(auth(adminToken))
      .expect(200);
    expect(advances.body[0].balanceMinor).toBe(10000);

    await http
      .delete(`/api/v1/payroll/runs/${december.body.run.id}`)
      .set(auth(accountantToken))
      .expect(200);
    advances = await http
      .get(`/api/v1/teachers/${teacher1Id}/advances`)
      .set(auth(adminToken))
      .expect(200);
    expect(advances.body[0].balanceMinor).toBe(20000);
  });
});
