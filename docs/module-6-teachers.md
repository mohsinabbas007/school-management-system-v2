# Module 6 — Teachers & Salaries

Built 2026-12-08. Scope: teacher profiles / qualifications / assignments,
teacher (staff) attendance, leave requests, salary structures, advances,
monthly payroll runs, payslips with real PDF salary slips, and payroll
reports. The dashboard is Module 11 and is not built here.

## Architecture notes

The architecture doc (§A) defines `StaffProfile`, `StaffAssignment`,
`SalaryStructure`, `SalaryComponent`, `SalaryAdvance`, `PayrollRun`,
`Payslip`, `LeaveRequest` and `StaffAttendance`. One deliberate deviation:
**no separate `StaffAssignment` table.** Module 2 already stores
assignments on `ClassSubject.teacherId` (subject teacher) and
`Section.classTeacherId` (class teacher), and the teachers module manages
assignments through those two fields — duplicating them in a third table
would create two sources of truth. The teacher list filters (subject,
class) and the teacher-detail assignments panel read the same fields
Module 2's student/attendance scoping already uses, so a teacher's class
list is identical everywhere.

## Data model

Migration `20261208164456_module6_teachers` (9 tables):

| Table | Notes |
| --- | --- |
| `staff_profiles` | `userId` UQ (1:1 with a `TEACHER` user), `employeeNo` UQ (`EMP-NNNN`, advisory lock 202607), `designation`, `qualifications` JSONB `[{title, institution?, year?}]`, `dateOfJoining`, `bankDetails`, `status` (`TeacherStatus`: ACTIVE / ON_LEAVE / LEFT), soft-delete |
| `staff_attendance` | One row per teacher per day, `UNIQUE(staffProfileId, date)`. Corrections are updates with a required reason, audited. A day covered by an APPROVED leave request is locked to LEAVE |
| `leave_requests` | `type` SICK / CASUAL / ANNUAL / UNPAID, `fromDate`/`toDate`, `reason`, `status` PENDING / APPROVED / REJECTED / CANCELLED, `decidedById`, `decisionNote` |
| `salary_structures` | Versioned: `baseMinor`, `effectiveFrom`/`effectiveTo`. A new structure closes the previous one (`effectiveTo` = day before). The structure in force on the 1st of a payroll month governs that month |
| `salary_components` | `name`, `type` ALLOWANCE / DEDUCTION, exactly one of `amountMinor` / `percentOfBase` (CHECK constraint in the migration SQL + service validation). A percent is a percent of base, 0–100 |
| `salary_advances` | `amountMinor`, `recoveryPerMonthMinor`, `balanceMinor` (decremented at payroll generation, restored if the DRAFT run is deleted), `status` ACTIVE / RECOVERED / CANCELLED |
| `payroll_runs` | `UNIQUE(academicYearId, month, year)`, `status` DRAFT / APPROVED / PAID, `skipped` JSONB (teachers without a structure, frozen at generation) |
| `payslips` | `UNIQUE(runId, staffProfileId)`, `slipNo` UQ (`SLP-<startYear>-NNNN`, advisory lock 202608), frozen amounts + `breakdown` JSONB (base + allowances + deductions, so a slip never changes when the structure changes later) + `advanceBreakdown` JSONB, `status` UNPAID / PARTIAL / PAID, `pdfFileId` |
| `payroll_payments` | `amountMinor`, `method`, `paidAt`, `receivedById`, `status` POSTED / VOID, `idempotencyKey` UQ |

Money is integer minor units throughout (architecture §5). Balances are
derived or frozen at generation, never a single mutable "salary" field.
No hard deletes anywhere in this module: payslips/payments are voided or
cancelled with the history kept. Every create/update/approval/payment is
audit-logged.

Two columns were added after the migration was first applied (migration
SQL edited + dev DB altered directly, before the migration shipped
anywhere): `payslips.breakdown` and `payroll_runs.skipped`.

## Payroll rules

Pure maths in `apps/api/src/modules/teachers/teachers.payroll.ts`
(`percentOfBase`, `componentValue`, `computePayslip` — unit-tested):

- `net = base + allowances − deductions − advance recovery`
- Deductions are computed on the base only, never on allowances.
- Percents round half-up in integer maths: `(base * percent + 50) / 100`.
- Advance recovery takes each ACTIVE advance in creation order and
  recovers `min(recoveryPerMonth, remaining balance)`, capped by what the
  payslip can still pay, so the net can never go below zero.
- **Idempotent generation:** generating for a month that already has a run
  returns the existing run — it never duplicates payslips. Advance
  balances are reserved at generation (decremented then), so a second
  generation cannot recover the same advance twice.
