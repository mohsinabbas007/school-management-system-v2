# Module 11 — Dashboard

The final module. It replaces the dashboard placeholder (Module 1) with the
real role-aware dashboard and completes the application — all 11 modules.

## Scope

- API: one role-aware summary endpoint, plus a separate income-vs-expenses
  chart endpoint. No new tables, no new migration: the dashboard reads the
  existing tables only and derives every number live — nothing is cached or
  denormalised.
- Web: per-role dashboards on the existing `/dashboard` route, with Recharts
  charts (Recharts was in the approved stack but was never installed until
  this module).
- Tests: unit tests for the aggregation maths and role scoping, e2e tests
  for the summary endpoint per role.

## Endpoints (`/api/v1/dashboard`)

| Method | Path | Roles | Notes |
| --- | --- | --- | --- |
| `GET` | `/dashboard/summary?days=` | All 6 | The whole dashboard in one call. `days` (7–90, default 30) sets the attendance-trend window. |
| `GET` | `/dashboard/charts/income-vs-expenses?year=` | SUPER_ADMIN, ADMIN, ACCOUNTANT | 12-month series for the given year (default: current year). Denied to Teacher/Student/Parent with 403. |

The chart endpoint is gated twice: `@Roles(...)` on the controller and a
service-level `ForbiddenException` (defence in depth; the service is the
authority, as in Modules 4–10).

## Summary shape (`DashboardSummary`, `packages/shared`)

Sections a role may not see are `null` (or empty) and simply do not render
on the page. Fields:

- `totals` — students, teachers, feesCollectedMonthMinor,
  feesPendingMinor, expensesMonthMinor, defaulterCount. All `null` except
  for SUPER_ADMIN/ADMIN.
- `finance` — accountant-only: collectionsTodayMinor,
  collectionsMonthMinor, outstandingMinor, overdueMinor, defaulterCount,
  expensesMonthMinor, expensesPendingMinor, and `payroll` (latest payroll
  run: net/paid/outstanding/unpaid slips) or `null` when no run exists.
- `todayStudentAttendance` — Module 3's today summary (present/absent/
  late/leave/unmarked/total, plus `byClass` with per-section counts).
  Scoped: whole school for admins/accountant, own classes for teachers,
  own children for parents, self for students (as a one-row `byClass`).
- `todayTeacherAttendance` — Module 6's staff today summary. Admins and
  accountant see the whole staff; teachers see only themselves; students
  and parents get `null`.
- `incomeVsExpenses` — admin/accountant only: 12-month series plus
  `totalIncomeMinor` / `totalExpensesMinor` for the year.
- `attendanceTrend` — working-days-only daily percentages (see below),
  scoped like the today summary.
- `resultsDistribution` — admin/accountant/teacher only (see below).
- `activity` — recent audit-log entries the caller may see (see below).
- `notifications` — role-scoped alerts (see below).
- `quickActions` — role-appropriate links.
- `myClasses` — teacher-only: sections where the teacher is class teacher
  or teaches a subject, each with student count, today's attendance,
  syllabus progress % and pending mark entry (capped at 5, shared with
  the notifications calculation).
- `myOverview` — student-only: attendance this month, fees due, latest
  published exam result, upcoming tests.
- `children` — parent-only: one `DashboardChildCard` per child with the
  same fields as `myOverview`.

## Widget definitions

### Income vs expenses (per calendar month)

- Income = POSTED fee payments **received** in the month
  (`payment.paidAt` / `createdAt` in the month).
- Expenses = APPROVED + PAID expenses **dated** in the month
  (`expense.expenseDate`), matching Module 7's reporting rule.
- The 12-month series is always zero-filled (Module 7's yearly report
  already returns one; the dashboard builds its own the same way).
- Totals are the sums of the 12 months. Money is integer minor units,
  as everywhere else.

### Attendance trend

- Covers **working days only**: a `SchoolDay` row wins; otherwise the
  Mon–Fri rule from Module 3.
- Percentage = (present + late) / total, one decimal, 0 when total is 0.
- Window: `?days=` (7–90, default 30), counted back from today, in the
  school timezone (from settings; falls back to `Asia/Riyadh`).

### Results distribution

- Uses the latest PUBLISHED exam in the current academic year; `null`
  when there is none.
- Bands are ordered by the grading scale, highest first, with a count of
  students per grade. `averagePercent` is the mean of the students'
  percentages; pass = 40% (`PASS_PERCENT` in `dashboard.math.ts`).

### Recent activity

Reads the audit log (`AuditService.listRecent`, added in this module):
- Admins: everything (limit 10).
- Accountant: fee entries only (entity types Invoice, Payment, Receipt,
  FeeStructure, Discount, LateFineRule).
