/**
 * School Management System — seed script (Modules 1–10).
 *
 * Idempotent: safe to re-run. Creates / updates:
 *  - Super Admin user (credentials from env, see .env.example)
 *  - Default grading scale (architecture §18 defaults: pass 40%)
 *  - Current academic year 2026-27 with three terms
 *  - Single SchoolSettings row (school name stays "[School Name]"
 *    until configured in Settings — branding is configuration, not code)
 *  - Module 2: subjects, classes Class-1–6 with sections A/B,
 *    class-subject assignments, one teacher, 12 sample students with
 *    guardians (one with a parent login), and two document metadata rows
 *    (no file attached — see docs/module-2-students.md)
 *  - Module 3: school calendar (Mon–Sat working days for 2026-27, Sunday
 *    is the weekly holiday) and sample attendance for December to date for
 *    Class-1-A and Class-2-A
 *    (mixed statuses, realistic percentages — see docs/module-3-attendance.md)
 *  - Module 6: teacher profiles for the seeded teacher user plus two more
 *    teachers, class/subject assignments, salary structures, one advance,
 *    a November 2026 payroll run (1 paid, 1 partial, 1 unpaid), staff
 *    attendance for December 1–8 and two leave requests (1 approved,
 *    1 pending) — see docs/module-6-teachers.md
 *  - Module 7: expense categories, vendors and sample expenses for
 *    October–December 2026 (paid, approved-unpaid, pending, rejected and
 *    voided, with one real receipt PDF) — see docs/module-7-expenses.md
 *  - Module 8: inventory items (books + uniforms with sizes), purchases
 *    from vendors, sales to students (one charged to an invoice, one
 *    paid directly) and one low-stock variant — see
 *    docs/module-8-inventory.md
 *  - Module 9: syllabi for Term 2 (Class-1 English, Class-1 Maths, Class-2
 *    Science) with ordered topics, some marked complete, and one real
 *    attachment PDF — see docs/module-9-syllabus.md
 *  - Module 10: the first student logins (Ayesha Khan, Omar Ali), a
 *    question bank of 10 questions (Class-1 English + Maths), one published
 *    English quiz with two submitted sample attempts, so the reports are
 *    demonstrable — see docs/module-10-online-tests.md
 *
 * Usage:  npm run prisma:seed
 *         docker compose up   (runs seed automatically before the API starts)
 */
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { Prisma, PrismaClient, Role } from '@prisma/client';
import { Algorithm, hash } from '@node-rs/argon2';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { computePayslip } from '../apps/api/src/modules/teachers/teachers.payroll';
import { ensureSeedFileOnDisk, isSeededLogoFile } from '../apps/api/src/common/seed-files';

const prisma = new PrismaClient();

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@school.local';
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? 'Admin@123456';
const SCHOOL_NAME = process.env.SEED_SCHOOL_NAME ?? 'Qaid E Azam Model School';
const CURRENCY = process.env.SEED_CURRENCY ?? 'PKR';
const TIMEZONE = process.env.SEED_TIMEZONE ?? 'Asia/Karachi';
const DATE_FORMAT = process.env.SEED_DATE_FORMAT ?? 'DD/MM/YYYY';

/**
 * Resolve UPLOADS_DIR for the seed (Phase 2). Same rule as the API's
 * `resolveUploadsDir`: a relative UPLOADS_DIR is relative to the API
 * package directory (`apps/api`), never to the seed's working
 * directory — otherwise seed-written files (school logo, seed PDFs)
 * land somewhere the API never looks. The seed lives in `<repo>/prisma`.
 */
function resolveSeedUploadsDir(): string {
  const dir = process.env.UPLOADS_DIR ?? 'uploads';
  if (path.isAbsolute(dir)) return dir;
  return path.resolve(__dirname, '..', 'apps', 'api', dir);
}

async function main(): Promise<void> {
  // ── Grading scale (architecture §18 defaults) ──────────────────────────
  const scale = await prisma.gradingScale.upsert({
    where: { name: 'Default Percentage Scale' },
    update: {},
    create: { name: 'Default Percentage Scale' },
  });
  const bands = [
    { minPercent: 90, maxPercent: 100, grade: 'A+', point: 4.0, remark: 'Outstanding' },
    { minPercent: 80, maxPercent: 89.99, grade: 'A', point: 4.0, remark: 'Excellent' },
    { minPercent: 70, maxPercent: 79.99, grade: 'B', point: 3.0, remark: 'Very Good' },
    { minPercent: 60, maxPercent: 69.99, grade: 'C', point: 2.0, remark: 'Good' },
    { minPercent: 50, maxPercent: 59.99, grade: 'D', point: 1.0, remark: 'Satisfactory' },
    { minPercent: 40, maxPercent: 49.99, grade: 'E', point: 0.5, remark: 'Pass' },
    { minPercent: 0, maxPercent: 39.99, grade: 'F', point: 0.0, remark: 'Fail' },
  ];
  for (const band of bands) {
    await prisma.gradeBand.upsert({
      where: { gradingScaleId_grade: { gradingScaleId: scale.id, grade: band.grade } },
      update: {
        minPercent: band.minPercent,
        maxPercent: band.maxPercent,
        point: band.point,
        remark: band.remark,
      },
      create: { gradingScaleId: scale.id, ...band },
    });
  }

  // ── Academic year 2026-27 (current) + three terms ───────────────────────
  const year = await prisma.academicYear.upsert({
    where: { name: '2026-27' },
    update: { isCurrent: true, status: 'ACTIVE' },
    create: {
      name: '2026-27',
      startDate: new Date('2026-08-01'),
      endDate: new Date('2027-06-30'),
      isCurrent: true,
      status: 'ACTIVE',
    },
  });
  const terms = [
    { name: 'Term 1', sequence: 1, startDate: new Date('2026-08-01'), endDate: new Date('2026-11-30') },
    { name: 'Term 2', sequence: 2, startDate: new Date('2026-12-01'), endDate: new Date('2027-03-31') },
    { name: 'Term 3', sequence: 3, startDate: new Date('2027-04-01'), endDate: new Date('2027-06-30') },
  ];
  for (const term of terms) {
    await prisma.term.upsert({
      where: { academicYearId_sequence: { academicYearId: year.id, sequence: term.sequence } },
      update: { name: term.name, startDate: term.startDate, endDate: term.endDate },
      create: { academicYearId: year.id, ...term },
    });
  }

  // ── School settings (single row) ────────────────────────────────────────
  // Phase 2: the seed only migrates values that are still Phase 1
  // placeholders. An admin's own edits (school name, currency, logo, …)
  // must survive the next seed run — Render runs the seed on every API
  // start, so blindly overwriting here would undo Settings changes.
  const PLACEHOLDER_NAME = '[School Name]';
  const existing = await prisma.schoolSettings.findFirst();
  if (existing) {
    await prisma.schoolSettings.update({
      where: { id: existing.id },
      data: {
        schoolName: existing.schoolName === PLACEHOLDER_NAME ? SCHOOL_NAME : existing.schoolName,
        currency: existing.currency === 'USD' ? CURRENCY : existing.currency,
        timezone: existing.timezone === 'Asia/Riyadh' ? TIMEZONE : existing.timezone,
        dateFormat: DATE_FORMAT,
        academicYearId: year.id,
        gradingScaleId: scale.id,
      },
    });
  } else {
    await prisma.schoolSettings.create({
      data: {
        schoolName: SCHOOL_NAME,
        currency: CURRENCY,
        timezone: TIMEZONE,
        dateFormat: DATE_FORMAT,
        academicYearId: year.id,
        gradingScaleId: scale.id,
      },
    });
  }

  // ── Super Admin ─────────────────────────────────────────────────────────
  // Phase 3: the update branch must NOT reset the password or the name.
  // The seed runs on every API start on Render, so overwriting them here
  // silently undid every admin edit (name or password) on the next
  // redeploy/restart — "Super Admin edit does not work". The seed only
  // ensures the account exists (create branch) and stays a Super Admin.
  const passwordHash = await hash(ADMIN_PASSWORD, { algorithm: Algorithm.Argon2id });
  const admin = await prisma.user.upsert({
    where: { email: ADMIN_EMAIL },
    update: {
      role: Role.SUPER_ADMIN,
      isActive: true,
      deletedAt: null,
    },
    create: {
      email: ADMIN_EMAIL,
      passwordHash,
      role: Role.SUPER_ADMIN,
      firstName: process.env.SEED_ADMIN_FIRST_NAME ?? 'Super',
      lastName: process.env.SEED_ADMIN_LAST_NAME ?? 'Admin',
      isActive: true,
    },
  });

  // ── School logo (Phase 2) ─────────────────────────────────────────────
  // Seeds the Qaid E Azam Model School logo from prisma/seed-assets into
  // the file store and links it as SchoolSettings.logoFileId — only when
  // no logo is set yet, so an admin-uploaded logo is never overwritten.
  await seedSchoolLogo(admin.id);

  // ── Module 2: classes, students, guardians ───────────────────────────
  await seedModule2(admin.id);

  // ── Module 3: school calendar + sample attendance ─────────────────────
  await seedModule3(admin.id, year.id);

  // ── Module 4: fee structures, discounts, invoices + payments ────────
  await seedModule4(admin.id, year.id);

  await seedModule5(admin.id, year.id);

  // ── Module 6: teachers, salaries, payroll ────────────────────────────
  await seedModule6(admin.id, year.id);

  // ── Phase 9: sample Exam Date Sheet for the Mid-Term exam ────────────
  await seedDateSheet(admin.id, year.id);

  // ── Module 7: expenses ────────────────────────────────────────────────
  await seedModule7(admin.id);

  // ── Module 8: inventory (books & uniforms) ────────────────────────────
  await seedModule8(admin.id);

  // ── Module 9: syllabus (class/subject/term, topics, attachments) ──────
  await seedModule9(admin.id);

  // ── Module 10: online tests (question bank, quiz, sample attempts) ────
  await seedModule10(admin.id);

  console.log('Seed complete.');
  console.log(`  Super Admin : ${admin.email} (role: SUPER_ADMIN)`);
  console.log(`  School      : ${SCHOOL_NAME} (${CURRENCY}, ${TIMEZONE})`);
  console.log(`  Year        : 2026-27 (current), grading scale seeded`);
  console.log('  Module 2    : 6 subjects, classes Class-1–6 (sections A/B), 12 students');
  console.log('  Teacher     : teacher@school.local / Teacher@123456 (class teacher, Class-1-A)');
  console.log('  Parent      : ahmed.khan@example.com / Parent@123456 (father of Ayesha Khan)');
  console.log('  Module 3    : school calendar Mon–Sat for 2026-27 (Sunday is the weekly holiday), sample attendance Dec to date (Class-1-A, Class-2-A)');
  console.log('  Module 4    : fee structures Class-1–6, 2 discounts, active late-fine rule, Oct + Nov + Dec 2026 invoices (1 defaulter, partial payments)');
  console.log('  Module 5    : Mid-Term Examination (Term 2, published) with sample marks for all 12 students — 10 pass, 1 borderline (Ali Nawaz), 1 fail (Daniyal Iqbal); no one pre-promoted');
  console.log('  Module 6    : 3 teachers (Fatima EMP-0001, Ahmed Raza EMP-0002, Sara Khan EMP-0003) with salary structures, 1 advance (Fatima, balance 20000 after Nov recovery), Nov 2026 payroll APPROVED (Fatima paid, Sara partial, Ahmed unpaid), staff attendance Dec 1–8, 1 approved + 1 pending leave');
  console.log('  Module 7    : 6 expense categories, 4 vendors, 14 expenses Oct–Dec 2026 (7 paid, 2 approved, 3 pending, 1 rejected, 1 voided) with 1 real receipt PDF');
  console.log('  Module 8    : 5 inventory items (2 books, 3 uniforms), 3 purchases (2 received, 1 pending), 2 sales (1 charged to Ayesha Khan\'s Dec invoice, 1 direct), 1 low-stock variant');
  console.log('  Module 9    : 3 syllabi for Term 2 (Class-1 English 3/6 topics done, Class-1 Maths 1/5, Class-2 Science 0/4) with 1 real attachment PDF');
  console.log('  Module 10   : first student logins (ayesha.khan@student.local, omar.ali@student.local / Student@123456), 10-question bank (Class-1 English + Maths), 1 published English quiz with 2 submitted attempts (Ayesha 5/7, Omar 3/7)');
  console.log('  Change the seed admin password after first login (Settings > Users).');
}

// ── Module 2 ────────────────────────────────────────────────────────────────

type SeedGuardian = {
  name: string;
  relationship: 'FATHER' | 'MOTHER' | 'GUARDIAN' | 'OTHER';
  phone?: string;
  email?: string;
  isPrimary?: boolean;
};

type SeedStudent = {
  admissionNo: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  gender: 'MALE' | 'FEMALE';
  phone?: string;
  email?: string;
  className: string;
  sectionName: string;
  rollNo: number;
  guardians: SeedGuardian[];
};

/** Module 2 sample data. Idempotent — every row is upserted or looked up first. */
/**
 * Phase 2 — seed the school logo. The logo file lives in the repo at
 * prisma/seed-assets/qaid-e-azam-model-school-logo.png so the seed is
 * self-contained (the archive Mohsin publishes includes it). Candidates
 * cover both run shapes: tsx from apps/api (cwd) and the compiled seed
 * (dist/prisma/seed.js, __dirname). Missing asset = skip with a warning,
 * never a failed seed.
 *
 * Phase 3 — heal on every run: Render keeps the database across deploys
 * but wipes the API disk, and the seed runs on every API start. The old
 * code returned early whenever SchoolSettings.logoFileId was set, so after
 * the first redeploy the record pointed at a file that no longer existed
 * and the logo broke for good (404, broken-image box in the UI). Now a
 * missing file is restored from the seed asset under the SAME storageKey,
 * so the existing record stays valid. A custom-uploaded logo cannot be
 * restored from the asset — that case is logged and left for re-upload.
 *
 * Phase 3.1 — the heal condition is broadened (originalName OR the
 * `-school-logo.png` storageKey suffix), and the API itself now falls
 * back to serving the seed asset in `SettingsService.getLogo()` when
 * the stored file is missing, so the logo works even if the heal does
 * not run or does not take effect on a deploy.
 */
async function readLogoAsset(): Promise<Buffer | null> {
  const assetName = 'qaid-e-azam-model-school-logo.png';
  const candidates = [
    path.join(__dirname, 'seed-assets', assetName),
    path.join(process.cwd(), 'prisma', 'seed-assets', assetName),
    path.join(process.cwd(), '..', '..', 'prisma', 'seed-assets', assetName),
  ];
  for (const candidate of candidates) {
    try {
      return await fs.readFile(candidate);
    } catch {
      // try the next candidate
    }
  }
  return null;
}