- **Run lifecycle:** DRAFT → APPROVED → PAID. Payments only on APPROVED
  runs. A run auto-becomes PAID when every payslip is fully paid. A PAID
  run is immutable — corrections go into the next run as adjustment
  components. A DRAFT run can be deleted (advance balances restored); an
  APPROVED run with no payments can be reopened to DRAFT. Approving is
  Admin/Super Admin only.
- **Payments:** partial allowed, overpayment rejected (same discipline as
  fees), `Idempotency-Key` replay protection. Voiding is allowed while the
  run is APPROVED (reopens the balance); on a PAID run payments are final.
- **No automatic absence deductions:** the architecture does not define
  them; a manual deduction component on the salary structure covers it.

## Leave rules

- No leave-entitlement/balance scheme: the architecture defines none, so
  leave is request/approval only. This is stated in the schema comment and
  on the leave page — no scheme was invented.
- Approving a request auto-marks staff attendance as LEAVE for the working
  days in the range (SchoolDay rows win, Mon–Fri fallback — same rule as
  Module 3), overwriting earlier markings, with an audit row.
- Days covered by approved leave are locked: marking them anything other
  than LEAVE returns 400.
- Overlapping requests for the same teacher are rejected (400). A request
  can only be cancelled while PENDING; a decided request cannot be
  re-decided.
- Working-day count is returned on the request (`workingDays`).

## Staff attendance rules (parallel to Module 3)

- One record per teacher per day; re-marking with identical values is a
  no-op (no write, no audit); changing a record needs a reason and is
  audited with before/after.
- Future dates cannot be marked (400). Teachers can only mark their own
  attendance and only for today (403 otherwise); Admin/Accountant mark the
  whole staff roster.
- Percentage = (present + late on working days) / working days; 0 working
  days → 0%. Marking is allowed on a non-working day (with a warning) but
  the day never counts towards percentages.
- "Today" uses the school timezone from settings (default Asia/Riyadh).

## API

Teachers, leave and staff-attendance routes live under `/api/teachers`;
payroll routes live under `/api/payroll` (all under the global JWT guard;
`teachers` NestJS module in `apps/api/src/modules/teachers/`):

| Endpoint | Roles | Notes |
| --- | --- | --- |
| `POST /teachers` | Admin | Create profile; exactly one of `userId` (existing TEACHER user) or `createLogin` (creates the login, returns a one-time temporary password). Employee no. auto-generated `EMP-NNNN` |
| `GET /teachers` | Admin, Accountant, Teacher | Filters `q`, `classId`, `subjectId`, `status`; pagination. Teachers see only themselves |
| `GET /teachers/:id` | Admin, Accountant, own Teacher | Detail: profile, assignments, attendance summary (current month), leave history, salary structures, advances, payslips |
| `PATCH /teachers/:id` | Admin | Designation, qualifications, bank details, status, joining date |
| `POST /teachers/:id/assign` | Admin | `{ classId, subjectId }` (subject teacher) or `{ sectionId }` (class teacher) |
| `POST /teachers/:id/unassign` | Admin | Same shape; unassigning a subject the teacher does not teach is 400 |
| `GET /teachers/leave` | Admin, Accountant, Teacher | List; teachers see only their own. Filters `staffProfileId`, `status` |
| `POST /teachers/leave` | Admin, Teacher | Teachers file for themselves; Admin files for any teacher |
| `POST /teachers/leave/:id/approve` | Admin | `{ decisionNote? }`; approval auto-marks LEAVE for the working days |
| `POST /teachers/leave/:id/reject` | Admin | `{ decisionNote? }` |
| `POST /teachers/leave/:id/cancel` | Admin, own Teacher | PENDING only |
| `POST /teachers/:id/salary-structures` | Admin, Accountant | Versioned; forward-only `effectiveFrom`; closes the previous structure |
| `GET /teachers/:id/salary-structures` | Admin, Accountant, own Teacher | |
| `POST /teachers/:id/advances` | Admin, Accountant | Amount may not exceed the teacher's current base salary (documented default limit); `recoveryPerMonthMinor` required, > 0, ≤ amount |
| `GET /teachers/:id/advances` | Admin, Accountant, own Teacher | |
| `POST /teachers/:id/advances/:advanceId/cancel` | Admin, Accountant | Remaining balance written off; audit-logged |
| `GET /teachers/attendance/roster?date=` | Admin, Accountant, Teacher | Roster for a date (teachers: self only); includes `isWorkingDay`, `onApprovedLeave`, `markedByName` |
| `POST /teachers/attendance/mark` | Admin, Accountant, Teacher | Bulk upsert; `reason` required for corrections |
| `POST /teachers/attendance/mark-all-present` | Admin, Accountant | |
| `GET /teachers/attendance/today` | Admin, Accountant, Teacher | Today's summary |
| `GET /teachers/attendance/history?staffProfileId=&from=&to=` | Admin, Accountant, own Teacher | Records + summary |
| `POST /payroll/runs/generate` | Admin, Accountant | `{ month, year }`; idempotent; returns `{ run, created }` |
| `GET /payroll/runs` | Admin, Accountant, Teacher | Teachers see runs containing their own payslip only |
| `GET /payroll/runs/:id` | Admin, Accountant, own Teacher | Run detail with payslips |
| `POST /payroll/runs/:id/approve` | Admin | DRAFT → APPROVED |
| `POST /payroll/runs/:id/reopen` | Admin | APPROVED (no payments) → DRAFT |
| `DELETE /payroll/runs/:id` | Admin | DRAFT only; restores advance balances |
| `GET /payroll/reports/monthly?month=&year=` | Admin, Accountant | Monthly totals, by-status counts, advances outstanding |
| `POST /payroll/payslips/:id/payments` | Admin, Accountant | `{ amountMinor, method, reference?, paidAt? }`; partial allowed, overpayment 400, `Idempotency-Key` supported |
| `POST /payroll/payments/:paymentId/void` | Admin, Accountant | APPROVED runs only; `{ reason }` |
| `GET /payroll/payslips/:id` | Admin, Accountant, own Teacher | Payslip with frozen breakdown + payments |
| `GET /payroll/payslips/:id/download` | Admin, Accountant, own Teacher | Real PDF salary slip (pdf-lib), generated on demand and stored as a FileObject; regenerated if the file is missing |