- Teacher: only their own actions.
- Student/Parent: none.

### Notifications

Each carries a kind, title, detail, count and href. Role variants:

| Kind | Who | Trigger |
| --- | --- | --- |
| `low-stock` | admin/accountant | variants at/below threshold (Module 8's rule) |
| `defaulters` | admin/accountant | unpaid invoice past its due date |
| `leave` | admin/teacher (own) | leave requests awaiting decision |
| `expense-approval` | admin/accountant | expenses PENDING approval |
| `expenses-payable` | admin/accountant | APPROVED expenses not yet paid |
| `payroll` | admin/accountant | unpaid salary slips in the latest payroll run |
| `unmarked-attendance` | admin/teacher (own classes) | classes with unmarked students today |
| `pending-marking` | teacher (own subjects) | OPEN exams with unmarked students |
| `manual-marking` | teacher (own tests) | unmarked SHORT answers on SUBMITTED/EXPIRED attempts — same rule as Module 10's pending-manual count |
| `fees-due` | student/parent (own/children's) | outstanding fee balance > 0 |
| `upcoming-tests` | student/parent/teacher | SCHEDULED/ACTIVE tests not yet attempted |

## RBAC (service layer, 404-not-403 for out-of-scope)

- The summary endpoint never throws 403 for a valid role: sections the
  role may not see are returned as `null`, so the page simply omits them.
- Every number is scoped server-side with the helpers the earlier modules
  built: teacher class/subject assignments, parent→children links
  (via guardians), student→own enrolment. No scoping is done in the
  browser.
- The chart endpoint is the one place a role is denied outright (403):
  teachers, students and parents may not see school-wide income.
- The accountant sees financials and the results distribution summary
  (exam name, average, bands) but no per-student result detail, per the
  permission matrix.

## Recharts

`recharts@^3.11.3` installed in `apps/web` (the 3.x branch; 2.15.4 was
installed first and replaced because the 2.x branch is deprecated).
`apps/web/src/components/dashboard/dashboard-charts.tsx` holds the three
charts — income vs expenses (bars + net line), attendance trend (area of
%), results distribution (grade-coloured bars) — all theme-aware via
`hsl(var(--…))` tokens, so they work in light and dark mode.
`apps/web/src/lib/api-client.ts` gained `getDashboardSummary({days?})`
and `getIncomeVsExpensesChart(year?)`.

## Web (`apps/web/src/app/(app)/dashboard/page.tsx`)

Replaces the Module 1 placeholder. Role-dependent stat cards, the three
chart cards, today's student/teacher attendance panels (with an
unmarked-class warning), teacher "My classes today", student "My
overview", parent "My children", recent activity, notifications and quick
actions. Loading spinner and error/retry states; currency from settings.
The page never assumes a section exists — it renders only what the
summary returns.

## Seed (idempotent — no changes in this module)

No new seed data was added, and the existing seed already makes every
admin widget non-empty: 12 students, 3 teachers, December 2026 invoices
(12, total 191400) and payments (9, 122500), 1 reportable December expense
(50000), today's student attendance (4 records: 2 present, 2 late),
staff attendance (3 records), published Mid-Term exam, 1 pending leave,
3 pending expenses, 2 unpaid payslips, and a low-stock variant.

One thin widget, by design: **recent activity**. Seed data is inserted
directly into the tables, so only 6 audit rows exist and the activity
feed is short. No audit rows were invented to fill it.

## Decisions

- **No new migration.** The architecture doc does not require a dashboard
  table, and every widget reads existing tables.
- **Income vs expenses is per calendar month**, not per academic-year
  month: income is when money was received, expenses when they were
  dated. (The architecture doc §13 does not pin the month definition;
  calendar months match Module 7's yearly report, which the chart reuses.)
- **Attendance trend is working-days-only**, reusing Module 3's school
  calendar rule, so weekends and holidays never show as 0%.
- **Results distribution uses the latest PUBLISHED exam only** — the doc
  allows "latest published exam averages" or "per-class pass rates";
  the latest published exam is the one a school actually wants on a
  dashboard, and per-class detail stays on the results pages.
- **One summary endpoint, not one endpoint per widget.** The doc allows
  either; one call keeps the page simple and the per-widget scoping
  consistent (one role check, one timezone, one academic year).
- **Activity feed is audit-log based**, not a new activity table: the
  audit log already records every change the dashboard should surface.
- **Teacher `myClasses` syllabus progress is averaged across the class's
  syllabi in the current year.** `Syllabus` has no `academicYearId`; the
  year is reached via `term.academicYearId`.
- **Pending mark entry is computed once and shared** between the
  `myClasses` section and the notifications, so the two can never
  disagree.

## Verification (2026-12-08, this sandbox)

- Root typecheck (`npm run typecheck`): clean in all three workspaces.
  (One fix on the way: the web `getDashboardSummary` query builder
  compared a `number` to `''`; it now builds the query string directly.)
- API unit tests: **299/299, 23 suites** (dashboard 18: math 10, service
  8 — was 281/281).
- API e2e tests: **166/166, 12 suites** (dashboard 10 — was 156/156).
  E2E fixture: Ayesha Khan partial fees 6000/15000, Bilal Ahmed paid
  15000, Omar Ali overdue 15000; collected 21000, pending 24000,
  defaulter count 1; expenses PAID 50000 this month, APPROVED 30000 last
  month, PENDING 20000; Mid-Term Ayesha 91.83% A+, Bilal 31.83% F,
  average 61.83; OPEN English class test with Ayesha's mark only → 1
  pending entry; inventory variant 2 units vs threshold 5; Grade 1
  English quiz ACTIVE.
- `prisma migrate status`: up to date, 11 migrations (no new migration in
  this module). Seed re-run: idempotent.
- `nest build` and `next build` (`npm run build`): both succeed; the
  dashboard route builds and the Recharts charts are included.
- Boot smoke test of the built API (health live/ready 200, then login +
  summary per role against the seeded dev DB):
  - **Admin:** 200 — 12 students, 3 teachers, fees collected Dec
    122500, pending 97900, expenses Dec 50000, 2 defaulters; today
    students 2 present / 2 late / 8 unmarked of 12; today teachers
    3 present of 3; Dec income 122500 / expenses 50000, year totals
    281200 / 230500; Mid-Term distribution avg 65.05 (A+ 1, A 1, B 4,
    C 2, D 1, E 1, F 2), 10 passed / 2 failed; trend 22 working days;
    activity 10; notifications low-stock, defaulters, leave,
    expense-approval, payroll, unmarked-attendance.
  - **Parent (ahmed.khan@example.com):** 200 — totals all `null`, 1 child
    (Ayesha Khan), fees due 9900, latest result 91.83% A+, 1 upcoming
    test, no income chart, no distribution, no teacher attendance;
    notification fees-due only.
  - **Teacher:** 200 — totals `null`, myClasses Grade 1-A (2 students,
    syllabus 36.4%) and Grade 1-B (1 student, 36.4%); today students
    scoped to own classes (1 present of 3); today teachers self only
    (1 of 1); notification unmarked-attendance.
  - **Student (Ayesha Khan):** 200 — attendance this month 83.3%, fees
    due 9900, latest result 91.83% A+, 1 upcoming test.
  - Chart endpoint: admin 200 (12 months, Dec 122500/50000); teacher
    403; `?days=3` → 400.
- API lint (`npx eslint` on the shipped dashboard files): clean.
- No TODOs/placeholders in the new code.

Not verified: live browser click-through of the dashboard page (built and
typechecked only, like the other module pages); Docker Compose (Docker is
unavailable in this sandbox).

## Bugs found and fixed

- `MONTH_SHORT_LABELS[i]` possibly-undefined under
  `noUncheckedIndexedAccess` — guarded with a fallback.
- `nextMonthKey` year/month possibly undefined — destructured safely.
- `Syllabus` has no `academicYearId` — syllabus progress filters via
  `term.academicYearId`.
- `studentIds[0]` possibly undefined — guarded.
- Pending-mark-entry rows did not carry `classId`, so they could not be
  filtered per class — `classId` is now carried internally and stripped
  before returning the shared shape.
- Pending manual-marking count did not match Module 10's rule — aligned
  (`marksAwarded` null, SHORT, SUBMITTED/EXPIRED attempt, scoped by the
  test's class).
- Web `getDashboardSummary` compared a `number` param to `''` — builds
  the query string directly now.
- Teacher's "Upcoming tests" stat card read from the student/parent
  overview and would always show 0 — replaced with "Short answers to
  mark" from the notifications.
- Unused imports removed (web page, charts, service).

## Open follow-ups (not built in this module)

- Spec files (`*.spec.ts`) use the `any` mock pattern, so ESLint reports
  `no-explicit-any` / `no-unsafe-*` errors in them — the same pre-existing
  pattern as every earlier module (e.g. online-tests spec: 182 errors).
  Shipped (non-spec) code is lint-clean.
- Live browser click-through of the dashboard page (and the earlier
  module pages) is still untested.
- Docker Compose still unverified (no Docker in this sandbox).
- The activity feed is thin with the seed (6 audit rows) — see Seed.