async function seedSchoolLogo(adminId: string): Promise<void> {
  const assetName = 'qaid-e-azam-model-school-logo.png';
  const settings = await prisma.schoolSettings.findFirst();
  if (!settings) return;
  const uploadsDir = resolveSeedUploadsDir();
  if (settings.logoFileId) {
    const file = await prisma.fileObject.findUnique({ where: { id: settings.logoFileId } });
    if (!file) {
      // The record itself is gone — clear the pointer and fall through to
      // the create flow below so a fresh logo is seeded.
      await prisma.schoolSettings.update({
        where: { id: settings.id },
        data: { logoFileId: null },
      });
    } else {
      const filePath = path.join(uploadsDir, file.storageKey);
      const existsOnDisk = await fs
        .access(filePath)
        .then(() => true)
        .catch(() => false);
      if (!existsOnDisk) {
        // Phase 3.1 — the seeded logo is identified by originalName OR
        // by its storageKey suffix (`branding/<uuid>-school-logo.png`),
        // so a heal is not missed when the name was changed. A
        // custom-uploaded logo matches neither and cannot be rebuilt
        // from the seed asset.
        if (isSeededLogoFile(file)) {
          const status = await ensureSeedFileOnDisk(uploadsDir, file.storageKey, async () => {
            const bytes = await readLogoAsset();
            if (!bytes) throw new Error('School logo seed asset not found — cannot restore the logo file.');
            return bytes;
          });
          if (status === 'restored') {
            console.log('  School logo : missing file restored from seed asset');
          }
        } else {
          // A custom-uploaded logo cannot be rebuilt from the seed asset;
          // warn and leave it — the UI falls back to the GraduationCap mark.
          console.log(
            '  School logo : custom logo file is missing on disk — re-upload it in Settings',
          );
        }
      }
      // Phase 4 — backfill the database copy of the SEEDED logo so the
      // logo survives the ephemeral-disk wipe even if the file heal
      // above did not run. Only the seeded logo is backfilled from the
      // asset: a custom-uploaded logo's bytes are unknowable here, and
      // from Phase 4 uploads persist their bytes in the database
      // themselves, so this branch only fires for pre-Phase-4 seeds.
      if (!settings.logoData && isSeededLogoFile(file)) {
        const assetBytes = await readLogoAsset();
        if (assetBytes) {
          await prisma.schoolSettings.update({
            where: { id: settings.id },
            data: { logoData: assetBytes, logoMimeType: 'image/png' },
          });
          console.log('  School logo : database copy backfilled from seed asset');
        }
      }
      return;
    }
  }
  const bytes = await readLogoAsset();
  if (!bytes) {
    console.log('  School logo : seed asset not found — logo left unset');
    return;
  }
  const storageKey = `branding/${randomUUID()}-school-logo.png`;
  const filePath = path.join(uploadsDir, storageKey);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, bytes);
  const fileObject = await prisma.fileObject.create({
    data: {
      storageKey,
      originalName: assetName,
      mimeType: 'image/png',
      sizeBytes: bytes.length,
      uploadedById: adminId,
    },
  });
  await prisma.schoolSettings.update({
    where: { id: settings.id },
    // Phase 4 — the bytes go in the database too, so the seeded logo
    // survives the ephemeral-disk wipe from the very first seed.
    data: { logoFileId: fileObject.id, logoData: bytes, logoMimeType: 'image/png' },
  });
  console.log('  School logo : Qaid E Azam Model School logo seeded');
}

async function seedModule2(adminId: string): Promise<void> {
  const year = await prisma.academicYear.findFirstOrThrow({ where: { name: '2026-27' } });

  // Subjects (architecture Schema A; ART/PE are non-core).
  const subjects = [
    { name: 'English', code: 'ENG', isCore: true },
    { name: 'Mathematics', code: 'MATH', isCore: true },
    { name: 'Science', code: 'SCI', isCore: true },
    { name: 'Social Studies', code: 'SOC', isCore: true },
    { name: 'Art', code: 'ART', isCore: false },
    { name: 'Physical Education', code: 'PE', isCore: false },
  ];
  const subjectByCode = new Map<string, string>();
  for (const s of subjects) {
    const row = await prisma.subject.upsert({
      where: { code: s.code },
      update: { name: s.name, isCore: s.isCore, deletedAt: null },
      create: { ...s, createdById: adminId },
    });
    subjectByCode.set(s.code, row.id);
  }

  // One teacher, used as class teacher for Class-1-A and English teacher
  // for Class-1 — this is what teacher-scope tests exercise.
  const teacherPasswordHash = await hash('Teacher@123456', { algorithm: Algorithm.Argon2id });
  const teacher = await prisma.user.upsert({
    where: { email: 'teacher@school.local' },
    // Phase 3: create-only password — a re-run must not reset a changed password.
    update: { role: Role.TEACHER, isActive: true, deletedAt: null },
    create: {
      email: 'teacher@school.local',
      passwordHash: teacherPasswordHash,
      role: Role.TEACHER,
      firstName: 'Fatima',
      lastName: 'Teacher',
      isActive: true,
    },
  });

  // Classes Play-Group to Class-10 (Phase 2 §6), sections A/B, capacity 30.
  // Levels drive promotion order (level + 1 is the next class):
  // Play-Group −2, Nursery −1, K-G 0, Class-1–10 = 1–10.
  // Subjects are seeded only for Class-1–6 (the original classes); the
  // new classes get their subjects assigned by Admin — no early-years
  // subjects are invented here.
  const classes: { name: string; level: number }[] = [
    { name: 'Play-Group', level: -2 },
    { name: 'Nursery', level: -1 },
    { name: 'K-G', level: 0 },
    { name: 'Class-1', level: 1 },
    { name: 'Class-2', level: 2 },
    { name: 'Class-3', level: 3 },
    { name: 'Class-4', level: 4 },
    { name: 'Class-5', level: 5 },
    { name: 'Class-6', level: 6 },
    { name: 'Class-7', level: 7 },
    { name: 'Class-8', level: 8 },
    { name: 'Class-9', level: 9 },
    { name: 'Class-10', level: 10 },
  ];
  const sectionByKey = new Map<string, string>();
  const classByName = new Map<string, string>();
  for (const { name: className, level } of classes) {
    const cls = await prisma.class.upsert({
      where: { academicYearId_name: { academicYearId: year.id, name: className } },
      update: { level, deletedAt: null },
      create: { name: className, level, academicYearId: year.id, createdById: adminId },
    });
    classByName.set(className, cls.id);
    for (const sectionName of ['A', 'B']) {
      const section = await prisma.section.upsert({
        where: { classId_name: { classId: cls.id, name: sectionName } },
        update: { capacity: 30, deletedAt: null },
        create: {
          name: sectionName,
          capacity: 30,
          classId: cls.id,
          classTeacherId: className === 'Class-1' && sectionName === 'A' ? teacher.id : null,
          createdById: adminId,
        },
      });
      sectionByKey.set(`${className}|${sectionName}`, section.id);
    }
    // Every original class takes every subject; Class-1 English is taught
    // by the seeded teacher. New classes get their subjects from Admin.
    if (level < 1 || level > 6) continue;
    for (const code of subjectByCode.keys()) {
      await prisma.classSubject.upsert({
        where: { classId_subjectId: { classId: cls.id, subjectId: subjectByCode.get(code)! } },
        update: {},
        create: {
          classId: cls.id,
          subjectId: subjectByCode.get(code)!,
          teacherId: className === 'Class-1' && code === 'ENG' ? teacher.id : null,
          maxMarks: 100,
          passMarks: 40,
          createdById: adminId,
        },
      });
    }
  }

  // 12 students across the classes.
  const students: SeedStudent[] = [
    {
      admissionNo: 'ADM-2026-0001', firstName: 'Ayesha', lastName: 'Khan',
      dateOfBirth: '2019-03-12', gender: 'FEMALE', email: 'ayesha.khan@example.com',
      className: 'Class-1', sectionName: 'A', rollNo: 1,
      guardians: [
        { name: 'Ahmed Khan', relationship: 'FATHER', phone: '+92 300 000 0001', email: 'ahmed.khan@example.com', isPrimary: true },
        { name: 'Sana Khan', relationship: 'MOTHER', phone: '+92 300 000 0002' },
      ],
    },
    {
      admissionNo: 'ADM-2026-0002', firstName: 'Omar', lastName: 'Ali',
      dateOfBirth: '2019-05-02', gender: 'MALE',
      className: 'Class-1', sectionName: 'A', rollNo: 2,
      guardians: [{ name: 'Bilal Ali', relationship: 'FATHER', phone: '+92 300 000 0003', isPrimary: true }],
    },
    {
      admissionNo: 'ADM-2026-0003', firstName: 'Sara', lastName: 'Ahmed',
      dateOfBirth: '2019-01-25', gender: 'FEMALE',
      className: 'Class-1', sectionName: 'B', rollNo: 1,
      guardians: [{ name: 'Imran Ahmed', relationship: 'FATHER', phone: '+92 300 000 0004', isPrimary: true }],
    },
    {
      admissionNo: 'ADM-2026-0004', firstName: 'Bilal', lastName: 'Hussain',
      dateOfBirth: '2018-07-14', gender: 'MALE',
      className: 'Class-2', sectionName: 'A', rollNo: 1,
      guardians: [{ name: 'Hussain Raza', relationship: 'FATHER', phone: '+92 300 000 0005', isPrimary: true }],
    },
    {
      admissionNo: 'ADM-2026-0005', firstName: 'Maryam', lastName: 'Noor',
      dateOfBirth: '2018-09-30', gender: 'FEMALE',
      className: 'Class-2', sectionName: 'A', rollNo: 2,
      guardians: [
        { name: 'Noor Fatima', relationship: 'MOTHER', phone: '+92 300 000 0006', isPrimary: true },
        { name: 'Khalid Noor', relationship: 'FATHER', phone: '+92 300 000 0007' },
      ],
    },
    {
      admissionNo: 'ADM-2026-0006', firstName: 'Hassan', lastName: 'Raza',
      dateOfBirth: '2018-04-08', gender: 'MALE',
      className: 'Class-2', sectionName: 'B', rollNo: 1,
      guardians: [{ name: 'Raza Ahmed', relationship: 'FATHER', phone: '+92 300 000 0008', isPrimary: true }],
    },
    {
      admissionNo: 'ADM-2026-0007', firstName: 'Zainab', lastName: 'Fatima',
      dateOfBirth: '2017-11-19', gender: 'FEMALE',
      className: 'Class-3', sectionName: 'A', rollNo: 1,
      guardians: [{ name: 'Fatima Zahra', relationship: 'MOTHER', phone: '+92 300 000 0009', isPrimary: true }],
    },
    {
      admissionNo: 'ADM-2026-0008', firstName: 'Ali', lastName: 'Nawaz',
      dateOfBirth: '2017-06-22', gender: 'MALE',
      className: 'Class-3', sectionName: 'A', rollNo: 2,
      guardians: [{ name: 'Nawaz Sharif', relationship: 'FATHER', phone: '+92 300 000 0010', isPrimary: true }],
    },
    {
      admissionNo: 'ADM-2026-0009', firstName: 'Hira', lastName: 'Shah',
      dateOfBirth: '2016-02-10', gender: 'FEMALE',
      className: 'Class-4', sectionName: 'A', rollNo: 1,
      guardians: [{ name: 'Shah Zeb', relationship: 'FATHER', phone: '+92 300 000 0011', isPrimary: true }],
    },
    {
      admissionNo: 'ADM-2026-0010', firstName: 'Usman', lastName: 'Tariq',
      dateOfBirth: '2015-08-27', gender: 'MALE',
      className: 'Class-5', sectionName: 'A', rollNo: 1,
      guardians: [{ name: 'Tariq Aziz', relationship: 'FATHER', phone: '+92 300 000 0012', isPrimary: true }],
    },
    {
      admissionNo: 'ADM-2026-0011', firstName: 'Amina', lastName: 'Siddiqui',
      dateOfBirth: '2015-12-05', gender: 'FEMALE',
      className: 'Class-5', sectionName: 'A', rollNo: 2,
      guardians: [{ name: 'Siddiqui Khan', relationship: 'FATHER', phone: '+92 300 000 0013', isPrimary: true }],
    },
    {
      admissionNo: 'ADM-2026-0012', firstName: 'Daniyal', lastName: 'Iqbal',
      dateOfBirth: '2014-10-17', gender: 'MALE',
      className: 'Class-6', sectionName: 'A', rollNo: 1,
      guardians: [{ name: 'Iqbal Hussain', relationship: 'FATHER', phone: '+92 300 000 0014', isPrimary: true }],
    },
  ];

  for (const s of students) {
    const student = await prisma.student.upsert({
      where: { admissionNo: s.admissionNo },
      update: {
        firstName: s.firstName, lastName: s.lastName,
        dateOfBirth: new Date(s.dateOfBirth), gender: s.gender,
        email: s.email ?? null, phone: s.phone ?? null,
        status: 'ACTIVE', deletedAt: null,
      },
      create: {
        admissionNo: s.admissionNo,
        firstName: s.firstName, lastName: s.lastName,
        dateOfBirth: new Date(s.dateOfBirth), gender: s.gender,
        email: s.email ?? null, phone: s.phone ?? null,
        admissionDate: new Date('2026-08-15'),
        status: 'ACTIVE', createdById: adminId,
      },
    });
    const classId = classByName.get(s.className)!;
    const sectionId = sectionByKey.get(`${s.className}|${s.sectionName}`)!;
    await prisma.enrollment.upsert({
      where: { studentId_academicYearId: { studentId: student.id, academicYearId: year.id } },
      update: { classId, sectionId, rollNo: s.rollNo, status: 'ACTIVE' },
      create: {
        studentId: student.id, academicYearId: year.id,
        classId, sectionId, rollNo: s.rollNo, status: 'ACTIVE', createdById: adminId,
      },
    });
    for (const g of s.guardians) {
      let guardian = g.email
        ? await prisma.guardian.findFirst({ where: { email: g.email, deletedAt: null } })
        : await prisma.guardian.findFirst({ where: { name: g.name, phone: g.phone ?? null, deletedAt: null } });
      if (!guardian) {
        guardian = await prisma.guardian.create({
          data: {
            name: g.name, relationship: g.relationship,
            phone: g.phone ?? null, email: g.email ?? null, createdById: adminId,
          },
        });
      }
      await prisma.studentGuardian.upsert({
        where: { studentId_guardianId: { studentId: student.id, guardianId: guardian.id } },
        update: { isPrimary: g.isPrimary ?? false },
        create: { studentId: student.id, guardianId: guardian.id, isPrimary: g.isPrimary ?? false, createdById: adminId },
      });
    }
  }

  // Parent login for Ayesha Khan's father (must change password on first login).
  const father = await prisma.guardian.findFirstOrThrow({ where: { email: 'ahmed.khan@example.com' } });
  const parentPasswordHash = await hash('Parent@123456', { algorithm: Algorithm.Argon2id });
  const parent = await prisma.user.upsert({
    where: { email: 'ahmed.khan@example.com' },
    // Phase 3: create-only password — a re-run must not reset a changed password.
    update: { role: Role.PARENT, isActive: true, deletedAt: null },
    create: {
      email: 'ahmed.khan@example.com',
      passwordHash: parentPasswordHash,
      role: Role.PARENT,
      firstName: 'Ahmed',
      lastName: 'Khan',
      phone: '+92 300 000 0001',
      mustChangePassword: true,
      isActive: true,
    },
  });
  await prisma.guardian.update({ where: { id: father.id }, data: { userId: parent.id } });

  // Two document metadata rows with no file attached (the upload flow
  // attaches files later; see docs/module-2-students.md).
  const ayesha = await prisma.student.findFirstOrThrow({ where: { admissionNo: 'ADM-2026-0001' } });
  const omar = await prisma.student.findFirstOrThrow({ where: { admissionNo: 'ADM-2026-0002' } });
  for (const [studentId, type] of [
    [ayesha.id, 'BIRTH_CERT'],
    [omar.id, 'TRANSFER_CERT'],
  ] as const) {
    const existingDoc = await prisma.studentDocument.findFirst({ where: { studentId, type } });
    if (!existingDoc) {
      await prisma.studentDocument.create({
        data: { studentId, type, createdById: adminId },
      });
    }
  }
}