RBAC is enforced in the service layer, not just the guards: a Teacher
reading another teacher's profile/attendance/leave/payslip gets 404 (not
403); Students and Parents get 403 on every teachers endpoint. The
controllers are registered in an order that matters — `GET /teachers/leave`
and the other static routes are declared before `GET /teachers/:id`, or
the `:id` route swallows them (same lesson as Module 3's
`PATCH ':id'` vs `PATCH 'school-days'`).

## Web

- `/teachers` — list with search + class/subject/status filters, pagination
- `/teachers/new` — create profile with either "create login" (temporary
  password shown once) or "link existing user"
- `/teachers/[id]` — profile, qualifications, assignments (add/remove),
  attendance summary, leave history, salary structures (add), advances
  (add/cancel), payslips (download). Print profile via shared PrintButton
- `/teachers/attendance` — daily roster marking (bulk + mark-all-present),
  leave-locked days shown, today's summary
- `/teachers/leave` — file a request; approval queue for admin (approve /
  reject with note, cancel)
- `/teachers/payroll` — generate a run, runs list, monthly report
  (totals, by status, advances outstanding)
- `/teachers/payroll/[id]` — run detail: per-teacher rows, approve /
  reopen / delete draft, record payment per slip, slip download
- `/teachers/payslips/[id]` — slip with frozen breakdown, payments,
  Download PDF + Print
- Sidebar: Teachers, Staff Attendance, Leave, Payroll (role-filtered).
  Amounts use the configured currency from Settings.

## Seed (`prisma/seed.ts`, `seedModule6`, idempotent)

- Profiles: Fatima (EMP-0001, Senior Teacher, B.Ed + M.Sc Mathematics,
  joining 2026-08-01) reusing `teacher@school.local`; Ahmed Raza
  (EMP-0002, Mathematics Teacher, `ahmed.raza@school.local`) — class
  teacher Grade 2-A, teaches Grade 2 Mathematics; Sara Khan (EMP-0003,
  Science Teacher, `sara.khan@school.local`) — class teacher Grade 3-A,
  teaches Grade 3 Science. New teacher logins use `Teacher@123456`.
- Salary structures (effective 2026-08-01): Fatima base 180000, Ahmed
  160000, Sara 150000; each HRA 20%, Transport 10000/8000/8000, Tax 5%,
  Pension 3%.
- One advance: Fatima 30000, recovery 10000/month; the November payroll
  recovers 10000, leaving balance 20000.
- November 2026 payroll run (APPROVED): Fatima gross 226000, deductions
  14400, advance 10000, net 201600 — paid in full (bank transfer);
  Ahmed gross 200000, deductions 12800, net 187200 — unpaid; Sara gross
  188000, deductions 12000, net 176000 — partially paid 100000 (cash).
  Payslip maths in the seed uses the same `computePayslip` the API uses.
- Staff attendance December 1–8 working days: all present except Ahmed
  LEAVE Dec 3–4.
- Leave: Ahmed SICK Dec 3–4 approved; Sara CASUAL Dec 15–16 pending.

## Decisions

- Assignments reuse Module 2's `ClassSubject.teacherId` /
  `Section.classTeacherId` instead of a new `StaffAssignment` table (see
  Architecture notes above).
- `bankDetails` is stored as plain text for now; at-rest encryption is a
  documented deployment follow-up (same precedent as Module 1's
  breached-password check, which is also still open).
- Advance limit default = the teacher's current base salary. No
  entitlement scheme for leave (architecture defines none).
