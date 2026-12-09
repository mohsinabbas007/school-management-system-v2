# Module 3 — Attendance

Student attendance only. Teacher attendance and leave requests belong to
Module 6 (Teachers & Salaries), because teacher records do not exist yet.

## What this module adds

- **Data**: `student_attendance` (one row per student per day) and
  `school_days` (the school calendar) — migration
  `20261208152142_module3_attendance`.
- **API** (`apps/api/src/modules/attendance`): bulk marking (upsert),
  mark-all-present, class roster for a date, single-record correction,
  student history + summary, monthly report, Excel/CSV export, today's
  summary, school-calendar management.
- **Web** (`apps/web/src/app/(app)/attendance`): marking page, monthly
  report page (with Print button), and an attendance summary card on the
  student profile page.
- **Shared** (`packages/shared`): attendance statuses, Zod schemas and
  response types used by both sides.
- **Seed**: school calendar (Mon–Fri working days for 2026-27) and sample
  attendance for December to date for Grade 1-A and Grade 2-A.

## Data model (migration `20261208152142_module3_attendance`)

- `student_attendance` — `id`, `enrollmentId` (FK → `enrollments`,
  `ON DELETE CASCADE`), `date` (DATE), `status` (`PRESENT` / `ABSENT` /
  `LATE` / `LEAVE`), `markedById` (FK → `users`, `SET NULL`), `note`,
  `createdAt`, `updatedAt`, `createdById`.
  - `UNIQUE (enrollmentId, date)` — one record per student per day
    (architecture §7).
  - The row hangs off the **enrolment**, not the student, so a student's
    attendance history survives promotion (a new enrolment per year gets
    its own rows; history is queried per academic year).
  - Corrections are updates to the row, never deletes. The original is
    preserved in the audit log (with a reason) at correction time.
- `school_days` — `date` (DATE, PK), `academicYearId` (FK →
  `academic_years`, `ON DELETE CASCADE`), `isWorkingDay` (default true),
  `note`, `createdAt`, `updatedAt`, `createdById`.
  - Seeded as Mon–Fri working days for the whole year (architecture §7);
    holidays are set by an Admin. A non-working day never counts towards
    attendance percentages.

## API endpoints (base `/api/v1`)

All routes require a JWT (`JwtAuthGuard`); role checks are `RolesGuard` +
service-layer scoping (see RBAC).

### Attendance — `/attendance`

| Method | Route | Roles | Description |
| --- | --- | --- | --- |
| POST | `/attendance/mark` | Super Admin, Admin, Teacher | Bulk mark a class/section for a date (upsert). Body: `classId`, `sectionId`, `date` (YYYY-MM-DD), `academicYearId?`, `reason?`, `entries[]` (`studentId`, `status`, `note?`, max 200). Returns `{ created, updated, unchanged, isWorkingDay }`. |
| POST | `/attendance/mark-all-present` | Super Admin, Admin, Teacher | Mark every enrolled student present for a date. Same result shape. |
| GET | `/attendance/class?classId&sectionId&date&academicYearId?` | all | Roster for a class/section on a date, with each student's record (or `status: null` when unmarked), plus `isWorkingDay` / `workingDayNote`. |
| GET | `/attendance/student/:studentId?from&to&academicYearId?` | all | A student's history + summary over a range (defaults: current month to date). |
| GET | `/attendance/reports/monthly?classId&sectionId&year&month&academicYearId?` | Super Admin, Admin, Accountant, Teacher | Monthly report: working-day dates + per-student counts, percentage, and a `days` map (`YYYY-MM-DD` → status). |
| GET | `/attendance/reports/monthly/export?...&format=xlsx\|csv` | Super Admin, Admin, Accountant, Teacher | Same report as a file download (`attendance-YYYY-MM.xlsx` / `.csv`). Day columns use the short codes P / A / L / Lv. |
| GET | `/attendance/today` | all | Today's summary: counts by status, per class/section. Consumed by the Module 11 dashboard later. |
| PATCH | `/attendance/:id` | Super Admin, Admin, Teacher | Correct one record. Body: `status?`, `note?`, `reason` (required). Returns the updated record. |
| GET | `/attendance/school-days?from&to&academicYearId?` | Super Admin, Admin, Accountant, Teacher | Calendar entries for a range (defaults: current month). |
| PATCH | `/attendance/school-days` | Super Admin, Admin | Set a date as a working day or a holiday. Body: `date`, `isWorkingDay`, `note?`. |

