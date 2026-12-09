/**
 * Class rename migration test (Phase 2 Step 3).
 *
 * Verifies the data migration `20261209133000_phase2_classes_rename`
 * (Grade 1–6 → Class-1–6): it renames the class rows in place, keeps
 * every enrolment and fee structure attached to the same class id, and
 * leaves no "Grade N" class behind. The test builds old-name fixtures
 * with Prisma, then runs the migration SQL file itself (not a copy of
 * it), so the file under test is exactly what ships.
 */
import { execSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { PrismaClient } from '@prisma/client';

process.env.NODE_ENV = 'test';

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  'postgresql://sms:sms_dev_password@localhost:5432/school_management_test?schema=public';
const REPO_ROOT = path.join(__dirname, '..', '..', '..');
const MIGRATION_SQL = fs.readFileSync(
  path.join(
    REPO_ROOT,
    'prisma',
    'migrations',
    '20261209133000_phase2_classes_rename',
    'migration.sql',
  ),
  'utf8',
);

describe('Class rename migration (Phase 2)', () => {
  let prisma: PrismaClient;

  beforeAll(async () => {
    execSync('npx prisma migrate deploy', {
      cwd: REPO_ROOT,
      env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
      stdio: 'pipe',
    });
    prisma = new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } } });
  }, 120_000);

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('renames Grade 1–6 to Class-1–6 and keeps enrolments and fee structures attached', async () => {
    await prisma.$executeRaw`TRUNCATE "enrollments", "fee_components", "fee_structures", "sections", "classes", "students", "guardians", "academic_years" RESTART IDENTITY CASCADE`;

    const year = await prisma.academicYear.create({
      data: {
        name: '2026-27',
        startDate: new Date('2026-04-01'),
        endDate: new Date('2027-03-31'),
        isCurrent: true,
      },
    });
    const grade1 = await prisma.class.create({
      data: { academicYearId: year.id, name: 'Grade 1', level: 1 },
    });
    const grade2 = await prisma.class.create({
      data: { academicYearId: year.id, name: 'Grade 2', level: 2 },
    });
    const section = await prisma.section.create({
      data: { classId: grade1.id, name: 'A', capacity: 30 },
    });
    const student = await prisma.student.create({
      data: {
        admissionNo: 'ADM-2026-0001',
        firstName: 'Ayesha',
        lastName: 'Khan',
        dateOfBirth: new Date('2019-03-12'),
        admissionDate: new Date('2026-04-01'),
        gender: 'FEMALE',
        status: 'ACTIVE',
      },
    });
    await prisma.enrollment.create({
      data: {
        studentId: student.id,
        classId: grade1.id,
        sectionId: section.id,
        academicYearId: year.id,
        rollNo: 1,
        status: 'ACTIVE',
      },
    });
    const structure = await prisma.feeStructure.create({
      data: {
        academicYearId: year.id,
        classId: grade1.id,
        name: 'Grade 1 monthly fees 2026-27',
        billingCycle: 'MONTHLY',
        components: { create: [{ name: 'Tuition', amountMinor: 12000, isOptional: false, sortOrder: 0 }] },
      },
    });

    // Run the shipped migration SQL, statement by statement.
    const statements = MIGRATION_SQL.split(';')
      .map((s) => s.replace(/--[^\n]*\n/g, '').trim())
      .filter((s) => s.length > 0);
    expect(statements.length).toBe(6);
    for (const statement of statements) {
      await prisma.$executeRawUnsafe(`${statement};`);
    }

    const classes = await prisma.class.findMany({ orderBy: { level: 'asc' } });
    expect(classes.map((c) => c.name)).toEqual(['Class-1', 'Class-2']);
    expect(classes[0]!.id).toBe(grade1.id);
    expect(classes[1]!.id).toBe(grade2.id);
    expect(classes[0]!.level).toBe(1);

    const enrolment = await prisma.enrollment.findFirstOrThrow();
    expect(enrolment.classId).toBe(grade1.id);
    const keptStructure = await prisma.feeStructure.findUniqueOrThrow({ where: { id: structure.id } });
    expect(keptStructure.classId).toBe(grade1.id);

    const leftovers = await prisma.class.findMany({ where: { name: { startsWith: 'Grade ' } } });
    expect(leftovers).toEqual([]);
  });
});