- Payslip status includes PARTIAL (the architecture listed only
  unpaid/paid; partial payments are allowed, so a third state is needed).
- No automatic absence deductions in payroll; a manual deduction
  component covers it.
- Teacher profile creation accepts either `userId` or `createLogin`
  (Module 2 guardian-login pattern, temporary password returned once).
- Payslip PDFs are stored under `UPLOADS_DIR/payslips/<payslip-id>.pdf`
  (id-based keys — the Module 4 lesson about number-based filenames
  colliding across dev/test DBs).
- Slip numbers `SLP-<startYear>-NNNN` and employee numbers `EMP-NNNN`
  use Postgres advisory locks (202608 / 202607) so concurrent creates
  cannot collide.
- `Payslip` = `SalarySlip` (same model); the API and UI call it a salary
  slip in user-facing text.

## Verification (2026-12-08)

- Root typecheck (`npm run typecheck`): clean (all workspaces).
- API unit tests: 133/133 (13 suites; +27 new: payroll maths, payslip
  PDF service, teachers service rules).
- API e2e tests: 102/102 (7 suites; +23 new in `teachers.e2e-spec.ts`).
- Migration `20261208164456_module6_teachers` applied; seed idempotent
  (re-run produces the same counts: 3 staff profiles, 3 structures,
  1 advance with balance 20000, 1 November run with 3 payslips, 18 staff
  attendance rows, 2 leave requests).
- `nest build` and `next build` succeed.
- Boot smoke test of the built API: health 200, login as seed admin 200,
  `GET /api/teachers` 200, payslip PDF download returns a real PDF
  (`%PDF-` header, `%%EOF`, non-trivial size).
- Docker Compose still unverified (no Docker in this workspace).

## Bugs fixed during verification

1. Shared `dist` was stale after adding the Module 6 exports — the API
   typecheck failed on missing exports until `@sms/shared` was rebuilt
   first. Rebuild the shared package before typechecking the API after
   changing `packages/shared`.
2. `listTeachers` filters: the first version combined class/subject
   filters in a way that produced an invalid Prisma where-clause; filters
   now combine with AND branches and the `user` relation filter is handled
   separately.
3. `getTeacher` payslip query needed the `staffProfile` include for
   `toPublicPayslip` — without it the teacher name was missing.
4. E2E secret lines (`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`,
   `TEST_DATABASE_URL`) were copied file-to-file from
   `apps/api/test/fees.e2e-spec.ts` with sed, never re-typed (Module 5
   lesson — a re-typed secret silently breaks auth).
5. (Web) `GET /teachers/leave` route ordering in the module: static
   teachers routes must be registered before `:id` routes (Module 3
   lesson, applied here from the start).
6. (Web) The new pages were first written against assumed api-client /
   shared shapes and the typecheck caught the differences: leave decisions
   are two methods (`approveLeave` / `rejectLeave`, not `decideLeave`),
   `listLeaves` takes `staffProfileId` (not `teacherId`), payroll
   generation is `generatePayroll({ month, year })` returning
   `{ run, created }`, `getPayslip` returns `{ payslip, payments }`,
   `PublicPayslip` carries flat `baseMinor`/`allowances`/`deductions` (no
   `breakdown` object) and `firstName`/`lastName` (no `teacherName`),
   `PayrollReport` has `paidCount`/`partialCount`/`unpaidCount` (no
   `byStatus`), and payment methods are `CASH` / `CARD` / `BANK` /
   `ONLINE`. All fixed by reading the real types, not by changing the
   API. The doc's endpoint table was corrected the same way (payroll
   routes live under `/payroll`, not `/teachers/payroll`).
7. (Seed) Two bugs found by running the seed: the leave specs used a
   `profileId` field but the model field is `staffProfileId` (Prisma
   validation error), and Fatima's payment used method `'BANK_TRANSFER'`,
   which is not a valid `PaymentMethod` (`CASH` / `CARD` / `BANK` /
   `ONLINE` — fixed to `'BANK'`). The second bug left a partial November
   run (1 payslip, 0 payments) in the dev DB; it was deleted and the
   advance balance restored to 30000 before re-seeding, after which the
   seed produced the planned 3 payslips / 2 payments / balance 20000.
8. (Web build) `next build` failed on ESLint `no-unused-vars` for an
   unused `selectedClass` in the teacher detail page — removed. (The
   root typecheck does not run ESLint, so a clean typecheck does not
   imply a clean `next build`.)

## Open follow-ups (not built in this module)

- At-rest encryption for `bankDetails`.
- Leave entitlements/balances, if the school wants them (needs a policy
  decision from Mohsin first).
- Per-account rate limiting and breached-password checks (Module 1
  follow-ups, still open).
- The fees pages and the new teachers pages have not had a live browser
  click-through yet (built and typechecked only).
