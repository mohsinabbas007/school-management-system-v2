# School Management System

A professional, production-ready, web-based School Management System for **Qaid E Azam Model School** — admissions, attendance, fees, results and promotion, staff and payroll, expenses, books and uniforms, syllabus and online tests, in one secure, role-based application.

> **Status: Phase 2 — Pakistan customisation — complete (Steps 1–7). All 11 modules plus the Phase 2 customisation are now built — the application is complete.**
> Modules ship in the order agreed in the architecture document
> (`docs/school-management-system-architecture.pdf`): authentication, students,
> attendance, fees, results, teachers and salaries, expenses, inventory,
> syllabus, online tests, dashboard. Phase 2 (see `docs/phase-2-step-*.md`)
> adds Pakistan localisation (PKR, Asia/Karachi, DD/MM/YYYY), the school
> branding, a modern grouped sidebar and dashboard, classes Play-Group to
> Class-10, holidays, profile photos, inventory sale invoices, and the
> shared print + dialog/toast polish.

## Stack

| Layer | Choice |
| --- | --- |
| Front end | Next.js 15, React 19, TypeScript (strict), Tailwind CSS, shadcn/ui |
| Back end | Node.js 22, NestJS 11, REST API with Swagger (`/api/docs`) |
| Database | PostgreSQL 16, Prisma ORM |
| Auth | JWT access token (15 min) + rotating httpOnly refresh tokens (30 days) with reuse detection, Argon2id hashing, RBAC guards |
| Jobs / cache | Redis + BullMQ (wired in Compose; queues arrive with the modules that need them) |
| Deployment | Docker + Docker Compose |

## Roles

Super Admin · Principal / Admin · Accountant · Teacher · Student · Parent.
Every role has its own dashboard and permissions, enforced on the back end
(`RolesGuard` + ownership scoping). The front end only mirrors permissions.

## Quick start — Docker Compose (recommended)

```bash
cp .env.example .env        # edit secrets: JWT_ACCESS_SECRET, JWT_REFRESH_SECRET, POSTGRES_PASSWORD
docker compose up --build
```

- Web: http://localhost:3000
- API: http://localhost:3001/api/v1 — Swagger UI: http://localhost:3001/api/docs
- Postgres: localhost:5432 · Redis: localhost:6379

The `api` container applies Prisma migrations and runs the seed on startup.
Seed Super Admin: `admin@school.local` / `Admin@123456` — **change the password
after first login** (set `SEED_ADMIN_PASSWORD` in `.env` before first boot).

## Quick start — local development (no Docker)