// ── Module 3 ────────────────────────────────────────────────────────────────

/** Module 3 sample data. Idempotent — rows are upserted (existing rows are kept). */
async function seedModule3(adminId: string, yearId: string): Promise<void> {
  // ── School calendar: Mon–Sat working days for the whole year ──────────
  // (architecture §7; Phase 8 — Sunday is the only weekly holiday).
  // Holidays are set by an Admin in the app; none are pre-seeded, so no
  // invented holiday ever lands in a real school's calendar.
  const days: {
    date: Date;
    academicYearId: string;
    isWorkingDay: boolean;
    createdById: string;
  }[] = [];
  for (
    let d = new Date('2026-08-01T00:00:00.000Z');
    d <= new Date('2027-06-30T00:00:00.000Z');
    d.setUTCDate(d.getUTCDate() + 1)
  ) {
    const weekday = d.getUTCDay();
    days.push({
      date: new Date(d),
      academicYearId: yearId,
      isWorkingDay: weekday >= 1 && weekday <= 6,
      createdById: adminId,
    });
  }
  await prisma.schoolDay.createMany({ data: days, skipDuplicates: true });

  // ── Phase 8 — backfill Saturdays as working days ───────────────────────
  // Calendars seeded before Phase 8 marked Saturdays non-working (Mon–Fri
  // weeks). Saturdays with no holiday note become working days; Saturdays
  // carrying a named holiday stay non-working, and Sundays stay holidays.
  // Idempotent: after the first run no Saturday without a note is left
  // non-working, so nothing is touched.
  await prisma.$executeRaw`
    UPDATE "school_days"
    SET "isWorkingDay" = true
    WHERE "academicYearId" = ${yearId}::uuid
      AND EXTRACT(DOW FROM "date") = 6
      AND "note" IS NULL
      AND "isWorkingDay" = false
  `;

  // ── Sample attendance: December to date, Class-1-A and Class-2-A ──────
  // Mixed statuses with realistic percentages (~85–90% present): a student
  // is absent when (dayOfMonth + studentIndex) % 7 === 0, late when % 9 === 0,
  // on leave when % 15 === 0, otherwise present. Sundays are skipped (the
  // weekly holiday); Saturdays are working days.
  // (The moduli are small on purpose: even the first week of the month
  // already shows a mix, so the report pages are demonstrable.)
  const todayStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Riyadh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const lastDate = new Date(
    `${todayStr < '2026-12-31' ? todayStr : '2026-12-31'}T00:00:00.000Z`,
  );
  for (const className of ['Class-1', 'Class-2']) {
    const cls = await prisma.class.findFirst({
      where: { name: className, academicYearId: yearId },
    });
    if (!cls) continue;
    const section = await prisma.section.findFirst({ where: { classId: cls.id, name: 'A' } });
    if (!section) continue;
    const enrolments = await prisma.enrollment.findMany({
      where: { classId: cls.id, sectionId: section.id, academicYearId: yearId, status: 'ACTIVE' },
      orderBy: { rollNo: 'asc' },
    });
    for (let studentIndex = 0; studentIndex < enrolments.length; studentIndex += 1) {
      const enrolment = enrolments[studentIndex]!;
      for (
        let d = new Date('2026-12-01T00:00:00.000Z');
        d <= lastDate;
        d.setUTCDate(d.getUTCDate() + 1)
      ) {
        const weekday = d.getUTCDay();
        if (weekday === 0) continue;
        const dom = d.getUTCDate();
        const status =
          (dom + studentIndex) % 7 === 0
            ? 'ABSENT'
            : (dom + studentIndex) % 9 === 0
              ? 'LATE'
              : (dom + studentIndex) % 15 === 0
                ? 'LEAVE'
                : 'PRESENT';
        await prisma.studentAttendance.upsert({
          where: { enrollmentId_date: { enrollmentId: enrolment.id, date: new Date(d) } },
          update: {},
          create: {
            enrollmentId: enrolment.id,
            date: new Date(d),
            status,
            markedById: adminId,
            createdById: adminId,
          },
        });
      }
    }
  }
}