## RBAC (enforced in the service layer)

- **Super Admin / Admin**: everything.
- **Accountant**: read-only (roster, history, monthly report, export,
  today, calendar). Marking/correction/school-days return 403.
- **Teacher**: mark and correct **only their own classes** (class-teacher
  sections + subject assignments from Module 2) and **only for today**
  (architecture permission matrix: same-day only, later edits need
  Admin). A teacher with no assigned classes sees nothing. Out-of-scope
  class reads return **404, not 403** (students module convention); a
  marking attempt on another class or a past date returns **403**.
- **Student / Parent**: only their own record(s) — student history via
  `assertCanReadStudent` (404 for another child); today's summary is
  restricted to their own (children's) classes. Class-level reads return 404.

## Rules and decisions

1. **No future dates.** Marking a future date is a 400. Viewing a future
   date's roster is allowed (all unmarked) — it is harmless and the UI
   date picker would otherwise need to know the school timezone.
2. **Enrolment is the gate.** Every entry must belong to an ACTIVE
   enrolment in that class/section for that academic year, or the whole
   request is rejected (400, naming the student). Students who left, or
   were never in the class, can never be marked.
3. **Bulk mark is an upsert.** Re-marking the same date updates the
   record instead of creating a second one. A re-mark that *changes* an
   existing record is a correction: it needs a `reason` (400 without
   one) and is audit-logged as `ATTENDANCE_CORRECTED` with before/after.
   A re-mark with identical values is a no-op (no write, no audit row).
   New records are audit-logged as `ATTENDANCE_MARKED`.
4. **Corrections need a reason, always.** `PATCH /attendance/:id`
   requires `reason` (validated by the DTO); a correction that changes
   nothing returns the record unchanged with no audit row.
5. **Working days come from the calendar, with a weekday fallback.**
   `workingDayDates()` uses a `SchoolDay` row when one exists and falls
   back to Mon–Fri for dates without a row (so a gap in the calendar
   never breaks a report). Marking is allowed on a non-working day —
   the roster shows a warning — but the day does not count towards
   percentages.
6. **Percentage math.** `(present + late on working days) / working
   days`, 0–100 with one decimal. Zero working days means 0, not NaN.
   Counts (`present`/`absent`/`late`/`leave`) include records on
   non-working days; the percentage denominator and the present/late
   numerator count working days only. `unmarked` = working days with no
   record for that student.
7. **"Today" is the school's today.** All date rules use the timezone
   from `school_settings` (default `Asia/Riyadh`), not the server clock
   — a teacher marking at 00:30 UTC is still marking "today" in Riyadh.
8. **No holidays are pre-seeded.** The calendar is seeded Mon–Fri only.
   Inventing a holiday (e.g. a national day) for a school whose country
   and calendar are not confirmed would be wrong data; holidays are set
   by an Admin in the app (`PATCH /attendance/school-days`).
9. **Audit actions.** `ATTENDANCE_MARKED`, `ATTENDANCE_CORRECTED`
   (entity `StudentAttendance`), `SCHOOL_DAY_UPDATED` (entity
   `SchoolDay`). Audit writes happen after the marking transaction
   commits, like the students module — a failed audit write must never
   roll back a marking that already happened.
10. **Teacher attendance is out of scope.** Deliberately not built here;
    it belongs to Module 6 with the staff records.
11. **Today's summary lists every section in the year**, including
    sections with no students yet (totals 0). A dashboard consumer can
    filter; hiding a section would hide a real class that simply has no
    enrolments.

## Print (shared, reused from Module 2)

The monthly report page reuses the Module 2 print setup — the shared
`PrintButton` + `@media print` stylesheet in `globals.css` (A4, sidebar /
top bar / buttons hidden, dark mode forced to white/black). The report
page adds a print-only header (school name, "Monthly Attendance Report",
class/section/month, printed date). No server-side PDF: the spec's PDF
requirement covers report cards (Module 5), not this grid.

## Web UI

- `/attendance` — marking page: class/section picker, date picker
  (defaults to today, capped at today), roster with Present / Absent /
  Late / Leave buttons per student + optional note, "Mark all present",
  save with success state (`created / updated / unchanged`). A reason
  field appears when the save would change an existing record. A warning
  shows on non-working days. Teachers see a hint that only today can be
  marked.
- `/attendance/reports` — monthly report page: class/section + month
  picker, per-student grid (day columns with P/A/L/Lv codes, non-working
  days muted, totals + percentage), Excel / CSV export buttons, Print
  button.
- `/students/[id]` — attendance summary card ("Attendance — this month":
  present/absent/late/leave/unmarked + percentage) with a link to the
  monthly report. Loads alongside the profile; if the history call fails
  (e.g. student not enrolled this year) the card is hidden instead of
  failing the page.
- Sidebar: new **Attendance** entry (staff roles only) and the footer
  note now reads "Fees and results arrive with Modules 4–5."

## Seed data (idempotent, `prisma/seed.ts`)

- `seedModule3(adminId, yearId)`:
  - 334 `SchoolDay` rows for 2026-27 (2026-08-01 → 2027-06-30),
    Mon–Fri working, Sat/Sun not (`createMany … skipDuplicates`).
  - Sample attendance for **December 2026 to date** for Grade 1-A and
    Grade 2-A (4 students × 6 working days = 24 rows): a student is
    absent when `(dayOfMonth + studentIndex) % 7 === 0`, late when
    `% 9 === 0`, on leave when `% 15 === 0`, otherwise present — about
    83–100% per student, so the report pages are demonstrable from the
    first week. Rows are upserted (`update: {}`), so re-running the seed
    never overwrites a marking made through the app.

## Files

- `prisma/schema.prisma` — `AttendanceStatus` enum, `StudentAttendance`,
  `SchoolDay` (+ relations on `User`, `AcademicYear`, `Enrollment`).
- `prisma/migrations/20261208152142_module3_attendance/migration.sql`
- `prisma/seed.ts` — `seedModule3` + updated log lines.
- `packages/shared/src/index.ts` — attendance statuses, labels, short
  codes, Zod schemas (`markAttendance`, `markAllPresent`,
  `correctAttendance`, `schoolDay`, `monthlyReportQuery`,
  `classAttendanceQuery`, `studentAttendanceQuery`), response types
  (`PublicAttendanceRecord`, `ClassRosterRow`, `ClassAttendance`,
  `AttendanceSummary`, `StudentAttendanceHistory`, `MonthlyReport`,
  `TodaySummary`, `PublicSchoolDay`, `MarkAttendanceResult`).
- `apps/api/src/modules/attendance/` — `attendance.module.ts`,
  `attendance.controller.ts`, `attendance.service.ts`,
  `dto/attendance.dto.ts`, `attendance.service.spec.ts` (unit tests).
- `apps/api/test/attendance.e2e-spec.ts`
- `apps/api/src/app.module.ts` — registers `AttendanceModule`.
- `apps/web/src/lib/api-client.ts` — attendance methods.
- `apps/web/src/app/(app)/attendance/page.tsx` — marking page.
- `apps/web/src/app/(app)/attendance/reports/page.tsx` — monthly report.
- `apps/web/src/app/(app)/students/[id]/page.tsx` — attendance summary card.
- `apps/web/src/components/layout/sidebar.tsx` — Attendance nav entry.

## How to run

```bash
# from the repo root; first copy .env.example to .env and edit secrets
npm install
npm run prisma:migrate      # applies 20261208152142_module3_attendance
npm run prisma:seed         # school calendar + sample attendance
npm run dev                 # web on :3000, API on :3001
```

Sandbox note (see `docs/module-1-authentication.md`): `prisma generate`
cannot download engine binaries here — pre-download them with `curl`
into `~/.cache/prisma` and export `PRISMA_SCHEMA_ENGINE_BINARY`,
`PRISMA_QUERY_ENGINE_LIBRARY`, `PRISMA_QUERY_ENGINE_BINARY`,
`PRISMA_GENERATE_SKIP_AUTOINSTALL=true`, `CHECKPOINT_DISABLE=1` for every
Prisma command. On a normal machine plain `npx prisma generate` works.

## Verification (2026-12-08)

Environment note: this VM was replaced since Module 2, so the local
Postgres cluster was empty — the `sms` role and both databases were
recreated from `.env` exactly as documented in the Module 1 doc, then
all migrations were re-applied and the seed re-run before Module 3 work
started. Docker Compose is still unverified (Docker unavailable here).

- Root typecheck (all workspaces: shared, API, web): **PASS** (0 errors).
- API unit tests: **54/54 PASS** (6 suites), including 15 new
  attendance service tests (future-date rejection, non-enrolled
  rejection, duplicate student in one payload, one-record-per-day
  no-op, re-mark needs reason then audits the correction, teacher
  same-day / own-classes rules, mark-all-present, correction audit +
  no-change no-op, percentage math incl. 0 working days, holiday
  set + audit).
- API e2e tests: **44/44 PASS** (4 suites: auth 13, rate-limit 2,
  students 18, attendance 11). The attendance suite covers: bulk mark
  + roster read-back, future-date / non-enrolled 400s, re-mark without
  reason 400 → with reason 200 + 2 `ATTENDANCE_CORRECTED` audit rows +
  still 2 rows for the day, mark-all-present, teacher past-date and
  other-class 403s, teacher with no classes (404 roster, empty today
  summary), accountant read-only (200 read, 403 mark), single-record
  correction (reason required) + parent sees own child only (404 for
  another child), monthly report numbers (23 working days in Dec 2026,
  percentages 4.3 for 1/23), Excel + CSV export (content types,
  filename, CSV contains `ADM-2026-0001`), today's summary across
  classes, holiday set by Admin (403 for teacher) → working days 23 → 22.
- `prisma migrate deploy` + seed: **PASS**, seed idempotent (re-ran
  twice; second run changed nothing except the new Module 3 rows).
  Seeded: 334 school days, 24 attendance rows (20 present, 2 absent,
  2 late).
- `nest build` + `next build`: **PASS** (new routes `/attendance` and
  `/attendance/reports` in the build output).
- Boot smoke test of the built API (`dist/main.js`): health live 200,
  health ready 200, login 200, `GET /attendance/today` 200 (present 2,
  late 2, unmarked 8, total 12 — matches the seed), monthly report 200
  (23 working days; ADM-2026-0001 5/1/0 → 21.7%, ADM-2026-0002 5/0/1 →
  26.1%), Swagger 200.
- No TODOs / placeholders in shipped code (grep clean; the only match
  is an input `placeholder=` attribute).

### Bugs found and fixed during Module 3 verification

1. **Stale dev database after a VM replacement.** The `sms` role and
   both databases did not exist in the fresh Postgres cluster, so
   `prisma migrate dev` failed with P1000 (bad credentials). Recreated
   the role/databases from `.env` (same procedure as the Module 1 doc)
   and re-applied all migrations — not a code bug, but the Module 1
   doc's recovery procedure was exercised again and works.
2. **`AuditService.write` takes `actorId`, not `userId`.** The service
   initially called it with `userId` (type error, caught by typecheck).
3. **Prisma delegate is `schoolSettings`, not `schoolSetting`.**
   Caught by typecheck; the unit-test mock had the same singular name.
4. **Student soft-delete is `deletedAt`, not `isDeleted`.** The
   `activeEnrolments` filter used a non-existent field (type error).
5. **Guardian relation is `students`, not `studentGuardians`.** The
   parent-scope query used the wrong relation name (type error).
6. **CSV export returned 400.** The `format` query param was read via
   a separate `@Query('format')` while the DTO was validated with
   `forbidNonWhitelisted: true` — the extra param was rejected as
   non-whitelisted. Fixed by moving `format` into
   `MonthlyReportQueryDto` (`@IsIn(['xlsx', 'csv'])`).
7. **Route ordering: `PATCH ':id'` swallowed `PATCH 'school-days'`.**
   Express matches in registration order, so the school-days call was
   routed to `correctRecord` (404). Fixed by declaring the static
   `school-days` routes before the `:id` route, with a comment.
8. **Seed pattern produced all-present data.** The first pattern
   (`% 11 / % 13 / % 17`) produced no non-present row in the first
   week of December, so the report pages looked empty of variation.
   Changed to `% 7 / % 9 / % 15` so the first week already mixes
   absent/late in (20 present, 2 absent, 2 late over 24 rows).