```bash
# 1. Postgres 16 + Redis 7 running locally (or: docker compose up postgres redis)
cp .env.example .env        # point DATABASE_URL at your local Postgres
npm install

# 2. Database
npm run prisma:generate
npm run prisma:migrate      # applies migrations to DATABASE_URL
npm run prisma:seed         # Super Admin, grading scale, academic year 2026-27, settings

# 3. Run (two terminals)
npm run dev:api             # NestJS on :3001 (watch mode)
npm run dev:web             # Next.js on :3000
```

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev:api` / `npm run dev:web` | Start API / web in watch mode |
| `npm run build` | Build both apps |
| `npm run typecheck` | `tsc --noEmit` in every workspace |
| `npm run test` | API unit tests (Jest) |
| `npm run test:e2e` | API e2e tests (needs `TEST_DATABASE_URL`; see below) |
| `npm run prisma:studio` | Prisma Studio data browser |
| `npm run prisma:seed` | Re-runnable seed (idempotent) |

## Tests

```bash
npm run test            # unit: login, refresh rotation + reuse detection, RBAC rules
npm run test:e2e        # e2e against a real database (TEST_DATABASE_URL)
```

> Verification status (2026-12-08): fully verified in this sandbox — root
> typecheck clean (all workspaces), unit tests 299/299, e2e tests 166/166 (auth
> 13, rate-limit 2, students 18, attendance 11, fees 17, results 18, teachers 23,
> expenses 15, inventory 14, syllabus 9, online-tests 16, dashboard 10),
> migrations applied, seed run (idempotent), `next build` and `nest build`
> both succeed, and the built API boots and serves login/health/Swagger plus
> a real dashboard summary (`GET /dashboard/summary`: admin sees 12 students,
> 3 teachers, 122500 collected / 97900 pending in December 2026; parent sees
> only their child Ayesha Khan, 9900 fees due, latest result 91.83% A+) and
> the income-vs-expenses chart (admin 200, teacher 403).
>
> Page check (2026-12-09, after the sandbox VM was replaced and the database
> rebuilt from `.env`): all 20 main web pages returned 200 and every API
> endpoint checked returned 200 with live data. The check caught and fixed one
> real bug — `tailwind.config.ts` used `require('tailwindcss-animate')`, which
> crashed the dev server (`ReferenceError: require is not defined`) when the
> dashboard compiled; it now uses an ESM import. A live browser click-through
> could not be done from this sandbox (its browser cannot reach localhost), so
> click through in your own browser at http://localhost:3000 while the dev
> servers are running. One sandbox-only quirk: `prisma generate` cannot download
> engine binaries here (Node's fetch through the egress proxy dies with
> `ECONNRESET`, while `curl` works). Workaround — pre-download the engines
> with `curl` and point Prisma at them (see
> `docs/module-1-authentication.md`, "Sandbox note"). On any normal machine
> with direct internet, plain `npx prisma generate` works. Docker Compose is
> not verified in this sandbox (Docker is unavailable here).

E2E setup: create the test database once
(`createdb school_management_test` as user `sms`, or `docker compose up postgres`
then `psql -U sms -d postgres -c "CREATE DATABASE school_management_test;"`).
The suite applies migrations itself and truncates its own tables.

## Module 1 — what was built

- **API** (`apps/api`): `auth` (login, refresh, logout, logout-all, change-password,
  forgot/reset password), `users` (create, list, get, edit, deactivate, reactivate),
  `settings` (public branding + admin update), `health` (live/ready probes),
  `audit` (append-only audit log). Global JWT guard + `RolesGuard`, consistent
  error shape, rate limiting (global 300/min; login/forgot/reset 5/15 min per IP),
  Helmet, CORS with credentials, Swagger.
- **Web** (`apps/web`): login, forgot-password, reset-password pages with
  loading / error / success states; collapsible sidebar shell with role-aware nav,
  dashboard placeholder with honest empty states, user administration screen
  (search, filters, pagination, create / edit / deactivate), change-password page,
  light/dark mode, responsive layout, accessible labels and focus rings.
- **Data** (`prisma/`): `20261208000000_init_auth` migration — `users`,
  `refresh_tokens`, `password_reset_tokens`, `academic_years`, `terms`,
  `grading_scales`, `grade_bands`, `school_settings`, `audit_logs` — plus seed.
- **Shared** (`packages/shared`): Zod schemas and types used by both sides.

See [`docs/module-1-authentication.md`](docs/module-1-authentication.md) for the
full endpoint list, security model, decisions and test matrix.

## Module 2 — what was built

- **API** (`apps/api/src/modules/students`): `students` (admission, list with
  search/filters/sort/pagination, detail, edit, deactivate/reactivate,
  soft-delete/restore, enrolments), `classes` (classes, sections, subjects,
  subject assignments), `documents` (upload/download/verify/delete), `import`
  (Excel/CSV dry-run + commit, template, export). Service-layer RBAC scoping
  (teachers see only their classes, parents only their children, out-of-scope
  access returns 404); admission numbers `ADM-<year>-NNNN` generated under a
  Postgres advisory lock; guardian login creation with one-time temporary
  passwords; local-disk file storage under `UPLOADS_DIR`.
- **Web** (`apps/web`): students list (search, filters, sort, pagination,
  export), admission form with guardian sub-form, student profile (guardians,
  documents, enrolment history, **Print admission form** button), bulk-import
  page (dry-run preview, error report, commit summary), classes management
  page. Shared print stylesheet + reusable `PrintButton` component for later
  modules (report cards, fee invoices, expense reports, salary slips).
- **Data** (`prisma/`): `20261208142747_module2_students` migration — `classes`,
  `sections`, `subjects`, `class_subjects`, `students`, `guardians`,
  `student_guardians`, `enrollments`, `file_objects`, `student_documents`,
  `import_batches` — plus extended seed (Grade 1–6, 12 students, 14 guardians,
  2 document metadata rows).
- **Shared** (`packages/shared`): student/class/guardian/document Zod schemas
  and types.

See [`docs/module-2-students.md`](docs/module-2-students.md) for the full
endpoint list, rules, decisions (including the partial-import deviation and
the print setup) and test matrix.

## Module 3 — what was built

- **API** (`apps/api/src/modules/attendance`): `attendance` (bulk marking
  as an upsert, mark-all-present, class roster for a date, single-record
  correction with a required reason, student history + summary, monthly
  report, Excel/CSV export, today's summary, school-calendar
  management). Service-layer RBAC scoping (teachers mark only their own
  classes and only for today; accountant read-only; students/parents only
  their own records; out-of-scope access returns 404); every
  create/update audit-logged; one record per student per day; future
  dates and non-enrolled students rejected.
- **Web** (`apps/web`): attendance marking page (class/section + date
  picker, roster with Present/Absent/Late/Leave per student, mark-all-present,
  correction reason field, working-day warning), monthly report page
  (per-student grid with totals and percentages, Excel/CSV export, **Print
  report** button reusing the shared print setup), attendance summary card
  on the student profile page, Attendance entry in the sidebar.
- **Data** (`prisma/`): `20261208152142_module3_attendance` migration —
  `student_attendance` (unique per enrolment + date), `school_days` —
  plus extended seed (Mon–Fri calendar for 2026-27, sample attendance for
  December to date for Grade 1-A and Grade 2-A).
- **Shared** (`packages/shared`): attendance statuses, labels, short
  codes, Zod schemas and response types.

See [`docs/module-3-attendance.md`](docs/module-3-attendance.md) for the
full endpoint list, rules, decisions and test matrix.

## Module 4 — what was built

- **API** (`apps/api/src/modules/fees`): `fees` (fee structures CRUD with
  components, discounts/scholarships, late-fine rules, idempotent monthly
  invoice generation for a class or the whole school, invoice list/detail
  with filters, record payment with `Idempotency-Key` replay protection,
  void invoice/payment, defaulter list, collection reports with Excel/CSV
  export), `receipt-pdf` (real PDF receipts with pdf-lib, stored under
  `UPLOADS_DIR/receipts/` and regenerated on demand if missing).
  Money in integer minor units; balances derived, never stored; late fines
  materialised as separate line items after the due date (discounts apply
  before fines); overpayment rejected; service-layer RBAC scoping
  (Accountant owns day-to-day fees, Teachers read-only for their own
  classes, Students/Parents only their own records, out-of-scope access
  returns 404); every create/update/void/payment audit-logged.
- **Web** (`apps/web`): invoices list (search, class/month/status filters,
  generate form, apply-late-fines), invoice detail (line items, payments,
  outstanding balance, record-payment form, void, add-line-item,
  **Print** button, per-payment PDF receipt download), fee structures,
  discounts and late-fine-rules management pages, collection reports page
  (totals, by class/method/month, defaulter list sortable by amount/days
  overdue, export, **Print**), Fees entry in the sidebar. Amounts formatted
  with the currency from Settings.
- **Data** (`prisma/`): `20261208154307_module4_fees` migration —
  `fee_structures`, `fee_components`, `discounts`, `late_fine_rules`,
  `invoices`, `invoice_items`, `payments`, `receipts` — plus extended seed
  (structures for Grades 1–6, 2 discounts, 1 late-fine rule, 24 invoices
  and 20 payments for Nov/Dec 2026, including one defaulter and one
  partially-paid invoice).
- **Shared** (`packages/shared`): fee enums/labels, money formatting,
  Zod schemas and response types (including derived invoice status,
  paid/outstanding balances and days overdue).

See [`docs/module-4-fees.md`](docs/module-4-fees.md) for the full endpoint
list, money rules, decisions (including the pdf-lib switch and the
teacher-access override) and test matrix.

## Module 5 — what was built

- **API** (`apps/api/src/modules/results`): `results` (exam CRUD and the
  `DRAFT → OPEN → LOCKED → PUBLISHED` lifecycle with audited unlock,
  exam-subject setup with max marks, mark entry single + bulk grid save with
  per-row validation errors, audit-logged corrections with a required reason,
  class results with standard competition ranking (1, 2, 2, 4), student
  results, report-card data and real PDF report cards with pdf-lib, stored
  under `UPLOADS_DIR/report-cards/` and regenerated on demand if missing)
  and `promotion` (configurable rules per class, preview-then-confirm runs,
  manual override with a required reason, idempotent confirm that creates
  next-year enrolments linked via `Enrollment.previousEnrollmentId`).
  Grades and percentages are derived from the configured grading scale;
  pass is 40% overall by default; students/parents see only published
  results without rankings; the Accountant has no access to results at all;
  out-of-scope access returns 404, not 403.
- **Web** (`apps/web`): exams list + create-exam form (staff) / "My results"
  (students and parents), exam detail (status actions, subject setup),
  mark-entry grid (class/section/subject pickers, absent flag, correction
  reason), class results with rankings, per-student report card (**Download
  PDF** + **Print** via the shared `PrintButton`), promotion page (preview,
  rule editor, decisions table with borderline flags and per-row override,
  confirm/cancel, recent runs), Results entry in the sidebar.
- **Data** (`prisma/`): `20261208161835_module5_results` migration — `exams`,
  `exam_subjects`, `marks`, `results`, `promotion_rules`, `promotion_runs`,
  `promotion_decisions` — plus extended seed (a published Mid-Term
  Examination for Term 2 with sample marks for all 12 students, including
  one failing and one borderline case; nobody is pre-promoted).
- **Shared** (`packages/shared`): exam/promotion enums and labels, grade
  lookup helper, Zod schemas and response types (exams, marks, results,
  report cards, promotion rules/runs/decisions).

See [`docs/module-5-results.md`](docs/module-5-results.md) for the full
endpoint list, grading/promotion rules, decisions (including the Accountant
exclusion and the exam-weight question) and test matrix.

## Module 6 — what was built

- **API** (`apps/api/src/modules/teachers`): `teachers` (profile CRUD with
  qualifications and assignments, list with subject/class/status filters,
  create-with-login or link-to-existing-user, employee numbers `EMP-NNNN`
  under an advisory lock), `staff-attendance` (daily roster, bulk marking,
  mark-all-present, audit-logged corrections with a required reason, future
  dates rejected, approved-leave days locked to Leave, today's summary),
  `leave` (create, approve/reject with a note — approval auto-marks Leave
  for the working days in the range — cancel while pending, overlap guard),
  `payroll` (versioned salary structures with allowance/deduction
  components, advances with a base-salary limit and monthly recovery,
  idempotent monthly payroll generation, record/void payments with
  `Idempotency-Key` replay protection, real PDF salary slips with pdf-lib
  stored under `UPLOADS_DIR/payslips/`, monthly reports). Money in integer
  minor units; `net = base + allowances − deductions − advance recovery`;
  no hard deletes; service-layer RBAC (Accountant owns payroll, Teachers
  see only their own records, Students/Parents have no access,
  out-of-scope access returns 404).
- **Web** (`apps/web`): teachers list + create-teacher form + detail page
  (profile, qualifications, assignments, attendance summary, leave history,
  salary structures, advances, payslips, **Print**), staff attendance
  marking page, leave requests page (file + approval queue), payroll page
  (generate a run, runs list, monthly report) and run detail (approve /
  reopen / delete draft, record payment per slip, slip download), salary
  slip page (**Download PDF** + **Print**). Teachers, Staff Attendance,
  Leave and Payroll entries in the sidebar. Amounts formatted with the
  currency from Settings.
- **Data** (`prisma/`): `20261208164456_module6_teachers` migration —
  `staff_profiles`, `staff_attendance`, `leave_requests`,
  `salary_structures`, `salary_components`, `salary_advances`,
  `payroll_runs`, `payslips`, `payroll_payments` — plus extended seed (3
  teachers with salary structures, 1 advance, a November 2026 payroll run
  with one paid, one partial and one unpaid slip, staff attendance for
  December 1–8, one approved and one pending leave request). Assignments
  reuse Module 2's `ClassSubject.teacherId` / `Section.classTeacherId`
  instead of a duplicate assignment table.
- **Shared** (`packages/shared`): teacher/leave/salary/payroll enums and
  labels, Zod schemas and response types (teachers, attendance, leave,
  structures, advances, payroll runs, payslips, payments, reports).

See [`docs/module-6-teachers.md`](docs/module-6-teachers.md) for the full
endpoint list, payroll/leave rules, decisions (including the assignment
reuse, the advance limit and the no-leave-balances call) and test matrix.

## Module 7 — what was built

- **API** (`apps/api/src/modules/expenses`): `expenses` (categories and
  vendors CRUD with deactivation blocked while in use, expense CRUD,
  approval workflow `PENDING → APPROVED → PAID` / `REJECTED` / `VOID`
  with reason-required transitions, receipt upload/download/remove on
  local disk under `UPLOADS_DIR`, monthly/yearly reports with Excel/CSV
  export). Money in integer minor units; totals derived, never stored;
  reports count APPROVED + PAID only; no hard deletes; service-layer
  RBAC following the architecture matrix (Super Admin full, Admin
  approve-only, Accountant create-and-record, Teachers/Students/Parents
  no access); every create/update/decision audit-logged.
- **Web** (`apps/web`): expenses list (category/vendor/status/date
  filters, spent + pending totals, export), new-expense form, expense
  detail (workflow actions, receipt, **Print**), categories and vendors
  management pages, reports page (monthly/yearly, by-category/vendor/
  method/month tables with share bars, export, **Print**). Expenses entry
  in the sidebar (staff only). Amounts formatted with the currency from
  Settings.
- **Data** (`prisma/`): `20261208171857_module7_expenses` migration —
  `expense_categories`, `vendors`, `expenses` — plus extended seed (6
  categories, 4 vendors, 14 expenses for Oct–Dec 2026 with mixed
  statuses, and one real receipt PDF).
- **Shared** (`packages/shared`): expense enums/labels, role arrays,
  Zod schemas and response types (expenses, monthly/yearly reports).

See [`docs/module-7-expenses.md`](docs/module-7-expenses.md) for the full
endpoint list, workflow/report rules, decisions (including the Admin
approve-only call and the receipt-kept-on-delete rule) and test matrix.

## Module 8 — what was built

- **API** (`apps/api/src/modules/inventory`): `inventory` (items +
  variants CRUD, stock movements list, low-stock list, manual
  adjustments, purchases CRUD + receive/cancel, sales/issues CRUD +
  void, valuation and sales reports with Excel/CSV export). Stock is
  derived from an append-only movement ledger, never stored; issuing
  more than the stock on hand is rejected; unit prices are snapshotted
  on sale lines. An invoiced sale adds an `INVENTORY` line to the
  student's open invoice for the sale month (Module 4's reserved
  source type) or stays PENDING until the next invoice generation
  attaches it; voiding a sale returns the stock via a compensating
  movement and reverses the charge (blocked when the invoice is
  already PAID). Purchases come from Module 7 vendors and add stock
  only when received. Money in integer minor units; totals derived,
  never stored; no hard deletes; service-layer RBAC following the
  architecture matrix (Super Admin/Admin/Accountant full, Teacher
  read-only stock levels, Student/Parent own sales only with
  404-not-403); every create/update/void audit-logged.
- **Web** (`apps/web`): inventory list (search/type/category/low-stock
  filters, stock-value totals, export), new-item form (dynamic
  variants), item detail (variants with inline price/threshold
  editing, adjust stock, movements history, valuation), purchases
  list/form/detail (receive/cancel), sales list/form/detail (student
  picker, charge-to-invoice toggle showing the exact invoice effect,
  void), low-stock alerts page, reports page (valuation, sales by
  item/class/month, export, **Print**). Inventory entry in the sidebar
  (staff + teacher). Amounts formatted with the currency from
  Settings.
- **Data** (`prisma/`): `20261208174318_module8_inventory` and
  `20261208175627_module8_inventory_line_created_at` migrations —
  `inventory_items`, `inventory_item_variants`, `stock_movements`,
  `inventory_purchases`, `inventory_purchase_lines`,
  `inventory_sales`, `inventory_sale_lines`, `inventory_charges` —
  plus extended seed (5 items / 12 variants, 3 purchases, 2 sales
  covering both billing paths, 1 low-stock variant). The seed also
  adds one INVENTORY line to Ayesha Khan's December invoice
  (INV-2026-0002: 11200 → 14900).
- **Shared** (`packages/shared`): inventory enums/labels, role arrays,
  Zod schemas and response types (items, purchases, sales, charges,
  low-stock, valuation and sales reports).

See [`docs/module-8-inventory.md`](docs/module-8-inventory.md) for the full
endpoint list, stock/charge/void rules, decisions (including the
one-stock-model call and the sale-month invoice rule) and test matrix.

## Module 9 — what was built

- **API** (`apps/api/src/modules/syllabus`): `syllabus` (CRUD per
  class + subject + term + academic year, one syllabus per combination —
  a second create is rejected with 409, no versioning), topics CRUD +
  reorder, mark topic complete/incomplete with `NOT_STARTED` /
  `IN_PROGRESS` / `DONE` status recording who and when, completion
  summary per syllabus (percentage + completed/total, derived from
  topics, never stored) and a per-class/per-subject progress overview
  (including syllabus-less rows), attachment upload/download/remove
  (metadata-only on remove — the file record is kept, like Modules 2
  and 7). Attachments are syllabus-level only, not per-topic.
  Service-layer RBAC following the architecture matrix (Super
  Admin/Admin full; Teacher create/edit + completion only for their
  own class-subjects — assigned subject teacher or class teacher of a
  section; Accountant no access; Student/Parent read-only for their
  own classes with 404-not-403); deleting a syllabus is soft-delete
  only and completed-topic history is kept; every create/update/status
  change is audit-logged.
- **Web** (`apps/web`): syllabus list (filters by class, subject,
  term; progress bar per syllabus), syllabus detail (topics in order
  with status controls for the assigned teacher, up/down reorder,
  add/edit/delete topic, attachments upload/download/remove, progress
  summary, **Print**), create/edit syllabus + topic forms, and a
  class/subject progress overview page (defaults to the current term).
  Syllabus entry in the sidebar (Super Admin, Admin, Teacher,
  Student, Parent).
- **Data** (`prisma/`): `20261208181842_module9_syllabus` migration —
  `syllabi`, `syllabus_topics`, `syllabus_attachments` — plus extended
  seed (Term 2: Grade 1 English 6 topics / 3 done, Grade 1 Maths 5
  topics / 1 done, Grade 2 Science 4 topics / 0 done, and one real
  attachment PDF stored under `uploads/syllabus/`).
- **Shared** (`packages/shared`): syllabus topic statuses/labels, role
  arrays, Zod schemas and response types (syllabi, topics, reorder,
  status, progress).

See [`docs/module-9-syllabus.md`](docs/module-9-syllabus.md) for the full
endpoint list, completion/ordering rules, decisions (including the
one-syllabus-per-combination call, the status-on-topic call and the
syllabus-level-attachments call) and test matrix.

## Module 10 — what was built

- **API** (`apps/api/src/modules/online-tests`): question bank CRUD
  (MCQ / TRUE_FALSE / SHORT, marks, difficulty, topic, per class +
  subject), tests CRUD + lifecycle (draft → publish → scheduled/active
  → closed, with `effectiveStatus` computed at read time), ordered
  question assignment, attempts (one per student per test — no
  re-attempts), progressive answer saving, submit with automatic
  marking of objective questions, teacher marking of short answers,
  and reports by student, class (average, distribution, per-student
  table), subject and question (item analysis with % correct and a
  most-missed list). Timing is enforced server-side: the deadline is
  `min(startedAt + duration, closesAt)`; submitting after it
  auto-submits the attempt as EXPIRED with the answers saved so far,
  and closing a test auto-submits in-progress attempts the same way.
  Students see their score immediately after submit but the correct
  answers only after the test closes. Service-layer RBAC following the
  architecture matrix (Super Admin/Admin full; Teacher create/edit +
  reports only for their own class-subjects; Accountant no access;
  Student own attempts only for their enrolled class; Parent read-only
  for their own children, 404-not-403); every create/update/lifecycle
  event is audit-logged; academic records are never hard-deleted.
- **Web** (`apps/web`): tests list (role-adapted: staff see attempts
  and pending-manual counts, students see their attempt state with
  Start / Continue / View result), question bank page (filters, create
  / edit form, delete), new-test page, test detail (questions, status
  actions, question picker from the bank), test-taking page (one
  question at a time, visible countdown with auto-submit at zero,
  debounced progressive saving, submit with confirmation), attempt
  result page (score, per-question review, teacher marking of short
  answers), and reports pages (class report + question analysis, with
  **Print**). Online Tests entry in the sidebar (Super Admin, Admin,
  Teacher, Student, Parent).
- **Data** (`prisma/`): `20261208184330_module10_online_tests`
  migration — `online_questions`, `online_tests`,
  `online_test_questions`, `online_test_attempts`,
  `online_test_answers` — plus extended seed: the first student logins
  (`ayesha.khan@student.local`, `omar.ali@student.local` /
  `Student@123456`, must-change), a 10-question bank (Grade 1 English
  + Maths), one published quiz ("Grade 1 English — Weekly Quiz", 4
  questions, 7 marks, 30 minutes, window relative to the seed run)
  and two submitted sample attempts (Ayesha 5/7, Omar 3/7).
- **Shared** (`packages/shared`): online-tests enums/labels, role
  arrays, Zod schemas and response types (questions, tests, attempts,
  take view, class/question/student/subject reports).

See [`docs/module-10-online-tests.md`](docs/module-10-online-tests.md)
for the full endpoint list, timing/marking rules, decisions (including
the no-re-attempts call, the score-after-submit-but-answers-after-close
call and the cached-score derivation) and test matrix.

## Module 11 — what was built

- **API** (`apps/api/src/modules/dashboard`): `GET /dashboard/summary`
  (all roles) and `GET /dashboard/charts/income-vs-expenses` (Super Admin /
  Admin / Accountant only, enforced by both `@Roles` and a service-level
  `ForbiddenException`). The summary returns, scoped server-side to the
  caller: whole-school totals (students, teachers, fees collected/pending,
  expenses, defaulters — admin only), today's student and teacher
  attendance (Module 3 / Module 6 today summaries), a 12-month
  income-vs-expenses series (income = POSTED fee payments received,
  expenses = APPROVED + PAID, per calendar month, always zero-filled),
  an attendance trend (working days only, percentage = (present + late) /
  total, last 30 days by default, `?days=` 7–90), a results distribution
  (latest PUBLISHED exam, grade bands ordered by the grading scale,
  pass at 40%), recent activity (latest audit-log entries the caller may
  see), notifications (low stock, defaulters, pending leave, pending
  expense approvals, unpaid payslips, unmarked registers, pending mark
  entry, short answers to mark, fees due, upcoming tests) and quick
  actions (role-appropriate links). Every number is derived live from
  the source tables; nothing is cached or denormalised. No new migration.
- **Web** (`apps/web`): the dashboard placeholder at `/dashboard` is now
  the real per-role dashboard. Super Admin/Admin see the full picture
  (totals, income-vs-expenses and attendance-trend and results charts,
  today's student + teacher attendance, activity, notifications, quick
  actions); Accountant sees finance (collections, outstanding, expenses,
  latest payroll); Teacher sees their classes (today's attendance to
  mark, syllabus progress, pending mark entry, short answers to mark);
  Student sees their own attendance %, fees due, latest result and
  upcoming tests; Parent sees one card per child with the same fields.
  Charts use **Recharts 3** (installed in this module) with theme-aware
  CSS-variable colours. Loading, error/retry and empty states are
  handled; the seeded demo data makes every admin widget non-empty.
- **Shared** (`packages/shared`): dashboard types for the summary,
  chart, trend, distribution, activity, notifications, quick actions,
  teacher classes, student overview, child cards and finance section.
- **Data** (`prisma/`): no new migration and no new seed — the existing
  seed already makes every admin widget non-empty (12 students, 3
  teachers, December 2026 invoices/payments/expenses, published
  Mid-Term exam, pending leave/expenses, unpaid payslips, low stock).
  The only thin widget is recent activity: the seed inserts most data
  directly, so only 6 audit rows exist.

See [`docs/module-11-dashboard.md`](docs/module-11-dashboard.md) for the
full endpoint list, widget definitions, role scoping, decisions (including
the calendar-month income rule, the working-days-only trend and the
latest-published-exam distribution) and test matrix.

## Configuration

All school branding is configuration, not code: set the school name, logo,
currency, date format and timezone in Settings (or via the `SEED_*` variables
before first boot). The school name stays `[School Name]` until configured.

## Project layout

```
school-management-system/
├── apps/
│   ├── web/            # Next.js app (App Router)
│   └── api/            # NestJS API (src/modules/*, src/common/*)
├── packages/
│   └── shared/         # Zod schemas + types shared by web + api
├── prisma/
│   ├── schema.prisma   # data model (one migration per module)
│   ├── migrations/
│   └── seed.ts
├── docker/             # Dockerfiles for api + web
├── docker-compose.yml
├── docs/               # architecture doc + per-module notes
└── .env.example
```

## Security notes

- Passwords: Argon2id, minimum 10 characters with mixed character classes.
- Refresh tokens: only SHA-256 hashes stored; rotation on every use; reuse of a
  rotated token revokes the whole token family.
- Access tokens: 15 minutes, kept in memory on the client, never in localStorage.
- No hard deletes: users are deactivated; financial/academic records are never
  deleted (soft delete + status fields).
- Secrets live only in environment variables. Rotate `JWT_*_SECRET` before production.