main()
  .catch((error: unknown) => {
    console.error('Seed failed:', error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

// ── Module 4 ────────────────────────────────────────────────────────────────

/**
 * Module 4 sample data. Idempotent — structures, discounts and the fine
 * rule are looked up first; invoices are keyed on
 * (enrollment, period, structure) and payments are de-duplicated on
 * (invoice, amount, method), so re-running the seed adds nothing.
 *
 * The snapshot is fixed to December 2026 (not "today"), so the demo state
 * stays as designed whenever the seed re-runs: November has one defaulter
 * (Daniyal Iqbal, unpaid) and one partially-paid invoice (Maryam Noor);
 * December has two partial payments and three unpaid invoices that are
 * not yet overdue (due 2026-12-22).
 */
async function seedModule4(adminId: string, yearId: string): Promise<void> {
  const year = await prisma.academicYear.findUniqueOrThrow({ where: { id: yearId } });
  const startYear = year.startDate.getFullYear();
  const settings = await prisma.schoolSettings.findFirstOrThrow();
  const currency = settings.currency;

  // ── Fee structures: tuition scales by grade, exam fee, optional transport
  // Fee structures: tuition scales by class, exam fee, optional transport.
  // The new classes (Play-Group, Nursery, K-G, Class-7–10) get the
  // Class-1 demo amounts, marked DEMO in the structure name — Mohsin
  // sets the real PKR amounts per class in Fees. Never silently convert
  // or invent amounts.
  const structures: { className: string; tuition: number; examFee: number; demo?: boolean }[] = [
    { className: 'Play-Group', tuition: 12000, examFee: 2000, demo: true },
    { className: 'Nursery', tuition: 12000, examFee: 2000, demo: true },
    { className: 'K-G', tuition: 12000, examFee: 2000, demo: true },
    { className: 'Class-1', tuition: 12000, examFee: 2000 },
    { className: 'Class-2', tuition: 13000, examFee: 2000 },
    { className: 'Class-3', tuition: 14000, examFee: 2500 },
    { className: 'Class-4', tuition: 15000, examFee: 2500 },
    { className: 'Class-5', tuition: 16000, examFee: 3000 },
    { className: 'Class-6', tuition: 17000, examFee: 3000 },
    { className: 'Class-7', tuition: 12000, examFee: 2000, demo: true },
    { className: 'Class-8', tuition: 12000, examFee: 2000, demo: true },
    { className: 'Class-9', tuition: 12000, examFee: 2000, demo: true },
    { className: 'Class-10', tuition: 12000, examFee: 2000, demo: true },
  ];
  const structureByClass = new Map<string, { id: string; components: { id: string; name: string; amountMinor: number; isOptional: boolean }[] }>();
  for (const s of structures) {
    const cls = await prisma.class.findFirst({ where: { name: s.className, academicYearId: yearId } });
    if (!cls) continue;
    const components = [
      { name: 'Tuition', amountMinor: s.tuition, isOptional: false, sortOrder: 0 },
      { name: 'Exam fee', amountMinor: s.examFee, isOptional: false, sortOrder: 1 },
      { name: 'Transport', amountMinor: 3000, isOptional: true, sortOrder: 2 },
    ];
    let structure = await prisma.feeStructure.findFirst({
      where: { academicYearId: yearId, classId: cls.id, deletedAt: null },
      include: { components: true },
    });
    if (!structure) {
      structure = await prisma.feeStructure.create({
        data: {
          academicYearId: yearId,
          classId: cls.id,
          name: `${s.className} monthly fees 2026-27${s.demo ? ' (DEMO amounts — set real PKR fees in Fees)' : ''}`,
          billingCycle: 'MONTHLY',
          createdById: adminId,
          components: { create: components.map((c) => ({ ...c, createdById: adminId })) },
        },
        include: { components: true },
      });
    }
    structureByClass.set(cls.id, { id: structure.id, components: structure.components });
  }

  // ── Discounts: 20% merit scholarship (Ayesha), Rs 50 fixed (Omar) ──────
  const discountPlans = [
    { admissionNo: 'ADM-2026-0001', type: 'PERCENT' as const, value: 20, reason: 'Merit scholarship' },
    { admissionNo: 'ADM-2026-0002', type: 'FIXED' as const, value: 5000, reason: 'Sibling discount' },
  ];
  for (const plan of discountPlans) {
    const student = await prisma.student.findFirst({ where: { admissionNo: plan.admissionNo } });
    if (!student) continue;
    const existing = await prisma.discount.findFirst({
      where: { studentId: student.id, type: plan.type, reason: plan.reason, deletedAt: null },
    });
    if (!existing) {
      await prisma.discount.create({
        data: {
          studentId: student.id,
          type: plan.type,
          value: plan.value,
          reason: plan.reason,
          validFrom: new Date('2026-08-01'),
          validTo: new Date('2027-06-30'),
          approvedById: adminId,
          createdById: adminId,
        },
      });
    }
  }

  // ── Late-fine rule: Rs 5 per day, 3 grace days, Rs 50 cap ────────────────
  const activeRule = await prisma.lateFineRule.findFirst({ where: { isActive: true, deletedAt: null } });
  if (!activeRule) {
    await prisma.lateFineRule.create({
      data: { type: 'PER_DAY', value: 500, graceDays: 3, maxMinor: 5000, isActive: true, createdById: adminId },
    });
  }

  // ── Sequential numbers (continue from whatever exists) ───────────────
  const nextNumber = (rows: { [k: string]: string }[], key: string, prefix: string): (() => string) => {
    let max = 0;
    for (const row of rows) {
      const n = parseInt(String(row[key]).slice(prefix.length), 10);
      if (!Number.isNaN(n) && n > max) max = n;
    }
    return () => `${prefix}${String((max += 1)).padStart(4, '0')}`;
  };
  const nextInvoiceNo = nextNumber(
    await prisma.invoice.findMany({ where: { invoiceNo: { startsWith: `INV-${startYear}-` } }, select: { invoiceNo: true } }),
    'invoiceNo',
    `INV-${startYear}-`,
  );
  const nextReceiptNo = nextNumber(
    await prisma.receipt.findMany({ where: { receiptNo: { startsWith: `RCT-${startYear}-` } }, select: { receiptNo: true } }),
    'receiptNo',
    `RCT-${startYear}-`,
  );

  // ── Invoices for October, November and December 2026 ───────────────
  // Payment plan: 'full' pays the invoice in full, a number pays that much,
  // 'none' leaves it unpaid. October is due 2026-10-15, November is due
  // 2026-11-15 (overdue by Dec 8); December is due 2026-12-22 (not yet
  // overdue). Phase 6 — October invoices exist so the demo year has fee
  // collections in the same month expenses start: previously invoices
  // began in November while expenses began in October, so October showed
  // Rs 1,000 of expenses with no income and the dashboard Net line dipped
  // below zero for a month that genuinely had no collections.
  const periods = [
    { period: '2026-10', issueDate: '2026-10-01', dueDate: '2026-10-15', paidAt: '2026-10-10' },
    { period: '2026-11', issueDate: '2026-11-01', dueDate: '2026-11-15', paidAt: '2026-11-10' },
    { period: '2026-12', issueDate: '2026-12-08', dueDate: '2026-12-22', paidAt: '2026-12-08' },
  ];
  const paymentPlan: Record<string, Record<string, number | 'full' | 'none'>> = {
    'ADM-2026-0001': { '2026-10': 'full', '2026-11': 'full', '2026-12': 5000 }, // Ayesha: partial in Dec
    'ADM-2026-0002': { '2026-10': 'full', '2026-11': 'full', '2026-12': 'full' }, // Omar
    'ADM-2026-0003': { '2026-10': 'full', '2026-11': 'full', '2026-12': 'full' }, // Sara
    'ADM-2026-0004': { '2026-10': 'full', '2026-11': 'full', '2026-12': 'full' }, // Bilal
    'ADM-2026-0005': { '2026-10': 6000, '2026-11': 6000, '2026-12': 'none' }, // Maryam: partial Oct/Nov, unpaid Dec
    'ADM-2026-0006': { '2026-10': 'full', '2026-11': 'full', '2026-12': 'full' }, // Hassan
    'ADM-2026-0007': { '2026-10': 'full', '2026-11': 'full', '2026-12': 'full' }, // Zainab
    'ADM-2026-0008': { '2026-10': 'full', '2026-11': 'full', '2026-12': 10000 }, // Ali: partial in Dec
    'ADM-2026-0009': { '2026-10': 'full', '2026-11': 'full', '2026-12': 'none' }, // Hira: unpaid Dec
    'ADM-2026-0010': { '2026-10': 'full', '2026-11': 'full', '2026-12': 'full' }, // Usman
    'ADM-2026-0011': { '2026-10': 'full', '2026-11': 'full', '2026-12': 'full' }, // Amina
    'ADM-2026-0012': { '2026-10': 'none', '2026-11': 'none', '2026-12': 'none' }, // Daniyal: the defaulter
  };
  const enrollments = await prisma.enrollment.findMany({
    where: { academicYearId: yearId, status: 'ACTIVE' },
    include: { student: true },
    orderBy: [{ class: { level: 'asc' } }, { rollNo: 'asc' }],
  });
  for (const enrollment of enrollments) {
    const structure = structureByClass.get(enrollment.classId);
    if (!structure) continue;
    const plan = paymentPlan[enrollment.student.admissionNo];
    if (!plan) continue;
    for (const { period, issueDate, dueDate, paidAt } of periods) {
      const existing = await prisma.invoice.findFirst({
        where: { enrollmentId: enrollment.id, periodLabel: period, feeStructureId: structure.id },
        include: { items: true, payments: true },
      });
      let invoice = existing;
      if (!invoice) {
        // Mirror the service maths: mandatory components, then discounts
        // (oldest first) against the running subtotal.
        const mandatory = structure.components.filter((c) => !c.isOptional);
        const feeSubtotal = mandatory.reduce((sum, c) => sum + c.amountMinor, 0);
        const discounts = await prisma.discount.findMany({
          where: {
            studentId: enrollment.studentId,
            deletedAt: null,
            validFrom: { lte: new Date(issueDate) },
            validTo: { gte: new Date(issueDate) },
          },
          orderBy: { createdAt: 'asc' },
        });
        const items: { description: string; amountMinor: number; sourceType: 'FEE' | 'DISCOUNT'; sourceId: string }[] = mandatory.map(
          (c) => ({ description: c.name, amountMinor: c.amountMinor, sourceType: 'FEE' as const, sourceId: c.id }),
        );
        let running = feeSubtotal;
        for (const d of discounts) {
          if (running <= 0) break;
          const amount = d.type === 'PERCENT' ? -Math.round((running * d.value) / 100) : -Math.min(d.value, running);
          if (amount === 0) continue;
          running += amount;
          items.push({ description: `Discount — ${d.reason}`, amountMinor: amount, sourceType: 'DISCOUNT', sourceId: d.id });
        }
        const total = items.reduce((sum, i) => sum + i.amountMinor, 0);
        invoice = await prisma.invoice.create({
          data: {
            invoiceNo: nextInvoiceNo(),
            enrollmentId: enrollment.id,
            feeStructureId: structure.id,
            periodLabel: period,
            issueDate: new Date(issueDate),
            dueDate: new Date(dueDate),
            status: total === 0 ? 'PAID' : 'ISSUED',
            totalMinor: total,
            currency,
            createdById: adminId,
            items: { create: items.map((i) => ({ ...i, createdById: adminId })) },
          },
          include: { items: true, payments: true },
        });
      }
      // Payment for this invoice, per the plan (skipped when already present).
      const decision = plan[period];
      if (decision === 'none') continue;
      const postedPaid = invoice.payments
        .filter((p) => p.status === 'POSTED')
        .reduce((sum, p) => sum + p.amountMinor, 0);
      const amount = decision === 'full' ? invoice.totalMinor - postedPaid : decision;
      if (amount <= 0) continue;
      const already = await prisma.payment.findFirst({
        where: { invoiceId: invoice.id, amountMinor: amount, status: 'POSTED' },
      });
      if (already) continue;
      const method = enrollment.student.admissionNo.endsWith('2') || enrollment.student.admissionNo.endsWith('6') ? 'CARD' : 'CASH';
      const payment = await prisma.payment.create({
        data: {
          invoiceId: invoice.id,
          amountMinor: amount,
          method,
          paidAt: new Date(paidAt),
          receivedById: adminId,
          status: 'POSTED',
          createdById: adminId,
        },
      });
      await prisma.receipt.create({
        data: { paymentId: payment.id, receiptNo: nextReceiptNo(), issuedAt: new Date(paidAt), createdById: adminId },
      });
      const newPaid = postedPaid + amount;
      await prisma.invoice.update({
        where: { id: invoice.id },
        data: { status: newPaid >= invoice.totalMinor ? 'PAID' : 'PARTIALLY_PAID' },
      });
    }
  }

  // ── Phase 6 — backfill stale invoice currencies ──────────────────────
  // Invoices created when the school currency was still the Phase 1
  // placeholder (USD) keep that stored currency forever, and their stored
  // receipt PDFs were rendered with "$". Amounts are minor units of the
  // school's single operating currency, so align the stored currency with
  // the current settings currency and drop the stale stored receipt PDFs
  // (the download path regenerates them on demand, now in Rs). Idempotent:
  // after the first run nothing differs, so nothing is touched.
  const staleInvoices = await prisma.invoice.findMany({
    where: { currency: { not: currency } },
    select: { id: true },
  });
  if (staleInvoices.length > 0) {
    const staleIds = staleInvoices.map((i) => i.id);
    await prisma.invoice.updateMany({
      where: { id: { in: staleIds } },
      data: { currency },
    });
    const staleReceipts = await prisma.receipt.findMany({
      where: { payment: { invoiceId: { in: staleIds } }, pdfFileId: { not: null } },
      select: { id: true, pdfFileId: true },
    });
    const uploadsDir = resolveSeedUploadsDir();
    for (const receipt of staleReceipts) {
      const file = await prisma.fileObject.findUnique({ where: { id: receipt.pdfFileId! } });
      if (file) {
        await fs.unlink(path.join(uploadsDir, file.storageKey)).catch(() => undefined);
        await prisma.fileObject.delete({ where: { id: file.id } }).catch(() => undefined);
      }
      await prisma.receipt.update({ where: { id: receipt.id }, data: { pdfFileId: null } });
    }
    console.log(`  Module 4    : backfilled ${staleInvoices.length} invoice(s) to ${currency}, regenerated ${staleReceipts.length} stored receipt PDF(s)`);
  }
}
// ── Module 5 ────────────────────────────────────────────────────────────────

/**
 * Module 5 sample data. Idempotent — the exam, its subjects and the marks
 * are created only when missing, so re-running the seed never overwrites
 * a mark a teacher has entered or corrected.
 *
 * A Mid-Term Examination for Term 2, already PUBLISHED so results and
 * report cards are viewable and promotion preview works out of the box.
 * Marks have a realistic spread: Ayesha tops the school, Daniyal Iqbal
 * fails overall (31.8%) and Ali Nawaz is borderline (38.8%, within 5
 * points of the 40% pass mark), so the promotion preview shows both
 * outcomes. Hassan Raza is absent for PE (0 marks, isAbsent) to exercise
 * the absent path. Nobody is pre-promoted — promotion stays a user action.
 *
 * Result rows are computed here with the same rules as the results engine
 * (apps/api/src/modules/results/results.engine.ts): percent to 2 decimals,
 * grade from the configured scale, standard competition ranking (1, 2, 2, 4)
 * with core-subject total then admission number as the tie-break.
 */
async function seedModule5(adminId: string, yearId: string): Promise<void> {
  const term2 = await prisma.term.findFirstOrThrow({
    where: { academicYearId: yearId, sequence: 2 },
  });
  const settings = await prisma.schoolSettings.findFirst();
  const scale = settings?.gradingScaleId
    ? await prisma.gradingScale.findUnique({ where: { id: settings.gradingScaleId }, include: { bands: true } })
    : await prisma.gradingScale.findFirst({ where: { name: 'Default Percentage Scale' }, include: { bands: true } });
  const bands = (scale?.bands ?? []).map((b) => ({
    minPercent: Number(b.minPercent),
    maxPercent: Number(b.maxPercent),
    grade: b.grade,
  }));
  const gradeFor = (percent: number): string => {
    const band = [...bands].sort((a, b) => b.minPercent - a.minPercent).find(
      (b) => percent >= b.minPercent && percent <= b.maxPercent,
    );
    return band?.grade ?? 'F';
  };

  let exam = await prisma.exam.findFirst({
    where: { academicYearId: yearId, name: 'Mid-Term Examination' },
  });
  if (!exam) {
    exam = await prisma.exam.create({
      data: {
        academicYearId: yearId,
        termId: term2.id,
        name: 'Mid-Term Examination',
        type: 'MIDTERM',
        startDate: new Date('2026-12-08'),
        endDate: new Date('2026-12-12'),
        status: 'PUBLISHED',
        createdById: adminId,
      },
    });
  }

  const subjects = await prisma.subject.findMany({
    where: { deletedAt: null },
    orderBy: { code: 'asc' },
  });
  for (const subject of subjects) {
    await prisma.examSubject.upsert({
      where: { examId_subjectId: { examId: exam.id, subjectId: subject.id } },
      update: {},
      create: { examId: exam.id, subjectId: subject.id, maxMarks: 100, createdById: adminId },
    });
  }
  const examSubjects = await prisma.examSubject.findMany({ where: { examId: exam.id } });
  const maxBySubject = new Map(examSubjects.map((s) => [s.subjectId, s.maxMarks]));
  const coreSubjectIds = new Set(subjects.filter((s) => s.isCore).map((s) => s.id));

  // Overall base per student; subject offsets give a realistic spread.
  const baseByAdmission: Record<string, number> = {
    'ADM-2026-0001': 90, // Ayesha Khan — top of the school
    'ADM-2026-0002': 62, // Omar Ali
    'ADM-2026-0003': 72, // Sara Ahmed
    'ADM-2026-0004': 52, // Bilal Hussain
    'ADM-2026-0005': 78, // Maryam Noor
    'ADM-2026-0006': 58, // Hassan Raza
    'ADM-2026-0007': 82, // Zainab Fatima
    'ADM-2026-0008': 37, // Ali Nawaz — borderline (38.8%)
    'ADM-2026-0009': 70, // Hira Shah
    'ADM-2026-0010': 64, // Usman Tariq
    'ADM-2026-0011': 74, // Amina Siddiqui
    'ADM-2026-0012': 30, // Daniyal Iqbal — fails overall (31.8%)
  };
  const offsetByCode: Record<string, number> = { ENG: 3, MATH: -2, SCI: 1, SOC: 0, ART: 5, PE: 4 };

  const enrolments = await prisma.enrollment.findMany({
    where: { academicYearId: yearId, status: 'ACTIVE' },
    include: { student: true, class: true, section: true },
  });
  for (const enrolment of enrolments) {
    const base = baseByAdmission[enrolment.student.admissionNo];
    if (base === undefined) continue;
    for (const subject of subjects) {
      const isAbsent =
        enrolment.student.admissionNo === 'ADM-2026-0006' && subject.code === 'PE';
      const marksObtained = isAbsent
        ? 0
        : Math.min(100, Math.max(0, base + (offsetByCode[subject.code] ?? 0)));
      await prisma.mark.upsert({
        where: {
          examId_enrollmentId_classId_subjectId: {
            examId: exam.id,
            enrollmentId: enrolment.id,
            classId: enrolment.classId,
            subjectId: subject.id,
          },
        },
        update: {},
        create: {
          examId: exam.id,
          enrollmentId: enrolment.id,
          classId: enrolment.classId,
          subjectId: subject.id,
          marksObtained,
          isAbsent,
          enteredById: adminId,
          createdById: adminId,
        },
      });
    }
  }

  // Recompute Result rows from the marks (same rules as the engine).
  const marks = await prisma.mark.findMany({ where: { examId: exam.id } });
  const totals = new Map<string, { totalObtained: number; totalMax: number; coreObtained: number }>();
  for (const mark of marks) {
    const entry = totals.get(mark.enrollmentId) ?? { totalObtained: 0, totalMax: 0, coreObtained: 0 };
    entry.totalObtained += Number(mark.marksObtained);
    entry.totalMax += maxBySubject.get(mark.subjectId) ?? 100;
    if (coreSubjectIds.has(mark.subjectId)) entry.coreObtained += Number(mark.marksObtained);
    totals.set(mark.enrollmentId, entry);
  }
  for (const [enrollmentId, total] of totals) {
    const percent = Number(((total.totalObtained / total.totalMax) * 100).toFixed(2));
    await prisma.result.upsert({
      where: { examId_enrollmentId: { examId: exam.id, enrollmentId } },
      update: {
        totalObtained: total.totalObtained,
        totalMax: total.totalMax,
        percent,
        grade: gradeFor(percent),
        status: 'PUBLISHED',
      },
      create: {
        examId: exam.id,
        enrollmentId,
        totalObtained: total.totalObtained,
        totalMax: total.totalMax,
        percent,
        grade: gradeFor(percent),
        status: 'PUBLISHED',
      },
    });
  }

  // Rankings per class and per section (standard competition, 1, 2, 2, 4).
  const results = await prisma.result.findMany({
    where: { examId: exam.id },
    include: { enrollment: { include: { student: true } } },
  });
  const byClass = new Map<string, typeof results>();
  for (const result of results) {
    const list = byClass.get(result.enrollment.classId) ?? [];
    list.push(result);
    byClass.set(result.enrollment.classId, list);
  }
  const rank = (list: typeof results): Map<string, number> => {
    const sorted = [...list].sort((a, b) => {
      const ta = totals.get(a.enrollmentId)!;
      const tb = totals.get(b.enrollmentId)!;
      if (tb.totalObtained !== ta.totalObtained) return tb.totalObtained - ta.totalObtained;
      if (tb.coreObtained !== ta.coreObtained) return tb.coreObtained - ta.coreObtained;
      return a.enrollment.student.admissionNo.localeCompare(b.enrollment.student.admissionNo);
    });
    const positions = new Map<string, number>();
    let position = 0;
    let prevTotal: number | null = null;
    let prevCore: number | null = null;
    sorted.forEach((result, index) => {
      const t = totals.get(result.enrollmentId)!;
      if (prevTotal === null || t.totalObtained !== prevTotal || t.coreObtained !== prevCore) {
        position = index + 1;
      }
      positions.set(result.id, position);
      prevTotal = t.totalObtained;
      prevCore = t.coreObtained;
    });
    return positions;
  };
  for (const list of byClass.values()) {
    const classPositions = rank(list);
    const bySection = new Map<string, typeof results>();
    for (const result of list) {
      const sectionList = bySection.get(result.enrollment.sectionId) ?? [];
      sectionList.push(result);
      bySection.set(result.enrollment.sectionId, sectionList);
    }
    const sectionPositions = new Map<string, number>();
    for (const sectionList of bySection.values()) {
      for (const [id, pos] of rank(sectionList)) sectionPositions.set(id, pos);
    }
    for (const result of list) {
      await prisma.result.update({
        where: { id: result.id },
        data: {
          positionInClass: classPositions.get(result.id) ?? null,
          positionInSection: sectionPositions.get(result.id) ?? null,
        },
      });
    }
  }

  // ── Phase 8 — drop stored report-card PDFs rendered WITH the grading
  // scale legend ──────────────────────────────────────────────────────────
  // The legend was removed from the printed card in Phase 8. Stored PDFs
  // were rendered with it, so clear them (file deleted best-effort,
  // FileObject deleted, link cleared) and the download path regenerates
  // them on demand without the legend. Idempotent: after the first run no
  // result still links a stored report card, so nothing is touched.
  const staleCards = await prisma.result.findMany({
    where: { reportCardFileId: { not: null } },
    select: { id: true, reportCardFileId: true },
  });
  if (staleCards.length > 0) {
    const uploadsDir = resolveSeedUploadsDir();
    for (const card of staleCards) {
      const file = await prisma.fileObject.findUnique({ where: { id: card.reportCardFileId! } });
      if (file) {
        await fs.unlink(path.join(uploadsDir, file.storageKey)).catch(() => undefined);
        await prisma.fileObject.delete({ where: { id: file.id } }).catch(() => undefined);
      }
      await prisma.result.update({ where: { id: card.id }, data: { reportCardFileId: null } });
    }
    console.log(`  Module 5    : dropped ${staleCards.length} stored report-card PDF(s) (legend removed)`);
  }
}

// ── Phase 9 — Exam Date Sheet ────────────────────────────────────────────
// One sample PUBLISHED date sheet for the Mid-Term exam (Class-1 and
// Class-2, all 6 subjects, 2026-12-08 → 2026-12-12, 09:00–11:00, rooms +
// invigilators) so the feature is demonstrable straight after seeding.
// Idempotent: upserts the sheet (one per exam) and each row; re-running
// the seed never duplicates anything.
async function seedDateSheet(adminId: string, yearId: string): Promise<void> {
  const exam = await prisma.exam.findFirst({
    where: { name: 'Mid-Term Examination', academicYearId: yearId },
    include: { subjects: { include: { subject: true } } },
  });
  if (!exam) return;
  const classes = await prisma.class.findMany({
    where: { academicYearId: yearId, name: { in: ['Class-1', 'Class-2'] }, deletedAt: null },
    orderBy: { level: 'asc' },
  });
  if (classes.length === 0 || exam.subjects.length === 0) return;
  const invigilators = await prisma.staffProfile.findMany({
    where: { employeeNo: { in: ['EMP-0001', 'EMP-0002'] }, deletedAt: null },
    select: { id: true, employeeNo: true },
  });
  const invigilatorByNo = new Map(invigilators.map((s) => [s.employeeNo, s.id]));

  const sheet = await prisma.dateSheet.upsert({
    where: { examId: exam.id },
    create: { examId: exam.id, status: 'PUBLISHED', createdById: adminId },
    update: { status: 'PUBLISHED' },
  });

  // One subject per day, Dec 8–12; both classes sit the same subject on
  // the same day (different rooms). 09:00–11:00 for every paper; the sixth
  // subject (PE) sits in an afternoon session on the last day, 12:00–13:00.
  const days = ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12'];
  const rows = [];
  for (const [i, examSubject] of exam.subjects.entries()) {
    const afternoon = i >= days.length;
    const date = days[afternoon ? days.length - 1 : i];
    const startTime = afternoon ? '12:00' : '09:00';
    const endTime = afternoon ? '13:00' : '11:00';
    for (const cls of classes) {
      const room = cls.name === 'Class-1' ? 'Room 1' : 'Room 2';
      const invigilatorId =
        invigilatorByNo.get(cls.name === 'Class-1' ? 'EMP-0001' : 'EMP-0002') ?? null;
      rows.push(
        prisma.dateSheetRow.upsert({
          where: {
            dateSheetId_classId_subjectId: {
              dateSheetId: sheet.id,
              classId: cls.id,
              subjectId: examSubject.subjectId,
            },
          },
          create: {
            dateSheetId: sheet.id,
            classId: cls.id,
            subjectId: examSubject.subjectId,
            date: new Date(`${date}T00:00:00.000Z`),
            startTime,
            endTime,
            room,
            invigilatorId,
            createdById: adminId,
          },
          update: {
            date: new Date(`${date}T00:00:00.000Z`),
            startTime,
            endTime,
            room,
            invigilatorId,
          },
        }),
      );
    }
  }
  await Promise.all(rows);
  console.log(
    `  Phase 9     : date sheet for Mid-Term Examination (PUBLISHED, ${rows.length} rows — Class-1 & Class-2, 6 subjects, Dec 8–12)`,
  );
}

// ── Module 6 ────────────────────────────────────────────────────────────────
// Teacher profiles (Fatima reuses the Module 2 teacher user; Ahmed and Sara
// get new Teacher logins), class/subject assignments, salary structures,
// one advance, a November 2026 payroll run (APPROVED: Fatima paid in full,
// Sara partially paid, Ahmed unpaid), staff attendance for December 1–8 and
// two leave requests (Ahmed sick Dec 3–4 approved, Sara casual Dec 15–16
// pending). Idempotent: every row is found-first, and the payroll run is
// created only when no run exists for November 2026.
async function seedModule6(adminId: string, yearId: string): Promise<void> {
  const teacherPasswordHash = await hash('Teacher@123456', { algorithm: Algorithm.Argon2id });

  const makeTeacherUser = async (email: string, firstName: string, lastName: string) =>
    prisma.user.upsert({
      where: { email },
      // Phase 3: create-only password — a re-run must not reset a changed password.
      update: { role: Role.TEACHER, isActive: true, deletedAt: null },
      create: {
        email,
        passwordHash: teacherPasswordHash,
        role: Role.TEACHER,
        firstName,
        lastName,
        isActive: true,
      },
    });

  const fatimaUser = await prisma.user.findFirstOrThrow({ where: { email: 'teacher@school.local' } });
  const ahmedUser = await makeTeacherUser('ahmed.raza@school.local', 'Ahmed', 'Raza');
  const saraUser = await makeTeacherUser('sara.khan@school.local', 'Sara', 'Khan');

  const teacherSpecs = [
    {
      user: fatimaUser,
      employeeNo: 'EMP-0001',
      designation: 'Senior Teacher',
      qualifications: [
        { title: 'B.Ed', institution: 'University of Education', year: 2014 },
        { title: 'M.Sc Mathematics', institution: 'University of the Punjab', year: 2016 },
      ],
      dateOfJoining: new Date('2026-08-01'),
      bankDetails: 'National Bank — PK00NBPA0000000000000001',
    },
    {
      user: ahmedUser,
      employeeNo: 'EMP-0002',
      designation: 'Mathematics Teacher',
      qualifications: [
        { title: 'B.Sc Mathematics', institution: 'University of Karachi', year: 2018 },
        { title: 'M.Ed', institution: 'University of Karachi', year: 2020 },
      ],
      dateOfJoining: new Date('2026-08-01'),
      bankDetails: 'National Bank — PK00NBPA0000000000000002',
    },
    {
      user: saraUser,
      employeeNo: 'EMP-0003',
      designation: 'Science Teacher',
      qualifications: [
        { title: 'B.Sc Biology', institution: 'University of Lahore', year: 2019 },
        { title: 'B.Ed', institution: 'University of Lahore', year: 2021 },
      ],
      dateOfJoining: new Date('2026-08-01'),
      bankDetails: 'National Bank — PK00NBPA0000000000000003',
    },
  ];

  const profiles = new Map<string, string>();
  for (const spec of teacherSpecs) {
    const profile = await prisma.staffProfile.upsert({
      where: { userId: spec.user.id },
      update: {
        employeeNo: spec.employeeNo,
        designation: spec.designation,
        qualifications: spec.qualifications,
        dateOfJoining: spec.dateOfJoining,
        bankDetails: spec.bankDetails,
        status: 'ACTIVE',
        deletedAt: null,
      },
      create: {
        userId: spec.user.id,
        employeeNo: spec.employeeNo,
        designation: spec.designation,
        qualifications: spec.qualifications,
        dateOfJoining: spec.dateOfJoining,
        bankDetails: spec.bankDetails,
        createdById: adminId,
      },
    });
    profiles.set(spec.employeeNo, profile.id);
  }
  const fatimaId = profiles.get('EMP-0001')!;
  const ahmedId = profiles.get('EMP-0002')!;
  const saraId = profiles.get('EMP-0003')!;

  // Assignments — Fatima is already class teacher of Class-1-A and teaches
  // Class-1 English (Module 2 seed). Ahmed: class teacher Class-2-A,
  // teaches Class-2 Mathematics. Sara: class teacher Class-3-A, teaches
  // Class-3 Science.
  const classByName = new Map<string, string>();
  for (const name of ['Class-1', 'Class-2', 'Class-3']) {
    const cls = await prisma.class.findFirstOrThrow({
      where: { academicYearId: yearId, name },
    });
    classByName.set(name, cls.id);
  }
  await prisma.section.updateMany({
    where: { classId: classByName.get('Class-2'), name: 'A' },
    data: { classTeacherId: ahmedUser.id },
  });
  await prisma.section.updateMany({
    where: { classId: classByName.get('Class-3'), name: 'A' },
    data: { classTeacherId: saraUser.id },
  });
  const math = await prisma.subject.findFirstOrThrow({ where: { code: 'MATH' } });
  const science = await prisma.subject.findFirstOrThrow({ where: { code: 'SCI' } });
  await prisma.classSubject.updateMany({
    where: { classId: classByName.get('Class-2'), subjectId: math.id },
    data: { teacherId: ahmedUser.id },
  });
  await prisma.classSubject.updateMany({
    where: { classId: classByName.get('Class-3'), subjectId: science.id },
    data: { teacherId: saraUser.id },
  });

  // Salary structures (effective 2026-08-01). Same component shape for all
  // three: HRA 20% of base, fixed transport, tax 5%, pension 3%.
  const structureSpecs = [
    {
      profileId: fatimaId,
      baseMinor: 180000,
      components: [
        { name: 'HRA', type: 'ALLOWANCE' as const, amountMinor: null, percentOfBase: 20, sortOrder: 0 },
        { name: 'Transport', type: 'ALLOWANCE' as const, amountMinor: 10000, percentOfBase: null, sortOrder: 1 },
        { name: 'Tax', type: 'DEDUCTION' as const, amountMinor: null, percentOfBase: 5, sortOrder: 2 },
        { name: 'Pension', type: 'DEDUCTION' as const, amountMinor: null, percentOfBase: 3, sortOrder: 3 },
      ],
    },
    {
      profileId: ahmedId,
      baseMinor: 160000,
      components: [
        { name: 'HRA', type: 'ALLOWANCE' as const, amountMinor: null, percentOfBase: 20, sortOrder: 0 },
        { name: 'Transport', type: 'ALLOWANCE' as const, amountMinor: 8000, percentOfBase: null, sortOrder: 1 },
        { name: 'Tax', type: 'DEDUCTION' as const, amountMinor: null, percentOfBase: 5, sortOrder: 2 },
        { name: 'Pension', type: 'DEDUCTION' as const, amountMinor: null, percentOfBase: 3, sortOrder: 3 },
      ],
    },
    {
      profileId: saraId,
      baseMinor: 150000,
      components: [
        { name: 'HRA', type: 'ALLOWANCE' as const, amountMinor: null, percentOfBase: 20, sortOrder: 0 },
        { name: 'Transport', type: 'ALLOWANCE' as const, amountMinor: 8000, percentOfBase: null, sortOrder: 1 },
        { name: 'Tax', type: 'DEDUCTION' as const, amountMinor: null, percentOfBase: 5, sortOrder: 2 },
        { name: 'Pension', type: 'DEDUCTION' as const, amountMinor: null, percentOfBase: 3, sortOrder: 3 },
      ],
    },
  ];
  for (const spec of structureSpecs) {
    const existing = await prisma.salaryStructure.findFirst({
      where: { staffProfileId: spec.profileId, effectiveFrom: new Date('2026-08-01') },
    });
    if (!existing) {
      await prisma.salaryStructure.create({
        data: {
          staffProfileId: spec.profileId,
          baseMinor: spec.baseMinor,
          effectiveFrom: new Date('2026-08-01'),
          createdById: adminId,
          components: { create: spec.components },
        },
      });
    }
  }

  // One advance for Fatima: 30000, recovery 10000/month. The November
  // payroll below recovers 10000, leaving balance 20000.
  let fatimaAdvance = await prisma.salaryAdvance.findFirst({
    where: { staffProfileId: fatimaId, amountMinor: 30000 },
  });
  if (!fatimaAdvance) {
    fatimaAdvance = await prisma.salaryAdvance.create({
      data: {
        staffProfileId: fatimaId,
        amountMinor: 30000,
        recoveryPerMonthMinor: 10000,
        balanceMinor: 30000,
        requestedAt: new Date('2026-11-01'),
        createdById: adminId,
      },
    });
  }

  // Leave requests first (attendance LEAVE rows below follow from them).
  const leaveSpecs = [
    {
      staffProfileId: ahmedId,
      type: 'SICK' as const,
      fromDate: new Date('2026-12-03'),
      toDate: new Date('2026-12-04'),
      reason: 'Fever — doctor advised rest.',
      status: 'APPROVED' as const,
      decidedById: adminId,
      decidedAt: new Date('2026-12-02'),
      decisionNote: 'Approved — take care and rest.',
    },
    {
      staffProfileId: saraId,
      type: 'CASUAL' as const,
      fromDate: new Date('2026-12-15'),
      toDate: new Date('2026-12-16'),
      reason: 'Family function out of town.',
      status: 'PENDING' as const,
      decidedById: null,
      decidedAt: null,
      decisionNote: null,
    },
  ];
  for (const spec of leaveSpecs) {
    const existing = await prisma.leaveRequest.findFirst({
      where: {
        staffProfileId: spec.staffProfileId,
        type: spec.type,
        fromDate: spec.fromDate,
        toDate: spec.toDate,
      },
    });
    if (!existing) {
      await prisma.leaveRequest.create({ data: { ...spec, createdById: adminId } });
    }
  }

  // Staff attendance, December 1–8 working days (Dec 1–4 Tue–Fri, Dec 7–8
  // Mon–Tue; Dec 5–6 is the weekend). Ahmed is on approved leave Dec 3–4.
  const attendanceDays = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-07', '2026-12-08'];
  const attendance: { profileId: string; date: string; status: 'PRESENT' | 'LEAVE' }[] = [];
  for (const day of attendanceDays) {
    attendance.push({ profileId: fatimaId, date: day, status: 'PRESENT' });
    attendance.push({
      profileId: ahmedId,
      date: day,
      status: day === '2026-12-03' || day === '2026-12-04' ? 'LEAVE' : 'PRESENT',
    });
    attendance.push({ profileId: saraId, date: day, status: 'PRESENT' });
  }
  for (const row of attendance) {
    await prisma.staffAttendance.upsert({
      where: { staffProfileId_date: { staffProfileId: row.profileId, date: new Date(row.date) } },
      update: { status: row.status, markedById: adminId },
      create: {
        staffProfileId: row.profileId,
        date: new Date(row.date),
        status: row.status,
        markedById: adminId,
        createdById: adminId,
      },
    });
  }

  // November 2026 payroll run (APPROVED). Idempotent: skipped entirely when
  // a run already exists for the month. Payslip maths uses the same
  // computePayslip the API uses, so seed numbers can never drift from the
  // service. Expected: Fatima gross 226000, deductions 14400, advance 10000,
  // net 201600 (paid in full); Ahmed gross 200000, deductions 12800, net
  // 187200 (unpaid); Sara gross 188000, deductions 12000, net 176000
  // (partially paid 100000).
  const existingRun = await prisma.payrollRun.findFirst({
    where: { academicYearId: yearId, month: 11, year: 2026 },
  });
  if (!existingRun) {
    const run = await prisma.payrollRun.create({
      data: {
        academicYearId: yearId,
        month: 11,
        year: 2026,
        status: 'APPROVED',
        approvedById: adminId,
        approvedAt: new Date('2026-11-27'),
        createdById: adminId,
      },
    });
    const slipOrder = [
      { profileId: fatimaId, slipNo: 'SLP-2026-0001', advances: [{ id: fatimaAdvance.id, balanceMinor: fatimaAdvance.balanceMinor, recoveryPerMonthMinor: 10000 }] },
      { profileId: ahmedId, slipNo: 'SLP-2026-0002', advances: [] as { id: string; balanceMinor: number; recoveryPerMonthMinor: number }[] },
      { profileId: saraId, slipNo: 'SLP-2026-0003', advances: [] as { id: string; balanceMinor: number; recoveryPerMonthMinor: number }[] },
    ];
    for (const item of slipOrder) {
      const spec = structureSpecs.find((s) => s.profileId === item.profileId)!;
      const computation = computePayslip(spec.baseMinor, spec.components, item.advances);
      const slip = await prisma.payslip.create({
        data: {
          runId: run.id,
          staffProfileId: item.profileId,
          slipNo: item.slipNo,
          grossMinor: computation.grossMinor,
          deductionsMinor: computation.deductionsMinor,
          advanceRecoveredMinor: computation.advanceRecoveredMinor,
          netMinor: computation.netMinor,
          breakdown: {
            baseMinor: computation.baseMinor,
            allowances: computation.allowances,
            deductions: computation.deductions,
          } as unknown as Prisma.InputJsonValue,
          advanceBreakdown: computation.advanceBreakdown as unknown as Prisma.InputJsonValue,
          createdById: adminId,
        },
      });
      for (const recovery of computation.advanceBreakdown) {
        await prisma.salaryAdvance.update({
          where: { id: recovery.advanceId },
          data: { balanceMinor: { decrement: recovery.recoveredMinor } },
        });
      }
      // Payments: Fatima in full, Sara partial 100000, Ahmed nothing.
      if (item.profileId === fatimaId) {
        await prisma.payrollPayment.create({
          data: {
            payslipId: slip.id,
            amountMinor: computation.netMinor,
            method: 'BANK',
            paidAt: new Date('2026-11-28'),
            receivedById: adminId,
            createdById: adminId,
          },
        });
        await prisma.payslip.update({
          where: { id: slip.id },
          data: { status: 'PAID', paidAt: new Date('2026-11-28') },
        });
      } else if (item.profileId === saraId) {
        await prisma.payrollPayment.create({
          data: {
            payslipId: slip.id,
            amountMinor: 100000,
            method: 'CASH',
            paidAt: new Date('2026-11-29'),
            receivedById: adminId,
            createdById: adminId,
          },
        });
        await prisma.payslip.update({ where: { id: slip.id }, data: { status: 'PARTIAL' } });
      }
    }
  }
}

// ── Module 7 ────────────────────────────────────────────────────────────────

type SeedExpenseStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'PAID' | 'VOID';

type SeedExpenseSpec = {
  category: string;
  vendor?: string;
  amountMinor: number;
  expenseDate: string;
  description: string;
  paymentMethod: 'CASH' | 'CARD' | 'BANK' | 'ONLINE';
  status: SeedExpenseStatus;
  paidAt?: string;
  withReceipt?: boolean;
};

/** Module 7 sample data. Idempotent — every row is looked up first. */
/**
 * The seeded October electricity-bill receipt PDF, built from code so the
 * Phase 3 heal can regenerate it when the disk lost the file.
 */
async function buildExpenseReceiptPdf(): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([420, 300]);
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  page.drawText(SCHOOL_NAME, { x: 40, y: 260, size: 14, font: bold });
  page.drawText('Electricity bill — October 2026', { x: 40, y: 235, size: 12, font });
  page.drawText('Vendor: City Power & Water Co.', { x: 40, y: 210, size: 11, font });
  page.drawText('Amount: Rs 450.00', { x: 40, y: 190, size: 11, font });
  page.drawText('Seed receipt — sample file for the October electricity bill.', {
    x: 40,
    y: 160,
    size: 9,
    font,
    color: rgb(0.4, 0.4, 0.4),
  });
  return Buffer.from(await pdfDoc.save());
}

async function seedModule7(adminId: string): Promise<void> {
  const categories = [
    { name: 'Utilities', description: 'Power, water, internet' },
    { name: 'Maintenance & Repairs', description: 'Building and equipment upkeep' },
    { name: 'Stationery & Supplies', description: 'Stationery and classroom supplies' },
    { name: 'Transport', description: 'Bus fuel and vehicle costs' },
    { name: 'Events & Activities', description: 'School events and activities' },
    { name: 'Miscellaneous', description: 'Other school expenses' },
  ];
  const categoryIds = new Map<string, string>();
  for (const spec of categories) {
    const row = await prisma.expenseCategory.upsert({
      where: { name: spec.name },
      update: { description: spec.description, isActive: true },
      create: { name: spec.name, description: spec.description, createdById: adminId },
    });
    categoryIds.set(spec.name, row.id);
  }

  const vendors = [
    { name: 'City Power & Water Co.', contact: 'Billing desk', phone: '+92 21 000 0001', email: 'billing@citypower.example' },
    { name: 'Al-Noor Stationery', contact: 'Mr Noor', phone: '+92 300 000 0002', email: null },
    { name: 'Swift Transport Services', contact: 'Dispatch', phone: '+92 300 000 0003', email: null },
    { name: 'BrightFix Maintenance', contact: 'Mr Imran', phone: '+92 300 000 0004', email: null },
  ];
  const vendorIds = new Map<string, string>();
  for (const spec of vendors) {
    const existing = await prisma.vendor.findFirst({ where: { name: spec.name } });
    const row =
      existing ??
      (await prisma.vendor.create({
        data: { ...spec, email: spec.email ?? undefined, createdById: adminId },
      }));
    vendorIds.set(spec.name, row.id);
  }

  // Fixed to Oct–Dec 2026 (not "today") so the demo state stays stable on
  // re-runs. Reportable (APPROVED + PAID) totals: Oct 100000, Nov 80500,
  // Dec 50000 — 230500 in all.
  const expenses: SeedExpenseSpec[] = [
    { category: 'Utilities', vendor: 'City Power & Water Co.', amountMinor: 45000, expenseDate: '2026-10-05', description: 'October electricity bill', paymentMethod: 'BANK', status: 'PAID', paidAt: '2026-10-28', withReceipt: true },
    { category: 'Stationery & Supplies', vendor: 'Al-Noor Stationery', amountMinor: 12000, expenseDate: '2026-10-12', description: 'October stationery restock', paymentMethod: 'CASH', status: 'PAID', paidAt: '2026-10-15' },
    { category: 'Transport', vendor: 'Swift Transport Services', amountMinor: 18000, expenseDate: '2026-10-18', description: 'October bus fuel', paymentMethod: 'BANK', status: 'PAID', paidAt: '2026-10-20' },
    { category: 'Maintenance & Repairs', vendor: 'BrightFix Maintenance', amountMinor: 25000, expenseDate: '2026-10-20', description: 'Classroom fan repairs', paymentMethod: 'BANK', status: 'PAID', paidAt: '2026-10-22' },
    { category: 'Utilities', vendor: 'City Power & Water Co.', amountMinor: 48000, expenseDate: '2026-11-05', description: 'November electricity bill', paymentMethod: 'BANK', status: 'PAID', paidAt: '2026-11-28' },
    { category: 'Utilities', vendor: 'City Power & Water Co.', amountMinor: 8000, expenseDate: '2026-11-08', description: 'November internet charges', paymentMethod: 'ONLINE', status: 'PAID', paidAt: '2026-11-10' },
    { category: 'Stationery & Supplies', vendor: 'Al-Noor Stationery', amountMinor: 9500, expenseDate: '2026-11-12', description: 'November stationery', paymentMethod: 'CARD', status: 'APPROVED' },
    { category: 'Events & Activities', amountMinor: 30000, expenseDate: '2026-11-15', description: 'Annual day stage decoration', paymentMethod: 'BANK', status: 'PENDING' },
    { category: 'Transport', vendor: 'Swift Transport Services', amountMinor: 15000, expenseDate: '2026-11-18', description: 'November bus fuel', paymentMethod: 'BANK', status: 'PAID', paidAt: '2026-11-21' },
    { category: 'Maintenance & Repairs', vendor: 'BrightFix Maintenance', amountMinor: 40000, expenseDate: '2026-11-20', description: 'Staff party catering', paymentMethod: 'BANK', status: 'REJECTED' },
    { category: 'Maintenance & Repairs', vendor: 'BrightFix Maintenance', amountMinor: 22000, expenseDate: '2026-11-22', description: 'Duplicate plumbing invoice', paymentMethod: 'BANK', status: 'VOID' },
    { category: 'Utilities', vendor: 'City Power & Water Co.', amountMinor: 50000, expenseDate: '2026-12-05', description: 'December electricity bill', paymentMethod: 'BANK', status: 'APPROVED' },
    { category: 'Stationery & Supplies', vendor: 'Al-Noor Stationery', amountMinor: 7000, expenseDate: '2026-12-06', description: 'December stationery', paymentMethod: 'CASH', status: 'PENDING' },
    { category: 'Transport', vendor: 'Swift Transport Services', amountMinor: 16000, expenseDate: '2026-12-07', description: 'December bus fuel', paymentMethod: 'BANK', status: 'PENDING' },
  ];

  for (const spec of expenses) {
    const existing = await prisma.expense.findFirst({
      where: { description: spec.description, expenseDate: new Date(spec.expenseDate) },
    });
    if (existing) {
      // Phase 3: heal the seeded receipt if the disk lost it (Render
      // redeploy wipes the disk while the DB survives). The PDF is built
      // from code, so it can always be regenerated under the same key.
      if (spec.withReceipt && existing.receiptFileId) {
        const file = await prisma.fileObject.findUnique({ where: { id: existing.receiptFileId } });
        if (file) {
          const status = await ensureSeedFileOnDisk(
            resolveSeedUploadsDir(),
            file.storageKey,
            buildExpenseReceiptPdf,
          );
          if (status === 'restored') {
            console.log(`  Module 7    : receipt PDF restored for "${spec.description}"`);
          }
        }
      }
      continue;
    }
    const categoryId = categoryIds.get(spec.category)!;
    const vendorId = spec.vendor ? vendorIds.get(spec.vendor)! : null;
    const data: Record<string, unknown> = {
      categoryId,
      vendorId,
      amountMinor: spec.amountMinor,
      expenseDate: new Date(spec.expenseDate),
      description: spec.description,
      paymentMethod: spec.paymentMethod,
      status: spec.status,
      createdById: adminId,
    };
    if (spec.status === 'APPROVED' || spec.status === 'PAID') {
      data.approvedById = adminId;
      data.approvedAt = new Date(`${spec.expenseDate}T00:00:00.000Z`);
    }
    if (spec.status === 'PAID') {
      data.paidById = adminId;
      data.paidAt = new Date(`${spec.paidAt}T00:00:00.000Z`);
    }
    if (spec.status === 'REJECTED') data.rejectReason = 'Not in budget';
    if (spec.status === 'VOID') {
      data.voidReason = 'Duplicate entry';
      data.voidedAt = new Date(`${spec.expenseDate}T00:00:00.000Z`);
    }
    const created = await prisma.expense.create({ data: data as never });

    // One real receipt PDF (October electricity bill), stored on disk like
    // a real upload so the download endpoint serves a genuine file.
    if (spec.withReceipt) {
      const bytes = await buildExpenseReceiptPdf();
      const storageKey = `expenses/${created.id}/${randomUUID()}.pdf`;
      const uploadsDir = resolveSeedUploadsDir();
      const filePath = path.join(uploadsDir, storageKey);
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      await fs.writeFile(filePath, bytes);
      const fileObject = await prisma.fileObject.create({
        data: {
          storageKey,
          originalName: 'october-electricity-bill.pdf',
          mimeType: 'application/pdf',
          sizeBytes: bytes.length,
          uploadedById: adminId,
        },
      });
      await prisma.expense.update({
        where: { id: created.id },
        data: { receiptFileId: fileObject.id },
      });
    }
  }
}

// ── Module 8 ────────────────────────────────────────────────────────────────

type SeedVariantSpec = {
  name: string;
  sku: string;
  unitPriceMinor: number;
  lowStockThreshold: number;
};

type SeedItemSpec = {
  name: string;
  type: 'BOOK' | 'UNIFORM' | 'OTHER';
  category: string;
  description: string;
  variants: SeedVariantSpec[];
};

/** Module 8 sample data. Idempotent — every row is looked up first. */
async function seedModule8(adminId: string): Promise<void> {
  const year = await prisma.academicYear.findFirstOrThrow({ where: { name: '2026-27' } });

  // Vendor for uniforms (books come from the Module 7 stationery vendor).
  const uniformsVendor = await (async () => {
    const existing = await prisma.vendor.findFirst({ where: { name: 'Classic Uniforms Ltd.' } });
    return (
      existing ??
      (await prisma.vendor.create({
        data: {
          name: 'Classic Uniforms Ltd.',
          contact: 'Mr Tariq',
          phone: '+92 300 000 0005',
          email: 'orders@classicuniforms.example',
          createdById: adminId,
        },
      }))
    );
  })();
  const noor = await prisma.vendor.findFirstOrThrow({ where: { name: 'Al-Noor Stationery' } });

  // Items + variants (stock always lives on the variant — Module 8 rule).
  const items: SeedItemSpec[] = [
    {
      name: 'Mathematics Textbook — Class-1',
      type: 'BOOK',
      category: 'Textbooks',
      description: 'Class-1 mathematics textbook',
      variants: [{ name: 'Standard', sku: 'BK-MATH-G1', unitPriceMinor: 1500, lowStockThreshold: 5 }],
    },
    {
      name: 'English Textbook — Class-2',
      type: 'BOOK',
      category: 'Textbooks',
      description: 'Class-2 English textbook',
      variants: [{ name: 'Standard', sku: 'BK-ENG-G2', unitPriceMinor: 1200, lowStockThreshold: 5 }],
    },
    {
      name: 'School Shirt — White',
      type: 'UNIFORM',
      category: 'Uniforms',
      description: 'White school shirt, short sleeve',
      variants: [
        { name: 'S', sku: 'UN-SHIRT-S', unitPriceMinor: 2000, lowStockThreshold: 5 },
        { name: 'M', sku: 'UN-SHIRT-M', unitPriceMinor: 2200, lowStockThreshold: 5 },
        { name: 'L', sku: 'UN-SHIRT-L', unitPriceMinor: 2400, lowStockThreshold: 5 },
        { name: 'XL', sku: 'UN-SHIRT-XL', unitPriceMinor: 2600, lowStockThreshold: 5 },
      ],
    },
    {
      name: 'School Trousers — Navy',
      type: 'UNIFORM',
      category: 'Uniforms',
      description: 'Navy school trousers',
      variants: [
        { name: 'S', sku: 'UN-TROUS-S', unitPriceMinor: 2200, lowStockThreshold: 5 },
        { name: 'M', sku: 'UN-TROUS-M', unitPriceMinor: 2400, lowStockThreshold: 5 },
        { name: 'L', sku: 'UN-TROUS-L', unitPriceMinor: 2600, lowStockThreshold: 5 },
        { name: 'XL', sku: 'UN-TROUS-XL', unitPriceMinor: 2800, lowStockThreshold: 5 },
      ],
    },
    {
      name: 'School Sweater — Navy',
      type: 'UNIFORM',
      category: 'Winter uniform',
      description: 'Navy V-neck school sweater',
      variants: [
        { name: 'M', sku: 'UN-SWTR-M', unitPriceMinor: 3000, lowStockThreshold: 3 },
        { name: 'L', sku: 'UN-SWTR-L', unitPriceMinor: 3200, lowStockThreshold: 3 },
      ],
    },
  ];
  const variantIds = new Map<string, string>();
  for (const spec of items) {
    let item = await prisma.inventoryItem.findFirst({ where: { name: spec.name } });
    if (!item) {
      item = await prisma.inventoryItem.create({
        data: {
          name: spec.name,
          type: spec.type,
          category: spec.category,
          description: spec.description,
          createdById: adminId,
        },
      });
    }
    for (const v of spec.variants) {
      const variant = await prisma.inventoryItemVariant.upsert({
        where: { sku: v.sku },
        update: {
          itemId: item.id,
          name: v.name,
          unitPriceMinor: v.unitPriceMinor,
          lowStockThreshold: v.lowStockThreshold,
          isActive: true,
        },
        create: {
          itemId: item.id,
          name: v.name,
          sku: v.sku,
          unitPriceMinor: v.unitPriceMinor,
          lowStockThreshold: v.lowStockThreshold,
          createdById: adminId,
        },
      });
      variantIds.set(v.sku, variant.id);
    }
  }

  // Purchases — fixed to December 2026 so the demo state stays stable.
  // PUR-2026-0001: books from Al-Noor (received).
  // PUR-2026-0002: uniforms from Classic Uniforms (received).
  // PUR-2026-0003: book top-up (pending — no stock until received).
  const purchases: {
    purchaseNo: string;
    vendorId: string;
    purchaseDate: string;
    reference: string;
    status: 'PENDING' | 'RECEIVED';
    lines: { sku: string; quantity: number; unitCostMinor: number }[];
  }[] = [
    {
      purchaseNo: 'PUR-2026-0001',
      vendorId: noor.id,
      purchaseDate: '2026-12-01',
      reference: 'ALN-2026-114',
      status: 'RECEIVED',
      lines: [
        { sku: 'BK-MATH-G1', quantity: 20, unitCostMinor: 1100 },
        { sku: 'BK-ENG-G2', quantity: 5, unitCostMinor: 900 },
      ],
    },
    {
      purchaseNo: 'PUR-2026-0002',
      vendorId: uniformsVendor.id,
      purchaseDate: '2026-12-02',
      reference: 'CU-2026-087',
      status: 'RECEIVED',
      // Every size stocked, so only BK-ENG-G2 ends up low (see the sales below).
      lines: [
        { sku: 'UN-SHIRT-S', quantity: 8, unitCostMinor: 1600 },
        { sku: 'UN-SHIRT-M', quantity: 10, unitCostMinor: 1700 },
        { sku: 'UN-SHIRT-L', quantity: 10, unitCostMinor: 1800 },
        { sku: 'UN-SHIRT-XL', quantity: 8, unitCostMinor: 1900 },
        { sku: 'UN-TROUS-S', quantity: 8, unitCostMinor: 1800 },
        { sku: 'UN-TROUS-M', quantity: 10, unitCostMinor: 1900 },
        { sku: 'UN-TROUS-L', quantity: 8, unitCostMinor: 2000 },
        { sku: 'UN-TROUS-XL', quantity: 8, unitCostMinor: 2100 },
        { sku: 'UN-SWTR-M', quantity: 6, unitCostMinor: 2400 },
        { sku: 'UN-SWTR-L', quantity: 6, unitCostMinor: 2500 },
      ],
    },
    {
      purchaseNo: 'PUR-2026-0003',
      vendorId: noor.id,
      purchaseDate: '2026-12-05',
      reference: 'ALN-2026-121',
      status: 'PENDING',
      lines: [{ sku: 'BK-MATH-G1', quantity: 5, unitCostMinor: 1100 }],
    },
  ];
  for (const spec of purchases) {
    const existing = await prisma.inventoryPurchase.findUnique({ where: { purchaseNo: spec.purchaseNo } });
    if (existing) continue;
    const totalMinor = spec.lines.reduce((sum, l) => sum + l.quantity * l.unitCostMinor, 0);
    const purchase = await prisma.inventoryPurchase.create({
      data: {
        purchaseNo: spec.purchaseNo,
        vendorId: spec.vendorId,
        purchaseDate: new Date(spec.purchaseDate),
        reference: spec.reference,
        status: spec.status,
        totalMinor,
        receivedAt: spec.status === 'RECEIVED' ? new Date(`${spec.purchaseDate}T00:00:00.000Z`) : null,
        receivedById: spec.status === 'RECEIVED' ? adminId : null,
        createdById: adminId,
        lines: {
          create: spec.lines.map((l) => ({
            variantId: variantIds.get(l.sku)!,
            quantity: l.quantity,
            unitCostMinor: l.unitCostMinor,
            amountMinor: l.quantity * l.unitCostMinor,
          })),
        },
      },
    });
    if (spec.status === 'RECEIVED') {
      // Receiving is the moment stock increases: one PURCHASE movement
      // per line, and the line cost becomes the variant's last cost.
      await prisma.stockMovement.createMany({
        data: spec.lines.map((l) => ({
          variantId: variantIds.get(l.sku)!,
          type: 'PURCHASE' as const,
          quantity: l.quantity,
          unitCostMinor: l.unitCostMinor,
          purchaseId: purchase.id,
          createdById: adminId,
        })),
      });
      for (const l of spec.lines) {
        await prisma.inventoryItemVariant.update({
          where: { id: variantIds.get(l.sku)! },
          data: { lastUnitCostMinor: l.unitCostMinor },
        });
      }
    }
  }

  // Sales — one charged to an invoice, one paid directly (both paths).
  const ayesha = await prisma.student.findFirstOrThrow({ where: { admissionNo: 'ADM-2026-0001' } });
  const omar = await prisma.student.findFirstOrThrow({ where: { admissionNo: 'ADM-2026-0002' } });
  const ayeshaEnrollment = await prisma.enrollment.findFirstOrThrow({
    where: { studentId: ayesha.id, academicYearId: year.id, status: 'ACTIVE' },
  });
  const omarEnrollment = await prisma.enrollment.findFirstOrThrow({
    where: { studentId: omar.id, academicYearId: year.id, status: 'ACTIVE' },
  });

  // SAL-2026-0001: shirt + maths book to Ayesha, charged to her open
  // December invoice (PARTIALLY_PAID 11200 → 14900 after the 3700 charge).
  if (!(await prisma.inventorySale.findUnique({ where: { saleNo: 'SAL-2026-0001' } }))) {
    const lines = [
      { sku: 'UN-SHIRT-M', quantity: 1, unitPriceMinor: 2200 },
      { sku: 'BK-MATH-G1', quantity: 1, unitPriceMinor: 1500 },
    ];
    const totalMinor = lines.reduce((sum, l) => sum + l.quantity * l.unitPriceMinor, 0);
    const sale = await prisma.inventorySale.create({
      data: {
        saleNo: 'SAL-2026-0001',
        studentId: ayesha.id,
        enrollmentId: ayeshaEnrollment.id,
        academicYearId: year.id,
        saleDate: new Date('2026-12-08'),
        billingType: 'INVOICE',
        totalMinor,
        issuedById: adminId,
        createdById: adminId,
        lines: {
          create: lines.map((l) => ({
            variantId: variantIds.get(l.sku)!,
            quantity: l.quantity,
            unitPriceMinor: l.unitPriceMinor,
            amountMinor: l.quantity * l.unitPriceMinor,
          })),
        },
      },
    });
    await prisma.stockMovement.createMany({
      data: lines.map((l) => ({
        variantId: variantIds.get(l.sku)!,
        type: 'ISSUE' as const,
        quantity: -l.quantity,
        unitCostMinor: 0,
        studentId: ayesha.id,
        saleId: sale.id,
        createdById: adminId,
      })),
    });
    const charge = await prisma.inventoryCharge.create({
      data: {
        saleId: sale.id,
        studentId: ayesha.id,
        enrollmentId: ayeshaEnrollment.id,
        amountMinor: totalMinor,
        status: 'PENDING',
      },
    });
    const openInvoice = await prisma.invoice.findFirst({
      where: { enrollmentId: ayeshaEnrollment.id, status: { in: ['ISSUED', 'PARTIALLY_PAID'] } },
      orderBy: { periodLabel: 'desc' },
    });
    if (openInvoice) {
      const description = 'School Shirt — White (M) × 1, Mathematics Textbook — Class-1 (Standard) × 1';
      const line = await prisma.invoiceItem.create({
        data: {
          invoiceId: openInvoice.id,
          description,
          amountMinor: totalMinor,
          sourceType: 'INVENTORY',
          sourceId: charge.id,
          createdById: adminId,
        },
      });
      const items = await prisma.invoiceItem.findMany({
        where: { invoiceId: openInvoice.id },
        select: { amountMinor: true },
      });
      const newTotal = items.reduce((sum, i) => sum + i.amountMinor, 0);
      const payments = await prisma.payment.findMany({
        where: { invoiceId: openInvoice.id, status: 'POSTED' },
        select: { amountMinor: true },
      });
      const paidMinor = payments.reduce((sum, p) => sum + p.amountMinor, 0);
      await prisma.invoice.update({
        where: { id: openInvoice.id },
        data: {
          totalMinor: newTotal,
          status: paidMinor >= newTotal ? 'PAID' : paidMinor > 0 ? 'PARTIALLY_PAID' : 'ISSUED',
        },
      });
      await prisma.inventoryCharge.update({
        where: { id: charge.id },
        data: { status: 'APPLIED', invoiceId: openInvoice.id, invoiceItemId: line.id, appliedAt: new Date() },
      });
    }
  }

  // SAL-2026-0002: 3 English textbooks to Omar, paid cash at the counter.
  // Leaves BK-ENG-G2 at 2 on hand against a threshold of 5 — low stock.
  if (!(await prisma.inventorySale.findUnique({ where: { saleNo: 'SAL-2026-0002' } }))) {
    const lines = [{ sku: 'BK-ENG-G2', quantity: 3, unitPriceMinor: 1200 }];
    const totalMinor = 3600;
    const sale = await prisma.inventorySale.create({
      data: {
        saleNo: 'SAL-2026-0002',
        studentId: omar.id,
        enrollmentId: omarEnrollment.id,
        academicYearId: year.id,
        saleDate: new Date('2026-12-07'),
        billingType: 'DIRECT',
        paymentMethod: 'CASH',
        totalMinor,
        issuedById: adminId,
        createdById: adminId,
        lines: {
          create: lines.map((l) => ({
            variantId: variantIds.get(l.sku)!,
            quantity: l.quantity,
            unitPriceMinor: l.unitPriceMinor,
            amountMinor: l.quantity * l.unitPriceMinor,
          })),
        },
      },
    });
    await prisma.stockMovement.createMany({
      data: lines.map((l) => ({
        variantId: variantIds.get(l.sku)!,
        type: 'SALE' as const,
        quantity: -l.quantity,
        unitCostMinor: 0,
        studentId: omar.id,
        saleId: sale.id,
        createdById: adminId,
      })),
    });
  }
}

// ── Module 9 ────────────────────────────────────────────────────────────────

type SeedTopicSpec = {
  title: string;
  description?: string;
  start?: string;
  end?: string;
  status: 'NOT_STARTED' | 'IN_PROGRESS' | 'DONE';
};

type SeedSyllabusSpec = {
  className: string;
  subjectCode: string;
  title: string;
  description: string;
  objectives: string;
  topics: SeedTopicSpec[];
  withAttachment?: boolean;
};

/** Module 9 sample data. Idempotent — every row is looked up first. */
/**
 * The seeded Class-1 English Term 2 workbook PDF, built from code so the
 * Phase 3 heal can regenerate it when the disk lost the file.
 */
async function buildSyllabusWorkbookPdf(): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([420, 300]);
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  page.drawText(SCHOOL_NAME, { x: 40, y: 260, size: 14, font: bold });
  page.drawText('Class-1 English — Term 2 workbook', { x: 40, y: 235, size: 12, font });
  page.drawText('Seed attachment — sample file for the Class-1 English syllabus.', {
    x: 40,
    y: 210,
    size: 9,
    font,
    color: rgb(0.4, 0.4, 0.4),
  });
  return Buffer.from(await pdfDoc.save());
}

async function seedModule9(adminId: string): Promise<void> {
  const year = await prisma.academicYear.findFirstOrThrow({ where: { name: '2026-27' } });
  const term2 = await prisma.term.findFirstOrThrow({
    where: { academicYearId: year.id, sequence: 2 },
  });
  const teacher = await prisma.user.findUnique({ where: { email: 'teacher@school.local' } });

  // Fixed to Term 2 (Dec 2026 – Mar 2027) so the demo state stays stable
  // on re-runs. Class-1 English is 3/6 done, Class-1 Maths 1/5, Class-2
  // Science 0/4 — so the list, detail and progress pages all show
  // different states.
  const syllabi: SeedSyllabusSpec[] = [
    {
      className: 'Class-1',
      subjectCode: 'ENG',
      title: 'English — Term 2',
      description: 'Reading, writing and grammar for Class-1, Term 2.',
      objectives: 'Pupils read simple texts fluently, write short paragraphs and use basic punctuation.',
      topics: [
        { title: 'Nouns and Pronouns', description: 'Naming words and words that replace them.', start: '2026-12-01', end: '2026-12-12', status: 'DONE' },
        { title: 'Verbs and Tenses', description: 'Action words; present and past tense.', start: '2026-12-14', end: '2026-12-24', status: 'DONE' },
        { title: 'Reading Comprehension', description: 'Short stories with questions.', start: '2027-01-04', end: '2027-01-22', status: 'DONE' },
        { title: 'Adjectives', description: 'Describing words and their opposites.', start: '2027-01-25', end: '2027-02-05', status: 'IN_PROGRESS' },
        { title: 'Sentence Building', description: 'Joining words into correct sentences.', start: '2027-02-08', end: '2027-02-26', status: 'NOT_STARTED' },
        { title: 'Creative Writing', description: 'Writing a short story of their own.', start: '2027-03-01', end: '2027-03-19', status: 'NOT_STARTED' },
      ],
      withAttachment: true,
    },
    {
      className: 'Class-1',
      subjectCode: 'MATH',
      title: 'Mathematics — Term 2',
      description: 'Numbers, addition and subtraction for Class-1, Term 2.',
      objectives: 'Pupils add and subtract within 100 and solve simple word problems.',
      topics: [
        { title: 'Numbers to 100', description: 'Counting, place value and number lines.', start: '2026-12-01', end: '2026-12-18', status: 'DONE' },
        { title: 'Addition with Carrying', description: 'Two-digit addition.', start: '2027-01-04', end: '2027-01-22', status: 'IN_PROGRESS' },
        { title: 'Subtraction with Borrowing', description: 'Two-digit subtraction.', start: '2027-01-25', end: '2027-02-12', status: 'NOT_STARTED' },
        { title: 'Word Problems', description: 'Addition and subtraction in everyday situations.', start: '2027-02-15', end: '2027-03-05', status: 'NOT_STARTED' },
        { title: 'Shapes and Patterns', description: '2D shapes and repeating patterns.', start: '2027-03-08', end: '2027-03-19', status: 'NOT_STARTED' },
      ],
    },
    {
      className: 'Class-2',
      subjectCode: 'SCI',
      title: 'Science — Term 2',
      description: 'Plants, animals and the world around us for Class-2, Term 2.',
      objectives: 'Pupils describe living things, their needs and their habitats.',
      topics: [
        { title: 'Parts of a Plant', description: 'Roots, stem, leaves and flowers.', start: '2026-12-01', end: '2026-12-18', status: 'IN_PROGRESS' },
        { title: 'Animals and Their Homes', description: 'Where animals live and why.', start: '2027-01-04', end: '2027-01-22', status: 'NOT_STARTED' },
        { title: 'Water and Weather', description: 'Rain, seasons and the water cycle.', start: '2027-01-25', end: '2027-02-12', status: 'NOT_STARTED' },
        { title: 'Our Body', description: 'Senses and keeping healthy.', start: '2027-02-15', end: '2027-03-05', status: 'NOT_STARTED' },
      ],
    },
  ];

  for (const spec of syllabi) {
    const cls = await prisma.class.findFirstOrThrow({
      where: { academicYearId: year.id, name: spec.className },
    });
    const subject = await prisma.subject.findFirstOrThrow({ where: { code: spec.subjectCode } });
    const syllabus = await prisma.syllabus.upsert({
      where: { classId_subjectId_termId: { classId: cls.id, subjectId: subject.id, termId: term2.id } },
      update: { title: spec.title, description: spec.description, objectives: spec.objectives },
      create: {
        classId: cls.id,
        subjectId: subject.id,
        termId: term2.id,
        title: spec.title,
        description: spec.description,
        objectives: spec.objectives,
        createdById: adminId,
      },
    });

    for (let i = 0; i < spec.topics.length; i++) {
      const topic = spec.topics[i];
      const sequence = i + 1;
      const done = topic.status === 'DONE';
      const existing = await prisma.syllabusTopic.findFirst({
        where: { syllabusId: syllabus.id, sequence },
      });
      const data = {
        title: topic.title,
        description: topic.description ?? null,
        plannedStartDate: topic.start ? new Date(topic.start) : null,
        plannedEndDate: topic.end ? new Date(topic.end) : null,
        status: topic.status,
        completedAt: done ? new Date('2027-01-15') : null,
        completedById: done ? (teacher?.id ?? adminId) : null,
      };
      if (existing) {
        await prisma.syllabusTopic.update({ where: { id: existing.id }, data });
      } else {
        await prisma.syllabusTopic.create({
          data: { syllabusId: syllabus.id, sequence, createdById: adminId, ...data },
        });
      }
    }

    // One real attachment PDF (Class-1 English), stored on disk like a real
    // upload so the download endpoint serves a genuine file.
    if (spec.withAttachment) {
      const existing = await prisma.syllabusAttachment.findFirst({
        where: { syllabusId: syllabus.id, title: 'Term 2 English workbook' },
      });
      if (existing) {
        // Phase 3: heal the seeded attachment if the disk lost it (Render
        // redeploy wipes the disk while the DB survives).
        const file = await prisma.fileObject.findUnique({ where: { id: existing.fileId } });
        if (file) {
          const status = await ensureSeedFileOnDisk(
            resolveSeedUploadsDir(),
            file.storageKey,
            buildSyllabusWorkbookPdf,
          );
          if (status === 'restored') {
            console.log('  Module 9    : attachment PDF restored for "Term 2 English workbook"');
          }
        }
      } else {
        const bytes = await buildSyllabusWorkbookPdf();
        const storageKey = `syllabus/${syllabus.id}/${randomUUID()}.pdf`;
        const uploadsDir = resolveSeedUploadsDir();
        const filePath = path.join(uploadsDir, storageKey);
        await fs.mkdir(path.dirname(filePath), { recursive: true });
        await fs.writeFile(filePath, bytes);
        const fileObject = await prisma.fileObject.create({
          data: {
            storageKey,
            originalName: 'grade-1-english-term-2-workbook.pdf',
            mimeType: 'application/pdf',
            sizeBytes: bytes.length,
            uploadedById: adminId,
          },
        });
        await prisma.syllabusAttachment.create({
          data: {
            syllabusId: syllabus.id,
            title: 'Term 2 English workbook',
            description: 'Workbook with the Term 2 reading passages.',
            fileId: fileObject.id,
            createdById: adminId,
          },
        });
      }
    }
  }
}

// ── Module 10 ────────────────────────────────────────────────────────────────

type SeedBankQuestion = {
  prompt: string;
  type: 'MCQ' | 'TRUE_FALSE' | 'SHORT';
  options?: string[];
  correctAnswer: string;
  marks: number;
  difficulty: 'EASY' | 'MEDIUM' | 'HARD';
  topic: string;
  subjectCode: 'ENG' | 'MATH';
};

/** Module 10 sample data. Idempotent — every row is looked up first. */
async function seedModule10(adminId: string): Promise<void> {
  const year = await prisma.academicYear.findFirstOrThrow({ where: { name: '2026-27' } });
  const term2 = await prisma.term.findFirstOrThrow({
    where: { academicYearId: year.id, sequence: 2 },
  });
  const grade1 = await prisma.class.findFirstOrThrow({
    where: { academicYearId: year.id, name: 'Class-1' },
  });
  const teacher = await prisma.user.findUnique({ where: { email: 'teacher@school.local' } });

  // First student logins in the system — no student login existed before
  // Module 10 (Module 2 noted this as not built yet). Both students are in
  // Class-1-A, so they can take the seeded quiz.
  for (const spec of [
    { admissionNo: 'ADM-2026-0001', email: 'ayesha.khan@student.local', firstName: 'Ayesha', lastName: 'Khan' },
    { admissionNo: 'ADM-2026-0002', email: 'omar.ali@student.local', firstName: 'Omar', lastName: 'Ali' },
  ] as const) {
    const passwordHash = await hash('Student@123456', { algorithm: Algorithm.Argon2id });
    const user = await prisma.user.upsert({
      where: { email: spec.email },
      // Phase 3: create-only password — a re-run must not reset a changed password.
      update: { role: Role.STUDENT, isActive: true, deletedAt: null },
      create: {
        email: spec.email,
        passwordHash,
        role: Role.STUDENT,
        firstName: spec.firstName,
        lastName: spec.lastName,
        mustChangePassword: true,
        isActive: true,
      },
    });
    await prisma.student.update({ where: { admissionNo: spec.admissionNo }, data: { userId: user.id } });
  }

  // Question bank: 10 questions, 5 English + 5 Maths, all Class-1.
  const bank: SeedBankQuestion[] = [
    { prompt: 'What is 7 × 8?', type: 'MCQ', options: ['54', '56', '58'], correctAnswer: '56', marks: 2, difficulty: 'MEDIUM', topic: 'Multiplication', subjectCode: 'ENG' },
    { prompt: 'Which word is a noun?', type: 'MCQ', options: ['Run', 'Happy', 'Dog'], correctAnswer: 'Dog', marks: 1, difficulty: 'EASY', topic: 'Parts of speech', subjectCode: 'ENG' },
    { prompt: 'The sun rises in the east.', type: 'TRUE_FALSE', correctAnswer: 'True', marks: 1, difficulty: 'EASY', topic: 'General knowledge', subjectCode: 'ENG' },
    { prompt: 'Why does the moon shine at night?', type: 'SHORT', correctAnswer: 'It reflects sunlight.', marks: 3, difficulty: 'MEDIUM', topic: 'The Solar System', subjectCode: 'ENG' },
    { prompt: 'Which letter comes after M?', type: 'MCQ', options: ['L', 'N', 'O'], correctAnswer: 'N', marks: 1, difficulty: 'EASY', topic: 'Alphabet', subjectCode: 'ENG' },
    { prompt: 'What is 5 + 5?', type: 'MCQ', options: ['9', '10', '11'], correctAnswer: '10', marks: 1, difficulty: 'EASY', topic: 'Addition', subjectCode: 'MATH' },
    { prompt: 'What is 12 − 4?', type: 'MCQ', options: ['6', '7', '8'], correctAnswer: '8', marks: 1, difficulty: 'EASY', topic: 'Subtraction', subjectCode: 'MATH' },
    { prompt: '10 is greater than 9.', type: 'TRUE_FALSE', correctAnswer: 'True', marks: 1, difficulty: 'EASY', topic: 'Numbers', subjectCode: 'MATH' },
    { prompt: 'How many sides does a triangle have?', type: 'SHORT', correctAnswer: 'Three.', marks: 2, difficulty: 'EASY', topic: 'Shapes', subjectCode: 'MATH' },
    { prompt: 'Which number is even?', type: 'MCQ', options: ['3', '7', '8'], correctAnswer: '8', marks: 1, difficulty: 'MEDIUM', topic: 'Numbers', subjectCode: 'MATH' },
  ];
  const questionByPrompt = new Map<string, { id: string; type: string; correctAnswer: unknown; marks: number }>();
  for (const spec of bank) {
    const subject = await prisma.subject.findFirstOrThrow({ where: { code: spec.subjectCode } });
    const options = spec.type === 'TRUE_FALSE' ? ['True', 'False'] : spec.type === 'SHORT' ? [] : spec.options ?? [];
    const existing = await prisma.onlineQuestion.findFirst({
      where: { classId: grade1.id, subjectId: subject.id, prompt: spec.prompt, deletedAt: null },
    });
    const data = {
      type: spec.type,
      options,
      correctAnswer: spec.correctAnswer,
      marks: spec.marks,
      difficulty: spec.difficulty,
      topic: spec.topic,
    };
    const question = existing
      ? await prisma.onlineQuestion.update({ where: { id: existing.id }, data })
      : await prisma.onlineQuestion.create({
          data: { classId: grade1.id, subjectId: subject.id, prompt: spec.prompt, createdById: adminId, ...data },
        });
    questionByPrompt.set(spec.prompt, {
      id: question.id,
      type: question.type,
      correctAnswer: question.correctAnswer,
      marks: question.marks,
    });
  }

  // One published quiz: Class-1 English, the 4 English bank questions
  // above (total 7 marks), 30 minutes. The window is relative to the seed
  // run (today → +7 days) so the demo quiz is always takable on a fresh
  // seed; re-seeding refreshes the window and resets its two demo attempts.
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const opensAt = today;
  const closesAt = new Date(today.getTime() + 7 * 24 * 60 * 60 * 1000);
  const quizPrompts = [
    'What is 7 × 8?',
    'Which word is a noun?',
    'The sun rises in the east.',
    'Why does the moon shine at night?',
  ];
  const quizQuestionIds = quizPrompts.map((p) => questionByPrompt.get(p)!.id);
  const existingTest = await prisma.onlineTest.findFirst({
    where: { title: 'Grade 1 English — Weekly Quiz', classId: grade1.id, deletedAt: null },
  });
  const test = existingTest
    ? await prisma.onlineTest.update({
        where: { id: existingTest.id },
        data: { opensAt, closesAt, status: 'ACTIVE', publishedAt: today, publishedById: adminId, termId: term2.id },
      })
    : await prisma.onlineTest.create({
        data: {
          title: 'Grade 1 English — Weekly Quiz',
          instructions: 'Answer every question. You have 30 minutes.',
          classId: grade1.id,
          subjectId: (await prisma.subject.findFirstOrThrow({ where: { code: 'ENG' } })).id,
          academicYearId: year.id,
          termId: term2.id,
          durationMinutes: 30,
          opensAt,
          closesAt,
          shuffleQuestions: false,
          status: 'ACTIVE',
          publishedAt: today,
          publishedById: adminId,
          createdById: adminId,
        },
      });
  await prisma.onlineTestQuestion.deleteMany({ where: { testId: test.id } });
  for (let i = 0; i < quizQuestionIds.length; i++) {
    await prisma.onlineTestQuestion.create({
      data: { testId: test.id, questionId: quizQuestionIds[i]!, sequence: i + 1, createdById: adminId },
    });
  }

  // Two submitted sample attempts (completed only — in-progress attempts
  // are not seedable as in-progress). Ayesha 5/7 (71.43%), Omar 3/7
  // (42.86%), so the class report, distribution and question analysis all
  // show real variation.
  const attempts: {
    admissionNo: string;
    answers: { prompt: string; answer: string | null; manualMarks?: number }[];
  }[] = [
    {
      admissionNo: 'ADM-2026-0001',
      answers: [
        { prompt: 'What is 7 × 8?', answer: '56' },
        { prompt: 'Which word is a noun?', answer: 'Run' },
        { prompt: 'The sun rises in the east.', answer: 'True' },
        { prompt: 'Why does the moon shine at night?', answer: 'It reflects sunlight from the sun.', manualMarks: 2 },
      ],
    },
    {
      admissionNo: 'ADM-2026-0002',
      answers: [
        { prompt: 'What is 7 × 8?', answer: '56' },
        { prompt: 'Which word is a noun?', answer: 'Dog' },
        { prompt: 'The sun rises in the east.', answer: 'False' },
        { prompt: 'Why does the moon shine at night?', answer: null },
      ],
    },
  ];
  for (const spec of attempts) {
    const student = await prisma.student.findFirstOrThrow({ where: { admissionNo: spec.admissionNo } });
    const startedAt = new Date(opensAt.getTime() + 60 * 60 * 1000);
    const submittedAt = new Date(startedAt.getTime() + 12 * 60 * 1000);
    const expiresAt = new Date(startedAt.getTime() + 30 * 60 * 1000);
    const attempt = await prisma.onlineTestAttempt.upsert({
      where: { testId_studentId: { testId: test.id, studentId: student.id } },
      update: { startedAt, expiresAt, submittedAt, status: 'SUBMITTED', submitKind: 'MANUAL' },
      create: {
        testId: test.id,
        studentId: student.id,
        startedAt,
        expiresAt,
        submittedAt,
        status: 'SUBMITTED',
        submitKind: 'MANUAL',
        maxScore: 7,
        questionOrder: quizQuestionIds,
        createdById: adminId,
      },
    });
    await prisma.onlineTestAnswer.deleteMany({ where: { attemptId: attempt.id } });
    let score = 0;
    for (const ans of spec.answers) {
      if (ans.answer === null) continue;
      const q = questionByPrompt.get(ans.prompt)!;
      const isObjective = q.type !== 'SHORT';
      const isCorrect = isObjective ? ans.answer === (q.correctAnswer as string) : ans.manualMarks === q.marks;
      const marksAwarded = isObjective ? (isCorrect ? q.marks : 0) : (ans.manualMarks ?? null);
      score += marksAwarded ?? 0;
      await prisma.onlineTestAnswer.create({
        data: {
          attemptId: attempt.id,
          questionId: q.id,
          answer: ans.answer,
          isCorrect: q.type === 'SHORT' && ans.manualMarks === undefined ? null : isCorrect,
          marksAwarded,
          markedById: q.type === 'SHORT' ? (teacher?.id ?? adminId) : null,
          markedAt: q.type === 'SHORT' ? submittedAt : null,
        },
      });
    }
    await prisma.onlineTestAttempt.update({ where: { id: attempt.id }, data: { score } });
  }
}
